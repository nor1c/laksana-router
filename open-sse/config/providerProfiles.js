function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || raw === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const profile = {
  providerFailureThreshold: envInt("VANSROUTER_PROVIDER_FAILURE_APIKEY_THRESHOLD", 5),
  providerFailureWindowMs: envInt("VANSROUTER_PROVIDER_FAILURE_APIKEY_WINDOW_MS", 30 * 1000),
  providerCooldownMs: envInt("VANSROUTER_PROVIDER_FAILURE_APIKEY_COOLDOWN_MS", 30 * 1000),
};

export function getProviderResilienceProfile() {
  return profile;
}
