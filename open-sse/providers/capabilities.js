// Model capabilities — what each model can read/do beyond plain text.
//
// Fallback order (first match wins), result merged over DEFAULT_CAPABILITIES:
//   1. PROVIDER_CAPABILITIES[provider][model]  — provider-specific override
//   2. MODEL_CAPABILITIES[model]               — canonical exact id (handles exceptions)
//   3. PATTERN_CAPABILITIES                     — glob match, ordered specific -> generic
//   4. DEFAULT_CAPABILITIES                     — safe floor (always returned)
//

// Two extra layers then refine the result:
//   • the synced catalog — modalities keyed by model, limits keyed by provider
//     + model, refreshed from models.dev in the background. It reads a file, so
//     the server installs it via setCatalogSource(); this module stays free of
//     node:fs because the dashboard bundles it into the browser too.
//   • visionPatterns.js — name-based vision detection, last resort so a model
//     nobody has catalogued yet still accepts images.
// Modalities only ever turn a capability ON. Limits from the catalog overlay
// the canonical exact entry (step 2) so a gateway-specific models.dev delta
// (Copilot's 32k Claude output, etc.) actually publishes. Step 1 still
// short-circuits: a hand-written PROVIDER_CAPABILITIES truncation is the
// gateway's own number and must not be overwritten.
//
// ── HOW TO ADD / UPDATE A MODEL ──────────────────────────────────────
// Authoritative data source: https://models.dev/api.json (145 providers, 4000+
// models, MIT). Each model exposes the exact fields we map below:
//   modalities.input  ["text","image","pdf","audio","video"] -> vision / pdf / audioInput / videoInput
//   modalities.output ["text","image","audio"]               -> imageOutput / audioOutput
//   reasoning   -> reasoning      tool_call    -> tools
//   limit.context -> contextWindow   limit.output -> maxOutput
// Look up the model id, then:
//   • If a PATTERN below already covers it correctly -> nothing to do.
//   • If it is an exception (pattern would mis-match) -> add an exact entry to
//     MODEL_CAPABILITIES (only the fields that differ from DEFAULT).
//   • If a whole new family -> add an ordered PATTERN (specific before generic).
// NOTE: models.dev has NO "search" flag (web search is a runtime tool, not a
// model spec); set `search` from vendor docs (Claude 4.x+, GPT-5.x/4o, Gemini
// 2.0+, Grok, Perplexity). Verify with: curl -s https://models.dev/api.json

import { matchPattern } from "./pricing.js";
import { looksLikeVisionModel } from "./visionPatterns.js";

/**
 * Safe floor — every resolved result is merged over this so consumers
 * never need null-checks. Most modern LLMs meet these limits.
 */
export const DEFAULT_CAPABILITIES = {
  // input modalities
  vision: false, // read images
  pdf: false, // read PDF / documents
  audioInput: false, // read audio
  videoInput: false, // read video
  // output modalities
  imageOutput: false, // generate images
  audioOutput: false, // generate audio
  // features
  search: false, // built-in web search tool / grounding
  tools: true, // function / tool calling
  reasoning: false, // thinking / reasoning
  // thinking wire format (only meaningful when reasoning:true). null → derive from transport.format.
  // enum: openai|claude-adaptive|claude-budget|gemini-level|gemini-budget|zai|qwen|deepseek|kimi|minimax|hunyuan|step|commandcode|nous
  thinkingFormat: null,
  thinkingCanDisable: true, // false → model cannot turn thinking off (clamp to min instead of disable)
  thinkingRange: null, // { min, max } for budget formats; null = no clamp
  thinkingEffortSupported: false, // zai format only: model accepts a reasoning_effort level (GLM-5.2+; older GLM ignores it)
  // limits (tokens)
  contextWindow: 200000,
  maxOutput: 64000,
};

// User-added model metadata can carry dashboard service kinds instead of the
// runtime capability names used here. Map those typed model kinds into input /
// output capabilities so custom vision models are not treated as text-only.
const SERVICE_KIND_CAPABILITIES = {
  imageToText: { vision: true },
  image: { imageOutput: true },
  stt: { audioInput: true },
  tts: { audioOutput: true },
  embedding: { tools: false },
};

export function capabilitiesFromServiceKind(kind) {
  return SERVICE_KIND_CAPABILITIES[kind] || null;
}

/**
 * Canonical exact-id overrides — used for exceptions that patterns would
 * otherwise mis-match. Only declare deltas vs DEFAULT.
 */
