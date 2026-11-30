import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const url = "https://router.example/api/portal/session";
let tempDir;

function login(apiKey, headers = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ apiKey }),
  });
}

describe("customer portal sessions", () => {
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "laksana-portal-"));
    vi.stubEnv("DATA_DIR", tempDir);
    delete global._dbAdapter;
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
    global._dbAdapter?.instance?.close();
    delete global._dbAdapter;
    fs.rmSync(tempDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  it("signs in with customer keys and scopes the cookie and session to the customer portal", async () => {
    const { POST, DELETE } = await import("@/app/api/portal/session/route.js");
    const { CUSTOMER_SESSION_COOKIE, getCustomerSession } = await import("@/lib/auth/customerSession.js");
    const { createDashboardAuthToken, verifyDashboardAuthToken } = await import("@/lib/auth/dashboardSession.js");
    const { createApiKey, createCustomer } = await import("@/lib/db/index.js");
    const customer = await createCustomer({ name: "Portal customer", tokenQuota: 1200 });
    const legacyKey = await createApiKey("Legacy key", "legacy-machine");

    const response = await POST(login(` ${customer.apiKey} `));
    const cookie = response.headers.get("set-cookie");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(cookie.split("; ")).toEqual(expect.arrayContaining(["Path=/portal", "HttpOnly", "Secure", "SameSite=lax"]));
    expect(cookie).not.toContain(customer.apiKey);
    const token = response.cookies.get(CUSTOMER_SESSION_COOKIE).value;
    expect(await getCustomerSession(token)).toMatchObject({ id: customer.id, remainingTokens: 1200 });
    expect(await verifyDashboardAuthToken(token)).toBe(false);
    expect(await getCustomerSession(await createDashboardAuthToken())).toBeNull();

    const legacy = await POST(login(legacyKey.key));
    expect(await getCustomerSession(legacy.cookies.get(CUSTOMER_SESSION_COOKIE).value)).toMatchObject({
      id: legacyKey.customerId, remainingTokens: null,
    });

    const logout = DELETE(new Request(url, { method: "DELETE" }));
    expect(logout.headers.get("set-cookie")).toMatch(/Path=\/portal;.*Max-Age=0/i);
  });

  it("invalidates a session after rotation, disabling a key, or expiry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { POST } = await import("@/app/api/portal/session/route.js");
    const { CUSTOMER_SESSION_COOKIE, getCustomerSession } = await import("@/lib/auth/customerSession.js");
    const { createCustomer, getCustomerKeys, rotateApiKey, updateApiKey } = await import("@/lib/db/index.js");
    const activeUntil = new Date(Date.now() + 60_000).toISOString();
    const customer = await createCustomer({ name: "Revocable customer", tokenQuota: 1000, activeUntil });
    const [key] = await getCustomerKeys(customer.id);
    const signIn = async (secret) => (await POST(login(secret))).cookies.get(CUSTOMER_SESSION_COOKIE).value;
    const oldSession = await signIn(customer.apiKey);

    const rotated = await rotateApiKey(key.id);
    expect(await getCustomerSession(oldSession)).toBeNull();
    expect((await POST(login(customer.apiKey))).status).toBe(401);

    const newSession = await signIn(rotated.key);
    await updateApiKey(key.id, { isActive: false });
    expect(await getCustomerSession(newSession)).toBeNull();
    await updateApiKey(key.id, { isActive: true });
    const activeSession = await signIn(rotated.key);
    expect(await getCustomerSession(activeSession)).toMatchObject({ id: customer.id });

    vi.advanceTimersByTime(61_000);
    expect(await getCustomerSession(activeSession)).toBeNull();
    expect((await POST(login(rotated.key))).status).toBe(401);
  });

  it("rejects a banned customer's existing session and shows the reason at sign-in", async () => {
    const { POST } = await import("@/app/api/portal/session/route.js");
    const { CUSTOMER_SESSION_COOKIE, getCustomerSession } = await import("@/lib/auth/customerSession.js");
    const { createCustomer, updateCustomer } = await import("@/lib/db/index.js");
    const customer = await createCustomer({ name: "Banned customer", tokenQuota: null });
    const loggedIn = await POST(login(customer.apiKey));
    await updateCustomer(customer.id, { isActive: false, banReason: "Payment pending" });

    expect(await getCustomerSession(loggedIn.cookies.get(CUSTOMER_SESSION_COOKIE).value)).toBeNull();
    const denied = await POST(login(customer.apiKey));
    expect(denied.status).toBe(403);
    expect((await denied.json()).error).toContain("Payment pending");
  });

  it("rejects cross-site submissions and rate-limits failed key attempts separately from admin sign-in", async () => {
    const { POST } = await import("@/app/api/portal/session/route.js");
    const { checkLock, getClientIp } = await import("@/lib/auth/loginLimiter.js");
    expect((await POST(login("example", { "Sec-Fetch-Site": "cross-site" }))).status).toBe(403);
    expect((await POST(login("x".repeat(5000)))).status).toBe(413);

    const attempt = () => login("invalid-key");
    for (let i = 0; i < 4; i++) expect((await POST(attempt())).status).toBe(401);
    const locked = await POST(attempt());
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(checkLock(getClientIp(attempt())).locked).toBe(false);
  });
});
