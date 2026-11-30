import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { getInitialPassword } from "@/lib/auth/password";
import { getSettings } from "@/lib/localDb";
import { SESSION_SECRET, shouldUseSecureCookie } from "./sessionConfig.js";

export { shouldUseSecureCookie } from "./sessionConfig.js";

const SESSION_MAX_AGE_SEC = 24 * 60 * 60;
// A remote operator on a fresh install may hold this for 10 minutes and may do
// exactly one thing with it: replace the compatibility default password.
const PASSWORD_CHANGE_MAX_AGE_SEC = 10 * 60;

export async function createDashboardAuthToken(claims = {}) {
  return new SignJWT({ authenticated: true, ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(SESSION_SECRET);
}

export async function verifyDashboardAuthToken(token) {
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, SESSION_SECRET);
    return payload.authenticated === true && payload.oidc !== true;
  } catch {
    return false;
  }
}

export async function setDashboardAuthCookie(cookieStore, request, claims = {}) {
  const token = await createDashboardAuthToken(claims);
  cookieStore.set("auth_token", token, {
    httpOnly: true,
    secure: shouldUseSecureCookie(request),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function clearDashboardAuthCookie(cookieStore) {
  cookieStore.delete("auth_token");
}

// Deliberately a separate cookie name rather than a claim on `auth_token`: no
// other code path reads this name, so the grant cannot widen any other gate.
export async function setPasswordChangeCookie(cookieStore, request) {
  const token = await new SignJWT({ scope: "password-change" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(SESSION_SECRET);
  cookieStore.set("password_change", token, {
    httpOnly: true,
    secure: shouldUseSecureCookie(request),
    sameSite: "lax",
    path: "/",
    maxAge: PASSWORD_CHANGE_MAX_AGE_SEC,
  });
}

export async function verifyPasswordChangeToken(token) {
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, SESSION_SECRET);
    return payload?.scope === "password-change";
  } catch {
    return false;
  }
}

// Verify the current dashboard password (re-auth for sensitive actions).
export async function verifyDashboardPassword(password) {
  if (typeof password !== "string" || !password) return false;
  const settings = await getSettings();
  const storedHash = settings?.password;
  if (storedHash) return bcrypt.compare(password, storedHash);
  const initialPassword = getInitialPassword();
  return Boolean(initialPassword) && password === initialPassword;
}
