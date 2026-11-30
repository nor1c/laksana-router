import { filterConfiguredCombos, getConfiguredProviderRoutes } from "@/lib/configuredProviderModels.js";
import { getModelAliases, getCombos, getComboByName, getProviderNodes } from "@/lib/localDb";
import { isCustomProvider } from "@/shared/constants/providers.js";
import { parseModel } from "open-sse/services/model.js";

export async function getModelInfo(modelStr) {
  const parsed = parseModel(modelStr);
  if (!parsed.model) return { provider: null, model: parsed.model };
  if (parsed.isAlias || parsed.providerAlias === "combo") {
    const combo = await getComboByName(parsed.model);
    if (combo && (!combo.kind || combo.kind === "llm")) return { provider: null, model: combo.name };
  }

  const value = parsed.isAlias ? (await getModelAliases())[parsed.model] : modelStr;
  const target = typeof value === "string" ? parseModel(value) : value;
  if (!target?.provider || !target?.model) return { provider: null, model: parsed.model };

  const nodes = (await getProviderNodes()).filter((node) => isCustomProvider(node.id));
  const node = nodes.find((entry) => entry.id === target.provider)
    || nodes.find((entry) => entry.prefix === target.provider);
  return { provider: node?.id ?? null, model: target.model };
}

/**
 * Check if model is a combo and get models list
 * @returns {Promise<string[]|null>} Array of models or null if not a combo
 */
export async function getComboModels(modelStr, kind = null) {
  let name = modelStr;
  if (modelStr.startsWith("combo/")) {
    name = modelStr.slice(6);
  } else if (modelStr.includes("/")) {
    // Only check if it's not in provider/model format (unless prefixed with combo/)
    return null;
  }

  const combo = await getComboByName(name);
  if (combo && (!kind || (combo.kind || "llm") === kind) && Array.isArray(combo.models) && combo.models.length > 0) {
    const [combos, routes, aliases] = await Promise.all([getCombos(), getConfiguredProviderRoutes(), getModelAliases()]);
    return filterConfiguredCombos(combos, routes, aliases).find((entry) => entry.id === combo.id)?.models ?? [];
  }
  return null;
}
