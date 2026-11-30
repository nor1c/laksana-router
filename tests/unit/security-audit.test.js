import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { maskSensitiveHeaders } from "../../open-sse/utils/requestLogger.js";

describe("request logger header masking", () => {
  it("redacts credentials while preserving safe headers", () => {
    const masked = maskSensitiveHeaders({
      Authorization: "Bearer secret-token",
      "x-api-key": "secret-key",
      Cookie: "session=secret",
      "content-type": "application/json",
    });

    expect(masked).toEqual({
      Authorization: "[REDACTED]",
      "x-api-key": "[REDACTED]",
      Cookie: "[REDACTED]",
      "content-type": "application/json",
    });
  });

  it("masks Headers instances", () => {
    expect(maskSensitiveHeaders(new Headers({ Authorization: "Bearer secret" }))).toEqual({
      authorization: "[REDACTED]",
    });
  });
});

// ============================================================
// AUDIT-002 (#1962): API key masking in usage stats
// ============================================================
describe("AUDIT-002: API key masking", () => {
  it("source should contain maskApiKey function", () => {
    const source = fs.readFileSync(
      path.resolve("src/lib/db/repos/usageRepo.js"),
      "utf-8"
    );
    expect(source).toContain("function maskApiKey");
  });

  it("getUsageHistory should use apiKeyMasked instead of apiKey", () => {
    const source = fs.readFileSync(
      path.resolve("src/lib/db/repos/usageRepo.js"),
      "utf-8"
    );
    // The REST response should use apiKeyMasked
    expect(source).toContain("apiKeyMasked: maskApiKey(r.apiKey)");
    // The return mapping in getUsageHistory should not have raw apiKey
    // (The internal ring buffer still uses apiKey: r.apiKey for internal state - that's fine)
    const historyReturn = source.match(/return rows\.map\(\(r\)\s*=>\s*\(\{[\s\S]*?\}\)\);/);
    expect(historyReturn).not.toBeNull();
    expect(historyReturn[0]).toContain("apiKeyMasked");
    expect(historyReturn[0]).not.toContain("apiKey: r.apiKey");
  });

  it("getUsageStats should use apiKeyMasked in byApiKey entries", () => {
    const source = fs.readFileSync(
      path.resolve("src/lib/db/repos/usageRepo.js"),
      "utf-8"
    );
    // Both code paths (daily summary + 24h live) should use apiKeyMasked
    const maskedCount = (source.match(/apiKeyMasked/g) || []).length;
    expect(maskedCount).toBeGreaterThanOrEqual(4); // function def + 3 usage sites

    // The byApiKey stats entries should use apiKeyMasked, not raw apiKey
    // Check the daily summary path
    const dailyPath = source.match(/stats\.byApiKey\[akKey\] = \{[^}]*apiKeyMasked[^}]*\}/);
    expect(dailyPath).not.toBeNull();
    // Check the 24h live path
    const livePath = source.match(/stats\.byApiKey\[akKey\] = \{[^}]*apiKeyMasked[^}]*\}/g);
    expect(livePath).not.toBeNull();
    expect(livePath.length).toBeGreaterThanOrEqual(1);
  });

  it("byApiKey object keys should use masked key, not raw key", () => {
    const source = fs.readFileSync(
      path.resolve("src/lib/db/repos/usageRepo.js"),
      "utf-8"
    );
    // The 24h path should use apiKeyMasked in the akKey template
    expect(source).toContain("${apiKeyMasked}|${r.model}|${r.provider");
    // Should NOT use raw r.apiKey in the key
    expect(source).not.toContain("${r.apiKey}|${r.model}|${r.provider");
  });
});

// ============================================================
// AUDIT-003 (#1961): Proxy URL validation
// ============================================================

// ============================================================
// AUDIT-018 (#1972): XSS escaping in OAuth callback
// ============================================================

// ============================================================
// AUDIT-004 (#1963): TOCTOU race - atomic lock file
// ============================================================

// ============================================================
// AUDIT-001 (#1965): Race condition in retry tracking
// ============================================================
