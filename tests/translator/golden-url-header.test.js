import { it, expect } from "vitest";
import { DefaultExecutor } from "../../open-sse/executors/default.js";

it.each([
  ["openai-compatible-chat-test", "chat", "/chat/completions", { Authorization: "Bearer test" }],
  ["openai-compatible-chat-test", "responses", "/responses", { Authorization: "Bearer test" }],
  ["anthropic-compatible-test", null, "/messages", { "x-api-key": "test", "anthropic-version": "2023-06-01" }],
])("%s uses the configured API path and auth", (provider, apiType, endpoint, headers) => {
  const executor = new DefaultExecutor(provider);
  const credentials = { apiKey: "test", providerSpecificData: { baseUrl: "https://router.example/v1", apiType } };
  expect(executor.buildUrl("m", false, 0, credentials)).toBe("https://router.example/v1" + endpoint);
  expect(executor.buildHeaders(credentials, true)).toMatchObject({ Accept: "text/event-stream", ...headers });
});
