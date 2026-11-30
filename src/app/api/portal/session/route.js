import { NextResponse } from "next/server";
import { validateApiKey } from "@/lib/db/repos/apiKeysRepo.js";
import { CUSTOMER_SESSION_COOKIE, createCustomerSession, customerCookieOptions } from "@/lib/auth/customerSession.js";
import { checkLock, getClientIp, recordFail, recordSuccess } from "@/lib/auth/loginLimiter.js";
import { bannedKeyMessage } from "@/shared/constants/apiKeys.js";
import { readBoundedJson } from "@/sse/utils/boundedBody.js";

const LOGIN_BODY_LIMIT = 4096;
const NO_STORE = { "Cache-Control": "no-store" };

function reply(body, status = 200, headers = {}) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

function limited(retryAfter) {
  return reply({ error: `Too many attempts. Try again in ${retryAfter}s.` }, 429, { "Retry-After": String(retryAfter) });
}

function isCrossSite(request) {
  const site = request.headers.get("sec-fetch-site");
  return site === "cross-site" || site === "same-site";
}

export async function POST(request) {
  if (isCrossSite(request)) return reply({ error: "Use the customer portal to sign in." }, 403);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return reply({ error: "Expected a JSON request." }, 415);
  }

  const bucket = `customer-portal:${getClientIp(request)}`;
  const lock = checkLock(bucket);
  if (lock.locked) return limited(lock.retryAfter);

  const { body, error } = await readBoundedJson(request, LOGIN_BODY_LIMIT);
  if (error) return reply({ error: "Invalid API key submission." }, error.status);

  const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  if (!apiKey) return reply({ error: "Enter your API key." }, 400);

  try {
    const key = await validateApiKey(apiKey, { includeBanned: true });
    if (key?.banned) return reply({ error: bannedKeyMessage(key.banReason) }, 403);
    if (!key?.customerId) {
      recordFail(bucket);
      const failed = checkLock(bucket);
      if (failed.locked) return limited(failed.retryAfter);
      return reply({ error: "This API key is invalid, disabled, or expired." }, 401);
    }

    const token = await createCustomerSession(key);
    recordSuccess(bucket);
    const response = reply({ success: true });
    response.cookies.set(CUSTOMER_SESSION_COOKIE, token, customerCookieOptions(request));
    return response;
  } catch (error) {
    console.error("[Customer portal] Sign-in failed:", error);
    return reply({ error: "Could not sign in. Try again shortly." }, 500);
  }
}

export function DELETE(request) {
  if (isCrossSite(request)) return reply({ error: "Use the customer portal to sign out." }, 403);
  const response = reply({ success: true });
  response.cookies.set(CUSTOMER_SESSION_COOKIE, "", customerCookieOptions(request, 0));
  return response;
}
