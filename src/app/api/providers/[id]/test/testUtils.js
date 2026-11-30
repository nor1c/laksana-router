import { getProviderConnectionById, updateProviderConnection } from "@/lib/localDb";
import { compatibleModelsRequest } from "@/lib/compatibleProviderModels.js";
import { isCustomProvider, isAnthropicCompatibleProvider, isCustomEmbeddingProvider } from "@/shared/constants/providers.js";

export async function probeCompatibleConnection(provider, baseUrl, apiKey, defaultModel) {
  if (!baseUrl || !apiKey) return { valid: false, error: "Missing base URL or API key" };
  const { url, headers } = compatibleModelsRequest(provider, baseUrl, apiKey);
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    if (res.ok) return { valid: true, error: null };
    if (res.status === 401 || res.status === 403) return { valid: false, error: "Invalid API key" };
    if (isCustomEmbeddingProvider(provider) || isAnthropicCompatibleProvider(provider)) {
      const embedding = isCustomEmbeddingProvider(provider);
      const endpoint = url.slice(0, -"/models".length) + (embedding ? "/embeddings" : "/messages");
      const model = defaultModel || (embedding ? "test" : "claude-3-haiku-20240307");
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(embedding ? { model, input: "ping" } : { model, max_tokens: 1, messages: [{ role: "user", content: "test" }] }),
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok || response.status === 400 || response.status === 422) return { valid: true, error: null };
      return { valid: false, error: "Provider HTTP " + response.status };
    }
    return { valid: false, error: "Provider HTTP " + res.status };
  } catch (error) {
    return { valid: false, error: error.message };
  }
}

export async function testSingleConnection(id) {
  const connection = await getProviderConnectionById(id);
  if (!isCustomProvider(connection?.provider)) return { valid: false, error: "Connection not found" };
  const data = connection.providerSpecificData || {};
  const result = await probeCompatibleConnection(connection.provider, data.baseUrl, connection.apiKey, connection.defaultModel);
  await updateProviderConnection(id, {
    testStatus: result.valid ? "active" : "error",
    lastError: result.error,
    lastErrorAt: result.valid ? null : new Date().toISOString(),
  });
  return result;
}
