import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const originalDataDir = process.env.DATA_DIR;

async function setupDb() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-model-routing-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();

  const { createProviderNode } = await import("@/models/index.js");
  const { getModelInfo } = await import("@/sse/services/model.js");

  return {
    createProviderNode,
    getModelInfo,
    cleanup() {
      global._dbAdapter?.instance?.close?.();
      delete global._dbAdapter;
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

describe("model routing", () => {
  let cleanup = () => {};

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    cleanup();
    cleanup = () => {};
    if (originalDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = originalDataDir;
  });

  it("routes a compatible prefix that was previously used by a built-in provider", async () => {
    const ctx = await setupDb();
    cleanup = ctx.cleanup;

    await ctx.createProviderNode({
      id: "openai-compatible-chat-test",
      type: "openai-compatible",
      name: "Compatible CF Collision",
      prefix: "cf",
      apiType: "chat",
      baseUrl: "https://compatible.test/v1",
    });

    await expect(ctx.getModelInfo("cf/@cf/black-forest-labs/flux-2-klein-9b"))
      .resolves.toEqual({
        provider: "openai-compatible-chat-test",
        model: "@cf/black-forest-labs/flux-2-klein-9b",
      });
  });

  it("handles combo/ prefix correctly", async () => {
    const ctx = await setupDb();
    cleanup = ctx.cleanup;

    const { getComboModels } = await import("@/sse/services/model.js");
    const { createCombo } = await import("@/models/index.js");

    await ctx.createProviderNode({
      id: "openai-compatible-chat-test",
      type: "openai-compatible",
      name: "Compatible test",
      prefix: "configured",
      apiType: "chat",
      baseUrl: "https://compatible.test/v1",
    });
    await createCombo({
      name: "luma-mini",
      models: ["configured/model-one", "configured/model-two"],
    });

    await expect(ctx.getModelInfo("combo/luma-mini"))
      .resolves.toEqual({
        provider: null,
        model: "luma-mini",
      });

    await expect(getComboModels("combo/luma-mini"))
      .resolves.toEqual(["configured/model-one", "configured/model-two"]);

    await expect(getComboModels("luma-mini"))
      .resolves.toEqual(["configured/model-one", "configured/model-two"]);
  });

  it("still routes non-reserved compatible node prefixes", async () => {
    const ctx = await setupDb();
    cleanup = ctx.cleanup;

    await ctx.createProviderNode({
      id: "openai-compatible-chat-test",
      type: "openai-compatible",
      name: "Compatible OCT",
      prefix: "oct",
      apiType: "chat",
      baseUrl: "https://compatible.test/v1",
    });

    await expect(ctx.getModelInfo("oct/gpt-image-1"))
      .resolves.toEqual({
        provider: "openai-compatible-chat-test",
        model: "gpt-image-1",
      });
  });
});
