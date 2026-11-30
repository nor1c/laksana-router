import { describe, expect, it } from "vitest";

import { stripThinkingSuffix } from "../../open-sse/translator/concerns/thinkingUnified.js";

describe("thinking suffix normalization", () => {
  it("removes the effort suffix from the upstream model ID", () => {
    expect(stripThinkingSuffix("example-model(high)")).toBe("example-model");
  });

  it("preserves a model ID without an effort suffix", () => {
    expect(stripThinkingSuffix("example-model")).toBe("example-model");
  });
});
