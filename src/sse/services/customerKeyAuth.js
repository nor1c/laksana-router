export async function isCustomerApiKey(apiKey) {
  if (typeof apiKey !== "string" || !/^(?:sk-|skc_)/.test(apiKey)) return false;
  try {
    const { hasCustomerApiKey } = await import("@/lib/localDb");
    if (typeof hasCustomerApiKey !== "function") return false;
    return await hasCustomerApiKey(apiKey);
  } catch {
    // If ownership cannot be checked, force normal API-key validation rather
    // than silently treating a potentially customer-owned key as local mode.
    return true;
  }
}
