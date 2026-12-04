import { NextResponse } from "next/server";
import { getInitialPassword, isPlaceholderPassword } from "@/lib/auth/password";
import { verifyAdminPin } from "@/lib/auth/adminPin";
import { getSettings } from "@/lib/localDb";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { setDashboardAuthCookie } from "@/lib/auth/dashboardSession";
import { getClientIp } from "@/lib/auth/loginLimiter";
import { getAdminLoginLock, recordAdminLoginFailure, clearAdminLoginFailures } from "@/lib/auth/adminLoginGuard";
import { isLocalRequest } from "@/dashboardGuard";

const RESET_HINT = "Forgot password or PIN? Use the laksana-router CLI on the host to set a new dashboard password or PIN.";
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function isTunnelRequest(request, settings) {
  const host = (request.headers.get("host") || "").split(":")[0].toLowerCase();
  const tunnelHost = settings.tunnelUrl ? new URL(settings.tunnelUrl).hostname.toLowerCase() : "";
  const tailscaleHost = settings.tailscaleUrl ? new URL(settings.tailscaleUrl).hostname.toLowerCase() : "";
  return (tunnelHost && host === tunnelHost) || (tailscaleHost && host === tailscaleHost);
}

export async function POST(request) {
  try {
    const ip = getClientIp(request);
    const lock = await getAdminLoginLock(ip);
    if (lock.locked) {
      return NextResponse.json(
        { error: `Too many failed attempts. Try again in ${lock.retryAfter}s. ${RESET_HINT}`, retryAfter: lock.retryAfter, resetHint: RESET_HINT },
        { status: 429, headers: { "Retry-After": String(lock.retryAfter) } }
      );
    }

    const { password, pin } = await request.json();
    const settings = await getSettings();

    // Block login via tunnel/tailscale if dashboard access is disabled
    if (isTunnelRequest(request, settings) && settings.tunnelDashboardAccess !== true) {
      return NextResponse.json({ error: "Dashboard access via tunnel is disabled" }, { status: 403 });
    }

    const storedHash = settings.password;
    const initialPassword = getInitialPassword();

    if (!storedHash) {
      if (!initialPassword) {
        return NextResponse.json(
          { error: "INITIAL_PASSWORD must be 123456 or a strong value before login" },
          { status: 503, headers: NO_STORE_HEADERS },
        );
      }
      if (isPlaceholderPassword(initialPassword) && !isLocalRequest(request)) {
        return NextResponse.json(
          { error: "Set a strong INITIAL_PASSWORD on the router host before signing in remotely." },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }
    }

    const passwordValid = storedHash
      ? typeof password === "string" && (await bcrypt.compare(password, storedHash))
      : password === initialPassword;
    // Both factors must match: the password and the 6-digit admin PIN.
    const pinValid = await verifyAdminPin(pin, settings);

    if (passwordValid && pinValid) {
      await clearAdminLoginFailures(ip);
      const cookieStore = await cookies();

      await setDashboardAuthCookie(cookieStore, request);

      return NextResponse.json({ success: true, mustChangePassword: false }, { headers: NO_STORE_HEADERS });
    }

    const failure = await recordAdminLoginFailure(ip);
    if (failure.locked) {
      return NextResponse.json(
        { error: `Too many failed attempts. This IP is blocked for 24 hours. ${RESET_HINT}`, retryAfter: failure.retryAfter, resetHint: RESET_HINT },
        { status: 429, headers: { "Retry-After": String(failure.retryAfter) } }
      );
    }
    return NextResponse.json(
      { error: `Invalid password or PIN. ${failure.remainingBeforeLock} attempt(s) left before this IP is blocked.`, remainingBeforeLock: failure.remainingBeforeLock },
      { status: 401 }
    );
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
