import { BaseExecutor } from "./base.js";
import { OPENAI_COMPAT_BASE, ANTHROPIC_COMPAT_BASE, mergeAnthropicBeta } from "../providers/shared.js";
import { resolveOpenAICompatibleApiType } from "../services/provider.js";

const TRANSIENT_BODY_PATTERNS = [/Hosted_vllmException/i, /Server disconnected/i, /exhausted/i];
const TRANSIENT_BODY_MAX_ATTEMPTS = 5;
const TRANSIENT_BODY_DELAY_MS = 1500;

export class DefaultExecutor extends BaseExecutor {
  constructor(provider) {
    super(provider, {});
  }

  async execute(args) {
    const accountCount = args.accountCount || 0;
    const maxAttempts = accountCount >= 5 ? 1 : (accountCount >= 3 ? 2 : TRANSIENT_BODY_MAX_ATTEMPTS);
    let attempt = 0;
    while (true) {
      const result = await super.execute(args);
      attempt++;
      if (attempt >= maxAttempts) return result;
      // Streams bypass body peeking: buffering up to 8KB here delays TTFT.
      if (args.stream || !result.response?.ok || result.response.status >= 500) return result;
      const peek = await this._peekTransientBodyError(result.response);
      if (!peek.matched) {
        if (peek.replacementBody) {
          result.response = new Response(peek.replacementBody, {
            status: result.response.status,
            statusText: result.response.statusText,
            headers: result.response.headers,
          });
        }
        return result;
      }
      args.log?.warn?.("RETRY", `${this.provider.toUpperCase()} | transient body error "${peek.matched.slice(0, 60)}" — retry ${attempt}/${maxAttempts}`);
      try { await result.response.body?.cancel?.(); } catch {}
      await new Promise(r => setTimeout(r, TRANSIENT_BODY_DELAY_MS));
    }
  }

  async _peekTransientBodyError(response) {
    if (!response?.body) return { matched: null, replacementBody: null };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const chunks = [];
    let text = "";
    let matched = null;
    try {
      while (text.length < 8192) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        text += decoder.decode(value, { stream: true });
        const hit = TRANSIENT_BODY_PATTERNS.find(p => p.test(text));
        if (hit) { matched = text.slice(text.search(hit), text.search(hit) + 80); break; }
      }
    } catch {}
    reader.releaseLock();
    const upstream = response.body;
    let upstreamReader = null;
    const replacementBody = new ReadableStream({
      start(controller) {
        for (const c of chunks) controller.enqueue(c);
        upstreamReader = upstream.getReader();
      },
      async pull(controller) {
        try {
          const { done, value } = await upstreamReader.read();
          if (done) { controller.close(); return; }
          controller.enqueue(value);
        } catch (e) { controller.error(e); }
      },
      cancel(reason) {
        try { upstreamReader?.cancel(reason); } catch {}
      },
    });
    return { matched, replacementBody };
  }

  transformRequest(_model, body) {
    return this.applyJsonSchemaFallback(body);
  }

  // Fallback json_schema → json_object for openai-compatible providers without native Structured Output.
  applyJsonSchemaFallback(body) {
    if (!this.provider?.startsWith?.("openai-compatible-")) return body;
    const rf = body?.response_format;
    if (rf?.type !== "json_schema" || !rf.json_schema?.schema) return body;

    const schemaJson = JSON.stringify(rf.json_schema.schema, null, 2);
    const prompt = `You must respond with valid JSON that strictly follows this JSON schema:\n\`\`\`json\n${schemaJson}\n\`\`\`\nRespond ONLY with the JSON object, no other text.`;

    const messages = Array.isArray(body.messages) ? body.messages.map(m => ({ ...m })) : [];
    const sys = messages.find(m => m.role === "system");
    if (sys) {
      if (typeof sys.content === "string") sys.content = `${sys.content}\n\n${prompt}`;
      else if (Array.isArray(sys.content)) sys.content.push({ type: "text", text: `\n\n${prompt}` });
    } else {
      messages.unshift({ role: "system", content: prompt });
    }
    return { ...body, messages, response_format: { type: "json_object" } };
  }

  buildUrl(_model, _stream, _urlIndex = 0, credentials = null) {
    const anthropic = this.provider.startsWith("anthropic-compatible-");
    const base = (credentials?.providerSpecificData?.baseUrl || (anthropic ? ANTHROPIC_COMPAT_BASE : OPENAI_COMPAT_BASE)).replace(/\/+$/, "");
    if (anthropic) return base.replace(/\/messages$/, "") + "/messages";
    return base + (resolveOpenAICompatibleApiType(this.provider, credentials) === "responses" ? "/responses" : "/chat/completions");
  }

  buildHeaders(credentials, stream, _url, model) {
    const headers = super.buildHeaders(credentials, stream);
    if (!this.provider.startsWith("anthropic-compatible-")) return headers;
    const base = credentials?.providerSpecificData?.baseUrl || ANTHROPIC_COMPAT_BASE;
    const officialAnthropic = new URL(base).hostname === "api.anthropic.com";
    if (!officialAnthropic && credentials.apiKey) headers.Authorization = "Bearer " + credentials.apiKey;
    const clientBeta = credentials?.rawHeaders?.["anthropic-beta"];
    if (clientBeta && /^claude-/.test(model)) {
      const flags = mergeAnthropicBeta("", clientBeta).split(",")
        .filter((flag) => officialAnthropic || flag.trim() !== "claude-code-20250219");
      if (flags.length) headers["Anthropic-Beta"] = flags.join(",");
    }
    return headers;
  }
}
