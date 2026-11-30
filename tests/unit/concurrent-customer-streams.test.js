import { afterAll, beforeAll, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const originalDataDir = process.env.DATA_DIR;
let tempDir;
let db;
let post;
const provider = "openai-compatible-chat-benchmark";
const model = "chat-test";
const comboAttempts = vi.hoisted(() => []);

vi.mock("open-sse/executors/index.js", () => ({
  getExecutor: (providerId) => ({
    async execute({ body }) {
      const text = body.messages.at(-1).content;
      if (text === "Reply 3 via combo") {
        comboAttempts.push(providerId);
        if (comboAttempts.length < 3) {
          return { response: Response.json({ error: { message: "Temporary upstream failure" } }, { status: 500 }), transformedBody: body };
        }
      }
      const sequence = Number(text.split(" ")[1]);
      const usage = { prompt_tokens: 80, completion_tokens: 12 + sequence, prompt_tokens_details: { cached_tokens: 30 } };
      const events = [
        { choices: [{ index: 0, delta: { content: text } }] },
        { choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage },
      ];
      const wire = events.map(event => "data: " + JSON.stringify(event) + "\n\n").join("") + "data: [DONE]\n\n";
      return { response: new Response(wire, { headers: { "Content-Type": "text/event-stream" } }), transformedBody: body };
    },
  }),
}));

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "router-stream-customers-"));
  process.env.DATA_DIR = tempDir;
  db = await import("@/lib/db/index.js");
  ({ POST: post } = await import("@/app/api/v1/chat/completions/route.js"));
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Unexpected external request"); }));
  await db.updateSettings({ enableObservability2: false });
  await db.createProviderNode({ id: provider, prefix: provider, type: "openai-compatible", apiType: "chat", name: "Test" });
  await db.createProviderConnection({
    provider, name: "Test", authType: "apikey", apiKey: "test",
    providerSpecificData: { prefix: provider, apiType: "chat", enabledModels: [model] },
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
  global._dbAdapter?.instance?.close();
  delete global._dbAdapter;
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

it("streams each customer's reply and records their cached and output tokens under concurrent load", async () => {
  const customers = await Promise.all(Array.from({ length: 4 }, (_, i) => db.createCustomer({
    name: "Customer " + i, email: "customer" + i + "@example.test", tokenQuota: 100000,
  })));
  await Promise.all(Array.from({ length: 16 }, async (_, i) => {
    const customer = customers[i % customers.length];
    const content = "Reply " + i;
    const response = await post(new Request("http://localhost/v1/chat/completions", {
      method: "POST", headers: { Authorization: "Bearer " + customer.apiKey },
      body: JSON.stringify({ model: provider + "/" + model, messages: [{ role: "user", content }], stream: true }),
    }));
    const wire = await response.text();
    expect(response.status, wire).toBe(200);
    expect(wire).toContain(JSON.stringify(content));
    expect(wire.match(/data: \[DONE\]/g)).toHaveLength(1);
  }));
  for (const [index, customer] of customers.entries()) {
    await vi.waitFor(async () => {
      const rows = await db.getUsageHistory({ customerId: customer.id });
      expect(rows).toHaveLength(4);
      for (const row of rows) {
        expect(row.tokens).toMatchObject({ prompt_tokens: 80, cached_tokens: 30 });
      }
      const outputs = rows.map(row => row.tokens.completion_tokens).sort((a, b) => a - b);
      expect(outputs).toEqual([12 + index, 16 + index, 20 + index, 24 + index]);
      const remaining = 100000 - 4 * 80 - outputs.reduce((sum, value) => sum + value, 0);
      expect(await db.getCustomerById(customer.id, { includeTokenPacks: true })).toMatchObject({
        remainingTokens: remaining, pendingTokens: 0, tokenPacks: [{ tokens: 100000, remainingTokens: remaining }],
      });
    });
    const customerActivity = await db.getActiveRequests(customer.id);
    expect(customerActivity.activeRequests).toEqual([]);
    expect(customerActivity.recentRequests).toHaveLength(4);
    expect(customerActivity.recentRequests.every((row) => row.customerName === customer.name)).toBe(true);
  }

  const { recentRequests } = await db.getActiveRequests();
  expect(recentRequests).toHaveLength(16);
  expect(new Set(recentRequests.map((row) => row.customerName))).toEqual(new Set(customers.map((customer) => customer.name)));
  for (const row of recentRequests) {
    expect(row.cachedTokens).toBe(30);
    expect(typeof row.ttftMs).toBe("number");
    expect(row.ttftMs).toBeGreaterThanOrEqual(0);
    expect(row.latencyMs).toBeGreaterThanOrEqual(row.ttftMs);
  }

});

it("shares the admin-configured rolling limit across keys and inference endpoints", async () => {
  const { PATCH } = await import("@/app/api/customers/route.js");
  const { POST: embed } = await import("@/app/api/v1/embeddings/route.js");
  const customer = await db.createCustomer({ name: "Rate-limited", tokenQuota: null });
  const second = await db.createApiKey("Second key", "test-machine", customer.id);
  const bulkRequest = (limit) => PATCH(new Request("http://localhost/api/customers", {
    method: "PATCH", body: JSON.stringify({ requestsPerMinute: limit }),
  }));
  expect((await bulkRequest(0)).status).toBe(400);
  expect((await bulkRequest(1)).status).toBe(200);
  expect(await db.getCustomerById(customer.id)).toMatchObject({ requestsPerMinute: 1 });

  const replies = await Promise.all([chatRequest(customer.apiKey, "Reply 21"), chatRequest(second.key, "Reply 22")]);
  expect(replies.map((reply) => reply.status).sort()).toEqual([200, 429]);
  await Promise.all(replies.map((reply) => reply.text()));
  const limited = await embed(new Request("http://localhost/v1/embeddings", {
    method: "POST", headers: { Authorization: "Bearer " + second.key },
    body: JSON.stringify({ model: provider + "/" + model, input: "test" }),
  }));
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect(Number(limited.headers.get("Retry-After"))).toBeLessThanOrEqual(60);

  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
  try {
    const response = await chatRequest(second.key, "Reply 23");
    expect(response.status).toBe(200);
    await response.text();
  } finally {
    clock.mockRestore();
  }
  expect((await bulkRequest(null)).status).toBe(200);
});

it("applies SuperUser through the admin route and bypasses expiry, RPM, balance, and ACL in chat", async () => {
  const { PUT } = await import("@/app/api/customers/[id]/route.js");
  const customer = await db.createCustomer({ name: "Super", tokenQuota: 1, requestsPerMinute: 1 });
  const key = await db.validateApiKey(customer.apiKey);
  await db.updateApiKey(key.id, { allowedProviders: [] });

  const denied = await chatRequest(customer.apiKey, "Reply 30");
  expect(denied.status).toBe(403);
  const { getAdapter } = await import("@/lib/db/driver.js");
  const adapter = await getAdapter();
  adapter.run("UPDATE customers SET activeUntil = ? WHERE id = ?", [Date.now() - 1, customer.id]);
  expect((await chatRequest(customer.apiKey, "Reply 31")).status).toBe(401);
  const setSuperUser = (isSuperUser) => PUT(new Request("http://localhost/api/customers/" + customer.id, {
    method: "PUT", body: JSON.stringify({ isSuperUser }),
  }), { params: { id: customer.id } });
  expect((await setSuperUser("true")).status).toBe(400);
  expect((await setSuperUser(true)).status).toBe(200);
  for (const content of ["Reply 32", "Reply 33"]) {
    const response = await chatRequest(customer.apiKey, content);
    expect(response.status).toBe(200);
    await response.text();
  }
  const updated = await db.getCustomerById(customer.id, { includeTokenPacks: true });
  expect(updated).toMatchObject({
    isSuperUser: true, requestsPerMinute: 1, remainingTokens: null, activeUntil: null,
    tokenPacks: [{ remainingTokens: 1 }],
  });
  expect((await setSuperUser(false)).status).toBe(200);
  expect((await chatRequest(customer.apiKey, "Reply 34")).status).toBe(401);

  await setSuperUser(true);
  await db.updateCustomer(customer.id, { isActive: false, banReason: "Test ban" });
  expect((await chatRequest(customer.apiKey, "Reply 35")).status).toBe(401);
});


it("returns token insufficiency ahead of RPM without consuming a slot on token rejection", async () => {
  const customer = await db.createCustomer({ name: "Quota priority", tokenQuota: 1, requestsPerMinute: 1 });
  const assertTokenError = async () => {
    const response = await chatRequest(customer.apiKey, "Reply 40");
    expect(response.status).toBe(429);
    expect((await response.json()).error.message).toBe("Insufficient token balance");
    expect(response.headers.has("Retry-After")).toBe(false);
  };

  await assertTokenError();
  await db.updateCustomer(customer.id, { unlimitedTokens: true });
  const admitted = await chatRequest(customer.apiKey, "Reply 41");
  expect(admitted.status).toBe(200);
  await admitted.text();

  await db.updateCustomer(customer.id, { tokenQuota: 0 });
  await assertTokenError();

  await db.updateCustomer(customer.id, { tokenQuota: 100000 });
  const rateLimited = await chatRequest(customer.apiKey, "Reply 42");
  expect(rateLimited.status).toBe(429);
  expect((await rateLimited.json()).error.message).toContain("requests per minute");
  expect(rateLimited.headers.has("Retry-After")).toBe(true);
  expect(await db.getCustomerById(customer.id)).toMatchObject({ remainingTokens: 100000, pendingTokens: 0 });
});

function chatRequest(apiKey, content) {
  return post(new Request("http://localhost/v1/chat/completions", {
    method: "POST", headers: { Authorization: "Bearer " + apiKey },
    body: JSON.stringify({ model: provider + "/" + model, messages: [{ role: "user", content }], stream: true }),
  }));
}

it("lists an allowed combo and attributes its fallback stream to the customer key", async () => {
  const customer = await db.createCustomer({ name: "Combo customer", tokenQuota: 100000 });
  const name = "customer-fallback";
  const { POST: createCombo } = await import("@/app/api/combos/route.js");
  const created = await createCombo(new Request("http://localhost/api/combos", {
    method: "POST",
    body: JSON.stringify({ name, models: [provider + "/missing", provider + "/" + model] }),
  }));
  expect(created.status).toBe(201);
  const { GET: listModels } = await import("@/app/api/v1/models/route.js");
  const headers = { Authorization: "Bearer " + customer.apiKey, "x-9r-internal-models-fetch": "1" };
  const comboId = "combo/" + name;
  const list = async () => {
    const response = await listModels(new Request("http://localhost/v1/models", { headers }));
    expect(response.status).toBe(200);
    return (await response.json()).data.map(entry => entry.id);
  };
  const chat = (id) => post(new Request("http://localhost/v1/chat/completions", {
    method: "POST", headers,
    body: JSON.stringify({ model: id, messages: [{ role: "user", content: "Reply 2" }], stream: true }),
  }));

  expect(await list()).not.toContain(comboId);
  const denied = await chat(comboId);
  expect(denied.status).toBe(403);

  const key = (await db.getApiKeys()).find(entry => entry.customerId === customer.id);
  const { PUT: updateKey } = await import("@/app/api/keys/[id]/route.js");
  const updated = await updateKey(new Request("http://localhost/api/keys/" + key.id, {
    method: "PUT", body: JSON.stringify({ allowedCombos: [name] }),
  }), { params: { id: key.id } });
  expect(updated.status).toBe(200);
  expect(await list()).toContain(comboId);

  for (const id of [comboId, name]) {
    const response = await chat(id);
    const wire = await response.text();
    expect(response.status, wire).toBe(200);
    expect(wire).toContain("Reply 2");
    expect(wire.match(/data: \[DONE\]/g)).toHaveLength(1);
  }

  await vi.waitFor(async () => {
    const rows = await db.getUsageHistory({ customerId: customer.id });
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({ provider, model, tokens: {
        prompt_tokens: 80, completion_tokens: 14, cached_tokens: 30,
      } });
    }
    const { byApiKey } = await db.getUsageStats("today", customer.id);
    expect(byApiKey[JSON.stringify([key.id, model, provider])]).toMatchObject({ requests: 2, cachedTokens: 60 });
    expect(await db.getCustomerById(customer.id)).toMatchObject({ remainingTokens: 99812, pendingTokens: 0 });
  });
});

it("publishes one name and retries the original provider after the combo fails", async () => {
  const backup = "openai-compatible-combo-backup";
  await db.createProviderNode({ id: backup, prefix: backup, type: "openai-compatible", apiType: "chat", name: "Backup" });
  await db.createProviderConnection({
    provider: backup, name: "Backup", authType: "apikey", apiKey: "test",
    providerSpecificData: { prefix: backup, apiType: "chat", enabledModels: [model] },
  });
  const { POST: createCombo } = await import("@/app/api/combos/route.js");
  const result = await createCombo(new Request("http://localhost/api/combos", {
    method: "POST", body: JSON.stringify({ name: model, models: [provider + "/" + model, backup + "/" + model] }),
  }));
  expect(result.status).toBe(201);
  const customer = await db.createCustomer({ name: "Single model customer", tokenQuota: 100000, requestsPerMinute: 1 });
  const key = (await db.getApiKeys()).find(entry => entry.customerId === customer.id);
  const { GET: listModels } = await import("@/app/api/v1/models/route.js");
  const headers = { Authorization: "Bearer " + customer.apiKey, "x-9r-internal-models-fetch": "1" };
  const list = async () => (await (await listModels(new Request("http://localhost/v1/models", { headers }))).json()).data
    .map(entry => entry.id).filter(id => id === model || id.endsWith("/" + model));
  expect(await list()).toEqual(expect.arrayContaining([provider + "/" + model, backup + "/" + model]));
  await db.updateApiKey(key.id, { allowedCombos: [model] });
  expect(await list()).toEqual([model]);

  const response = await post(new Request("http://localhost/v1/chat/completions", {
    method: "POST", headers,
    body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply 3 via combo" }], stream: true }),
  }));
  const wire = await response.text();
  expect(response.status, wire).toBe(200);
  expect(wire).toContain("Reply 3 via combo");
  expect(comboAttempts).toEqual([provider, backup, provider]);
});
