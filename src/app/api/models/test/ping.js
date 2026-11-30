import { getApiKeys, validateApiKey } from "@/lib/localDb";
import { UPDATER_CONFIG } from "@/shared/constants/config";
import { getConsistentMachineId } from "@/shared/utils/machineId";

const CLI_TOKEN_SALT = "9r-cli-auth";

// Timeout for a single model-test ping. Configurable for slow paths
// (e.g. proxy pools / Vercel relays / cold upstreams). Default 30s.
const TEST_TIMEOUT_MS = (() => {
  const n = Number(process.env.MODEL_TEST_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 30000;
})();

async function getInternalHeaders() {
  for (const { key, isActive } of await getApiKeys()) {
    if (isActive && await validateApiKey(key)) {
      return {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${key}`,
        "x-9r-cli-token": await getConsistentMachineId(CLI_TOKEN_SALT),
      };
    }
  }
  throw new Error("Create or enable an API key before testing models.");
}

async function pingModelByKindImpl(model, kind) {
  const baseUrl = `http://127.0.0.1:${process.env.PORT || UPDATER_CONFIG.appPort}`;
  const headers = await getInternalHeaders();
  const start = Date.now();

  if (kind === "embedding") {
    const res = await fetch(`${baseUrl}/api/v1/embeddings`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, input: "test" }),
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - start;
    const rawText = await res.text().catch(() => "");
    let parsed = null;
    try { parsed = rawText ? JSON.parse(rawText) : null; } catch {}

    if (!res.ok) {
      const detail = parsed?.error?.message || parsed?.error || rawText;
      return { ok: false, latencyMs, error: `HTTP ${res.status}${detail ? `: ${String(detail).slice(0, 240)}` : ""}`, status: res.status };
    }
    const hasEmbedding = Array.isArray(parsed?.data) && parsed.data.length > 0 && Array.isArray(parsed.data[0]?.embedding);
    if (!hasEmbedding) {
      return { ok: false, latencyMs, status: res.status, error: "Provider returned no embedding data" };
    }
    return { ok: true, latencyMs, error: null, status: res.status };
  }

  const res = await fetch(`${baseUrl}/api/v1/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      stream: false,
      messages: [{ role: "user", content: "hi" }],
    }),
    signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
  });
  const latencyMs = Date.now() - start;

  const rawText = await res.text().catch(() => "");
  let parsed = null;
  try { parsed = rawText ? JSON.parse(rawText) : null; } catch {}

  if (!res.ok) {
    const detail = parsed?.error?.message || parsed?.msg || parsed?.message || parsed?.error || rawText;
    return { ok: false, latencyMs, error: `HTTP ${res.status}${detail ? `: ${String(detail).slice(0, 500)}` : ""}`, status: res.status };
  }

  const providerStatus = parsed?.status;
  const providerMsg = parsed?.msg || parsed?.message;
  const hasProviderErrorStatus = providerStatus !== undefined
    && providerStatus !== null
    && String(providerStatus) !== "200"
    && String(providerStatus) !== "0";
  if (hasProviderErrorStatus && providerMsg) {
    return {
      ok: false,
      latencyMs,
      status: res.status,
      error: `Provider status ${providerStatus}: ${String(providerMsg).slice(0, 240)}`,
    };
  }

  if (parsed?.error) {
    const providerError = parsed?.error?.message || parsed?.error || "Provider returned an error";
    return {
      ok: false,
      latencyMs,
      status: res.status,
      error: String(providerError).slice(0, 240),
    };
  }

  const hasChoices = Array.isArray(parsed?.choices) && parsed.choices.length > 0;
  const firstChoice = parsed?.choices?.[0] || {};
  const hasReasoning = firstChoice.message?.reasoning || firstChoice.message?.reasoning_content || firstChoice.message?.thinking || firstChoice.message?.thinking_content;
  if (hasChoices && firstChoice.finish_reason === "length" && !String(firstChoice.message?.content || "").trim() && hasReasoning) {
    return { ok: true, latencyMs, error: null, status: res.status, note: "reasoning-only response (length-limited)" };
  }
  if (!hasChoices) {
    return {
      ok: false,
      latencyMs,
      status: res.status,
      error: "Provider returned no completion choices for this model",
    };
  }

  return { ok: true, latencyMs, error: null, status: res.status };
}

/**
 * Ping a model and normalize transport failures into clear, user-facing errors.
 * Wraps pingModelByKindImpl so an aborted/timed-out fetch (slow proxy/relay or a
 * non-existent model that never responds) yields an actionable message instead
 * of the cryptic "The operation was aborted due to timeout".
 */
export async function pingModelByKind(model, kind) {
  const start = Date.now();
  try {
    return await pingModelByKindImpl(model, kind);
  } catch (err) {
    const latencyMs = Date.now() - start;
    const name = err?.name || "";
    const msg = err?.message || "";
    if (name === "TimeoutError" || /abort|timed?\s*out/i.test(msg)) {
      const secs = Math.round(TEST_TIMEOUT_MS / 1000);
      return {
        ok: false,
        latencyMs,
        error: `Test timed out after ${secs}s — provider too slow or unreachable. The model may not exist on this provider, or the route (proxy pool / relay) is slow. Increase MODEL_TEST_TIMEOUT_MS to allow more time.`,
      };
    }
    return { ok: false, latencyMs, error: msg || "Test failed" };
  }
}
