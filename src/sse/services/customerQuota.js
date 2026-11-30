import { reserveCustomerQuota, releaseCustomerQuotaReservation } from "@/lib/db/repos/customersRepo.js";
import { bannedKeyMessage } from "@/shared/constants/apiKeys.js";
import { errorResponse } from "open-sse/utils/error.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";

function accessDenied(result) {
  const message = result.banned ? bannedKeyMessage(result.banReason) : "Invalid or inactive API key";
  return errorResponse(HTTP_STATUS.UNAUTHORIZED, message);
}

export async function reserveApiRequestQuota(apiKeyInfo, body, kind, endpoint = "", admission) {
  if (!apiKeyInfo?.customerId) return null;
  const reservation = await reserveCustomerQuota(apiKeyInfo.customerId, body, kind, endpoint, apiKeyInfo, !admission?.admitted);
  if (reservation.allowed) {
    if (admission) admission.admitted = true;
    return reservation;
  }
  if (reservation.reason === "rpm_exceeded") {
    return { error: errorResponse(HTTP_STATUS.RATE_LIMITED, "Customer requests per minute limit exceeded", {
      "Retry-After": String(reservation.retryAfter),
      "Access-Control-Expose-Headers": "Retry-After",
    }) };
  }
  if (reservation.reason === "access_denied") {
    return { error: accessDenied(reservation) };
  }
  return {
    error: errorResponse(HTTP_STATUS.RATE_LIMITED, "Insufficient token balance", {
      "X-Token-Quota": String(reservation.tokenQuota || 0),
      "X-Token-Quota-Remaining": String(reservation.remaining ?? 0),
    }),
  };
}

export async function releaseApiRequestQuota(reservation) {
  if (reservation?.id) await releaseCustomerQuotaReservation(reservation.id);
}
