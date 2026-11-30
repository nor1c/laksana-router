import { filterConfiguredCombos } from "@/lib/configuredProviderModels.js";
import { getModelKind } from "@/shared/constants/models";
import { isCustomProvider, isCustomEmbeddingProvider } from "@/shared/constants/providers";
import { getProviderConnections, getProviderNodes, getCombos, getCustomModels, getModelAliases } from "@/lib/localDb";
import { getDisabledModels } from "@/lib/disabledModelsDb";
import { capabilitiesFromServiceKind, getCapabilitiesForModel } from "open-sse/providers/capabilities.js";
import { aggregateComboCapabilities } from "open-sse/services/combo.js";
import { guardedFetch } from "@/shared/utils/ssrfGuard.js";
import { compatibleModelsRequest, parseCompatibleModels } from "@/lib/compatibleProviderModels.js";

const LLM_KIND = "llm";
const ALL_KINDS = [LLM_KIND, "embedding"];

function comboSeatCapabilities(seat, providerIdsByPrefix) {
  const slash = seat.indexOf("/");
  if (slash <= 0) return null;
  const alias = seat.slice(0, slash);
  return getCapabilitiesForModel(providerIdsByPrefix.get(alias) || alias, seat.slice(slash + 1));
}

// Nested combo names are valid seats — the model selector exposes them and
// chat routing resolves them recursively — but a no-slash seat is otherwise
// treated as a literal model and publishes the 200k floor. Expand nested
// names (cycle-guarded) so the published window is the true min across the
// whole chain.
function comboSeatLimits(combo, combosByName, resolveCapabilities, visiting = new Set()) {
  const name = typeof combo?.name === "string" ? combo.name : null;
  if (name) {
    if (visiting.has(name)) return { contextWindow: undefined, maxOutput: undefined };
    visiting.add(name);
  }
  let contextWindow = Infinity;
  let maxOutput = Infinity;
  try {
    for (const seat of Array.isArray(combo?.models) ? combo.models : []) {
      if (typeof seat !== "string") continue;
      const slash = seat.indexOf("/");
      if (slash <= 0) {
        const nested = combosByName.get(seat);
        if (nested) {
          const nestedLimits = comboSeatLimits(nested, combosByName, resolveCapabilities, visiting);
          if (Number.isFinite(nestedLimits.contextWindow)) contextWindow = Math.min(contextWindow, nestedLimits.contextWindow);
          if (Number.isFinite(nestedLimits.maxOutput)) maxOutput = Math.min(maxOutput, nestedLimits.maxOutput);
          continue;
        }
      }
      const caps = resolveCapabilities(seat) || getCapabilitiesForModel(null, seat);
      if (Number.isFinite(caps?.contextWindow)) contextWindow = Math.min(contextWindow, caps.contextWindow);
      if (Number.isFinite(caps?.maxOutput)) maxOutput = Math.min(maxOutput, caps.maxOutput);
    }
  } finally {
    if (name) visiting.delete(name);
  }
  return {
    contextWindow: Number.isFinite(contextWindow) ? contextWindow : undefined,
    maxOutput: Number.isFinite(maxOutput) ? maxOutput : undefined,
  };
}

if (!globalThis._compatibleModelsCache) globalThis._compatibleModelsCache = new Map();
const _compatibleModelsCache = globalThis._compatibleModelsCache;
const COMPATIBLE_MODELS_CACHE_TTL_MS = 300000;

async function fetchCompatibleModelIds(connection) {
  if (!connection?.apiKey) return [];

  const baseUrl = typeof connection?.providerSpecificData?.baseUrl === "string"
    ? connection.providerSpecificData.baseUrl.trim().replace(/\/$/, "")
    : "";

  if (!baseUrl) return [];

  const cacheKey = `${connection.provider}:${baseUrl}:${connection.apiKey}`;
  const now = Date.now();
  const cached = _compatibleModelsCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.ids;
  }

  const { url, headers } = compatibleModelsRequest(connection.provider, baseUrl, connection.apiKey);

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const response = await guardedFetch(url, {
      method: "GET",
      headers,
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!response.ok) return [];
    const models = parseCompatibleModels(await response.json());
    const result = [...new Set(models.map((model) => model.id))];
    _compatibleModelsCache.set(cacheKey, { ids: result, expiresAt: now + COMPATIBLE_MODELS_CACHE_TTL_MS });
    return result;
  } catch {
    return _compatibleModelsCache.get(cacheKey)?.ids || [];
  }
}

