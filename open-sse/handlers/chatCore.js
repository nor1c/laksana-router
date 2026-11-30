import { detectFormat, getTargetFormat } from "../services/provider.js";
import { translateRequest } from "../translator/index.js";
import { FORMATS } from "../translator/formats.js";
import { normalizeClaudePassthrough, anchorClaudeCache } from "../translator/formats/claude.js";
import { COLORS } from "../utils/stream.js";
import { createStreamController } from "../utils/streamHandler.js";
import { createRequestLogger } from "../utils/requestLogger.js";
import { extractThinking, stripThinkingSuffix } from "../translator/concerns/thinkingUnified.js";
import { createErrorResult, parseUpstreamError, formatProviderError } from "../utils/error.js";
import { checkFallbackError } from "../services/accountFallback.js";
import { classifyError, logGatewayError } from "../utils/errorLog.js";
import { upstreamResponseHeaders } from "../utils/upstreamHeaders.js";
import { HTTP_STATUS } from "../config/runtimeConfig.js";
import { handleBypassRequest } from "../utils/bypassHandler.js";
import { trackCustomerRequest, trackPendingRequest, appendRequestLog, saveRequestDetail } from "@/lib/usageDb.js";
import { getExecutor } from "../executors/index.js";
import { buildRequestDetail, extractRequestConfig } from "./chatCore/requestDetail.js";
import { handleForcedSSEToJson } from "./chatCore/sseToJsonHandler.js";
import { handleNonStreamingResponse } from "./chatCore/nonStreamingHandler.js";
import { handleStreamingResponse, buildOnStreamComplete } from "./chatCore/streamingHandler.js";
import { detectClientTool, isNativePassthrough } from "../utils/clientDetector.js";
import { dedupeTools } from "../utils/toolDeduper.js";
import { detectLoop } from "../utils/loopGuard.js";
import { injectSystemPrompt } from "../rtk/systemInject.js";
import { injectTerminationPrompt } from "../rtk/terminationPrompt.js";
import { injectCustomPrompt } from "../rtk/customPrompt.js";
import { getCapabilitiesForModel } from "../providers/capabilities.js";
import { stripUnsupportedModalities } from "../translator/concerns/modality.js";
import { prefetchRemoteImages } from "../translator/concerns/prefetch.js";


export function needsTerminationPrompt(provider, model) {
  return /(?:^|[/_-])kimi(?:[/_-]|$)|(?:^|[/_-])kimi-k2\.(?:6|7)(?:\b|[-_/])/i.test(`${provider}/${model}`);
}

function extractToolNames(tools) {
  if (!Array.isArray(tools)) return [];
  return tools
    .map((tool) => tool?.function?.name || tool?.name)
    .filter((name) => typeof name === "string" && name.trim());
}

/**
 * Loop guard: detect repeated tool_call patterns in the translated conversation
 * history and, when found, append a stop-and-summarize hint to the last
 * user/tool message so the model breaks out of the loop. Stateless — reads
 * translatedBody.messages only. Idempotent: a hint already present is not
 * re-appended. Returns true when a hint was injected.
 */
export function applyLoopGuard(translatedBody, finalFormat, provider, model, log) {
  const loopCheck = detectLoop(translatedBody);
  if (!loopCheck.detected) return false;
  injectTerminationPrompt(translatedBody, finalFormat);
  const msgs = translatedBody?.messages;
  if (Array.isArray(msgs)) {
    let target = null;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m && (m.role === "user" || m.role === "tool")) {
        target = m;
        break;
      }
      // Text-only loop: last message is assistant (no user/tool after it).
      // Append the hint to the last assistant message so the model sees the
      // correction on its own repeated output.
      if (m && m.role === "assistant" && i === msgs.length - 1) {
        target = m;
        break;
      }
    }
    if (target) {
      const hint = `\n\n[ROUTER NOTE: ${loopCheck.hint}]`;
      if (typeof target.content === "string") {
        if (!target.content.includes("[ROUTER NOTE:")) target.content += hint;
      } else if (Array.isArray(target.content)) {
        if (!target.content.some((p) => p.text && p.text.includes("[ROUTER NOTE:")))
          target.content.push({ type: "text", text: hint });
      } else {
        target.content = hint.trimStart();
      }
    }
  }
  log?.warn?.("LOOPGUARD", `${provider}/${model} | loop detected, hint injected`);
  return true;
}

