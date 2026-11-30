import { describe, expect, it } from "vitest";
import { isComboAllowed, isKindAllowed, isProviderAllowed } from "../../src/sse/services/auth.js";

describe("model catalog ACLs", () => {
  it("keeps provider, combo, and kind ACLs independent", async () => {
    const provider = "openai-compatible-chat-custom";
    const key = { allowedProviders: [provider], allowedCombos: ["fallback"], allowedKinds: ["llm"] };
    expect(await isProviderAllowed(key, provider)).toBe(true);
    expect(isComboAllowed(key, "fallback")).toBe(true);
    expect(isComboAllowed(key, "other")).toBe(false);
    expect(isKindAllowed(key, "llm")).toBe(true);
    expect(isKindAllowed(key, "embedding")).toBe(false);
  });
});
