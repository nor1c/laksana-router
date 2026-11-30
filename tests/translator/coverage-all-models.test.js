import { describe, it, expect } from "vitest";
import "./registerAll.js";
import { translateRequest } from "../../open-sse/translator/index.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
import { getTargetFormat } from "../../open-sse/services/provider.js";

// Base OpenAI-format request with text + tool + image (exercises strip + tool paths)
function baseBody(modelId) {
  return {
    model: modelId,
    stream: true,
    max_tokens: 64,
    messages: [
      { role: "system", content: "You are a helper." },
      {
        role: "user",
        content: [
          { type: "text", text: "Hello" },
          { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
        ],
      },
    ],
    tools: [
      { type: "function", function: { name: "get_time", description: "x", parameters: { type: "object", properties: {} } } },
    ],
  };
}

describe("request translation for compatible providers", () => {
  it.each([
    ["openai-compatible-chat-test", FORMATS.OPENAI],
    ["openai-compatible-responses-test", FORMATS.OPENAI_RESPONSES],
    ["anthropic-compatible-test", FORMATS.CLAUDE],
  ])("%s keeps the model and tool for the configured wire format", (provider, format) => {
    const model = "test-model";
    expect(getTargetFormat(provider)).toBe(format);
    const output = translateRequest(FORMATS.OPENAI, format, model, baseBody(model), true, null, provider);
    expect(output.model).toBe(model);
    expect(JSON.stringify(output.tools)).toContain("get_time");
  });
});
