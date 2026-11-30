import { createHmac } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { getApiKeyById } from "@/lib/db/repos/apiKeysRepo.js";
import { getCustomerById } from "@/lib/db/repos/customersRepo.js";
import { CUSTOMER_PORTAL_PATH } from "@/shared/constants/customerPortal.js";
import { SESSION_SECRET, shouldUseSecureCookie } from "./sessionConfig.js";

export const CUSTOMER_SESSION_COOKIE = "customer_session";
const AUDIENCE = "customer-portal";
const SESSION_SECONDS = 24 * 60 * 60;

function keyVersion(secret) {
  return createHmac("sha256", SESSION_SECRET).update("customer-portal:").update(secret).digest("base64url");
}

export function customerCookieOptions(request, maxAge = SESSION_SECONDS) {
  return {
    httpOnly: true,
    secure: shouldUseSecureCookie(request) || new URL(request.url).protocol === "https:",
    sameSite: "lax",
    path: CUSTOMER_PORTAL_PATH,
    maxAge,
  };
}

export function createCustomerSession(key) {
  return new SignJWT({ customerId: key.customerId, keyVersion: keyVersion(key.key) })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(AUDIENCE)
    .setSubject(key.id)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_SECONDS}s`)
    .sign(SESSION_SECRET);
}

export async function getCustomerSession(token) {
  if (!token) return null;
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(token, SESSION_SECRET, { audience: AUDIENCE, algorithms: ["HS256"] }));
  } catch {
    return null;
  }

  const key = await getApiKeyById(claims.sub);
  if (!key?.isActive || !key.customerId || key.customerId !== claims.customerId || keyVersion(key.key) !== claims.keyVersion) return null;

  const customer = await getCustomerById(key.customerId, { includeTokenPacks: true });
  return customer?.status === "active" ? customer : null;
}
