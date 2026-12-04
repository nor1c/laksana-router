import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// In-memory cookie store so the routes' `cookies()` calls run inside a fake scope.
const cookieJar = new Map();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name) => (cookieJar.has(name) ? { name, value: cookieJar.get(name) } : undefined),
    set: (name, value) => cookieJar.set(name, value),
    delete: (name) => cookieJar.delete(name),
  }),
}));

const STRONG = "a-long-random-password";
const ENV_KEYS = ["DATA_DIR", "DATA_DIR_ALLOW_TEMP", "NODE_ENV", "INITIAL_PASSWORD", "TRUST_PROXY"];

let tempDir;
let envBackup;

beforeEach(() => {
  envBackup = {};
  for (const key of ENV_KEYS) envBackup[key] = process.env[key];

  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-admin-pin-"));
  process.env.DATA_DIR = tempDir;
  process.env.DATA_DIR_ALLOW_TEMP = "1";
  process.env.NODE_ENV = "production";
  process.env.INITIAL_PASSWORD = STRONG;
  // Trust X-Forwarded-For so each test can address a distinct client IP.
  process.env.TRUST_PROXY = "true";

  cookieJar.clear();
  delete global._dbAdapter;
  vi.resetModules();
});

afterEach(() => {
  try { global._dbAdapter?.instance?.close?.(); } catch {}
  delete global._dbAdapter;
  for (const key of ENV_KEYS) {
    if (envBackup[key] === undefined) delete process.env[key];
    else process.env[key] = envBackup[key];
  }
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

function loginRequest(body, ip = "198.51.100.7") {
  return new Request("https://router.example/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

function settingsPatch(body) {
  return new Request("https://router.example/api/settings", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function loadRoutes() {
  const loginRoute = await import("@/app/api/auth/login/route.js");
  const settingsRoute = await import("@/app/api/settings/route.js");
  return { login: loginRoute.POST, settings: settingsRoute };
}

describe("dashboard sign-in requires password and 6-digit PIN", () => {
  it("accepts the default PIN on a fresh install and rejects a wrong one", async () => {
    const { login } = await loadRoutes();

    const ok = await login(loginRequest({ password: STRONG, pin: "123456" }));
    expect(ok.status).toBe(200);

    const wrongPin = await login(loginRequest({ password: STRONG, pin: "111111" }, "198.51.100.8"));
    expect(wrongPin.status).toBe(401);

    const missingPin = await login(loginRequest({ password: STRONG }, "198.51.100.9"));
    expect(missingPin.status).toBe(401);

    const wrongPassword = await login(loginRequest({ password: "nope", pin: "123456" }, "198.51.100.10"));
    expect(wrongPassword.status).toBe(401);
  });

  it("changes the PIN from settings and never returns the stored PIN hash", async () => {
    const { login, settings } = await loadRoutes();

    const signedIn = await login(loginRequest({ password: STRONG, pin: "123456" }));
    expect(signedIn.status).toBe(200);

    const rejected = await settings.PATCH(settingsPatch({ currentPassword: STRONG, currentPin: "123456", newPin: "12345" }));
    expect(rejected.status).toBe(400);

    const wrongPassword = await settings.PATCH(settingsPatch({ currentPassword: "nope", currentPin: "123456", newPin: "654321" }));
    expect(wrongPassword.status).toBe(401);

    // The password alone is not enough to replace the second factor.
    const missingPin = await settings.PATCH(settingsPatch({ currentPassword: STRONG, newPin: "654321" }));
    expect(missingPin.status).toBe(400);
    expect((await missingPin.json()).error).toMatch(/PIN/);

    const wrongPin = await settings.PATCH(settingsPatch({ currentPassword: STRONG, currentPin: "000000", newPin: "654321" }));
    expect(wrongPin.status).toBe(401);
    expect((await wrongPin.json()).error).toMatch(/PIN/);

    // Refused changes leave the old PIN in force.
    const { getSettings } = await import("@/lib/localDb");
    expect((await getSettings()).adminPinHash).toBeUndefined();
    const stillDefault = await login(loginRequest({ password: STRONG, pin: "123456" }, "198.51.100.13"));
    expect(stillDefault.status).toBe(200);

    const updated = await settings.PATCH(settingsPatch({ currentPassword: STRONG, currentPin: "123456", newPin: "654321" }));
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ hasCustomAdminPin: true });

    // The proof PIN must not be persisted as a setting.
    expect((await getSettings()).currentPin).toBeUndefined();

    const read = await settings.GET();
    const body = await read.json();
    expect(body.hasCustomAdminPin).toBe(true);
    expect(body.adminPinHash).toBeUndefined();

    const stored = await getSettings();
    expect(await bcrypt.compare("654321", stored.adminPinHash)).toBe(true);

    const newPinLogin = await login(loginRequest({ password: STRONG, pin: "654321" }, "198.51.100.11"));
    expect(newPinLogin.status).toBe(200);

    const oldPinLogin = await login(loginRequest({ password: STRONG, pin: "123456" }, "198.51.100.12"));
    expect(oldPinLogin.status).toBe(401);
  });

  it("blocks the IP for 24 hours after three wrong password/PIN attempts", async () => {
    const { login } = await loadRoutes();
    const ip = "203.0.113.55";

    for (const pin of ["000000", "111111"]) {
      const response = await login(loginRequest({ password: STRONG, pin }, ip));
      expect(response.status).toBe(401);
    }

    const third = await login(loginRequest({ password: STRONG, pin: "222222" }, ip));
    expect(third.status).toBe(429);
    const retryAfter = Number(third.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(24 * 60 * 60 - 120);
    expect(retryAfter).toBeLessThanOrEqual(24 * 60 * 60);

    const blockedEvenWhenCorrect = await login(loginRequest({ password: STRONG, pin: "123456" }, ip));
    expect(blockedEvenWhenCorrect.status).toBe(429);

    const otherIp = await login(loginRequest({ password: STRONG, pin: "123456" }, "203.0.113.56"));
    expect(otherIp.status).toBe(200);

    // The block is persisted, so a fresh process still refuses the same IP.
    vi.resetModules();
    const restarted = await import("@/app/api/auth/login/route.js");
    const afterRestart = await restarted.POST(loginRequest({ password: STRONG, pin: "123456" }, ip));
    expect(afterRestart.status).toBe(429);
  });

  it("counts concurrent failures atomically so a parallel batch cannot dodge the block", async () => {
    const guard = await import("@/lib/auth/adminLoginGuard.js");
    const ip = "203.0.113.99";

    const results = await Promise.all(Array.from({ length: 10 }, () => guard.recordAdminLoginFailure(ip)));

    expect(results.some((result) => result.locked)).toBe(true);
    expect((await guard.getAdminLoginLock(ip)).locked).toBe(true);
  });

  it("clears the failure counter after a successful sign-in", async () => {
    const { login } = await loadRoutes();
    const ip = "203.0.113.57";

    expect((await login(loginRequest({ password: STRONG, pin: "000000" }, ip))).status).toBe(401);
    expect((await login(loginRequest({ password: STRONG, pin: "111111" }, ip))).status).toBe(401);
    expect((await login(loginRequest({ password: STRONG, pin: "123456" }, ip))).status).toBe(200);

    expect((await login(loginRequest({ password: STRONG, pin: "000000" }, ip))).status).toBe(401);
    expect((await login(loginRequest({ password: STRONG, pin: "111111" }, ip))).status).toBe(401);
    expect((await login(loginRequest({ password: STRONG, pin: "222222" }, ip))).status).toBe(429);
  });
});
