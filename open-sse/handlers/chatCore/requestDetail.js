import { saveRequestUsage, appendRequestLog, saveRequestDetail } from "@/lib/usageDb.js";
import { COLORS } from "../../utils/stream.js";
import { canonicalizeUsage } from "../../utils/usageTracking.js";

const OPTIONAL_PARAMS = [
  "temperature", "top_p", "top_k",
  "max_tokens", "max_completion_tokens",
  "thinking", "reasoning", "enable_thinking",
  "presence_penalty", "frequency_penalty",
  "seed", "stop", "tools", "tool_choice",
  "response_format", "prediction", "store", "metadata",
  "n", "logprobs", "top_logprobs", "logit_bias",
  "user", "parallel_tool_calls"
];

export function extractRequestConfig(body, stream) {
  const config = { messages: body.messages || [], model: body.model, stream };
  for (const param of OPTIONAL_PARAMS) {
    if (body[param] !== undefined) config[param] = body[param];
  }
  return config;
}

export function extractUsageFromResponse(responseBody) {
  if (!responseBody || typeof responseBody !== "object") return null;

  // Claude / Responses API format (input_tokens / output_tokens)
  if (responseBody.usage?.input_tokens !== undefined) {
    const u = responseBody.usage;
    return {
      prompt_tokens: u.input_tokens || 0,
      completion_tokens: u.output_tokens || 0,
      cache_read_input_tokens: u.cache_read_input_tokens,
      cache_creation_input_tokens: u.cache_creation_input_tokens,
      cached_tokens: u.input_tokens_details?.cached_tokens ?? u.cached_tokens
    };
  }

  // OpenAI format
  if (responseBody.usage?.prompt_tokens !== undefined) {
    return {
      prompt_tokens: responseBody.usage.prompt_tokens || 0,
      completion_tokens: responseBody.usage.completion_tokens || 0,
      cached_tokens: responseBody.usage.prompt_tokens_details?.cached_tokens ?? responseBody.usage.cached_tokens,
      reasoning_tokens: responseBody.usage.completion_tokens_details?.reasoning_tokens
    };
  }

  // Gemini / Antigravity format
  // Antigravity wraps usageMetadata inside response:
  //   { response: { candidates: [...], usageMetadata: {...} } }
  // Without the unwrap, non-stream Antigravity requests land as 0/0 in
  // requestDetails (and disappear from Recent Requests which filters
  // zero-token rows). Streaming path already unwraps this in
  // usageTracking.js; non-stream route uses a different function.
  const usageMeta = responseBody.usageMetadata || responseBody.response?.usageMetadata;
  if (usageMeta && typeof usageMeta === "object") {
    const thoughts = usageMeta.thoughtsTokenCount || 0;
    const candidates = usageMeta.candidatesTokenCount || 0;
    // Derive candidates from total when upstream omits it
    let completion = candidates;
    const total = usageMeta.totalTokenCount || 0;
    const prompt = usageMeta.promptTokenCount || 0;
    if (completion === 0 && total > 0) {
      completion = Math.max(0, total - prompt - thoughts);
    }
    return {
      prompt_tokens: prompt,
      // Fold thoughts into completion so saveUsageStats (which only reads
      // prompt/completion) doesn't drop reasoning-heavy AG responses as 0 out.
      completion_tokens: completion + thoughts,
      cached_tokens: usageMeta.cachedContentTokenCount || 0,
      reasoning_tokens: thoughts
    };
  }

  // Ollama format: prompt_eval_count/eval_count at top level (not nested under usage).
  // prompt_eval_cached_count is a cache-read subset of prompt_eval_count (cache-INCLUSIVE).
  // The typeof guard matches the canonical sibling in utils/usageTracking.js: a
  // stringified count must fall through rather than be recorded as a token count.
  if (responseBody.done === true && typeof responseBody.prompt_eval_count === "number") {
    const prompt = responseBody.prompt_eval_count || 0;
    const completion = responseBody.eval_count || 0;
    const cached = responseBody.prompt_eval_cached_count || 0;
    return {
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: prompt + completion,
      cached_tokens: cached
    };
  }

  return null;
}