async function buildAllModelEntries(kindFilter, options = {}) {
  const [connections, nodes, combos, customModels, modelAliases, disabled] = await Promise.all([
    getProviderConnections(), getProviderNodes(), getCombos(), getCustomModels(), getModelAliases(), getDisabledModels(),
  ]);
  const supportedNodes = new Map(nodes.filter((node) => isCustomProvider(node.id)).map((node) => [node.id, node]));
  const entries = [];
  if (kindFilter.includes(LLM_KIND)) {
    const providerIdsByPrefix = new Map();
    for (const node of supportedNodes.values()) {
      providerIdsByPrefix.set(node.id, node.id);
      if (node.prefix) providerIdsByPrefix.set(node.prefix, node.id);
    }
    const routes = new Set(providerIdsByPrefix.keys());
    const resolveCapabilities = (seat) => comboSeatCapabilities(seat, providerIdsByPrefix);
    const llmCombos = filterConfiguredCombos(combos, routes, modelAliases).filter((combo) => combo.models.length);
    const combosByName = new Map(llmCombos.map((combo) => [combo.name, combo]));
    const comboByName = Object.fromEntries(llmCombos.map((combo) => [combo.name, combo.models]));
    for (const combo of llmCombos) {
      const capabilities = aggregateComboCapabilities(combo.models, comboByName, resolveCapabilities);
      const { contextWindow, maxOutput } = comboSeatLimits(combo, combosByName, resolveCapabilities);
      entries.push({
        id: "combo/" + combo.name, object: "model", owned_by: "combo",
        ...(capabilities && { capabilities }),
        ...(Number.isFinite(contextWindow) && { context_length: contextWindow }),
        ...(Number.isFinite(maxOutput) && { max_completion_tokens: maxOutput }),
      });
    }
  }

  const connectionsByProvider = new Map();
  for (const connection of connections) {
    if (connection.isActive === false || !supportedNodes.has(connection.provider)) continue;
    const accounts = connectionsByProvider.get(connection.provider) || [];
    accounts.push(connection);
    connectionsByProvider.set(connection.provider, accounts);
  }
  const providerEntries = await Promise.all([...connectionsByProvider].map(async ([providerId, accounts]) => {
    const alias = supportedNodes.get(providerId).prefix || providerId;
    const prefixes = [alias, providerId];
    const stored = customModels.filter((model) => prefixes.includes(model.providerAlias));
    const storedById = new Map(stored.map((model) => [model.id, model]));
    const ids = new Set(storedById.keys());
    const normalizeId = (value) => {
      const slash = value.indexOf("/");
      return slash >= 0 && prefixes.includes(value.slice(0, slash)) ? value.slice(slash + 1) : value;
    };
    const enabledModels = accounts.flatMap((account) => Array.isArray(account.providerSpecificData?.enabledModels)
      ? account.providerSpecificData.enabledModels : []);
    for (const id of enabledModels) if (typeof id === "string" && id.trim()) ids.add(normalizeId(id));
    for (const value of Object.values(modelAliases)) {
      if (typeof value === "string" && prefixes.some((prefix) => value.startsWith(prefix + "/"))) {
        ids.add(normalizeId(value));
      }
    }
    // New compatible nodes already store selected models. Discover for older nodes with no selections.
    if (enabledModels.length === 0 && !options.skipDynamicFetch && !/[-_][0-9a-f]{8,}$/i.test(providerId)) {
      for (const id of await fetchCompatibleModelIds(accounts[0])) ids.add(normalizeId(id));
    }
    return [...ids].flatMap((id) => {
      if (!id || prefixes.some((prefix) => disabled[prefix]?.includes(id))) return [];
      const storedModel = storedById.get(id);
      const kind = isCustomEmbeddingProvider(providerId) ? "embedding"
        : getModelKind(storedModel, /embed/i.test(id) ? "embedding" : LLM_KIND);
      if (!kindFilter.includes(kind)) return [];
      const capabilities = {
        ...(capabilitiesFromServiceKind(kind) || getCapabilitiesForModel(providerId, id)),
        ...storedModel?.caps,
      };
      return [{ id: alias + "/" + id, providerId, object: "model", kind, owned_by: alias, capabilities }];
    });
  }));
  return [...entries, ...providerEntries.flat()];
}

