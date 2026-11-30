import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tempDir;
const originalDataDir = process.env.DATA_DIR;

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-customers-"));
  process.env.DATA_DIR = tempDir;
  delete global._dbAdapter;
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;
});

describe("customer accounts", () => {
  it("edits one pack, rejects stale and foreign balances, and preserves a suspended expiry through customer unban", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T00:00:00.000Z"));
    const db = await import("@/lib/db/index.js");
    const { PUT } = await import("@/app/api/customers/[id]/route.js");
    const customer = await db.createCustomer({ name: "Managed pack", firstTokenPack: { tokens: 100, activeDays: 3 } });
    const other = await db.createCustomer({ name: "Other customer", tokenQuota: 200 });
    const read = () => db.getCustomerById(customer.id, { includeTokenPacks: true });
    const [pack] = (await read()).tokenPacks;
    const edit = (changes, id = customer.id) => PUT(new Request(`http://localhost/api/customers/${id}`, {
      method: "PUT", body: JSON.stringify({ updateTokenPack: { id: pack.id, ...changes } }),
    }), { params: Promise.resolve({ id }) });
    expect((await edit({ suspended: true }, other.id)).status).toBe(400);
    expect((await edit({ remainingTokens: 60, expectedRemainingTokens: 100, activeDays: 2, suspended: true })).status).toBe(200);
    expect((await edit({ remainingTokens: 90, expectedRemainingTokens: 100 })).status).toBe(400);
    expect(await read()).toMatchObject({ remainingTokens: 0, tokenPacks: [{ tokens: 100, remainingTokens: 60, status: "suspended" }] });
    expect(await db.reserveCustomerQuota(customer.id, { input: "hi" }, "embedding")).toMatchObject({ allowed: false });
    await db.updateCustomer(customer.id, { isActive: false });
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
    await db.updateCustomer(customer.id, { isActive: true });
    await db.importDb(await db.exportDb());
    expect(await read()).toMatchObject({ remainingTokens: 0, tokenPacks: [{ suspended: true, remainingActiveMs: 172800000 }] });
    expect((await edit({ suspended: false })).status).toBe(200);
    expect(await read()).toMatchObject({ remainingTokens: 60, tokenPacks: [{ status: "active", expiresAt: "2026-12-03T00:00:00.000Z" }] });
    expect(await db.reserveCustomerQuota(customer.id, { input: "hi" }, "embedding")).toMatchObject({ allowed: true });
  });
  it("gives existing keys chat and embeddings even if a legacy update supplies service kinds", async () => {
    const { createApiKey, validateApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const { getAdapter } = await import("@/lib/db/driver.js");
    const { PUT } = await import("@/app/api/keys/[id]/route.js");
    const key = await createApiKey("Legacy policy", "test-machine");
    const db = await getAdapter();
    db.run("UPDATE apiKeys SET allowedKinds = '[]' WHERE id = ?", [key.id]);

    expect((await validateApiKey(key.key)).allowedKinds).toEqual(["llm", "embedding"]);
    const response = await PUT(new Request(`http://localhost/api/keys/${key.id}`, {
      method: "PUT",
      body: JSON.stringify({ allowedKinds: ["image"], allowedProviders: ["openai"] }),
    }), { params: Promise.resolve({ id: key.id }) });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      key: { allowedKinds: ["llm", "embedding"], allowedProviders: ["openai"] },
    });
  });

  it("creates a customer with one restricted API key without a password", async () => {
    const { createCustomer, getCustomerKeys } = await import("@/lib/db/repos/customersRepo.js");
    const { getApiKeys, validateApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const customer = await createCustomer({
      name: "Example Customer",
      email: " USER@example.com ",
      tokenQuota: 5000,
    });

    expect(customer.email).toBe("user@example.com");
    expect(customer.apiKey).toMatch(/^skc_[A-Za-z0-9_-]{43}$/);
    expect(await getCustomerKeys(customer.id)).toHaveLength(1);
    expect(await getApiKeys()).toContainEqual(expect.objectContaining({ customerId: customer.id }));
    expect(await validateApiKey(customer.apiKey)).toMatchObject({
      customerId: customer.id,
      allowedCombos: [],
      allowedKinds: ["llm", "embedding"],
    });
    const { updateCustomer } = await import("@/lib/db/repos/customersRepo.js");
    await updateCustomer(customer.id, { isActive: false });
    expect(await validateApiKey(customer.apiKey)).toBeNull();
  });

  it("keeps the legacy POST /api/keys { name } contract for CLI clients", async () => {
    const { POST } = await import("@/app/api/keys/route.js");
    const response = await POST(new Request("http://localhost/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "CLI key" }),
    }));
    const result = await response.json();
    expect(response.status).toBe(201);
    expect(result).toMatchObject({ name: "CLI key", id: expect.any(String), machineId: expect.any(String) });
    expect(result.key).toMatch(/^sk-/);
    expect(result.customerId).toEqual(expect.any(String));
    const { getCustomerById, reserveCustomerQuota } = await import("@/lib/db/repos/customersRepo.js");
    expect(await getCustomerById(result.customerId)).toMatchObject({ name: "CLI key", email: null, tokenQuota: null });
    const body = { messages: [{ role: "user", content: "Hello" }] };
    expect(await reserveCustomerQuota(result.customerId, body)).toEqual({ allowed: true });
    expect(body).not.toHaveProperty("max_tokens");
  });

  it("migrates a v9 key and its usage, then edits and revokes it through the key API", async () => {
    const { getAdapter } = await import("@/lib/db/driver.js");
    const db = await getAdapter();
    db.exec("ALTER TABLE customers ADD COLUMN passwordHash TEXT NOT NULL DEFAULT ''");
    const existingAt = new Date().toISOString();
    db.run(`INSERT INTO customers(id, email, name, passwordHash, tokenQuota, createdAt, updatedAt)
      VALUES('existing-customer', 'existing@example.com', 'Existing', 'legacy-hash', 100, ?, ?)`, [existingAt, existingAt]);
    const secret = "sk-legacy-customer-test";
    db.run(`INSERT INTO apiKeys(id, key, name, machineId, isActive, createdAt, allowedProviders)
      VALUES('legacy-id', ?, 'Legacy client', 'legacy-machine', 1, ?, '["openai"]')`, [secret, new Date().toISOString()]);
    const { saveRequestUsage } = await import("@/lib/db/index.js");
    await saveRequestUsage({
      provider: "openai",
      model: "gpt-test",
      apiKey: secret,
      tokens: { prompt_tokens: 17, completion_tokens: 8 },
      status: "success",
    });
    db.run(`UPDATE _meta SET value = '9' WHERE key = 'schemaVersion'`);
    db.close();
    delete global._dbAdapter;
    vi.resetModules();

    const { validateApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const { getCustomerUsage, getCustomerById } = await import("@/lib/db/repos/customersRepo.js");
    const migrated = await validateApiKey(secret);
    const { getAdapter: getMigratedAdapter } = await import("@/lib/db/driver.js");
    const migratedDb = await getMigratedAdapter();
    expect(migratedDb.all("PRAGMA table_info(customers)").map(({ name }) => name)).not.toContain("passwordHash");
    expect(await getCustomerById("existing-customer")).toMatchObject({ email: "existing@example.com", tokenQuota: 100 });
    const { exportDb } = await import("@/lib/db/index.js");
    expect((await exportDb()).customers.find(({ id }) => id === "existing-customer")).not.toHaveProperty("passwordHash");
    expect(migrated).toMatchObject({ id: "legacy-id", key: secret, allowedProviders: ["openai"], customerId: expect.any(String) });
    expect(await getCustomerById(migrated.customerId)).toMatchObject({ email: null, tokenQuota: null });
    expect(await getCustomerUsage(migrated.customerId)).toMatchObject({
      totals: { tokens: 25 },
      records: [expect.objectContaining({ model: "gpt-test" })],
    });

    const { PUT, DELETE } = await import("@/app/api/keys/[id]/route.js");
    const url = "http://localhost/api/keys/legacy-id";
    const context = { params: Promise.resolve({ id: migrated.id }) };
    const update = (body) => PUT(new Request(url, { method: "PUT", body: JSON.stringify(body) }), context);

    expect((await update({ allowedProviders: [], customer: { email: "invalid" } })).status).toBe(400);
    expect((await update({ customer: { password: "retired-password" } })).status).toBe(400);
    expect(await validateApiKey(secret)).toMatchObject({ allowedProviders: ["openai"] });

    const response = await update({
      name: "Legacy customer",
      allowedProviders: ["anthropic"],
      customer: { name: "Legacy customer", email: "legacy@example.com", tokenQuota: 5000 },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ key: { key: secret, allowedProviders: ["anthropic"] }, customer: { tokenQuota: 5000 } });

    expect((await DELETE(new Request(url, { method: "DELETE" }), context)).status).toBe(200);
    expect(await validateApiKey(secret)).toBeNull();
    expect(await getCustomerById(migrated.customerId)).toBeNull();
    expect((await getCustomerUsage(migrated.customerId)).totals.tokens).toBe(25);
  });

  it("creates the customer and key together through the dashboard endpoint", async () => {
    const { POST } = await import("@/app/api/keys/route.js");
    const { validateApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const request = new Request("http://localhost/api/keys", {
      method: "POST",
      body: JSON.stringify({ name: "Acme", email: "acme@example.com", tokenQuota: 3000 }),
    });
    const response = await POST(request);
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result.customer).toMatchObject({ email: "acme@example.com", tokenQuota: 3000 });
    expect(await validateApiKey(result.key)).toMatchObject({ customerId: result.customer.id, name: "Acme" });
  });

  it("rotates a customer API key and invalidates the previous secret", async () => {
    const { createCustomer, getCustomerKeys } = await import("@/lib/db/repos/customersRepo.js");
    const { rotateApiKey, validateApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const customer = await createCustomer({ name: "Rotate", email: "rotate@example.com", tokenQuota: 2000 });
    const keyBefore = customer.apiKey;
    const keyId = (await getCustomerKeys(customer.id))[0].id;
    const rotated = await rotateApiKey(keyId);

    expect(rotated.key).toMatch(/^skc_[A-Za-z0-9_-]{43}$/);
    expect(rotated.key).not.toBe(keyBefore);
    expect(await validateApiKey(keyBefore)).toBeNull();
    expect(await validateApiKey(rotated.key)).toMatchObject({ customerId: customer.id });
  });

  it("reserves the remaining token balance atomically across parallel requests", async () => {
    const { createCustomer, listCustomers, reserveCustomerQuota, releaseCustomerQuotaReservation } = await import("@/lib/db/repos/customersRepo.js");
    const customer = await createCustomer({ name: "Quota", email: "quota@example.com", tokenQuota: 2000 });
    const firstBody = { messages: [{ role: "user", content: "hello" }], max_tokens: 99999 };
    const secondBody = { messages: [{ role: "user", content: "hello" }], max_tokens: 99999 };
    const [first, second] = await Promise.all([
      reserveCustomerQuota(customer.id, firstBody),
      reserveCustomerQuota(customer.id, secondBody),
    ]);

    expect([first.allowed, second.allowed].filter(Boolean)).toHaveLength(1);
    const reservation = first.allowed ? first : second;
    const boundedBody = first.allowed ? firstBody : secondBody;
    expect(reservation.reserved).toBe(2000);
    expect(await listCustomers()).toContainEqual(expect.objectContaining({ id: customer.id, email: "quota@example.com", tokenQuota: 2000, usedTokens: 0, pendingTokens: 2000 }));
    expect(boundedBody.max_tokens).toBeLessThan(99999);
    expect((await reserveCustomerQuota(customer.id, { messages: [{ role: "user", content: "again" }], max_tokens: 50 })).allowed).toBe(false);
    await releaseCustomerQuotaReservation(reservation.id);
    expect(await listCustomers()).toContainEqual(expect.objectContaining({ id: customer.id, pendingTokens: 0 }));
    expect((await reserveCustomerQuota(customer.id, { messages: [{ role: "user", content: "again" }], max_tokens: 50 })).allowed).toBe(true);
  });

  it("attributes recorded usage to its owner and keeps customer views isolated", async () => {
    const dbApi = await import("@/lib/db/index.js");
    const { createCustomer } = await import("@/lib/db/repos/customersRepo.js");
    const a = await createCustomer({ name: "A", email: "a@example.com", tokenQuota: 10000 });
    const b = await createCustomer({ name: "B", email: "b@example.com", tokenQuota: 10000 });
    await dbApi.saveRequestUsage({ provider: "", model: "", apiKey: a.apiKey, tokens: { prompt_tokens: 120, completion_tokens: 30 }, status: "success" });
    await dbApi.saveRequestUsage({ provider: "", model: "", apiKey: b.apiKey, tokens: { prompt_tokens: 15, completion_tokens: 5 }, status: "success" });

    const { getCustomerUsage } = await import("@/lib/db/repos/customersRepo.js");
    const usageA = await getCustomerUsage(a.id);
    const usageB = await getCustomerUsage(b.id);
    expect(usageA.totals.tokens).toBe(150);
    expect(usageA.records).toHaveLength(1);
    expect(usageB.totals.tokens).toBe(20);
    expect(usageB.records).toHaveLength(1);
  });

  it("freezes tokens and the exact remaining duration across a ban and rejects an expired key", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T00:00:00.000Z"));
    const { POST } = await import("@/app/api/keys/route.js");
    const { PUT } = await import("@/app/api/keys/[id]/route.js");
    const { getApiKeys, validateApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const { getCustomerById, reserveCustomerQuota } = await import("@/lib/db/repos/customersRepo.js");
    const { saveRequestUsage, getUsageHistory } = await import("@/lib/db/repos/usageRepo.js");
    const request = (method, body) => new Request("http://localhost/api/keys", { method, body: JSON.stringify(body) });
    const response = await POST(request("POST", {
      name: "Ban test", email: "ban@example.com", tokenQuota: 2000, activeDays: 3,
    }));
    expect(response.status).toBe(201);
    const { apiKey, customer } = await response.json();
    expect(customer.activeUntil).toBe("2026-11-28T00:00:00.000Z");
    const [key] = await getApiKeys();
    const context = { params: Promise.resolve({ id: key.id }) };
    const body = () => ({ messages: [{ role: "user", content: "hello" }], max_tokens: 20 });
    vi.setSystemTime(new Date("2026-11-25T12:00:00.000Z"));
    const inFlight = await reserveCustomerQuota(customer.id, body(), "llm", "", key);
    expect(inFlight.id).toEqual(expect.any(String));
    expect((await PUT(request("PUT", { customer: { isActive: false, banReason: "  Payment review  " } }), context)).status).toBe(200);
    expect(await validateApiKey(apiKey)).toBeNull();
    expect(await validateApiKey(apiKey, { includeBanned: true })).toMatchObject({ banned: true, banReason: "Payment review" });
    expect(await validateApiKey(apiKey + "wrong", { includeBanned: true })).toBeNull();
    expect(await reserveCustomerQuota(customer.id, body(), "llm", "", key)).toMatchObject({ reason: "access_denied", banReason: "Payment review" });

    vi.setSystemTime(new Date("2026-12-05T12:00:00.000Z"));
    expect(await getCustomerById(customer.id)).toMatchObject({
      status: "banned", remainingTokens: 2000, remainingActiveMs: 216_000_000,
    });
    expect((await PUT(request("PUT", { customer: { isActive: true } }), context)).status).toBe(200);
    expect(await validateApiKey(apiKey)).toMatchObject({ id: key.id });
    expect(await saveRequestUsage({
      apiKey, quotaReservationId: inFlight.id, tokens: { prompt_tokens: 20, completion_tokens: 10 },
    })).toBe(true);
    expect(await getUsageHistory({ customerId: customer.id })).toHaveLength(1);
    expect(await getCustomerById(customer.id)).toMatchObject({
      status: "active", activeUntil: "2026-12-08T00:00:00.000Z", remainingTokens: 2000, banReason: null,
    });
    vi.setSystemTime(new Date("2026-12-08T00:00:00.000Z"));
    expect(await validateApiKey(apiKey)).toBeNull();
    expect(await getCustomerById(customer.id)).toMatchObject({ status: "expired", remainingTokens: 2000 });
    await PUT(request("PUT", { customer: { isActive: false } }), context);
    await PUT(request("PUT", { customer: { isActive: true } }), context);
    expect(await validateApiKey(apiKey)).toBeNull();
    expect((await PUT(request("PUT", { customer: { activeUntil: null } }), context)).status).toBe(200);
    expect(await validateApiKey(apiKey)).toMatchObject({ id: key.id });
  });

  it("creates a customer without contact and can set or clear a non-email contact", async () => {
    const { POST } = await import("@/app/api/keys/route.js");
    const { PUT } = await import("@/app/api/customers/[id]/route.js");
    const request = (method, body) => new Request("http://localhost/api/keys", { method, body: JSON.stringify(body) });
    const created = await POST(request("POST", { name: "Optional contact", tokenQuota: 1000000, activeDays: 7 }));
    expect(created.status).toBe(201);
    const { customer } = await created.json();
    expect(customer).toMatchObject({ email: null, contact: null, tokenQuota: 1000000 });
    const context = { params: Promise.resolve({ id: customer.id }) };
    const updated = await PUT(request("PUT", { contact: "  @example_handle  " }), context);
    expect((await updated.json()).customer.contact).toBe("@example_handle");
    const cleared = await PUT(request("PUT", { contact: "" }), context);
    expect((await cleared.json()).customer.contact).toBeNull();
    expect((await PUT(request("PUT", { isActive: false, banReason: "   " }), context)).status).toBe(400);
  });

  it("keeps each purchase, spends oldest first, and credits each purchase ID once", async () => {
    const { GET, PUT } = await import("@/app/api/customers/[id]/route.js");
    const { createCustomer, reserveCustomerQuota } = await import("@/lib/db/repos/customersRepo.js");
    const { saveRequestUsage } = await import("@/lib/db/repos/usageRepo.js");
    const customer = await createCustomer({ name: "Packs", email: "packs@example.com", tokenQuota: 2000 });
    const url = `http://localhost/api/customers/${customer.id}`;
    const context = { params: Promise.resolve({ id: customer.id }) };
    const add = (purchaseId, tokens) => PUT(new Request(url, {
      method: "PUT", body: JSON.stringify({ addTokens: { purchaseId, tokens } }),
    }), context);
    const responses = await Promise.all([add("purchase-a", 2000), add("purchase-a", 2000), add("purchase-b", 3000)]);
    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect((await add("purchase-b", 1000)).status).toBe(400);
    const read = async () => (await (await GET(new Request(url), context)).json()).customer;
    expect((await read()).tokenPacks.map(({ tokens }) => tokens)).toEqual([3000, 2000, 2000]);
    const reservation = await reserveCustomerQuota(customer.id, { input: "hello" }, "embedding");
    const usage = {
      apiKey: customer.apiKey, quotaReservationId: reservation.id,
      tokens: { prompt_tokens: 2100, completion_tokens: 0, cached_tokens: 600 },
    };
    await Promise.all([saveRequestUsage(usage), saveRequestUsage({ ...usage })]);
    expect(await read()).toMatchObject({
      remainingTokens: 4900,
      tokenPacks: [
        { tokens: 3000, remainingTokens: 3000 },
        { tokens: 2000, remainingTokens: 1900 },
        { tokens: 2000, remainingTokens: 0 },
      ],
    });
  });

  it("registers the first pack independently and spends active packs in purchase order", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T00:00:00.000Z"));
    const { POST } = await import("@/app/api/keys/route.js");
    const { GET, PUT } = await import("@/app/api/customers/[id]/route.js");
    const { listCustomers, reserveCustomerQuota } = await import("@/lib/db/repos/customersRepo.js");
    const { saveRequestUsage } = await import("@/lib/db/repos/usageRepo.js");
    const created = await POST(new Request("http://localhost/api/keys", {
      method: "POST", body: JSON.stringify({ name: "Pack validity", firstTokenPack: { tokens: 1200, activeDays: 2 } }),
    }));
    expect(created.status).toBe(201);
    const { customer, apiKey } = await created.json();
    expect(customer).toMatchObject({ activeUntil: null, remainingTokens: 1200 });
    expect(await listCustomers()).toMatchObject([{ lastOrderAt: null }]);
    const url = `http://localhost/api/customers/${customer.id}`;
    const context = { params: Promise.resolve({ id: customer.id }) };
    const add = (addTokens) => PUT(new Request(url, { method: "PUT", body: JSON.stringify({ addTokens }) }), context);
    const read = async () => (await (await GET(new Request(url), context)).json()).customer;
    const short = { purchaseId: "short", tokens: 1000, activeUntil: "2026-11-25T01:00:00.000Z" };
    expect((await add(short)).status).toBe(200);
    vi.setSystemTime(new Date("2026-11-25T00:01:00.000Z"));
    const latestOrder = await add({ purchaseId: "long", tokens: 900, activeUntil: "2026-12-02T00:00:00.000Z" });
    expect(latestOrder.status).toBe(200);
    expect((await latestOrder.json()).customer.lastOrderAt).toBe("2026-11-25T00:01:00.000Z");
    expect(await listCustomers()).toMatchObject([{ lastOrderAt: "2026-11-25T00:01:00.000Z" }]);
    expect((await read()).tokenPacks.map(({ expiresAt }) => expiresAt)).toEqual([
      "2026-12-02T00:00:00.000Z", "2026-11-25T01:00:00.000Z", "2026-11-27T00:00:00.000Z",
    ]);
    const use = async (tokens) => {
      const reservation = await reserveCustomerQuota(customer.id, { input: "hi" }, "embedding");
      expect(reservation.id).toEqual(expect.any(String));
      expect(await saveRequestUsage({ apiKey, quotaReservationId: reservation.id, tokens: { prompt_tokens: tokens } })).toBe(true);
    };
    await use(1600);
    expect((await read()).tokenPacks.map(({ remainingTokens }) => remainingTokens)).toEqual([900, 600, 0]);

    vi.setSystemTime(new Date("2026-11-25T01:00:00.000Z"));
    expect((await add(short)).status).toBe(200);
    expect((await add({ ...short, activeUntil: "2026-11-26" })).status).toBe(400);
    expect(await listCustomers()).toMatchObject([{ remainingTokens: 900 }]);
    expect(await reserveCustomerQuota(customer.id, { input: "x".repeat(1802) }, "embedding")).toMatchObject({
      allowed: false, remaining: 900,
    });
    await use(100);
    expect(await read()).toMatchObject({ remainingTokens: 800, tokenPacks: [
      { remainingTokens: 800, status: "active" }, { remainingTokens: 600, status: "expired" }, { remainingTokens: 0, status: "spent" },
    ] });

    vi.setSystemTime(new Date("2026-12-02T00:00:00.000Z"));
    expect(await reserveCustomerQuota(customer.id, { input: "hi" }, "embedding")).toMatchObject({ allowed: false, remaining: 0 });
    expect((await add({ purchaseId: "permanent", tokens: 10, activeUntil: null })).status).toBe(200);
    expect(await reserveCustomerQuota(customer.id, { input: "hi" }, "embedding")).toMatchObject({ allowed: true, remaining: 10 });
  });

  it("settles a request across expiry and carries actual usage overage into the next pack", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T00:00:00.000Z"));
    const { createCustomer, updateCustomer, reserveCustomerQuota, getCustomerById } = await import("@/lib/db/repos/customersRepo.js");
    const { saveRequestUsage } = await import("@/lib/db/repos/usageRepo.js");
    const { id, apiKey } = await createCustomer({ name: "In-flight expiry", firstTokenPack: {
      tokens: 1000, activeUntil: "2026-11-25T00:01:00.000Z",
    } });
    await updateCustomer(id, { addTokens: { purchaseId: "next", tokens: 50 } });
    const reserve = () => reserveCustomerQuota(id, { input: "hi" }, "embedding");
    const settle = (reservation, tokens) => saveRequestUsage({ apiKey, quotaReservationId: reservation.id, tokens: { prompt_tokens: tokens } });
    const early = await reserve();
    vi.setSystemTime(new Date("2026-11-25T00:01:00.000Z"));
    const late = await reserve();
    expect(late).toMatchObject({ allowed: true, remaining: 49 });
    expect(await settle(late, 60)).toBe(true);
    expect(await settle(early, 20)).toBe(true);
    await updateCustomer(id, { addTokens: { purchaseId: "covers-overage", tokens: 40 } });
    expect(await getCustomerById(id, { includeTokenPacks: true })).toMatchObject({ remainingTokens: 30, tokenPacks: [
      { remainingTokens: 30 }, { remainingTokens: 0 }, { remainingTokens: 980, status: "expired" },
    ] });
  });

  it("freezes each unexpired pack during a ban and retains its validity through backup", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T00:00:00.000Z"));
    const db = await import("@/lib/db/index.js");
    const { id } = await db.createCustomer({ name: "Paused packs", firstTokenPack: { tokens: 100, activeDays: 1 } });
    await db.updateCustomer(id, { addTokens: { purchaseId: "already-expired", tokens: 50, activeUntil: "2026-11-25T01:00:00.000Z" } });
    vi.setSystemTime(new Date("2026-11-25T12:00:00.000Z"));
    await db.updateCustomer(id, { isActive: false });
    vi.setSystemTime(new Date("2026-11-27T00:00:00.000Z"));
    await db.updateCustomer(id, { activeDays: 10, addTokens: { purchaseId: "added-during-ban", tokens: 150, activeDays: 7 } });
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
    const read = () => db.getCustomerById(id, { includeTokenPacks: true });
    const paused = await read();
    expect(paused).toMatchObject({ status: "banned", remainingTokens: 250, tokenPacks: [
      { status: "paused", remainingActiveMs: 604800000 }, { status: "expired" }, { status: "paused", remainingActiveMs: 43200000 },
    ] });
    await db.importDb(await db.exportDb());
    expect(await read()).toEqual(paused);
    await db.updateCustomer(id, { isActive: true });
    expect((await read()).tokenPacks.map(({ expiresAt }) => expiresAt)).toEqual([
      "2026-12-08T00:00:00.000Z", "2026-11-25T01:00:00.000Z", "2026-12-01T12:00:00.000Z",
    ]);
  });

  it("keeps version 14 packs and their separate API key deadline after migration", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T00:00:00.000Z"));
    const { getAdapter } = await import("@/lib/db/driver.js");
    const { createCustomer, updateCustomer } = await import("@/lib/db/repos/customersRepo.js");
    const { id } = await createCustomer({ name: "Legacy packs", tokenQuota: 1000, activeDays: 3 });
    await updateCustomer(id, { addTokens: { purchaseId: "legacy", tokens: 200 } });
    const db = await getAdapter();
    for (const column of ["expiresAt", "frozenAt", "purchasePeriod"]) {
      db.exec(`ALTER TABLE customerTokenPacks DROP COLUMN ${column}`);
    }
    db.run("UPDATE _meta SET value = '14' WHERE key = 'schemaVersion'");
    db.close();
    delete global._dbAdapter;
    vi.resetModules();

    const migrated = await import("@/lib/db/repos/customersRepo.js");
    expect(await migrated.updateCustomer(id, { addTokens: { purchaseId: "legacy", tokens: 200 } })).toMatchObject({
      activeUntil: "2026-11-28T00:00:00.000Z", remainingTokens: 1200,
    });
    expect(await migrated.getCustomerById(id, { includeTokenPacks: true })).toMatchObject({ tokenPacks: [
      { tokens: 200, expiresAt: null }, { tokens: 1000, expiresAt: null },
    ] });
  });

  it("supports a fixed date with unlimited tokens and preserves purchased packs across mode changes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T00:00:00.000Z"));
    const { createCustomer, getCustomerById, updateCustomer, reserveCustomerQuota } = await import("@/lib/db/repos/customersRepo.js");
    const { saveRequestUsage } = await import("@/lib/db/repos/usageRepo.js");
    const customer = await createCustomer({
      name: "Unlimited", email: "unlimited@example.com", tokenQuota: null, activeUntil: "2026-11-27",
    });
    expect(customer).toMatchObject({ tokenQuota: null, activeUntil: "2026-11-28T00:00:00.000Z" });
    await expect(updateCustomer(customer.id, { activeUntil: "2026-11-31" })).rejects.toThrow("Active period");
    await expect(updateCustomer(customer.id, { activeDays: 30, activeUntil: null })).rejects.toThrow("Active period");
    await updateCustomer(customer.id, { addTokens: { purchaseId: "banked-pack", tokens: 2000 } });
    const body = { messages: [{ content: "hello" }] };
    expect(await reserveCustomerQuota(customer.id, body)).toEqual({ allowed: true });
    expect(body.max_tokens).toBeUndefined();
    await updateCustomer(customer.id, { unlimitedTokens: false });
    await saveRequestUsage({ apiKey: customer.apiKey, quotaReservationId: null, tokens: { prompt_tokens: 300 } });
    expect(await getCustomerById(customer.id)).toMatchObject({ tokenQuota: 2000, remainingTokens: 2000 });
  });

  it("migrates the current monthly balance and round-trips the subscription and packs through backup", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T00:00:00.000Z"));
    const { getAdapter } = await import("@/lib/db/driver.js");
    const db = await getAdapter();
    db.exec("DROP TABLE customerTokenPacks");
    db.exec("DROP INDEX idx_uh_quota_reservation");
    db.exec("ALTER TABLE usageHistory DROP COLUMN quotaReservationId");
    db.exec("ALTER TABLE customers DROP COLUMN tokenBalance");
    db.exec("ALTER TABLE customers DROP COLUMN activeUntil");
    db.exec("ALTER TABLE customers DROP COLUMN bannedAt");
    db.exec("ALTER TABLE quotaReservations DROP COLUMN billable");
    db.run("UPDATE _meta SET value = '11' WHERE key = 'schemaVersion'");
    const now = new Date().toISOString();
    db.run(`INSERT INTO customers(id, email, name, tokenQuota, createdAt, updatedAt)
      VALUES('carry', 'carry@example.com', 'Carry', 2000, ?, ?)`, [now, now]);
    db.run(`INSERT INTO usageHistory(timestamp, customerId, promptTokens, completionTokens)
      VALUES(?, 'carry', 300, 100), ('2026-10-31T00:00:00.000Z', 'carry', 400, 100)`, [now]);
    db.close();
    delete global._dbAdapter;
    vi.resetModules();
    const api = await import("@/lib/db/index.js");
    expect(await api.getCustomerById("carry", { includeTokenPacks: true })).toMatchObject({
      contact: "carry@example.com", remainingTokens: 1600, activeUntil: null, tokenPacks: [{ tokens: 2000, remainingTokens: 1600 }],
    });
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
    expect(await api.getCustomerById("carry")).toMatchObject({ remainingTokens: 1600 });
    await api.updateCustomer("carry", { activeDays: 7, isActive: false, banReason: "Account review", contact: null, addTokens: { purchaseId: "second", tokens: 2000 } });
    const before = await api.getCustomerById("carry", { includeTokenPacks: true });
    await api.importDb(await api.exportDb());
    expect(await api.getCustomerById("carry", { includeTokenPacks: true })).toEqual(before);
  });
});

