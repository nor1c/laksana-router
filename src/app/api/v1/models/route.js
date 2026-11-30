import { isValidApiKey, extractApiKey, isProviderAllowed, isComboAllowed, isKindAllowed } from "@/sse/services/auth.js";
import { getCombos, getSettings } from "@/lib/localDb";
import { isCustomerApiKey } from "@/sse/services/customerKeyAuth.js";
import { buildModelsList } from "@/sse/services/allowedModels.js";
import { capabilitiesFromServiceKind } from "open-sse/providers/capabilities.js";
import { stripComboPrefix } from "open-sse/services/combo.js";
import { getOriginalComboModel } from "@/sse/services/comboPublication.js";

const parseOpenAIStyleModels = (data) => {
  if (Array.isArray(data)) return data;
  return data?.data || data?.models || data?.results || [];
};
const _parseModelsGuard = (data) => parseOpenAIStyleModels(data);

const INTERNAL_MODELS_FETCH_HEADER = "x-9r-internal-models-fetch";
const LLM_KIND = "llm";

export { buildModelsList, capabilitiesFromServiceKind, parseOpenAIStyleModels, _parseModelsGuard };


/**
 * Handle CORS preflight
 */
export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

/**
 * GET /v1/models - OpenAI compatible models list (LLM/chat models only by default).
 * For other capabilities use /v1/models/{kind} (image, tts, stt, embedding, image-to-text, web).
 */
export async function GET(request) {
  try {
    const skipDynamicFetch = request?.headers?.get(INTERNAL_MODELS_FETCH_HEADER) === "1";

    const settings = await getSettings();
    let apiKeyInfo = null;
    const requestApiKey = extractApiKey(request);
    const prevalidatedCustomerKey = !settings.requireApiKey && await isCustomerApiKey(requestApiKey) ? await isValidApiKey(requestApiKey) : null;
    if (settings.requireApiKey || requestApiKey?.startsWith("skc_") || prevalidatedCustomerKey?.customerId) {
      const apiKey = requestApiKey;
      if (!apiKey) {
        return Response.json(
          { error: { message: "Missing API key", type: "authentication_error" } },
          { status: 401, headers: { "Access-Control-Allow-Origin": "*" } }
        );
      }
      apiKeyInfo = prevalidatedCustomerKey || await isValidApiKey(apiKey);
      if (!apiKeyInfo) {
        return Response.json(
          { error: { message: "Invalid API key", type: "authentication_error" } },
          { status: 401, headers: { "Access-Control-Allow-Origin": "*" } }
        );
      }
    }

    let data = await buildModelsList([LLM_KIND], { skipDynamicFetch });

    if (apiKeyInfo) {
      const allowedOwners = new Map();
      for (const model of data) {
        if (model.owned_by === "combo") continue;
        const key = model.id.includes("/") ? model.id.split("/")[0] : model.owned_by;
        if (!allowedOwners.has(key)) {
          const allowed = await isProviderAllowed(apiKeyInfo, key);
          allowedOwners.set(key, allowed);
        }
      }
      data = data.filter((model) => {
        if (!isKindAllowed(apiKeyInfo, model.kind || LLM_KIND)) return false;
        if (model.owned_by === "combo") return isComboAllowed(apiKeyInfo, stripComboPrefix(model.id));
        const key = model.id.includes("/") ? model.id.split("/")[0] : model.owned_by;
        return allowedOwners.get(key);
      });
    }

    if (apiKeyInfo?.customerId && data.some((model) => model.owned_by === "combo")) {
      const publicNames = new Set((await getCombos())
        .filter((combo) => (!combo.kind || combo.kind === LLM_KIND) && getOriginalComboModel(combo.name, combo.models))
        .map((combo) => combo.name));
      const published = new Set(data
        .filter((model) => model.owned_by === "combo")
        .map((model) => stripComboPrefix(model.id))
        .filter((name) => publicNames.has(name)));
      data = data.flatMap((model) => {
        if (model.owned_by === "combo") {
          const name = stripComboPrefix(model.id);
          return [published.has(name) ? { ...model, id: name } : model];
        }
        const separator = model.id.indexOf("/");
        return separator > 0 && published.has(model.id.slice(separator + 1)) ? [] : [model];
      });
    }

    return Response.json({ object: "list", data }, {
      headers: { "Access-Control-Allow-Origin": "*" },
    });

  } catch (error) {
    console.log("Error fetching models:", error);
    return Response.json(
      { error: { message: error.message, type: "server_error" } },
      { status: 500 }
    );
  }
}

