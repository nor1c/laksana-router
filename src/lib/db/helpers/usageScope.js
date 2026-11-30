const HOUR_MS = 60 * 60 * 1000;
const PERIOD_DAYS = { today: 1, "7d": 7, "30d": 30, "60d": 60 };
export const USAGE_PERIODS = new Set(["today", "24h", "7d", "30d", "60d", "all"]);

// Prefer the recorded owner, with a current-key fallback for older rows.
export const CUSTOMER_USAGE_MATCH = "(u.customerId = ? OR (u.customerId IS NULL AND u.apiKey IN (SELECT key FROM apiKeys WHERE customerId = ?)))";

export function usagePeriodStart(period, now = Date.now()) {
  if (period === "all") return null;
  if (period === "24h") return new Date(now - 24 * HOUR_MS);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((PERIOD_DAYS[period] || 1) - 1));
  return start;
}
