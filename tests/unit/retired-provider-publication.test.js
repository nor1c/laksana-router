import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let directory;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "laksana-provider-publication-"));
  vi.stubEnv("DATA_DIR", directory);
  vi.resetModules();
});

afterEach(() => {
  global._dbAdapter?.instance?.close?.();
  delete global._dbAdapter;
  rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it("publishes no built-in providers or cached models, even on an upgraded database", async () => {
  const { createProviderConnection, createCombo, addCustomModel, setModelAlias } = await import("@/lib/localDb");
  const { getAdapter } = await import("@/lib/db/driver.js");
  const { GET } = await import("@/app/api/providers/route.js");
  const { GET: getAliases } = await import("@/app/api/models/alias/route.js");
  const { GET: getCustomModels } = await import("@/app/api/models/custom/route.js");
  const { GET: getCombos } = await import("@/app/api/combos/route.js");
  const { buildModelsList } = await import("@/sse/services/allowedModels.js");
  const { getModelInfo } = await import("@/sse/services/model.js");

  await createProviderConnection({
    provider: "opencode", name: "Old account", authType: "apikey", apiKey: "test",
    providerSpecificData: { enabledModels: ["old-model"] },
  });
  const db = await getAdapter();
  db.run("INSERT INTO cachedProviderModels (providerId, modelId, kind, ownedBy, updatedAt) VALUES (?, ?, ?, ?, ?)",
    ["mmf", "mmf/mimo-auto", "llm", "mmf", Date.now()]);
  await addCustomModel({ providerAlias: "mmf", id: "mimo-auto", type: "llm" });
  await setModelAlias("legacy-shortcut", "mmf/mimo-auto");
  await createCombo({ name: "legacy-combo", models: ["mmf/mimo-auto", "legacy-shortcut"] });

  expect.soft((await (await GET()).json()).connections).toEqual([]);
  expect.soft(await (await getAliases()).json()).toEqual({ aliases: {} });
  expect.soft(await (await getCustomModels()).json()).toEqual({ models: [] });
  expect.soft((await (await getCombos()).json()).combos[0].models).toEqual([]);
  expect.soft(await buildModelsList(["llm"], { skipDynamicFetch: true })).toEqual([]);
  expect((await getModelInfo("oc/old-model")).provider).toBeNull();
  expect((await getModelInfo("legacy-shortcut")).provider).toBeNull();
});

it("keeps compatible node models addressable by their prefix and stored alias", async () => {
  const { createProviderNode, createProviderConnection, setModelAlias } = await import("@/lib/localDb");
  const { buildModelsList, invalidateAllowedModelsCache } = await import("@/sse/services/allowedModels.js");
  const { getModelInfo } = await import("@/sse/services/model.js");
  invalidateAllowedModelsCache();
  const node = await createProviderNode({
    id: "openai-compatible-chat-test", type: "openai-compatible", name: "Custom", prefix: "custom",
    apiType: "chat", baseUrl: "https://example.test/v1",
  });
  await createProviderConnection({
    provider: node.id, name: "Upstream", authType: "apikey", apiKey: "test",
    providerSpecificData: { prefix: node.prefix, enabledModels: ["upstream-model"] },
  });
  await setModelAlias("favorite", "custom/upstream-model");

  expect((await buildModelsList(["llm"], { skipDynamicFetch: true })).map((model) => model.id))
    .toContain("custom/upstream-model");
  expect(await getModelInfo("custom/upstream-model")).toMatchObject({ provider: node.id, model: "upstream-model" });
  expect(await getModelInfo("favorite")).toMatchObject({ provider: node.id, model: "upstream-model" });
});

it("keeps usage totals while displaying historical built-in providers generically", async () => {
  const { getUsageStats, saveRequestUsage } = await import("@/lib/db/repos/usageRepo.js");
  await saveRequestUsage({ provider: "opencode", model: "historical-model", tokens: { prompt_tokens: 12, completion_tokens: 3 }, status: "ok" });

  for (const period of ["24h", "7d"]) {
    const totals = await getUsageStats(period);
    expect(totals.totalRequests).toBe(1);
    expect(totals.totalPromptTokens + totals.totalCompletionTokens).toBe(15);
    expect(Object.values(totals.byModel).map((model) => model.provider)).toEqual(["Retired provider"]);
  }
});
