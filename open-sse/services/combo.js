/**
 * Shared combo (model combo) handling with fallback support
 */

import { checkFallbackError, formatRetryAfter } from "./accountFallback.js";
import { unavailableResponse } from "../utils/error.js";
import { DEFAULT_COMBO_TARGET_TIMEOUT_MS } from "../config/runtimeConfig.js";
import { getCapabilitiesForModel } from "../providers/capabilities.js";
import { parseModel } from "./model.js";
import { peekStreamForContent, reconstructStream, isNoRetryFinish } from "./emptyFailover.js";

// Peek a 2xx combo response for real content. Returns null for non-SSE responses (leave
// them untouched). For SSE, returns { outcome: "content"|"empty", finishReason, response }
// where `response` is a faithful replay of the original stream (head buffer + live reader).
async function peekComboResponse(result, log) {
  const ct = (result.headers.get("content-type") || "").toLowerCase();
  if (!result.body || !ct.includes("text/event-stream")) return null;
  const peeked = await peekStreamForContent(result.body);
  const response = new Response(reconstructStream(peeked.head, peeked.reader, peeked.pendingRead), {
    status: result.status,
    statusText: result.statusText,
    headers: result.headers,
  });
  return { outcome: peeked.outcome, finishReason: peeked.finishReason, timedOut: peeked.timedOut, response };
}


// Strip "combo/" prefix from model string (e.g. "combo/coding-stack" → "coding-stack")
export function stripComboPrefix(modelStr) {
  if (typeof modelStr !== "string") return modelStr;
  return modelStr.startsWith("combo/") ? modelStr.slice(6) : modelStr;
}

// Hard capabilities = input modalities; missing one drops request data (e.g. image
// stripped). Must be prioritized. Soft (e.g. search) only degrades a feature.
const HARD_CAPS = new Set(["vision", "pdf", "audioInput", "videoInput"]);

export function reorderByCapabilities(models, required) {
  if (!required || required.size === 0 || !Array.isArray(models) || models.length <= 1) return models;
  const hard = [...required].filter((c) => HARD_CAPS.has(c));
  const soft = [...required].filter((c) => !HARD_CAPS.has(c));

  const tierOf = (m) => {
    const slash = typeof m === "string" ? m.indexOf("/") : -1;
    const provider = slash > 0 ? m.slice(0, slash) : "";
    const model = slash > 0 ? m.slice(slash + 1) : m;
    const caps = getCapabilitiesForModel(provider, model);
    if (!hard.every((c) => caps[c] === true)) return 2;
    return soft.every((c) => caps[c] === true) ? 0 : 1;
  };

  // Stable sort by tier (Array.prototype.sort is stable in modern engines).
  const tiered = models.map((m, i) => ({ m, i, t: tierOf(m) }));
  // If no model matches any hard capability, return original reference (no reorder needed).
  if (tiered.every((x) => x.t === 2)) return models;
  return tiered
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.m);
}

// Aggregate the capabilities of a combo's targets. Features a request may need
// are unioned (any target can serve them), `tools` is intersected (every target
// in the chain must accept them), reasoning fields follow the primary target,
// and the limits are the safe extremes: smallest window, largest output.
// Members that name another combo resolve through comboLookup (name → models).
// Seats are written with UI aliases (e.g. `ocg/...`); resolveCaps maps those to
// the real provider id so per-provider capability overrides still apply.
export function aggregateComboCapabilities(comboModels, comboLookup = null, resolveCaps = null, _depth = 0) {
  const members = Array.isArray(comboModels) ? comboModels.filter((id) => typeof id === "string") : [];
  if (members.length === 0 || _depth > 6) return null;

  const allCaps = members.map((fullId) => {
    const name = stripComboPrefix(fullId);
    if (comboLookup?.[name]) {
      return aggregateComboCapabilities(comboLookup[name], comboLookup, resolveCaps, _depth + 1)
        ?? resolveCaps?.(name)
        ?? getCapabilitiesForModel(null, name);
    }
    const slash = fullId.indexOf("/");
    const local = getCapabilitiesForModel(slash > 0 ? fullId.slice(0, slash) : null, fullId.slice(slash + 1));
    const override = resolveCaps?.(fullId);
    return override ? { ...local, ...override } : local;
  });

  const primary = allCaps[0];
  const any = (key) => allCaps.some((c) => c[key] === true);
  return {
    vision: any("vision"),
    pdf: any("pdf"),
    audioInput: any("audioInput"),
    videoInput: any("videoInput"),
    imageOutput: any("imageOutput"),
    audioOutput: any("audioOutput"),
    search: any("search"),
    tools: allCaps.every((c) => c.tools === true),
    reasoning: primary.reasoning,
    thinkingFormat: primary.thinkingFormat,
    thinkingCanDisable: primary.thinkingCanDisable,
    thinkingRange: primary.thinkingRange,
    contextWindow: Math.min(...allCaps.map((c) => c.contextWindow)),
    maxOutput: Math.max(...allCaps.map((c) => c.maxOutput)),
  };
}

