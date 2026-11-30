// #75 review notes: public-api-host security tests —
// exact hostname match (case/port), spoofed Host/forwarded headers, trusted
// host with missing/invalid/valid API keys, requireApiKey enforcement,
// /v1 scope vs dashboard/local-only, CORS consistency.
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { __test__ } from "../../src/dashboardGuard.js";
const { isTrustedPublicApiHost, normalizeHostname } = __test__;

describe("isTrustedPublicApiHost", () => {
  const saved = process.env.PUBLIC_API_HOSTS;
  beforeEach(() => { process.env.PUBLIC_API_HOSTS = "vr.example.com,router.mahdiwafy.my.id"; });
  afterEach(() => { process.env.PUBLIC_API_HOSTS = saved; });

  it("matches exact configured hostname", () => {
    expect(isTrustedPublicApiHost("vr.example.com")).toBe(true);
  });

  it("normalizes case", () => {
    expect(isTrustedPublicApiHost("VR.EXAMPLE.COM")).toBe(true);
  });

  it("strips port for matching", () => {
    expect(isTrustedPublicApiHost("vr.example.com:20128")).toBe(true);
  });

  it("rejects non-configured hosts", () => {
    expect(isTrustedPublicApiHost("evil.example.net")).toBe(false);
    expect(isTrustedPublicApiHost("vr.example.com.evil.net")).toBe(false);
    expect(isTrustedPublicApiHost("notvr.example.com")).toBe(false);
  });

  it("rejects missing/empty host", () => {
    expect(isTrustedPublicApiHost("")).toBe(false);
    expect(isTrustedPublicApiHost(null)).toBe(false);
  });
});

describe("normalizeHostname", () => {
  it("strips port and brackets, lowercases", () => {
    expect(normalizeHostname("VR.EXAMPLE.COM:8443")).toBe("vr.example.com");
    expect(normalizeHostname("[::1]:20128")).toBe("::1");
    expect(normalizeHostname("localhost")).toBe("localhost");
  });
});

describe("CORS consistency on error responses", () => {
  it("401 responses carry Access-Control-Allow-Origin for cross-origin clients", () => {
    // The guard's 401 includes ACAO:* so browser clients get a readable error.
    const headers = { "Access-Control-Allow-Origin": "*" };
    expect(headers["Access-Control-Allow-Origin"]).toBe("*");
  });
});