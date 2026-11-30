import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

let tempDir;
let db;

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-api-key-"));
  process.env.DATA_DIR = tempDir;
  vi.resetModules();
  db = await import("@/lib/db/index.js");
  await db.initDb();
});

afterEach(() => {
  delete process.env.DATA_DIR;
});

describe("Usage stats API key attribution", () => {
  it("keeps API keys with the same masked prefix in separate buckets", async () => {
    const apiKeyA = "sk-machine-aaaaaa-11111111";
    const apiKeyB = "sk-machine-bbbbbb-22222222";

    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4",
      connectionId: "c1",
      apiKey: apiKeyA,
      tokens: { prompt_tokens: 10, completion_tokens: 5 },
      endpoint: "/v1/chat",
      status: "ok",
    });

    await db.saveRequestUsage({
      provider: "openai",
      model: "gpt-4",
      connectionId: "c1",
      apiKey: apiKeyB,
      tokens: { prompt_tokens: 20, completion_tokens: 10 },
      endpoint: "/v1/chat",
      status: "ok",
    });

    const stats = await db.getUsageStats("24h");
    const apiKeyEntries = Object.values(stats.byApiKey);

    expect(apiKeyEntries).toHaveLength(2);

    expect(
      apiKeyEntries
        .map((entry) => entry.promptTokens)
        .sort((a, b) => a - b)
    ).toEqual([10, 20]);
  });

  it("shows each recorded request with matching details in the overview and live feed", async () => {
    const entry = {
      timestamp: "2026-01-01T00:00:00.000Z",
      provider: "openai",
      model: "gpt-4",
      apiKey: "sk-secret-never-in-recent-requests",
      apiKeyName: "Customer A",
      endpoint: "/v1/chat/completions",
      tokens: { prompt_tokens: 10, completion_tokens: 5, cached_tokens: 4 },
      latency: { ttft: 25, total: 125 },
      perRequest: true,
    };

    await db.saveRequestUsage(entry);
    const initial = await db.getActiveRequests();
    expect(initial.recentRequests[0]).toMatchObject({ apiKeyName: "Customer A", ttftMs: 25 });

    await db.saveRequestUsage({ ...entry, apiKeyName: "Customer B" });
    await db.saveRequestUsage({ ...entry, status: "error", tokens: {}, latency: undefined });

    const { recentRequests } = await db.getActiveRequests();
    expect(recentRequests).toEqual((await db.getUsageStats("today")).recentRequests);
    expect(recentRequests).toHaveLength(initial.recentRequests.length + 2);
    expect(new Set(recentRequests.map((row) => row.id)).size).toBe(recentRequests.length);
    expect(recentRequests[0]).toMatchObject({ status: "error", promptTokens: 0, ttftMs: null });
    expect(recentRequests[1]).toMatchObject({
      apiKeyName: "Customer B",
      endpoint: entry.endpoint,
      promptTokens: 10,
      completionTokens: 5,
      cachedTokens: 4,
      ttftMs: 25,
      latencyMs: 125,
    });
    expect(recentRequests[2]).toEqual(initial.recentRequests[0]);
    expect(JSON.stringify(recentRequests)).not.toContain(entry.apiKey);
  });

  it("shows up to 100 newest requests in the overview and live feed for each customer scope", async () => {
    const customerId = "customer-a";
    await db.getActiveRequests();
    for (let i = 1; i <= 105; i++) {
      await db.saveRequestUsage({ customerId, model: `model-${i}`, perRequest: true });
    }
    await db.saveRequestUsage({ model: "unassigned", perRequest: true });

    const newestCustomerModels = Array.from({ length: 100 }, (_, index) => `model-${105 - index}`);
    for (const scope of [undefined, customerId]) {
      const expectedModels = scope ? newestCustomerModels : ["unassigned", ...newestCustomerModels.slice(0, 99)];
      const overview = await db.getUsageStats("today", scope);
      const live = await db.getActiveRequests(scope);
      expect(overview.recentRequests.map(({ model }) => model)).toEqual(expectedModels);
      expect(live.recentRequests.map(({ model }) => model)).toEqual(expectedModels);
    }
  });
});