describe("customer usage dashboard", () => {
  it("excludes unattributed requests from customer usage and includes them in overall usage", async () => {
    const { createApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const { getAdapter } = await import("@/lib/db/driver.js");
    const { getUsageStats } = await import("@/lib/db/repos/usageRepo.js");
    const { GET } = await import("@/app/api/usage/customers/route.js");
    const key = await createApiKey("Customer key", "machine");
    const db = await getAdapter();
    const timestamp = new Date().toISOString();
    const insert = "INSERT INTO usageHistory(timestamp, provider, model, apiKey, promptTokens, completionTokens) VALUES(?, ?, ?, ?, ?, ?)";
    const { createProviderNode } = await import("@/lib/db/repos/nodesRepo.js");
    const provider = await createProviderNode({ id: "openai-compatible-chat-test", name: "Customer upstream" });
    db.run(insert, [timestamp, provider.id, "linked-model", key.key, 10, 5]);
    db.run(insert, [timestamp, "openai", "historical-model", "old-test-key", 30, 5]);

    const response = await GET(new Request("http://localhost/api/usage/customers?period=7d"));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.totals).toMatchObject({ requests: 1, usedTokens: 15 });
    expect(result.customers).toMatchObject([{ id: key.customerId, requests: 1, lastUsed: timestamp }]);
    expect(result.keys.map(({ id }) => id)).toEqual([key.id]);
    expect(result.models.map(({ model }) => model)).toEqual(["linked-model"]);
    expect(result.recent.map(({ model }) => model)).toEqual(["linked-model"]);
    expect(result.chart.reduce((sum, point) => sum + point.requests, 0)).toBe(1);
    const stats = await getUsageStats("24h");
    expect(stats.totalRequests).toBe(2);
    expect(stats.byProvider[provider.id]).toMatchObject({ name: provider.name, requests: 1 });
  });

  it("counts cached tokens once, isolates keys, and carries usage through rotation", async () => {
    const { createApiKey, rotateApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const { getCustomerUsage: getQuotaUsage } = await import("@/lib/db/repos/customersRepo.js");
    const { getAdapter } = await import("@/lib/db/driver.js");
    const { getUsageStats } = await import("@/lib/db/repos/usageRepo.js");
    const { saveUsageStats } = await import("open-sse/handlers/chatCore/requestDetail.js");
    const { GET } = await import("@/app/api/usage/customers/route.js");
    const first = await createApiKey("Primary key", "machine");
    const second = await createApiKey("Backup key", "machine", first.customerId);
    const other = await createApiKey("Other customer", "machine");
    const save = (key, details) => saveUsageStats({ apiKey: key.key, apiKeyInfo: key, ...details });
    const adapter = await getAdapter();
    // Simulate a row from before stable key IDs and latency were recorded.
    adapter.run("INSERT INTO usageHistory(timestamp, provider, model, apiKey, customerId, promptTokens, completionTokens, tokens) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
      [new Date().toISOString(), "openai", "gpt-example", first.key, first.customerId, 50, 10, JSON.stringify({ cached_tokens: 20 })]);
    const rotated = await rotateApiKey(first.id);
    await save(rotated, { provider: "anthropic", model: "claude-example", latency: { ttft: 150, total: 700 },
      tokens: { input_tokens: 0, cache_read_input_tokens: 80, cache_creation_input_tokens: 20, output_tokens: 10 } });
    const request = { provider: "openai", model: "gpt-example", latency: { ttft: 250, total: 500 },
      tokens: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 40 } } };
    await Promise.all([save(rotated, request), save(rotated, request), save(second, request), save(other, request)]);
    const response = await GET(new Request(`http://localhost/api/usage/customers?period=7d&customerId=${first.customerId}&keyId=${first.id}`));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.totals).toMatchObject({ requests: 4, usedTokens: 410, inputTokens: 350, outputTokens: 60,
      cachedTokens: 180, cacheWriteTokens: 20, ttftSamples: 3, avgTtftMs: 650 / 3 });
    expect(result.customers.map(({ id }) => id)).toEqual([first.customerId, other.customerId]);
    expect(result.keys.map(({ id }) => id)).toEqual([first.id, second.id]);
    expect(result.models.map(({ model, usedTokens }) => [model, usedTokens])).toEqual([["gpt-example", 300], ["claude-example", 110]]);
    expect(result.recent).toContainEqual(expect.objectContaining({ model: "gpt-example", ttftMs: null }));
    expect(result.chart.reduce((sum, point) => sum + point.cachedTokens, 0)).toBe(180);
    expect((await getQuotaUsage(first.customerId)).totals.tokens).toBe(530);
    const json = JSON.stringify([result, await getUsageStats("7d")]);
    for (const secret of [first.key, rotated.key, second.key, other.key]) expect(json).not.toContain(secret);
  });

  it("scopes the Overview, charts, live feed, and request details to one customer", async () => {
    const { createApiKey, rotateApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const { getAdapter } = await import("@/lib/db/driver.js");
    const { trackCustomerRequest } = await import("@/lib/db/repos/usageRepo.js");
    const stats = (await import("@/app/api/usage/stats/route.js")).GET;
    const chart = (await import("@/app/api/usage/chart/route.js")).GET;
    const stream = (await import("@/app/api/usage/stream/route.js")).GET;
    const details = (await import("@/app/api/usage/request-details/route.js")).GET;
    const options = (await import("@/app/api/usage/customers/route.js")).GET;
    const alpha = await createApiKey("Alpha", "machine");
    const beta = await createApiKey("Beta", "machine");
    const adapter = await getAdapter();
    const timestamp = new Date(Date.now() - 1000).toISOString();
    for (const [name, owner, provider, tokens] of [["alpha", alpha, "openai", 10], ["beta", beta, "anthropic", 30]]) {
      adapter.run(`INSERT INTO usageHistory(timestamp, provider, model, connectionId, endpoint, apiKey, promptTokens, completionTokens, tokens)
        VALUES(?, ?, ?, ?, ?, ?, ?, 2, ?)`,
        [timestamp, provider, name, name, "/" + name, owner.key, tokens, JSON.stringify({ prompt_tokens_details: { cached_tokens: 3 } })]);
      adapter.run("INSERT INTO requestDetails(id, timestamp, provider, model, apiKey, data) VALUES(?, ?, ?, ?, ?, ?)",
        [name, timestamp, provider, name, owner.key, JSON.stringify({ id: name, model: name })]);
    }

    const beforeRotation = await stats(new Request(`http://localhost/api/usage/stats?period=7d&customerId=${alpha.customerId}`));
    expect((await beforeRotation.json()).totalRequests).toBe(1); // Legacy key-only row
    await rotateApiKey(alpha.id);

    const finishAlpha = trackCustomerRequest(alpha.customerId, "alpha-live", "openai", "alpha");
    const finishBeta = trackCustomerRequest(beta.customerId, "beta-live", "anthropic", "beta");
    const request = (customerId, extra = "") => new Request(`http://localhost/?customerId=${customerId}${extra}`);
    try {
      const overview = await (await stats(request(alpha.customerId, "&period=7d"))).json();
      expect(overview).toMatchObject({ totalRequests: 1, totalPromptTokens: 10, totalCompletionTokens: 2, totalCachedTokens: 3 });
      expect(Object.keys(overview.byProvider)).toEqual(["openai"]);
      for (const group of ["byModel", "byAccount", "byApiKey", "byEndpoint"]) {
        expect(Object.values(overview[group])).toMatchObject([{ requests: 1, rawModel: "alpha" }]);
      }
      expect(overview.recentRequests.map(({ model }) => model)).toEqual(["alpha"]);
      expect(overview.activeRequests.map(({ model }) => model)).toEqual(["alpha-live"]);

      for (const period of ["24h", "7d", "all"]) {
        const points = await (await chart(request(alpha.customerId, `&period=${period}`))).json();
        expect(points.reduce((sum, point) => sum + point.tokens, 0)).toBe(12);
      }
      expect((await (await stats(request(beta.customerId, "&period=7d"))).json()).totalPromptTokens).toBe(30);
      expect((await (await details(request(alpha.customerId))).json()).details.map(({ id }) => id)).toEqual(["alpha"]);

      const reader = (await stream(request(alpha.customerId))).body.getReader();
      try {
        const { value } = await reader.read();
        const live = JSON.parse(new TextDecoder().decode(value).slice(6));
        expect(live.activeRequests.map(({ model }) => model)).toEqual(["alpha-live"]);
        expect(live.recentRequests.map(({ model }) => model)).toEqual(["alpha"]);
      } finally {
        await reader.cancel();
      }

      const choices = await (await options(new Request("http://localhost/?view=options"))).json();
      expect(choices.customers).toEqual([{ id: alpha.customerId, name: "Alpha" }, { id: beta.customerId, name: "Beta" }]);
    } finally {
      finishAlpha();
      finishBeta();
    }
  });

  it("paginates unified request history and includes unattributed traffic in overall analytics", async () => {
    const { createApiKey } = await import("@/lib/db/repos/apiKeysRepo.js");
    const { getAdapter } = await import("@/lib/db/driver.js");
    const { GET } = await import("@/app/api/usage/customers/route.js");
    const key = await createApiKey("History customer", "machine");
    const db = await getAdapter();
    const timestamp = new Date(Date.now() - 1000).toISOString();
    const insert = `INSERT INTO usageHistory(timestamp, provider, model, apiKey, promptTokens, completionTokens, tokens, meta)
      VALUES(?, 'openai', ?, ?, 5, 2, '{"cached_tokens":3}', '{"latency":{"ttft":50,"total":200}}')`;
    for (let n = 1; n <= 26; n++) db.run(insert, [timestamp, `model-${n}`, key.key]);
    db.run(insert, [timestamp, "unassigned-model", null]);
    db.run(insert, ["2020-01-01T00:00:00.000Z", "old-model", key.key]);

    const request = async (query) => {
      const response = await GET(new Request(`http://localhost/?period=24h&${query}`));
      expect(response.status).toBe(200);
      return response.json();
    };
    const first = await request(`view=history&customerId=${key.customerId}`);
    const second = await request(`view=history&customerId=${key.customerId}&page=2`);
    expect(first).toMatchObject({ total: 26, page: 1, lastPage: 2 });
    expect(first.requests).toHaveLength(25);
    expect(second.requests.map(({ model }) => model)).toEqual(["model-1"]);
    expect((await request("view=history")).total).toBe(27);
    expect(second.requests[0]).toMatchObject({ cachedTokens: 3, ttftMs: 50, latencyMs: 200 });

    const analytics = await request("view=analytics");
    expect(analytics.totals).toMatchObject({ requests: 27, avgTtftMs: 50, cachedTokens: 81 });
    const scoped = await request(`view=analytics&customerId=${key.customerId}`);
    expect(scoped.totals).toMatchObject({ requests: 26, avgTtftMs: 50, cachedTokens: 78 });
  });
});
