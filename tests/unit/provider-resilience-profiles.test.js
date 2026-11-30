// Verify provider resilience profiles assign different thresholds per category.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getProviderResilienceProfile } from "../../open-sse/config/providerProfiles.js";
import { recordProviderFailure, clearProviderFailureDedup, isProviderInCooldown } from "../../open-sse/services/accountFallback.js";
import { resetAllCircuitBreakers } from "../../open-sse/utils/circuitBreaker.js";

const log = { warn: vi.fn(), info: vi.fn() };

function failUntilOpen(provider, proxyHash = "direct", max = 50) {
  for (let i = 0; i < max; i++) {
    recordProviderFailure(provider, 500, "boom", log, `conn-${i}`, proxyHash);
    if (isProviderInCooldown(provider, proxyHash)) return i + 1;
  }
  return -1;
}

describe("provider resilience profiles", () => {
  beforeEach(() => {
    clearProviderFailureDedup();
    resetAllCircuitBreakers();
  });

  afterEach(() => {
    resetAllCircuitBreakers();
  });

  it("returns apikey defaults for unknown providers", () => {
    const profile = getProviderResilienceProfile("some-apikey-provider");
    expect(profile.providerFailureThreshold).toBe(5);
    expect(profile.providerFailureWindowMs).toBe(30_000);
    expect(profile.providerCooldownMs).toBe(30_000);
  });

  it("uses apikey defaults for known apikey providers (e.g. openai)", () => {
    const profile = getProviderResilienceProfile("openai");
    expect(profile.providerFailureThreshold).toBe(5);
    expect(profile.providerFailureWindowMs).toBe(30_000);
    expect(profile.providerCooldownMs).toBe(30_000);
  });





  it("opens an apikey provider breaker after the default 5 failures", () => {
    const failures = failUntilOpen("openai");
    expect(failures).toBe(5);
    expect(isProviderInCooldown("openai")).toBe(true);
  });




});
