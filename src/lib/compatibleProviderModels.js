import { ANTHROPIC_API_VERSION } from "open-sse/providers/shared.js";
import { isAnthropicCompatibleProvider } from "@/shared/constants/providers.js";

export function compatibleModelsRequest(provider, baseUrl, apiKey) {
  const anthropic = isAnthropicCompatibleProvider(provider);
  const base = baseUrl.trim().replace(/\/+$/, "");
  return {
    url: (anthropic ? base.replace(/\/messages$/, "") : base) + "/models",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(anthropic && { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_API_VERSION }),
    },
  };
}

export function parseCompatibleModels(payload) {
  const models = Array.isArray(payload) ? payload : payload?.data ?? payload?.models ?? payload?.results;
  if (!Array.isArray(models)) return [];
  return models.flatMap((model) => {
    const id = model?.id ?? model?.model ?? model?.name;
    return typeof id === "string" && id.trim() ? [{ ...model, id }] : [];
  });
}