/**
 * Track rotation state per combo (for round-robin strategy)
 * @type {Map<string, { index: number, consecutiveUseCount: number }>}
 */

// Trailing run of items after the last assistant/model turn = the current user
// turn. It may span several messages (e.g. text + image split across blocks),
// so we return all of them. History media (older turns) must not pin the combo
// to a vision model — those get stripped + placeholdered downstream instead.
function trailingUserItems(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return [];
  const isAssistant = (r) => r === "assistant" || r === "model";
  let i = arr.length - 1;
  while (i >= 0 && !isAssistant(arr[i]?.role)) i--;
  return arr.slice(i + 1);
}

// Detect which capabilities a request needs. Modalities (vision/pdf) are scanned
// only on the current user turn; "search" is request-wide (lives in tools).
// Returns a Set of: "vision" | "pdf" | "search".
export function detectRequiredCapabilities(body) {
  const required = new Set();
  if (!body || typeof body !== "object") return required;

  const scanBlock = (b) => {
    if (!b || typeof b !== "object") return;
    const t = b.type;
    if (t === "image_url" || t === "image" || t === "input_image") required.add("vision");
    if (t === "file" || t === "document" || t === "input_file") required.add("pdf");
    // gemini parts: inlineData/fileData carry a mime
    const mime = b.inlineData?.mimeType || b.fileData?.mimeType;
    if (typeof mime === "string" && mime.startsWith("image/")) required.add("vision");
    if (mime === "application/pdf") required.add("pdf");
  };

  const scanContent = (content) => {
    if (Array.isArray(content)) for (const b of content) scanBlock(b);
  };
  const scanMessage = (m) => {
    if (!m || typeof m !== "object") return;
    if (Array.isArray(m.images) && m.images.length) required.add("vision");
    const attachments = m.experimental_attachments || m.attachments;
    if (Array.isArray(attachments)) for (const a of attachments) {
      const mime = a?.contentType || a?.mediaType || (typeof a?.url === "string" ? a.url.match(/^data:([^;,]+)/)?.[1] : null);
      if (mime?.startsWith("image/")) required.add("vision");
      else if (mime?.startsWith("audio/")) required.add("audioInput");
      else if (mime === "application/pdf") required.add("pdf");
      else if (a?.url || a?.data) required.add("vision");
    }
    if (m.image_url || m.image) required.add("vision");
    if (m.audio_url || m.audio) required.add("audioInput");
    scanContent(m.content);
    if (typeof m.content === "string") {
      if (m.content.includes("data:image/")) required.add("vision");
      if (m.content.includes("data:audio/")) required.add("audioInput");
      if (m.content.includes("data:application/pdf")) required.add("pdf");
    }
  };

  // Modalities: current user turn only (trailing user run across each known shape).
  for (const m of trailingUserItems(body.messages)) scanMessage(m);              // openai / claude / Hermes
  for (const it of trailingUserItems(body.input)) scanContent(it.content);       // responses
  const contents = body.contents || body.request?.contents;                      // gemini / antigravity
  for (const c of trailingUserItems(contents)) scanContent(c.parts);

  // search: detect web_search tool in tools array
  if (Array.isArray(body.tools)) {
    for (const tool of body.tools) {
      if (tool?.type === "web_search") { required.add("search"); break; }
    }
  }

  return required;
}