export function buildRequestDetail(base, overrides = {}) {
  return {
    provider: base.provider || "unknown",
    model: base.model || "unknown",
    connectionId: base.connectionId || undefined,
    apiKey: base.apiKey || null,
    apiKeyName: base.apiKeyName || null,
    customerId: base.customerId || undefined,
    timestamp: new Date().toISOString(),
    latency: base.latency || { ttft: 0, total: 0 },
    tokens: base.tokens || { prompt_tokens: 0, completion_tokens: 0 },
    request: base.request,
    providerRequest: base.providerRequest || null,
    providerResponse: base.providerResponse || null,
    response: base.response || {},

    status: base.status || "success",
    ...overrides
  };
}

export function estimateOutputTokens(value) {
  const textKeys = new Set(["content", "text", "thinking", "reasoning_content", "arguments", "output_text"]);
  let bytes = 0;
  const visit = (item, key = "") => {
    if (typeof item === "string") {
      if (textKeys.has(key)) bytes += Buffer.byteLength(item, "utf8");
      return;
    }
    if (Array.isArray(item)) { for (const part of item) visit(part, key); return; }
    if (!item || typeof item !== "object") return;
    for (const [childKey, child] of Object.entries(item)) {
      if (childKey !== "usage") visit(child, childKey);
    }
  };
  visit(value);
  return Math.ceil(bytes / 3);
}

export async function saveUsageStats({ provider, model, tokens, connectionId, apiKey, apiKeyInfo, endpoint, latency, fallbackOutputTokens = 0, label = "USAGE" }) {
  const quotaReservationId = apiKeyInfo?.quotaReservationId || null;
  let usage = canonicalizeUsage(tokens);
  if (usage && tokens.estimated) usage.estimated = true;
  let inTokens = usage?.prompt_tokens ?? 0;
  let outTokens = usage?.completion_tokens ?? 0;
  const needsEstimatedUsage = !usage || inTokens === 0 || (outTokens === 0 && fallbackOutputTokens > 0);
  if (quotaReservationId && needsEstimatedUsage) {
    const { getCustomerQuotaReservationUsage, releaseCustomerQuotaReservation } = await import("@/lib/db/repos/customersRepo.js");
    const reservedUsage = await getCustomerQuotaReservationUsage(quotaReservationId);
    if (!reservedUsage?.prompt_tokens) {
      await releaseCustomerQuotaReservation(quotaReservationId);
      return false;
    }
    inTokens ||= reservedUsage.prompt_tokens;
    if (!usage || (inTokens === reservedUsage.prompt_tokens && outTokens === 0)) {
      outTokens = Math.min(reservedUsage.completion_tokens, Math.max(0, fallbackOutputTokens));
    } else if (outTokens === 0 && fallbackOutputTokens > 0) {
      outTokens = Math.min(reservedUsage.completion_tokens, fallbackOutputTokens);
    }
    usage = { ...usage, prompt_tokens: inTokens, completion_tokens: outTokens, total_tokens: inTokens + outTokens, estimated: true };
  }
  if ((!usage || (inTokens === 0 && outTokens === 0)) && !apiKey) return false;

  const time = new Date().toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const accountSuffix = connectionId ? ` | account=${connectionId.slice(0, 8)}...` : "";
  console.log(`${COLORS.green}[${time}] 📊 [${label}] ${provider.toUpperCase()} | in=${inTokens} | out=${outTokens}${accountSuffix}${COLORS.reset}`);

  const saved = await saveRequestUsage({
    provider: provider || "unknown",
    model: model || "unknown",
    tokens: usage || {},
    timestamp: new Date().toISOString(),
    connectionId: connectionId || undefined,
    apiKey: apiKey || undefined,
    customerId: apiKeyInfo?.customerId || null,
    apiKeyId: apiKeyInfo?.id,
    apiKeyName: apiKeyInfo?.name,
    latency,
    perRequest: true,
    endpoint: endpoint || null,
    status: usage?.estimated ? "estimated" : inTokens || outTokens ? "success" : "usage unavailable",
    quotaReservationId,
  }).catch(() => false);
  if (!saved && quotaReservationId) {
    const { releaseCustomerQuotaReservation } = await import("@/lib/db/repos/customersRepo.js");
    await releaseCustomerQuotaReservation(quotaReservationId);
  }
  return saved;
}
