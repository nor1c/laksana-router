// Post-merge verification tests for conflicted files.
// Ensures upstream merge didn't silently strip our custom logic.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (p) => readFileSync(resolve(ROOT, p), "utf8");

describe("Post-merge: chat.js ACL enforcement preserved", () => {
  const src = read("src/sse/handlers/chat.js");

  it("imports isKindAllowed from auth.js", () => {
    expect(src).toContain("isKindAllowed");
  });

  it("imports isProviderAllowed from auth.js", () => {
    expect(src).toContain("isProviderAllowed");
  });

  it("imports isTrustedInternalRequest", () => {
    expect(src).toContain("isTrustedInternalRequest");
  });

  it("imports isModelAllowed from allowedModels.js", () => {
    expect(src).toContain("isModelAllowed");
    expect(src).toContain("allowedModels.js");
  });

  it("propagates apiKeyInfo to the model ACL and the combo handlers", () => {
    // isModelAllowed must receive the key's ACL context, or a restricted key
    // could use any model. Counting `apiKeyInfo)` occurrences was a proxy for
    // that and broke the moment the ACL check became a candidate loop.
    expect(src).toMatch(/isModelAllowed\(\s*c\s*,\s*apiKeyInfo\s*\)/);
    expect(src).toMatch(/isProviderAllowed\(apiKeyInfo/);
  });

  it("checks isKindAllowed for 'llm' kind", () => {
    expect(src).toMatch(/isKindAllowed\(.*"llm"\)/);
  });

  it("checks isProviderAllowed after model resolution", () => {
    expect(src).toMatch(/isProviderAllowed\(apiKeyInfo.*provider\)/);
  });

  it("returns 403 FORBIDDEN for ACL denials", () => {
    expect(src).toContain("FORBIDDEN");
  });

});

describe("Post-merge: models/route.js ACL filter preserved", () => {
  const src = read("src/app/api/v1/models/route.js");

  it("imports ACL functions", () => {
    expect(src).toContain("isValidApiKey");
    expect(src).toContain("extractApiKey");
    expect(src).toContain("isProviderAllowed");
  });

  it("imports getSettings from localDb", () => {
    expect(src).toContain("getSettings");
    expect(src).toContain("localDb");
  });

  it("imports capabilitiesFromServiceKind (upstream)", () => {
    expect(src).toContain("capabilitiesFromServiceKind");
  });

  it("GET handler validates API key before returning models", () => {
    // Must call isValidApiKey inside GET handler, not just import it
    const getHandler = src.slice(src.indexOf("export async function GET(request)"));
    expect(getHandler).toContain("isValidApiKey(apiKey)");
  });

  it("GET handler filters models by provider and excludes saved combos", () => {
    const getHandler = src.slice(src.indexOf("export async function GET(request)"));
    expect(getHandler).toContain("isProviderAllowed(apiKeyInfo");
    // Saved combos are skipped before the provider filter; the ACL loop must not
    // offer a combo through a provider the key is not allowed to use.
    expect(getHandler).toContain('if (model.owned_by === "combo") continue;');
    expect(getHandler).toContain("data.filter(");
  });
});

describe("Post-merge: layout.js Laksana Router branding preserved", () => {
  const src = read("src/app/layout.js");

  it("keeps the application name as the document title", () => {
    expect(src).toMatch(/title:\s*APP_CONFIG\.name/);
    expect(src).not.toMatch(/VansAI/);
  });

  it("bundles Material Symbols locally without fragile CDN scripts", () => {
    expect(src).toContain('localFont({');
    expect(src).toContain('material-symbols-rounded-subset.woff2');
    expect(src).not.toContain("fonts.googleapis.com");
  });

  it("does NOT have upstream 9Router title", () => {
    // The title comes from APP_CONFIG.name, so that the name is not 9Router.
    const titleMatch = src.match(/title:\s*([^,\n]+)/);
    expect(titleMatch[1]).toContain("APP_CONFIG.name");
    expect(read("src/shared/constants/config.js")).toMatch(/name:\s*["']Laksana Router["']/);
  });
});

describe("Post-merge: mandatory API key UI", () => {
  it("enforces the API key requirement at the guard and offers no UI override", () => {
    // The requirement moved from the endpoint page copy into the guard that
    // actually rejects keyless LLM requests.
    expect(read("src/dashboardGuard.js")).toContain("A valid API key is required");

    const ui = read("src/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js");
    expect(ui).not.toMatch(/requireApiKey|allowRemoteNoApiKey|Allow Remote Access Without API Key/);
  });
});

describe("Post-merge: hybrid security guards", () => {
  it("redacts request payloads at the request-details API boundary", () => {
    const src = read("src/app/api/usage/request-details/route.js");
    expect(src).toContain('"providerRequest", "providerResponse", "response"');
    expect(src).toContain("redacted: true");
  });

  // The "remote default-password login must not get a dashboard session" contract is
  // owned by tests/unit/remote-password-bootstrap.test.js, which exercises the route
  // itself. It used to be asserted here by grepping the source for a `status: 403`,
  // which only proved the string existed and broke on every legitimate refactor.
});