/** Detect successful JSON responses that contain no usable assistant output. */
export function isZeroContentResponse(data) {
  if (!data || typeof data !== "object") return false;

  if (Array.isArray(data.choices)) {
    const choice = data.choices[0];
    if (!choice) return true;
    const message = choice.message || choice.delta || {};
    const hasContent = typeof message.content === "string"
      ? message.content.trim().length > 0
      : Array.isArray(message.content) && message.content.length > 0;
    const hasTools = (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) || Boolean(message.function_call);
    const hasReasoning = typeof message.reasoning_content === "string" && message.reasoning_content.trim().length > 0;
    return !hasContent && !hasTools && !hasReasoning
      && !["stop", "length", "tool_calls", "function_call"].includes(choice.finish_reason);
  }

  if (Array.isArray(data.content)) {
    const hasContent = data.content.some((block) =>
      (block?.type === "text" && typeof block.text === "string" && block.text.trim())
      || block?.type === "tool_use");
    return !hasContent && (!data.stop_reason || data.stop_reason === "in_progress" || data.stop_reason === "incomplete");
  }

  return false;
}

export function getComboModelsFromData(modelStr, combosData) {
  // Don't check if it's in provider/model format
  if (modelStr.includes("/")) return null;
  
  // Handle both array and object formats
  const combos = Array.isArray(combosData) ? combosData : (combosData?.combos || []);
  
  const combo = combos.find(c => c.name === modelStr);
  if (combo && combo.models && combo.models.length > 0) {
    return combo.models;
  }
  return null;
}

/**
 * Combine multiple AbortSignals into one. The returned signal aborts as soon as
 * any source aborts. Sources that are not AbortSignal instances are ignored.
 */
function combineSignals(...signals) {
  const sources = signals.filter((s) => s && typeof s.addEventListener === "function");
  if (sources.length === 0) return null;
  if (sources.length === 1) return sources[0];

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  let aborted = false;

  for (const sig of sources) {
    if (sig.aborted) {
      aborted = true;
      break;
    }
    sig.addEventListener("abort", onAbort, { once: true });
  }

  if (aborted) {
    controller.abort();
  }

  return controller.signal;
}

/**
 * Handle combo chat with fallback
 * @param {Object} options
 * @param {Object} options.body - Request body
 * @param {string[]} options.models - Array of model strings to try
 * @param {Function} options.handleSingleModel - Function to handle single model: (body, modelStr, { signal }) => Promise<Response>
 * @param {Object} options.log - Logger object
 * @param {string} [options.comboName] - Name of the combo (for round-robin tracking)
 * @param {AbortSignal} [options.signal] - Optional external signal (e.g. client disconnect) that aborts every target
 * @param {number} [options.timeoutMs=DEFAULT_COMBO_TARGET_TIMEOUT_MS] - Max time to wait for a target to return response headers
 * @param {number} [options.queueDepth] - Optional per-combo account-semaphore queue depth (0 = fail immediately on saturation)
 * @returns {Promise<Response>}
 */