/**
 * Core chat handler - shared between SSE and Worker
 * @param {object} options.body - Request body
 * @param {object} options.modelInfo - { provider, model }
 * @param {object} options.credentials - Provider credentials
 * @param {string} options.sourceFormatOverride - Override detected source format (e.g. "openai-responses")
 */
/**
 * Remove translator-internal continuity fields from the outbound upstream
 * body. The Responses→Chat request translator stashes reasoning
 * `encrypted_content` on assistant messages so a later openai→responses
 * round-trip can restore the store=false continuity blob; that stash must
 * never reach an upstream provider. Chat-native proxies reject the unknown
 * assistant-message field and answer every turn with a literal "400" body
 * (observed with multi-turn Codex sessions via OpenAI-compatible nodes).
 */
export function stripContinuityFields(body) {
  if (!body || !Array.isArray(body.messages)) return body;
  for (const msg of body.messages) {
    if (msg && typeof msg === "object") {
      delete msg.encrypted_content;
      delete msg.reasoning_encrypted_content;
    }
  }
  return body;
}

export async function handleChatCore({ body, modelInfo, credentials, log, onRequestSuccess, onDisconnect, clientRawRequest, connectionId, userAgent, apiKey, apiKeyInfo = null, apiKeyName = null, ccFilterNaming, customPromptEnabled, customPrompt, sourceFormatOverride, providerThinking, clientSignal, loopGuardEnabled = true, systemPrompt = null, clientModelId = null, providerOverrides = null }) {
  const { provider, model, accountCount = 0 } = modelInfo;
  const requestStartTime = Date.now();

  const sourceFormat = sourceFormatOverride || detectFormat(body);

  // Check for bypass patterns (warmup, skip, cc naming)
  const bypassResponse = handleBypassRequest(body, model, userAgent, ccFilterNaming);
  if (bypassResponse) return bypassResponse;

  const targetFormat = getTargetFormat(provider, credentials);

  // Inject provider-level thinking config override (only if client hasn't set)
  // on/off → extended type (body.thinking), none/low/medium/high → effort type (body.reasoning_effort)
  // Gate on model capabilities: skip for non-reasoning models (prevents 400 on GLM-5.1 etc.)
  if (providerThinking?.mode && providerThinking.mode !== "auto") {
    const caps = getCapabilitiesForModel(provider, model);
    if (caps?.reasoning) {
      const mode = providerThinking.mode;
      if (mode === "on" && !body.thinking && !body.reasoning_effort) {
        body = { ...body, thinking: { type: "enabled", budget_tokens: 10000 } };
      } else if (mode === "off" && !body.thinking && !body.reasoning_effort) {
        if (caps.thinkingCanDisable !== false) body = { ...body, thinking: { type: "disabled" } };
      } else if (!body.reasoning_effort) {
        body = { ...body, reasoning_effort: mode };
      }
    }
  }

  const upstreamModel = model;
  const clientRequestedStreaming = body.stream === true;
  let stream = body.stream !== false;

  // DeepSeek-TUI: interactive TUI panel sends stream:true and needs SSE.
  // Non-interactive mode (-p flag) sends without stream and can't parse SSE.
  // Only force non-streaming when client didn't explicitly request it.
  const detectedTool = detectClientTool(clientRawRequest?.headers || {}, body);
  if (detectedTool === "deepseek-tui" && body.stream !== true) stream = false;

  // Check client Accept header preference for non-streaming requests
  // This fixes AI SDK compatibility where clients send Accept: application/json
  const acceptHeader = clientRawRequest?.headers?.accept || "";
  const clientPrefersJson = acceptHeader.includes("application/json");
  const clientPrefersSSE = acceptHeader.includes("text/event-stream");
  if (clientPrefersJson && !clientPrefersSSE && body.stream !== true) {
    stream = false;
  }

  const reqLogger = await createRequestLogger(sourceFormat, targetFormat, model);
  if (clientRawRequest) reqLogger.logClientRawRequest(clientRawRequest.endpoint, clientRawRequest.body, clientRawRequest.headers);
  reqLogger.logRawRequest(body);
  log?.debug?.("FORMAT", `${sourceFormat} → ${targetFormat} | stream=${stream}`);

  // Native passthrough: CLI tool and provider are the same ecosystem
  // Skip all translation/normalization — only model and Bearer are swapped
  const clientTool = detectClientTool(clientRawRequest?.headers || {}, body);
  const passthrough = isNativePassthrough(clientTool, provider);

  // Expose raw client headers to translators/executors for session-id resolution
  if (credentials) credentials.rawHeaders = clientRawRequest?.headers || {};

  // Auto-strip media blocks the model can't read (vision/audio/pdf) before translation.
  if (!passthrough) {
    const caps = getCapabilitiesForModel(provider, model);
    if (stripUnsupportedModalities(body, sourceFormat, caps)) {
      log?.debug?.("MODALITY", `stripped unsupported media for ${provider}/${model}`);
    }
    // Convert remote image URLs to base64 for targets that can't fetch URLs.
    try {
      const n = await prefetchRemoteImages(body, sourceFormat, targetFormat, { signal: undefined });
      if (n > 0) log?.debug?.("MODALITY", `prefetched ${n} remote image(s) for ${targetFormat}`);
    } catch (e) { log?.warn?.("MODALITY", `image prefetch failed: ${e.message}`); }
  }

  let translatedBody;
  let toolNameMap;
  if (passthrough) {
    log?.debug?.("PASSTHROUGH", `${clientTool} → ${provider} | native lossless`);
    translatedBody = { ...body, model: stripThinkingSuffix(upstreamModel) };
    // Normalize newer Cowork/CC beta shapes (adaptive thinking, mid-conversation system) the API rejects
    if (clientTool === "claude") normalizeClaudePassthrough(translatedBody, stripThinkingSuffix(upstreamModel));
  } else {
    translatedBody = translateRequest(sourceFormat, targetFormat, upstreamModel, body, stream, credentials, provider, reqLogger, [], connectionId, clientTool);
    if (!translatedBody) {
      trackPendingRequest(model, provider, connectionId, false, true);
      return createErrorResult(HTTP_STATUS.BAD_REQUEST, `Failed to translate request for ${sourceFormat} → ${targetFormat}`);
    }
    toolNameMap = translatedBody._toolNameMap;
    delete translatedBody._toolNameMap;
    translatedBody.model = stripThinkingSuffix(upstreamModel);
  }

  // NVIDIA NIM-hosted Kimi-k2.6/k2.7: ensure upstream body also has stream:false

  // Tool normalization: MCP-equivalent built-in dedup (Claude clients) + same-name
  // dedup for DeepSeek models (upstream rejects duplicate tool names on all endpoints).
  if (Array.isArray(translatedBody.tools)) {
    const { tools: deduped, stripped } = dedupeTools(translatedBody.tools, { clientTool, model });
    if (stripped.length > 0) {
      translatedBody.tools = deduped;
      log?.debug?.("TOOLDEDUP", `stripped ${stripped.length}: ${stripped.slice(0, 3).join(", ")}${stripped.length > 3 ? "..." : ""}`);
    }
  }

  // Token savers: applied at the final body just before dispatch
  // Covers both passthrough (source shape) and translated (target shape) flows
  const finalFormat = passthrough ? sourceFormat : targetFormat;

  // Request line: one correlated summary (fmt + thinking + counts + account)
  if (log?.line) {
    const reqTag = `${provider}/${model}`.slice(0, 20);
    const clientModel = clientRawRequest?.body?.model || `${provider}/${model}`;
    const msgN = translatedBody.messages?.length || translatedBody.input?.length || translatedBody.contents?.length || body.messages?.length || body.input?.length || 0;
    const toolN = translatedBody.tools?.length || body.tools?.length || 0;
    const fmtStr = passthrough ? `FMT: ${sourceFormat} (passthrough)` : `FMT: ${sourceFormat}→${targetFormat}`;
    const think = log.fmtThink?.(extractThinking(translatedBody));
    const acc = credentials?.connectionName || credentials?.connectionId?.slice(0, 8) || "-";
    const parts = [
      `POST ${clientModel} → ${provider}/${model}`,
      fmtStr,
      stream ? "STREAM" : "JSON",
      `${msgN} MSG`,
    ];
    if (toolN) parts.push(`${toolN} TOOL`);
    if (think) parts.push(`THINK:${think}`);
    parts.push(`ACC:${acc}`);
    log.line(reqTag, "▶", parts.join(" · "));
  }

  if (systemPrompt) {
    injectSystemPrompt(translatedBody, finalFormat, systemPrompt);
    log?.debug?.("SYSPROMPT", `default injected | ${finalFormat}`);
  }

  if (needsTerminationPrompt(provider, model)) {
    injectTerminationPrompt(translatedBody, finalFormat);
    log?.debug?.("TERMINATION", `${provider}/${model} | ${finalFormat}`);
  }

  // Re-apply provider-level thinking override on the translated body.
  // translateRequest may strip non-standard fields (thinking, reasoning_effort)
  // so we re-inject them here to ensure upstream receives the override.
  // Gate on model capabilities: only inject thinking params for models that
  // actually support reasoning (prevents 400 on non-reasoning models like GLM-5.1).
  if (providerThinking?.mode && providerThinking.mode !== "auto") {
    const caps = getCapabilitiesForModel(provider, model);
    if (caps?.reasoning) {
      const mode = providerThinking.mode;
      if (mode === "off") {
        translatedBody.reasoning_effort = "none";
        if (caps.thinkingCanDisable !== false) translatedBody.thinking = { type: "disabled" };
        log?.debug?.("THINKING", `${provider}/${model} | disabled`);
      } else if (mode === "on") {
        translatedBody.thinking = { type: "enabled", budget_tokens: 10000 };
        log?.debug?.("THINKING", `${provider}/${model} | enabled (10k budget)`);
      } else {
        translatedBody.reasoning_effort = mode;
        log?.debug?.("THINKING", `${provider}/${model} | effort=${mode}`);
      }
    }
  }

  // Custom prompt: user-authored instruction, independent of the savers above
  if (customPromptEnabled && injectCustomPrompt(translatedBody, finalFormat, customPrompt)) {
    log?.debug?.("CUSTOMPROMPT", `${customPrompt.trim().length}c | ${finalFormat}`);
  }

  if (passthrough && (clientTool === "claude" || targetFormat === FORMATS.CLAUDE)) anchorClaudeCache(translatedBody);
  const executor = getExecutor(provider);
  trackPendingRequest(model, provider, connectionId, true);
  const finishCustomerRequest = apiKeyInfo?.customerId
    ? trackCustomerRequest(apiKeyInfo.customerId, model, provider, connectionId)
    : () => {};
  const trackDone = (error = false) => {
    finishCustomerRequest(error);
    trackPendingRequest(model, provider, connectionId, false, error);
  };
  appendRequestLog({ model, provider, connectionId, status: "PENDING" }).catch(() => { });

  const msgCount = translatedBody.messages?.length || translatedBody.input?.length || translatedBody.contents?.length || translatedBody.request?.contents?.length || 0;
  log?.debug?.("REQUEST", `${provider.toUpperCase()} | ${model} | ${msgCount} msgs`);

  const streamController = createStreamController({
    onDisconnect: (reason) => {
      trackDone();
      if (onDisconnect) onDisconnect(reason);
    },
    onError: () => {
      finishCustomerRequest(true);
      trackPendingRequest(model, provider, connectionId, false);
    },
    log, provider, model
  });

  // Link the client's disconnect signal to the streamController so in-flight
  // upstream fetches are aborted when the client goes away. Without this, the
  // upstream fetch (which uses streamController.signal) keeps running even after
  // the client disconnects, wasting upstream calls and circuit-breaker probes.
  if (clientSignal) {
    if (clientSignal.aborted) {
      streamController.abort();
    } else {
      clientSignal.addEventListener("abort", () => streamController.abort(), { once: true });
    }
  }

  // Execute request
  let providerResponse, providerUrl, providerHeaders, finalBody;
  // Most executors return their registry format. Cursor AgentService is an
  // exception: it is decoded by the executor into OpenAI-compatible output.
  let providerResponseFormat = targetFormat;
  try {
    const result = await executor.execute({ model, body: translatedBody, stream, credentials, signal: streamController.signal, log, accountCount, providerOverrides });
    providerResponse = result.response;
    providerUrl = result.url;
    providerHeaders = result.headers;
    finalBody = result.transformedBody;
    providerResponseFormat = result.responseFormat || targetFormat;
    reqLogger.logTargetRequest(providerUrl, providerHeaders, finalBody);
  } catch (error) {
    trackDone(true);
    appendRequestLog({ model, provider, connectionId, status: `FAILED ${error.name === "AbortError" ? 499 : HTTP_STATUS.BAD_GATEWAY}` }).catch(() => { });
    saveRequestDetail(buildRequestDetail({
      provider, model, connectionId, apiKey, apiKeyName, customerId: apiKeyInfo?.customerId,
      latency: { ttft: 0, total: Date.now() - requestStartTime },
      tokens: { prompt_tokens: 0, completion_tokens: 0 },
      request: extractRequestConfig(body, stream),
      providerRequest: translatedBody || null,
      response: { error: error.message || String(error), status: error.name === "AbortError" ? 499 : 502, thinking: null },
      status: "error"
    })).catch(() => { });

    if (error.name === "AbortError") {
      streamController.handleError(error);
      return createErrorResult(499, "Request aborted");
    }
    const errMsg = formatProviderError(error, provider, model, HTTP_STATUS.BAD_GATEWAY);
    console.log(`${COLORS.red}[ERROR] ${errMsg}${COLORS.reset}`);
    return createErrorResult(HTTP_STATUS.BAD_GATEWAY, errMsg, error?.resetsAtMs || undefined);
  }

  // Provider returned error
  if (!providerResponse.ok) {
    trackDone(true);
    const { statusCode, message, resetsAtMs } = await parseUpstreamError(providerResponse, executor);
    appendRequestLog({ model, provider, connectionId, status: `FAILED ${statusCode}` }).catch(() => { });
    saveRequestDetail(buildRequestDetail({
      provider, model, connectionId, apiKey, apiKeyName, customerId: apiKeyInfo?.customerId,
      latency: { ttft: 0, total: Date.now() - requestStartTime },
      tokens: { prompt_tokens: 0, completion_tokens: 0 },
      request: extractRequestConfig(body, stream),
      providerRequest: finalBody || translatedBody || null,
      response: { error: message, status: statusCode, thinking: null },
      status: "error"
    })).catch(() => { });

    const errMsg = formatProviderError(new Error(message), provider, model, statusCode);
    console.log(`${COLORS.red}[ERROR] ${errMsg}${COLORS.reset}`);
    reqLogger.logError(new Error(message), finalBody || translatedBody);
    const { isContentFilter } = checkFallbackError(statusCode, message);
    logGatewayError({
      class: classifyError({ status: statusCode, message, isPolicyError: isContentFilter }),
      provider,
      model,
      message,
      status: statusCode,
      connectionId,
    });
    return createErrorResult(statusCode, errMsg, resetsAtMs, isContentFilter, upstreamResponseHeaders(providerResponse.headers));
  }

  const sharedCtx = { provider, model, body, stream, translatedBody, finalBody, requestStartTime, connectionId, apiKey, apiKeyInfo, apiKeyName, clientRawRequest, onRequestSuccess, clientModelId };
  const appendLog = (extra) => appendRequestLog({ model, provider, connectionId, ...extra }).catch(() => { });

  // Provider forced streaming but client wants JSON. The Responses wire always
  // streams upstream (openaiToOpenAIResponsesRequest pins stream:true), so a
  // non-stream OpenAI/native client behind a Responses upstream must also take
  // this path — handleForcedSSEToJson returns null when the body is not SSE.
  if (!clientRequestedStreaming && providerResponseFormat === FORMATS.OPENAI_RESPONSES) {
    const result = await handleForcedSSEToJson({ ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat, clientRawRequest, toolNameMap, trackDone, appendLog });
    if (result) { streamController.handleComplete(); return result; }
  }

  // True non-streaming response
  if (!stream) {
    const result = await handleNonStreamingResponse({ ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat || targetFormat, reqLogger, toolNameMap, trackDone, appendLog });

    streamController.handleComplete();
    return result;
  }

  // Streaming response
  const { onStreamComplete, streamDetailId } = buildOnStreamComplete({ ...sharedCtx });
  const result = await handleStreamingResponse({
    ...sharedCtx, providerResponse, sourceFormat, targetFormat: providerResponseFormat || targetFormat,
    userAgent, reqLogger, toolNameMap, streamController, streamDetailId, credentials,
    onStreamComplete: (...args) => {
      finishCustomerRequest();
      onStreamComplete(...args);
    },
  });
  if (!result.success) finishCustomerRequest(true);
  return result;
}

export function isTokenExpiringSoon(expiresAt, bufferMs = 5 * 60 * 1000) {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() - Date.now() < bufferMs;
}
