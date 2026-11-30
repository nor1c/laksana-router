export const API_KEY_SERVICE_KINDS = Object.freeze(["llm", "embedding"]);
export const ACTIVE_DAY_MS = 24 * 60 * 60 * 1000;
export const CUSTOMER_REQUEST_WINDOW_MS = 60_000;
export const CUSTOMER_ACCESS_FIELDS = Object.freeze(["contact", "tokenQuota", "unlimitedTokens", "addTokens", "updateTokenPack", "activeUntil", "activeDays", "isActive", "banReason", "requestsPerMinute", "isSuperUser"]);
export const BAN_REASON_LIMIT = 500;
export const CONTACT_LIMIT = 254;
export const CUSTOMER_INPUT_ERROR = /valid email|Name must|Token quota|Token pack|Active period|isActive|unlimitedTokens|Contact must|Ban reason|Requests per minute|isSuperUser/i;

export function bannedKeyMessage(reason) {
  return reason ? `API key is banned. Reason: ${reason}` : "API key is banned";
}