export async function handleComboChat({ body, models, handleSingleModel, log, comboName, autoSwitch = true, signal = null, timeoutMs = DEFAULT_COMBO_TARGET_TIMEOUT_MS, queueDepth = null }) {
  let orderedModels = models;

  // Auto-switch: float models that satisfy the request's required capabilities to the front.
  if (autoSwitch) {
    const required = detectRequiredCapabilities(body);
    if (required.size > 0) {
      const reordered = reorderByCapabilities(orderedModels, required);
      if (reordered[0] !== orderedModels[0]) {
        log.info("COMBO", `auto-switch for [${[...required].join(",")}] → ${reordered[0]}`);
      }
      orderedModels = reordered;
    }
  }
  
  let lastError = null;
  let earliestRetryAfter = null;
  let lastStatus = null;
  let requestScopedResult = null;

  for (let i = 0; i < orderedModels.length; i++) {
    const modelStr = orderedModels[i];

    // Honor external abort before trying the next target.
    if (signal?.aborted) {
      log.info("COMBO", "External signal aborted — stopping combo fallback");
      return new Response(
        JSON.stringify({ error: { message: "Client disconnected" } }),
        { status: 499, headers: { "Content-Type": "application/json" } }
      );
    }

    log.info("COMBO", `Trying model ${i + 1}/${orderedModels.length}: ${modelStr}`);

    try {
      let result;
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        result = await handleSingleModel(body, modelStr);
      } else {
        const timeoutController = new AbortController();
        let timeoutId;
        let timedOut = false;

        const targetSignal = combineSignals(signal, timeoutController.signal);
        const targetOptions = {};
        if (targetSignal) targetOptions.signal = targetSignal;
        if (queueDepth != null) targetOptions.maxQueueSize = queueDepth;

        const timeoutPromise = new Promise((resolve) => {
          timeoutId = setTimeout(() => {
            timedOut = true;
            log.warn("COMBO", `Model ${modelStr} exceeded ${timeoutMs}ms timeout — falling back`);
            timeoutController.abort(new Error("combo-per-model-timeout"));
            resolve(
              new Response(
                JSON.stringify({ error: { message: `Model ${modelStr} timed out` } }),
                { status: 524, headers: { "Content-Type": "application/json" } }
              )
            );
          }, timeoutMs);
        });

        try {
          result = await Promise.race([
            Promise.resolve(handleSingleModel(body, modelStr, Object.keys(targetOptions).length > 0 ? targetOptions : undefined)).catch((err) => {
              if (timedOut) {
                // The inner call rejected because we aborted it. The synthetic 524
                // from timeoutPromise already won the race; return an empty response
                // so the loser branch resolves cleanly without leaking err.message.
                return new Response(null, { status: 599 });
              }
              throw err;
            }),
            timeoutPromise,
          ]);
        } finally {
          clearTimeout(timeoutId);
        }
      }

      // Success (2xx). A 2xx is necessary but NOT sufficient: Gemini aborts (e.g.
      // MALFORMED_FUNCTION_CALL) still return 200 and stream empty content, which would
      // otherwise be delivered as a successful empty answer with no failover.
      // Peek the stream for real content before committing to this candidate.
      if (result.ok) {
        let peeked = null;
        try {
          peeked = await peekComboResponse(result, log);
        } catch (peekErr) {
          // peekStreamForContent is written not to throw; if reconstruction/Response
          // construction ever does, result.body is already locked by getReader() and can no
          // longer be streamed. Returning `result` would hand the client a locked, unreadable
          // body. Degrade to a clean, valid (empty) SSE stream instead.
          log.warn("COMBO", `empty-peek error on ${modelStr}, returning empty SSE: ${peekErr?.message || peekErr}`);
          return new Response("data: [DONE]\n\n", {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        }

        if (!peeked) {
          // Non-streaming (or non-SSE) response — not this peek's job. The zero-content
          // JSON check still applies on a non-final seat.
          const isLastModel = i === orderedModels.length - 1;
          if (!isLastModel) {
            const contentType = result.headers?.get?.("content-type") || "";
            if (contentType.includes("application/json")) {
              try {
                const peekBody = await result.clone().json();
                if (isZeroContentResponse(peekBody)) {
                  log.warn("COMBO", `Model ${modelStr} returned HTTP 200 with zero usable content, falling back to next model`);
                  lastError = "Zero usable content";
                  lastStatus = 200;
                  continue;
                }
              } catch {
                // Ignore JSON parse errors
              }
            }
          }

          log.info("COMBO", `Model ${modelStr} succeeded`);
          return result;
        }

        if (peeked.outcome === "content") {
          log.info("COMBO", `Model ${modelStr} succeeded${peeked.timedOut ? " (peek deadline; committed)" : ""}`);
          return peeked.response;
        }

        // Empty generation. Fall through to the next candidate unless this is a legitimately
        // empty class (content filter) or the last candidate — in which case return the
        // (empty) response as-is, preserving prior behaviour rather than manufacturing a 5xx.
        const reasonLabel = peeked.finishReason || "no-content";
        const isLast = i === orderedModels.length - 1;
        if (isNoRetryFinish(peeked.finishReason) || isLast) {
          log.warn("COMBO", `Model ${modelStr} returned empty (${reasonLabel}) — ${isNoRetryFinish(peeked.finishReason) ? "no-retry class" : "last candidate"}, returning as-is`);
          return peeked.response;
        }

        log.warn("COMBO", `Model ${modelStr} returned empty (${reasonLabel}) — falling through to next candidate`);
        // Drain/close the discarded stream in the background so its usage logging still runs.
        peeked.response.body?.cancel?.().catch(() => {});
        lastError = `empty generation (${reasonLabel})`;
        if (!lastStatus) lastStatus = 502;
        continue;
      }

      // Extract error info from response
      let errorText = result.statusText || "";
      let retryAfter = null;
      try {
        const errorBody = await result.clone().json();
        errorText = errorBody?.error?.message || errorBody?.error || errorBody?.message || errorText;
        retryAfter = errorBody?.retryAfter || null;
      } catch {
        // Ignore JSON parse errors
      }

      // Track earliest retryAfter across all combo models
      if (retryAfter && (!earliestRetryAfter || new Date(retryAfter) < new Date(earliestRetryAfter))) {
        earliestRetryAfter = retryAfter;
      }

      // Normalize error text to string (Worker-safe)
      if (typeof errorText !== "string") {
        try { errorText = JSON.stringify(errorText); } catch { errorText = String(errorText); }
      }

      // Check if should fallback to next model
      const { provider } = parseModel(modelStr);
      const { shouldFallback, cooldownMs, requestScoped } = checkFallbackError(result.status, errorText, 0, provider);

      if (!shouldFallback && !requestScoped) {
        log.warn("COMBO", `Model ${modelStr} failed (no fallback)`, { status: result.status });
        return result;
      }

      // A request-scoped 4xx (validation failure, unsupported parameter, context
      // overflow) says this member cannot serve THIS request — not that the
      // credential is unhealthy. Members run on different providers with
      // different validation, so the next member may well serve it. Advance
      // without a cooldown, and without waiting: there is nothing to recover.
      // checkFallbackError() reports no account fallback here on purpose (a
      // request-scoped fault must not evict a healthy account from rotation).
      if (requestScoped) {
        log.warn("COMBO", `Model ${modelStr} rejected the request (${result.status}), trying next`, { status: result.status });
        lastError = errorText || String(result.status);
        if (!lastStatus) lastStatus = result.status;
        if (!requestScopedResult) requestScopedResult = result;
        continue;
      }

      // For transient errors (503/502/504), wait for cooldown before falling through
      // so a briefly-overloaded provider gets a chance to recover rather than being
      // skipped immediately (fixes: combo falls through on transient 503)
      if (cooldownMs && cooldownMs > 0 && cooldownMs <= 5000 &&
          (result.status === 503 || result.status === 502 || result.status === 504)) {
        log.info("COMBO", `Model ${modelStr} transient ${result.status}, waiting ${cooldownMs}ms before next`);
        await new Promise(r => setTimeout(r, cooldownMs));
      }

      // Fallback to next model
      lastError = errorText || String(result.status);
      if (!lastStatus) lastStatus = result.status;
      log.warn("COMBO", `Model ${modelStr} failed, trying next`, { status: result.status });
    } catch (error) {
      // Catch unexpected exceptions to ensure fallback continues
      lastError = error.message || String(error);
      if (!lastStatus) lastStatus = 500;
      log.warn("COMBO", `Model ${modelStr} threw error, trying next`, { error: lastError });
    }
  }

  // At least one member rejected the request itself. Hand back that member's own
  // response — status and body — rather than the synthesized envelope below: the
  // synthesized one reaches the client as a 200 carrying an error object, which
  // reads as an empty success, and it buries the member that named the real cause.
  // This is also what the caller saw before combos advanced on these errors.
  if (requestScopedResult) {
    log.warn("COMBO", `No model served the request; returning the first request-scoped failure (${requestScopedResult.status})`);
    return requestScopedResult;
  }

  // All models failed
  // Use 503 (Service Unavailable) rather than 406 (Not Acceptable) — 406 implies
  // the request itself is invalid, but here the providers are simply unavailable
  // or have no active credentials. 503 is more accurate and retryable by clients.
  const allDisabled = lastError && lastError.toLowerCase().includes("no credentials");
  const status = allDisabled ? 503 : (lastStatus || 503);
  const msg = lastError || "All combo models unavailable";

  if (earliestRetryAfter) {
    const retryHuman = formatRetryAfter(earliestRetryAfter);
    log.warn("COMBO", `All models failed | ${msg} (${retryHuman})`);
    return unavailableResponse(status, msg, earliestRetryAfter, retryHuman);
  }

  log.warn("COMBO", `All models failed | ${msg}`);
  return new Response(
    JSON.stringify({ error: { message: msg } }),
    { status, headers: { "Content-Type": "application/json" } }
  );
}
