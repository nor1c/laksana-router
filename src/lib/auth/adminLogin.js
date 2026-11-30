import { timingSafeEqual } from "node:crypto";

export const ADMIN_LOGIN_SECRET_HEADER = "x-admin-login-secret";

const secretPattern = /^[a-f0-9]{64}$/;

export function hasAdminLoginSecret(candidate) {
  const secret = process.env.ADMIN_LOGIN_SECRET;
  return typeof secret === "string" && secretPattern.test(secret)
    && typeof candidate === "string" && secretPattern.test(candidate)
    && timingSafeEqual(Buffer.from(secret, "hex"), Buffer.from(candidate, "hex"));
}