const _modelsListCache = new Map();
const MODELS_LIST_CACHE_TTL_MS = 15000;

export async function buildModelsList(kindFilter, options = {}) {
  const kindsKey = Array.isArray(kindFilter) ? kindFilter.slice().sort().join(",") : String(kindFilter);
  const cacheKey = `${kindsKey}:${options.skipDynamicFetch === true ? "skip" : "noskip"}`;
  const now = Date.now();
  const cached = _modelsListCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.models;
  }

  const entries = await buildAllModelEntries(kindFilter, options);

  const seen = new Set();
  const dedupedModels = [];
  for (const entry of entries) {
    if (!entry?.id || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const model = {
      id: entry.id,
      object: "model",
      owned_by: entry.owned_by || (entry.id.includes("/") ? entry.id.split("/")[0] : "combo"),
    };
    if (entry.kind) model.kind = entry.kind;
    if (entry.capabilities) model.capabilities = entry.capabilities;
    const caps = entry.capabilities || {};
    if (Number.isFinite(entry.context_length)) model.context_length = entry.context_length;
    if (Number.isFinite(entry.max_completion_tokens)) model.max_completion_tokens = entry.max_completion_tokens;
    if (entry.kind === "llm" || !entry.kind) {
      if (Number.isFinite(caps.contextWindow)) model.context_length = caps.contextWindow;
      if (Number.isFinite(caps.maxOutput)) model.max_completion_tokens = caps.maxOutput;
    }
    dedupedModels.push(model);
  }

  _modelsListCache.set(cacheKey, { models: dedupedModels, expiresAt: now + MODELS_LIST_CACHE_TTL_MS });
  return dedupedModels;
}

let _allowedCache = null;
let _allowedCacheExpiry = 0;
const ALLOWED_CACHE_TTL_MS = 30000;

async function buildAllowedModelIds() {
  const entries = await buildAllModelEntries(ALL_KINDS);
  const allIds = new Set();
  for (const entry of entries) {
    allIds.add(entry.id);
    if (entry.providerId) allIds.add(entry.providerId + entry.id.slice(entry.id.indexOf("/")));
  }

  return allIds;
}

function getAllowedModelIds() {
  if (_allowedCache && Date.now() < _allowedCacheExpiry) return _allowedCache;
  const pending = buildAllowedModelIds().then(
    (ids) => {
      if (_allowedCache === pending) _allowedCacheExpiry = Date.now() + ALLOWED_CACHE_TTL_MS;
      return ids;
    },
    (error) => {
      if (_allowedCache === pending) _allowedCache = null;
      throw error;
    }
  );
  _allowedCache = pending;
  // All callers share the in-flight build. Start its TTL once the result is ready.
  _allowedCacheExpiry = Infinity;
  return pending;
}

export function invalidateAllowedModelsCache() {
  _allowedCache = null;
  _allowedCacheExpiry = 0;
  _modelsListCache.clear();
  _compatibleModelsCache.clear();
}

export async function isModelAllowed(modelStr, apiKeyInfo = null) {
  if (!apiKeyInfo) return true;
  return (await getAllowedModelIds()).has(modelStr);
}