export const MODEL_CAPABILITIES = {
  "sensenova-6.8-flash-lite": {
    vision: true,
    reasoning: true,
    thinkingFormat: "openai",
    contextWindow: 1000000,
    maxOutput: 131072,
  },
  // Claude Fable 5.1, Opus 5.5/5, 4.6/4.7/4.8 and Kiro Sonnet 5 have 1M context + adaptive thinking (override generic claude pattern)
  // Claude Opus 5.5 — experimental preview on Kiro (rateMultiplier: 2.0, 1M context) (#4410)
  "claude-opus-5.5": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-5.5-thinking": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-5.5-agentic": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-5.5-thinking-agentic": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-5": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-5-thinking": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-5-agentic": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-5-thinking-agentic": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-4.6": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-4.7": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-4-7": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-4-6": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-4-6-thinking": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-sonnet-4-6-thinking": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-4.8": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-4-8": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-4.8-thinking": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-opus-4-8-thinking": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-sonnet-4.6": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-sonnet-4-6": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-sonnet-5": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-sonnet-5-thinking": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-sonnet-5-agentic": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-sonnet-5-thinking-agentic": {
    vision: true,
    reasoning: true,
    search: true,
    thinkingFormat: "claude-adaptive",
    contextWindow: 1000000,
    maxOutput: 128000,
  },
  "claude-fable-5-1": { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", thinkingCanDisable: false, contextWindow: 1000000, maxOutput: 128000 },
  // Claude Opus 5.5 / Sonnet 5.5 dotted ids: Kiro preview (rateMultiplier: 2.0, 1M context) (#4410),
  // GitHub Copilot and Token Harbor. Same models as the dashed rows below, so the same 400s
  // apply: Opus 5.5 rejects thinking.type "disabled", Sonnet 5.5 takes "between_tools" in its
  // place, and both reject forced tool_choice (any/tool).
  "claude-opus-5.5":                   { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingCanDisable: false, forcedToolChoice: false },
  "claude-opus-5.5-thinking":          { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingCanDisable: false, forcedToolChoice: false },
  "claude-opus-5.5-agentic":           { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingCanDisable: false, forcedToolChoice: false },
  "claude-opus-5.5-thinking-agentic":  { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingCanDisable: false, forcedToolChoice: false },
  "claude-sonnet-5.5":                 { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingOffType: "between_tools", forcedToolChoice: false },
  // Opus 5.5 rejects thinking.type "disabled" and forced tool_choice (any/tool) with 400.
  "claude-opus-5-5":                   { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingCanDisable: false, forcedToolChoice: false },
  "claude-opus-5-5-thinking":          { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingCanDisable: false, forcedToolChoice: false },
  "claude-opus-5-5-high":              { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingCanDisable: false, forcedToolChoice: false },
  "claude-opus-5-5-medium":            { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingCanDisable: false, forcedToolChoice: false },
  "claude-opus-5-5-low":               { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingCanDisable: false, forcedToolChoice: false },
  "claude-opus-5":     { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-5-thinking": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-5-agentic": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-5-thinking-agentic": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-4.6":   { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-4.7":   { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-4-7":   { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-4.8":   { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-4-6":   { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-4-8":   { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-4.8-thinking": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-opus-4-8-thinking": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-sonnet-4.6": { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-sonnet-4-6": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  // Sonnet 5.5 rejects thinking.type "disabled" (use "between_tools") and forced tool_choice (any/tool).
  "claude-sonnet-5-5": { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingOffType: "between_tools", forcedToolChoice: false },
  "claude-sonnet-5-5-thinking": { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingOffType: "between_tools", forcedToolChoice: false },
  "claude-sonnet-5-5-high": { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingOffType: "between_tools", forcedToolChoice: false },
  "claude-sonnet-5-5-medium": { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingOffType: "between_tools", forcedToolChoice: false },
  "claude-sonnet-5-5-low": { vision: true, pdf: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000, thinkingOffType: "between_tools", forcedToolChoice: false },
  "claude-sonnet-5": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-sonnet-5-thinking": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-sonnet-5-agentic": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },
  "claude-sonnet-5-thinking-agentic": { vision: true, reasoning: true, search: true, thinkingFormat: "claude-adaptive", contextWindow: 1000000, maxOutput: 128000 },

  // Gemini image-gen / OpenAI image / xai image variants
  "gpt-image-1": { imageOutput: true, tools: false },
  "gpt-image-2": { imageOutput: true, tools: false },
  "flux-2-pro": { imageOutput: true, tools: false },
  "venice-sd35": { imageOutput: true, tools: false },

  // GLM vision variants (text GLM has no vision) — 5.3-Flash is natively
  // multimodal per z.ai and carries the full 1M window.
  // thinkingCanDisable:false is REQUIRED, not a default: z.ai's docs state the
  // 5.3 line no longer supports disabling thinking and errors if thinking.type
  // is "disabled". Left true, applyThinking emitted enable_thinking:false on
  // turns that asked for no reasoning and z.ai answered 400 code 1210.
  "glm-5.3-flash": {
    vision: true,
    videoInput: true,
    pdf: true,
    reasoning: true,
    thinkingFormat: "zai",
    thinkingCanDisable: false,
    contextWindow: 1000000,
    maxOutput: 131072,
  },
  "glm-4.6v": {
    vision: true,
    videoInput: true,
    reasoning: true,
    thinkingFormat: "zai",
    contextWindow: 128000,
    maxOutput: 32768,
  },
  "glm-4.5v": {
    vision: true,
    videoInput: true,
    reasoning: true,
    thinkingFormat: "zai",
    contextWindow: 64000,
    maxOutput: 16384,
  },
  // GLM-5.2 has 1M context and maxOutput 131072. An exact entry shadows the
  // *glm-5.2* pattern, so repeat its thinkingEffortSupported flag.
  "glm-5.2":           { reasoning: true, thinkingFormat: "zai", thinkingEffortSupported: true, thinkingCanDisable: false, contextWindow: 1000000, maxOutput: 131072 },
  // DeepSeek's first V4 model with image input; text limits match V4-Flash.
  "deepseek-v4-flash-vision-exp": {
    vision: true,
    reasoning: true,
    thinkingFormat: "deepseek",
    contextWindow: 1000000,
    maxOutput: 384000,
  },
  // V4.1-Flash is natively multimodal (models.dev lists it with image input) and
  // the retired v4-flash / vision-exp ids route to it upstream, so the live id
  // carries the same image capability. "deepseek-flash" is the GA id on the
  // DeepSeek API and used to fall through to the generic *deepseek* pattern,
  // whose 128K/64K limits are repeated here: an exact entry short-circuits the
  // pattern table, so a vision-only delta would drop them.
  // Some providers (e.g. Kenari) expose this model under the hyphenated ID
  // "deepseek-v4-1-flash" (dash instead of dot); add it as an alias (#4293).
  "deepseek-v4-1-flash": { vision: true, reasoning: true, thinkingFormat: "deepseek", contextWindow: 1000000, maxOutput: 384000 },
  "deepseek-v4.1-flash": {
    vision: true,
    reasoning: true,
    thinkingFormat: "deepseek",
    contextWindow: 1000000,
    maxOutput: 384000,
  },
  "deepseek-v4.1-flash:free": {
    vision: true,
    reasoning: true,
    thinkingFormat: "deepseek",
    contextWindow: 1000000,
    maxOutput: 384000,
  },
  "deepseek-flash": {
    vision: true,
    reasoning: true,
    thinkingFormat: "deepseek",
    contextWindow: 128000,
    maxOutput: 64000,
  },

  // Qwen plain coder/text (no vision) — registry "vision-model" / "coder-model" aliases
  "vision-model": {
    vision: true,
    reasoning: true,
    thinkingFormat: "qwen",
    contextWindow: 1000000,
  },
  "coder-model": {
    reasoning: true,
    thinkingFormat: "qwen",
    contextWindow: 1000000,
  },

  // Kimi flagship + coding (platform + Kimi Code ids) — vision/video native
  "kimi-k3":           { vision: true, videoInput: true, reasoning: true, thinkingFormat: "kimi", thinkingCanDisable: false, contextWindow: 1048576, maxOutput: 131072 },
  "k3":                { vision: true, videoInput: true, reasoning: true, thinkingFormat: "kimi", thinkingCanDisable: false, contextWindow: 1048576, maxOutput: 131072 },
  "kimi-k3.1-pro":     { vision: true, videoInput: true, reasoning: true, thinkingFormat: "kimi", thinkingCanDisable: false, contextWindow: 1048576, maxOutput: 131072 },
  "kimi-for-coding":   { vision: true, videoInput: true, reasoning: true, thinkingFormat: "kimi", thinkingCanDisable: false, contextWindow: 262144, maxOutput: 65536 },
  "kimi-for-coding-highspeed": { vision: true, videoInput: true, reasoning: true, thinkingFormat: "kimi", thinkingCanDisable: false, contextWindow: 262144, maxOutput: 65536 },
  "kimi-k2.7-code":    { vision: true, videoInput: true, reasoning: true, thinkingFormat: "kimi", thinkingCanDisable: false, contextWindow: 262144, maxOutput: 65536 },
  "kimi-k2.7-code-highspeed": { vision: true, videoInput: true, reasoning: true, thinkingFormat: "kimi", thinkingCanDisable: false, contextWindow: 262144, maxOutput: 65536 },

  "kimi-k3": {
    vision: true,
    videoInput: true,
    reasoning: true,
    thinkingFormat: "kimi",
    thinkingCanDisable: false,
    contextWindow: 1048576,
    maxOutput: 131072,
  },
  k3: {
    vision: true,
    videoInput: true,
    reasoning: true,
    thinkingFormat: "kimi",
    thinkingCanDisable: false,
    contextWindow: 1048576,
    maxOutput: 131072,
  },
  "kimi-for-coding": {
    vision: true,
    videoInput: true,
    reasoning: true,
    thinkingFormat: "kimi",
    thinkingCanDisable: false,
    contextWindow: 262144,
    maxOutput: 65536,
  },
  "kimi-for-coding-highspeed": {
    vision: true,
    videoInput: true,
    reasoning: true,
    thinkingFormat: "kimi",
    thinkingCanDisable: false,
    contextWindow: 262144,
    maxOutput: 65536,
  },
  "kimi-k2.7-code": {
    vision: true,
    videoInput: true,
    reasoning: true,
    thinkingFormat: "kimi",
    thinkingCanDisable: false,
    contextWindow: 262144,
    maxOutput: 65536,
  },
  "kimi-k2.7-code-highspeed": {
    vision: true,
    videoInput: true,
    reasoning: true,
    thinkingFormat: "kimi",
    thinkingCanDisable: false,
    contextWindow: 262144,
    maxOutput: 65536,
  },
  "muse-spark-1.2-contributor": {
    reasoning: true,
    thinkingFormat: "openai",
    contextWindow: 1048576,
    maxOutput: 131072,
  },
  "muse-spark-1.3-contributor": {
    reasoning: true,
    thinkingFormat: "openai",
    contextWindow: 1048576,
    maxOutput: 131072,
  },
  "grok-4.6": {
    reasoning: true,
    thinkingFormat: "openai",
    contextWindow: 500000,
    maxOutput: 500000,
  },};

const KIRO_GPT_5_6_CAPABILITIES = {
  vision: true,
  reasoning: true,
  search: true,
  thinkingFormat: "openai",
  contextWindow: 272000,
  maxOutput: 128000,
};
const CODEX_GPT_56_SOL_CAPS = {
  vision: true,
  reasoning: true,
  search: true,
  thinkingFormat: "openai",
  contextWindow: 372000,
  maxOutput: 128000,
};
const CODEX_GPT_56_DEFAULT_CAPS = {
  vision: true,
  reasoning: true,
  search: true,
  thinkingFormat: "openai",
  contextWindow: 272000,
  maxOutput: 128000,
};
const CODEX_EXTENDED_CAPS = { ...CODEX_GPT_56_DEFAULT_CAPS, contextWindow: 872000 };

// Devin CLI's registry declares a 200k context window for these GPT variants.
// Keep the GPT feature/output fields because provider overrides short-circuit
// the generic pattern rather than merging with it.
const DEVIN_CLI_GPT_CAPS = { vision: true, reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 200000, maxOutput: 128000 };

/**
 * Pattern fallback — glob (* = wildcard), matched case-insensitively and
 * anchored (^...$) so a pattern must match the full model id. ORDER MATTERS:
 * vision/specific variants first, text-only/generic families last, to avoid
 * a broad family pattern swallowing an exception (e.g. glm-4.6v vs glm-5).
 */
export const PATTERN_CAPABILITIES = [
  // ── Claude (4.6+ = adaptive thinking; older/haiku = budget) ──────
  {
    pattern: "*claude*opus-5*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-adaptive",
      contextWindow: 1000000,
      maxOutput: 128000,
    },
  },
  {
    pattern: "*claude*opus-4.6*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-adaptive",
    },
  },
  {
    pattern: "*claude*opus-4-6*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-adaptive",
    },
  },
  {
    pattern: "*claude*opus-4.7*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-adaptive",
    },
  },
  {
    pattern: "*claude*opus-4.8*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-adaptive",
    },
  },
  {
    pattern: "*claude*sonnet-4.6*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-adaptive",
    },
  },
  {
    pattern: "*claude*sonnet-4-6*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-adaptive",
    },
  },
  {
    pattern: "*claude*sonnet-4.7*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-adaptive",
    },
  },
  {
    pattern: "*claude*haiku*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-budget",
    },
  },
  {
    pattern: "*claude*opus*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-budget",
    },
  },
  {
    // Sonnet 5.x (5, 5.5) takes adaptive thinking and the 1M window; both the
    // dotted and hyphenated spellings must land here, ahead of the generic
    // *claude*sonnet* rule that would otherwise send a thinking budget.
    pattern: "*claude*sonnet-5*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-adaptive",
      contextWindow: 1000000,
      maxOutput: 128000,
    },
  },
  {
    pattern: "*claude*sonnet*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-budget",
    },
  },
  {
    pattern: "*claude*fable*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-budget",
      contextWindow: 1000000,
      maxOutput: 128000,
    },
  },
  {
    pattern: "*claude*mythos*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-budget",
      contextWindow: 1000000,
      maxOutput: 128000,
    },
  },
  { pattern: "*claude-3*", caps: { vision: true } },
  {
    pattern: "*claude*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "claude-budget",
    },
  },

  // ── Gemini (all 2.0+ multimodal + google_search grounding, 1M ctx) ─
  {
    pattern: "*gemini*image*",
    caps: { vision: true, imageOutput: true, contextWindow: 1048576 },
  },
  // Gemini 4 (Argon): no "minimal" tier (400) and no thinkingBudget — LOW/MEDIUM/HIGH only, cannot disable.
  // This block is the one that matches first (see the duplicate compact block further
  // down), so new gemini generations have to be registered here as well.
  {
    pattern: "*gemini-4*",
    caps: {
      vision: true,
      audioInput: true,
      videoInput: true,
      reasoning: true,
      search: true,
      thinkingFormat: "gemini-level",
      thinkingCanDisable: false,
      contextWindow: 1048576,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*gemini-3.8*",
    caps: {
      vision: true,
      audioInput: true,
      videoInput: true,
      reasoning: true,
      search: true,
      thinkingFormat: "gemini-level",
      thinkingCanDisable: false,
      contextWindow: 1048576,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*gemini-3.7*",
    caps: {
      vision: true,
      audioInput: true,
      videoInput: true,
      reasoning: true,
      search: true,
      thinkingFormat: "gemini-level",
      thinkingCanDisable: false,
      contextWindow: 1048576,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*gemini-3*pro*",
    caps: {
      vision: true,
      audioInput: true,
      videoInput: true,
      reasoning: true,
      search: true,
      thinkingFormat: "gemini-level",
      thinkingCanDisable: false,
      contextWindow: 1048576,
      maxOutput: 65535,
    },
  },
  {
    pattern: "*gemini-3*",
    caps: {
      vision: true,
      audioInput: true,
      videoInput: true,
      reasoning: true,
      search: true,
      thinkingFormat: "gemini-level",
      thinkingCanDisable: false,
      contextWindow: 1048576,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*gemini-2.5*",
    caps: {
      vision: true,
      audioInput: true,
      videoInput: true,
      reasoning: true,
      search: true,
      thinkingFormat: "gemini-budget",
      thinkingRange: { min: 0, max: 24576 },
      contextWindow: 1048576,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*gemini-2*",
    caps: {
      vision: true,
      audioInput: true,
      videoInput: true,
      search: true,
      contextWindow: 1048576,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*gemini*",
    caps: { vision: true, search: true, contextWindow: 1048576 },
  },
  { pattern: "*gemma*", caps: { vision: true, contextWindow: 128000 } },
  { pattern: "*nanobanana*", caps: { vision: true, imageOutput: true } },

  // ── OpenAI GPT-5.x (vision + thinking + web search) ──────────────
  { pattern: "*gpt-5*image*", caps: { imageOutput: true } },
  {
    pattern: "*gpt-5*codex*",
    caps: {
      reasoning: true,
      search: true,
      thinkingFormat: "openai",
      contextWindow: 400000,
      maxOutput: 128000,
    },
  },
  {
    pattern: "*gpt-5-[0-3]*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "openai",
      contextWindow: 400000,
      maxOutput: 128000,
    },
  },
  {
    pattern: "*gpt-4o*",
    caps: {
      vision: true,
      search: true,
      contextWindow: 128000,
      maxOutput: 16384,
    },
  },
  {
    pattern: "*gpt-4.1*",
    caps: { vision: true, contextWindow: 1000000, maxOutput: 32768 },
  },
  { pattern: "*gpt-4-turbo*", caps: { vision: true, contextWindow: 128000 } },
  { pattern: "*gpt-4*", caps: { contextWindow: 128000 } },
  { pattern: "*gpt-3.5*", caps: { contextWindow: 16385, maxOutput: 4096 } },
  {
    pattern: "*gpt-oss*",
    caps: { reasoning: true, thinkingFormat: "openai", contextWindow: 128000 },
  },
  { pattern: "*gemini*image*",  caps: { vision: true, imageOutput: true, contextWindow: 1048576 } },
  // Gemini 4 (Argon): no "minimal" tier (400) and no thinkingBudget — LOW/MEDIUM/HIGH only, cannot disable.
  { pattern: "*gemini-4*",      caps: { vision: true, audioInput: true, videoInput: true, reasoning: true, search: true, thinkingFormat: "gemini-level", thinkingCanDisable: false, contextWindow: 1048576, maxOutput: 65536 } },
  { pattern: "*gemini-3.8*",    caps: { vision: true, audioInput: true, videoInput: true, reasoning: true, search: true, thinkingFormat: "gemini-level", thinkingCanDisable: false, contextWindow: 1048576, maxOutput: 65536 } },
  { pattern: "*gemini-3.7*",    caps: { vision: true, audioInput: true, videoInput: true, reasoning: true, search: true, thinkingFormat: "gemini-level", thinkingCanDisable: false, contextWindow: 1048576, maxOutput: 65536 } },
  { pattern: "*gemini-3*pro*",  caps: { vision: true, audioInput: true, videoInput: true, reasoning: true, search: true, thinkingFormat: "gemini-level", thinkingCanDisable: false, contextWindow: 1048576, maxOutput: 65535 } },
  { pattern: "*gemini-3*",      caps: { vision: true, audioInput: true, videoInput: true, reasoning: true, search: true, thinkingFormat: "gemini-level", thinkingCanDisable: false, contextWindow: 1048576, maxOutput: 65536 } },
  { pattern: "*gemini-2.5*",    caps: { vision: true, audioInput: true, videoInput: true, reasoning: true, search: true, thinkingFormat: "gemini-budget", thinkingRange: { min: 0, max: 24576 }, contextWindow: 1048576, maxOutput: 65536 } },
  { pattern: "*gemini-2*",      caps: { vision: true, audioInput: true, videoInput: true, search: true, contextWindow: 1048576, maxOutput: 65536 } },
  { pattern: "*gemini*",        caps: { vision: true, search: true, contextWindow: 1048576 } },
  { pattern: "*gemma*",         caps: { vision: true, contextWindow: 128000 } },
  { pattern: "*nanobanana*",    caps: { vision: true, imageOutput: true } },
  // ── OpenAI GPT-6.x (vision + thinking + web search) ──────────────
  // Image variants ("-image" suffix) are image models, not chat models — first
  // match wins, so they must precede the generic family entry below.
  { pattern: "*gpt-6*image*",   caps: { imageOutput: true } },
  // 1.05M is the API window for the whole gpt-6 family (astra, luna, sol alike).
  // A gateway that truncates lower records its own number in
  // PROVIDER_CAPABILITIES, which wins over this pattern — Kiro at 272k, Codex
  // OAuth at 272k/372k (see CODEX_GPT_56_* above). This entry used to carry
  // Kiro's 272k, so every other provider's gpt-6 models inherited one gateway's
  // limit and were published at 3.9x under their real window.
  { pattern: "*gpt-6*",         caps: { vision: true, reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 1050000, maxOutput: 128000 } },
  { pattern: "*gpt-5*image*",   caps: { imageOutput: true } },
  { pattern: "*gpt-5*codex*",   caps: { reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 400000, maxOutput: 128000 } },
  // gpt-5.4 is where the 1.05M window starts, but the mini and nano tiers stayed
  // at 400k — first match wins, so those two have to be listed ahead of it.
  { pattern: "*gpt-5.4-mini*",  caps: { vision: true, reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 400000, maxOutput: 128000 } },
  { pattern: "*gpt-5.4-nano*",  caps: { vision: true, reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 400000, maxOutput: 128000 } },
  { pattern: "*gpt-5.4*",       caps: { vision: true, reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 1050000, maxOutput: 128000 } },
  { pattern: "*gpt-5.5*",       caps: { vision: true, reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 1050000, maxOutput: 128000 } },
  { pattern: "*gpt-5.6*",       caps: { vision: true, reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 1050000, maxOutput: 128000 } },
  { pattern: "*gpt-5*",         caps: { vision: true, reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 400000, maxOutput: 128000 } },
  { pattern: "*gpt-4o*",        caps: { vision: true, search: true, contextWindow: 128000, maxOutput: 16384 } },
  { pattern: "*gpt-4.1*",       caps: { vision: true, contextWindow: 1000000, maxOutput: 32768 } },
  { pattern: "*gpt-4-turbo*",   caps: { vision: true, contextWindow: 128000 } },
  { pattern: "*gpt-4*",         caps: { contextWindow: 128000 } },
  { pattern: "*gpt-3.5*",       caps: { contextWindow: 16385, maxOutput: 4096 } },
  { pattern: "*gpt-oss*",       caps: { reasoning: true, thinkingFormat: "openai", contextWindow: 128000 } },

  // ── OpenAI o-series (reasoning, vision) ──────────────────────────
  {
    pattern: "*o1-mini*",
    caps: { reasoning: true, thinkingFormat: "openai", contextWindow: 128000 },
  },
  {
    pattern: "*o1*",
    caps: {
      vision: true,
      reasoning: true,
      thinkingFormat: "openai",
      contextWindow: 200000,
      maxOutput: 100000,
    },
  },
  {
    pattern: "*o3*",
    caps: {
      vision: true,
      reasoning: true,
      thinkingFormat: "openai",
      contextWindow: 200000,
      maxOutput: 100000,
    },
  },
  {
    pattern: "*o4*",
    caps: {
      vision: true,
      reasoning: true,
      thinkingFormat: "openai",
      contextWindow: 200000,
      maxOutput: 100000,
    },
  },

  // ── Grok (vision + Live Search) ──────────────────────────────────
  { pattern: "*grok*image*", caps: { imageOutput: true } },
  {
    pattern: "*grok-code*",
    caps: { reasoning: true, thinkingFormat: "openai", contextWindow: 256000 },
  },
  // Grok 4.7: 500k context, same envelope as 4.6. Without its own row it fell to the
  // `*grok-4*` catch-all (256k), and stripHistoryForContext() trims at 80% of that.
  { pattern: "*grok-4.7*",      caps: { vision: true, reasoning: true, search: true, thinkingFormat: "openai", contextWindow: 500000, maxOutput: 500000 } },
  // Grok 4.6: 500k context, no text output limit (docs.x.ai/developers/grok-4-6)
  {
    pattern: "*grok-4.6*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "openai",
      contextWindow: 500000,
      maxOutput: 500000,
    },
  },
  // Grok 4.5 (Grok CLI / Grok Build): 500k context per cli-chat-proxy /v1/models
  {
    pattern: "*grok-4.5*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "openai",
      contextWindow: 500000,
      maxOutput: 64000,
    },
  },
  {
    pattern: "*grok-4*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "openai",
      contextWindow: 256000,
    },
  },
  {
    pattern: "*grok-3*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "openai",
      contextWindow: 131072,
    },
  },
  {
    pattern: "*grok*",
    caps: {
      vision: true,
      reasoning: true,
      search: true,
      thinkingFormat: "openai",
      contextWindow: 256000,
    },
  },

  // ── Qwen (3.5+ = native vision/video; coder & max = text-only; QwQ = thinking-only) ─
  {
    pattern: "*qwen*vl*",
    caps: {
      vision: true,
      reasoning: true,
      thinkingFormat: "qwen",
      contextWindow: 262144,
    },
  },
  {
    pattern: "*qwen*omni*",
    caps: {
      vision: true,
      audioInput: true,
      videoInput: true,
      reasoning: true,
      thinkingFormat: "qwen",
      contextWindow: 262144,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*qwen*coder*",
    caps: { reasoning: true, thinkingFormat: "qwen", contextWindow: 1000000 },
  },
  {
    pattern: "*qwen*max*",
    caps: {
      reasoning: true,
      thinkingFormat: "qwen",
      contextWindow: 1000000,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*qwen3.5*",
    caps: {
      vision: true,
      videoInput: true,
      reasoning: true,
      thinkingFormat: "qwen",
      contextWindow: 1000000,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*qwen3.6*",
    caps: {
      vision: true,
      videoInput: true,
      reasoning: true,
      thinkingFormat: "qwen",
      contextWindow: 1000000,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*qwen3.7*",
    caps: {
      vision: true,
      videoInput: true,
      reasoning: true,
      thinkingFormat: "qwen",
      contextWindow: 1000000,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*qwen*plus*",
    caps: {
      vision: true,
      reasoning: true,
      thinkingFormat: "qwen",
      contextWindow: 1000000,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*qwen*235b*",
    caps: { reasoning: true, thinkingFormat: "qwen", contextWindow: 262144 },
  },
  {
    pattern: "*qwq*",
    caps: {
      reasoning: true,
      thinkingFormat: "qwen",
      thinkingCanDisable: false,
      contextWindow: 131072,
    },
  },
  {
    pattern: "*qwen*",
    caps: { reasoning: true, thinkingFormat: "qwen", contextWindow: 262144 },
  },

  // ── Kimi (enabled→reasoning_effort; K2.7-code cannot disable) ─────
  {
    pattern: "*kimi*k3*",
    caps: {
      vision: true,
      videoInput: true,
      reasoning: true,
      thinkingFormat: "kimi",
      thinkingCanDisable: false,
      contextWindow: 1048576,
      maxOutput: 131072,
    },
  },
  {
    pattern: "*kimi*for-coding*",
    caps: {
      vision: true,
      videoInput: true,
      reasoning: true,
      thinkingFormat: "kimi",
      thinkingCanDisable: false,
      contextWindow: 262144,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*kimi*k2.7*code*",
    caps: {
      vision: true,
      videoInput: true,
      reasoning: true,
      thinkingFormat: "kimi",
      thinkingCanDisable: false,
      contextWindow: 262144,
      maxOutput: 65536,
    },
  },
  {
    pattern: "*kimi*k2*",
    caps: {
      vision: true,
      reasoning: true,
      thinkingFormat: "kimi",
      contextWindow: 262144,
      maxOutput: 262144,
    },
  },
  {
    pattern: "*kimi*",
    caps: { reasoning: true, thinkingFormat: "kimi", contextWindow: 262144 },
  },

  // ── GLM / Z.ai (thinking.enabled; disable via enable_thinking:false) ─
  // reasoning_effort is only read by z.ai from GLM-5.2 onward (docs.z.ai/guides/capabilities/thinking) —
  // older GLM (4.x, 5.0, 5.1, 5-turbo, 5v-turbo) ignore it, so gate it per exact version, not the "*glm-5*" catch-all.
  {
    pattern: "*glm-5.3*",
    caps: {
      reasoning: true,
      thinkingFormat: "zai",
      thinkingEffortSupported: true,
      thinkingCanDisable: false,
      contextWindow: 1000000,
      maxOutput: 128000,
    },
  },
  {
    pattern: "*glm-5.2*",
    caps: {
      reasoning: true,
      thinkingFormat: "zai",
      thinkingEffortSupported: true,
      contextWindow: 1000000,
      maxOutput: 128000,
    },
  },
  {
    pattern: "*glm-5*",
    caps: {
      reasoning: true,
      thinkingFormat: "zai",
      contextWindow: 200000,
      maxOutput: 128000,
    },
  },
  {
    pattern: "*glm-4.7*",
    caps: {
      reasoning: true,
      thinkingFormat: "zai",
      contextWindow: 200000,
      maxOutput: 128000,
    },
  },
  {
    pattern: "*glm-4*",
    caps: { reasoning: true, thinkingFormat: "zai", contextWindow: 200000 },
  },
  {
    pattern: "*glm*",
    caps: { reasoning: true, thinkingFormat: "zai", contextWindow: 200000 },
  },

  // ── DeepSeek (thinking.enabled + reasoning_effort; r1 = thinking-only) ─
  {
    pattern: "*deepseek-v4*",
    caps: {
      reasoning: true,
      thinkingFormat: "deepseek",
      contextWindow: 1000000,
      maxOutput: 384000,
    },
  },
  {
    pattern: "*reasoner*",
    caps: {
      reasoning: true,
      thinkingFormat: "deepseek",
      thinkingCanDisable: false,
      contextWindow: 128000,
    },
  },
  {
    pattern: "*deepseek-r*",
    caps: {
      reasoning: true,
      thinkingFormat: "deepseek",
      thinkingCanDisable: false,
      contextWindow: 128000,
    },
  },
  { pattern: "*deepseek-chat*", caps: { contextWindow: 128000 } },
  {
    pattern: "*deepseek*",
    caps: {
      reasoning: true,
      thinkingFormat: "deepseek",
      contextWindow: 128000,
    },
  },

  // ── MiniMax (M3 = adaptive; M2.x cannot disable) ─────────────────
  { pattern: "*minimax*image*", caps: { imageOutput: true } },
  {
    pattern: "*minimax-m3*",
    caps: {
      vision: true,
      reasoning: true,
      thinkingFormat: "minimax",
      contextWindow: 1048576,
      maxOutput: 512000,
    },
  },
  {
    pattern: "*minimax-m2.7*",
    caps: {
      reasoning: true,
      thinkingFormat: "minimax",
      thinkingCanDisable: false,
      contextWindow: 204800,
      maxOutput: 131072,
    },
  },
  {
    pattern: "*minimax*",
    caps: {
      reasoning: true,
      thinkingFormat: "minimax",
      thinkingCanDisable: false,
      contextWindow: 200000,
      maxOutput: 131072,
    },
  },

  // ── Xiaomi MiMo (vision, 1M / 262K ctx) ──────────────────────────
  {
    pattern: "*mimo*v2.5*",
    caps: { vision: true, contextWindow: 1048576, maxOutput: 131072 },
  },
  {
    pattern: "*mimo*omni*",
    caps: {
      vision: true,
      audioInput: true,
      contextWindow: 262144,
      maxOutput: 131072,
    },
  },
  {
    pattern: "*mimo*",
    caps: { vision: true, contextWindow: 262144, maxOutput: 131072 },
  },

  // ── Llama (4 = vision/1M; 3.x = text-only/128K) ──────────────────
  { pattern: "*llama-4*", caps: { vision: true, contextWindow: 1000000 } },
  { pattern: "*llama*", caps: { contextWindow: 128000 } },

  // ── Mistral (Large 3 = vision/256K; codestral text) ──────────────
  { pattern: "*codestral*", caps: { contextWindow: 256000 } },
  { pattern: "*mistral-large*", caps: { vision: true, contextWindow: 256000 } },
  { pattern: "*mistral*", caps: { contextWindow: 128000 } },

  // ── Cohere (Command A Vision = vision; others text) ──────────────
  {
    pattern: "*command-a-vision*",
    caps: { vision: true, contextWindow: 128000 },
  },
  { pattern: "*command*", caps: { contextWindow: 128000 } },

  // ── Perplexity (web search native) ───────────────────────────────
  { pattern: "*sonar*", caps: { search: true, contextWindow: 128000 } },
  { pattern: "*pplx*", caps: { search: true, contextWindow: 128000 } },
  { pattern: "*perplexity*", caps: { search: true, contextWindow: 128000 } },

  // ── Muse Spark (Meta Model API) ───────────────────────────────────
  // Multimodal (text+image); OpenAI Responses reasoning supports up to xhigh.
  { pattern: "*muse*spark*", caps: { vision: true, reasoning: true, thinkingFormat: "openai", contextWindow: 1048576, maxOutput: 131072 } },

  // ── Others ───────────────────────────────────────────────────────
  {
    pattern: "*hunyuan*",
    caps: {
      reasoning: true,
      thinkingFormat: "hunyuan",
      contextWindow: 262144,
      maxOutput: 262144,
    },
  },
  {
    pattern: "hy3*",
    caps: {
      reasoning: true,
      thinkingFormat: "hunyuan",
      contextWindow: 262144,
      maxOutput: 262144,
    },
  },
  {
    pattern: "*step-*",
    caps: { reasoning: true, thinkingFormat: "step", contextWindow: 128000 },
  },
  { pattern: "*nemotron*", caps: { reasoning: true, contextWindow: 128000 } },
  { pattern: "*ling-*", caps: { reasoning: true, contextWindow: 128000 } },
];

/**
 * Resolve capabilities for a model using the 4-step fallback chain,
 * merged over DEFAULT_CAPABILITIES so the result is always complete.
 *
 * @param {string} provider
 * @param {string} model
 * @returns {object} full capabilities object
 */
const MODALITY_KEYS = ["vision", "pdf", "audioInput", "videoInput"];

// Catalog lookups, installed by the server at startup. Left as no-ops in the
// browser bundle, where there is no file to read.
//
// The server bundles this module into every route chunk that needs it, and each
// copy carries its own module state, so an install landing in the copy the
// startup hook imported stays invisible to the copy resolving requests. The slot
// lives on globalThis instead, and every read goes through it: caching it locally
// would keep a reader alive in other copies after setCatalogSource(null).
let catalogSource = null;

/**
 * Install the synced catalog reader (server only).
 * @param {{ getModalities: (provider: string, model: string) => object|null,
 *           getLimits: (provider: string, model: string) => object|null } | null} source
 */
export function setCatalogSource(source) {
  catalogSource = source;
  if (typeof globalThis !== "undefined") globalThis.__9rCatalogSource = source;
}

function getCatalogSource() {
  if (typeof globalThis === "undefined") return catalogSource;
  return globalThis.__9rCatalogSource || null;
}

// Apply the synced catalog + name heuristic on top of a table-resolved result.
// Strictly additive: a capability already true stays true, and a false one only
// flips when an outside source positively declares support.
function refine(base, provider, model) {
  const result = { ...DEFAULT_CAPABILITIES, ...base };

  const source = getCatalogSource();
  if (source) {
    const modalities = source.getModalities(provider, model);
    if (modalities) {
      for (const key of MODALITY_KEYS) {
        if (modalities[key] === true) result[key] = true;
      }
    }

    const limits = source.getLimits(provider, model);
    if (limits) {
      if (limits.contextWindow > 0) result.contextWindow = limits.contextWindow;
      if (limits.maxOutput > 0) result.maxOutput = limits.maxOutput;
    }
  }

  if (!result.vision && looksLikeVisionModel(model)) result.vision = true;

  return result;
}

// Mirrors the Command Code CLI text-only list (no image input). Everything else
// on this provider takes images; only these ids stay text-only.
export function getCapabilitiesForModel(provider, model) {
  if (!model) return { ...DEFAULT_CAPABILITIES };

  // Canonical exact lookup strips vendor prefix: "anthropic/claude-opus-4.7" -> "claude-opus-4.7".
  const baseModel = model.includes("/") ? model.split("/").pop() : model;

  // Model metadata is shared by compatible gateways.
  if (MODEL_CAPABILITIES[baseModel]) return refine(MODEL_CAPABILITIES[baseModel], provider, model);
  if (MODEL_CAPABILITIES[model]) return refine(MODEL_CAPABILITIES[model], provider, model);

  // 3. Pattern match (first match wins), refined by catalog + name heuristic
  for (const { pattern, caps } of PATTERN_CAPABILITIES) {
    if (matchPattern(pattern, baseModel) || matchPattern(pattern, model)) {
      return refine(caps, provider, model);
    }
  }

  // 4. Floor
  return refine(null, provider, model);
}

// Gemini 4 (Argon) merged user turns must keep functionResponse as the last part.
export function isGemini4Model(model) {
  return /(?:^|\/)gemini-4(?:$|[-.])/i.test(String(model || ""));
}
