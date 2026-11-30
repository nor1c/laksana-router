import { NextResponse } from "next/server";
import { getSettings, validateApiKey } from "@/lib/localDb";
import { bannedKeyMessage } from "@/shared/constants/apiKeys.js";
import { getConsistentMachineId } from "@/shared/utils/machineId";
import { verifyDashboardAuthToken, verifyPasswordChangeToken } from "@/lib/auth/dashboardSession";
import { hasTrustedPeerHeaders } from "@/lib/auth/trustedPeer";
import { CUSTOMER_PORTAL_PATH, CUSTOMER_SESSION_PATH } from "@/shared/constants/customerPortal.js";

const CLI_TOKEN_HEADER = "x-9r-cli-token";
const CLI_TOKEN_SALT = "9r-cli-auth";

let cachedCliToken = null;
async function getCliToken() {
  if (!cachedCliToken) cachedCliToken = await getConsistentMachineId(CLI_TOKEN_SALT);
  return cachedCliToken;
}

async function hasValidCliToken(request) {
  const token = request.headers.get(CLI_TOKEN_HEADER);
  if (!token) return false;
  return token === await getCliToken();
}

// Public API paths — no auth required (LLM API has its own key auth inside handler).
const PUBLIC_API_PATHS = [
  "/api/health",
  "/api/ready",
  "/api/init",
  "/api/auth/logout",
  "/api/version",
  "/api/settings/require-login",
];

// Public top-level prefixes (LLM API endpoints with their own API key auth).
const PUBLIC_PREFIXES = ["/v1", "/api/v1", "/codex", "/responses"];

// Always require JWT token regardless of requireLogin setting
const ALWAYS_PROTECTED = [
  "/api/customers",
  "/api/usage/customers",
  "/api/settings/database",
  "/api/version/update",
];

// Routes that spawn child processes or read host secrets — restrict to localhost.
const LOCAL_ONLY_PATHS = [
  "/api/tunnel/tailscale-install",
  "/api/tunnel/tailscale-enable",
  "/api/tunnel/tailscale-disable",
  "/api/tunnel/tailscale-check",
  "/api/tunnel/enable",
  "/api/tunnel/disable",
  "/api/auth/reset-password",
];

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

// Hostnames explicitly trusted for public LLM API access (e.g. Cloudflare tunnel domain).
// Comma-separated list from env; entries may include port.
function getTrustedPublicApiHosts() {
  const raw = process.env.PUBLIC_API_HOSTS || "";
  return new Set(
    raw
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean)
  );
}

function normalizeHostname(h) {
  if (!h) return "";
  const lower = String(h).toLowerCase().trim();
  // Bracketed IPv6: [::1]:20128 → ::1
  const bracketMatch = lower.match(/^\[([^\]]+)\]/);
  if (bracketMatch) return bracketMatch[1];
  // Unbracketed IPv6 (::1) — return as-is (no port concept).
  if (lower.includes(":") && lower.split(":").length > 2) return lower;
  // host:port → host
  return lower.split(":")[0];
}

function isLoopbackHostname(h) {
  if (!h) return false;
  let name = normalizeHostname(h);
  if (name.startsWith("::ffff:")) name = name.slice(7);
  return LOOPBACK_HOSTS.has(name);
}

function isLocalPeer(request) {
  if (hasTrustedPeerHeaders(request)) return isLoopbackHostname(request.headers.get("x-9r-real-ip"));
  return process.env.NODE_ENV === "development" && isLoopbackHostname(request.headers.get("host"));
}

function isTrustedPublicApiHost(h) {
  if (!h) return false;
  const name = normalizeHostname(h);
  return getTrustedPublicApiHosts().has(name);
}

export function isLocalRequest(request) {
  // Stamped by custom-server.js when forwarding headers exist: request came through
  // a reverse proxy, so the loopback socket is the proxy hop, not the end-user.
  if (request.headers.get("x-9r-via-proxy")) return false;
  // Trusted peer IP from TCP socket (custom-server.js); unspoofable. Primary anchor for "local".
  if (!isLocalPeer(request)) return false;
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (!isLoopbackHostname(new URL(origin).hostname)) return false;
    } catch { return false; }
  }
  return true;
}

function isPublicLlmApi(pathname) {
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function extractApiKey(request) {
  const authHeader = request.headers.get("Authorization");
  if (authHeader?.startsWith("Bearer ")) return authHeader.slice(7);
  const apiKeyHeader = request.headers.get("x-api-key");
  if (apiKeyHeader) return apiKeyHeader;
  const googleApiKeyHeader = request.headers.get("x-goog-api-key");
  if (googleApiKeyHeader) return googleApiKeyHeader;
  return request.nextUrl.searchParams?.get("key") || null;
}

async function getPublicLlmApiAccess(request) {
  const apiKey = extractApiKey(request);
  return apiKey ? validateApiKey(apiKey, { includeBanned: true }) : null;
}

async function canAccessPublicLlmApi(request) {
  const access = await getPublicLlmApiAccess(request);
  return Boolean(access && !access.banned);
}

async function canAccessLocalOnlyRoute(request) {
  if (await hasValidCliToken(request)) return true;
  // Browser on host: loopback Host + Origin (blocks tunnel/CSRF) + auth (JWT or requireLogin=false)
  if (isLocalRequest(request) && await isAuthenticated(request)) return true;
  return false;
}

async function hasValidToken(request) {
  const token = request.cookies.get("auth_token")?.value;
  return await verifyDashboardAuthToken(token);
}

async function loadSettings() {
  try {
    return await getSettings();
  } catch {
    return null;
  }
}

async function isAuthenticated(request) {
  if (await hasValidToken(request)) return true;
  if (!isLocalRequest(request)) return false;
  const settings = await loadSettings();
  if (settings && settings.requireLogin === false) return true;
  return false;
}

function isPublicApi(pathname) {
  if (isPublicLlmApi(pathname)) return true;
  return PUBLIC_API_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export const __test__ = {
  isLocalRequest,
  isPublicLlmApi,
  extractApiKey,
  canAccessPublicLlmApi,
  canAccessLocalOnlyRoute,
  isTrustedPublicApiHost,
  normalizeHostname,
  canAccessPublicLlmApiDirect: canAccessPublicLlmApi,
};

export async function proxy(request) {
  const { pathname } = request.nextUrl;

  if (pathname === "/") {
    return NextResponse.redirect(new URL(CUSTOMER_PORTAL_PATH, request.url));
  }

  if (pathname === "/api/auth/login" || pathname === "/api/auth/status") {
    return NextResponse.next();
  }

  // Local-only gate for spawn-capable / host-secret routes.
  if (LOCAL_ONLY_PATHS.some((p) => pathname.startsWith(p))) {
    if (!(await canAccessLocalOnlyRoute(request))) {
      const host = request.headers.get("host") || "";
      const ip = request.headers.get("x-9r-real-ip") || "unknown";
      console.log(`[dashboardGuard] ${pathname} blocked: local-only route (host=${host}, ip=${ip})`);
      return NextResponse.json({ error: "Local only: CLI token required" }, { status: 403 });
    }
  }

  // Always protected - require valid JWT or local CLI token (machineId-based)
  if (ALWAYS_PROTECTED.some((p) => pathname.startsWith(p))) {
    if (await hasValidCliToken(request) || await hasValidToken(request))
      return NextResponse.next();
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (isPublicLlmApi(pathname)) {
    if (request.method === "OPTIONS") return NextResponse.next();
    const access = await getPublicLlmApiAccess(request);
    if (access && !access.banned) return NextResponse.next();
    const error = access?.banned
      ? { message: bannedKeyMessage(access.banReason), type: "authentication_error" }
      : "A valid API key is required";
    return NextResponse.json(
      { error },
      { status: 401, headers: { "Access-Control-Allow-Origin": "*" } }
    );
  }

  // Deny-by-default for /api/* — public allow-list bypasses, everything else requires auth.
  if (pathname.startsWith("/api/")) {
    if (pathname === CUSTOMER_SESSION_PATH) return NextResponse.next();
    if (isPublicApi(pathname)) return NextResponse.next();
    if (await hasValidCliToken(request) || await isAuthenticated(request))
      return NextResponse.next();
    // Password-change grant: a remote operator on a fresh install may swap the
    // compatibility default and nothing else. The settings route enforces that.
    if (
      request.method === "PATCH" &&
      pathname === "/api/settings" &&
      await verifyPasswordChangeToken(request.cookies.get("password_change")?.value)
    ) {
      return NextResponse.next();
    }
    console.log(`[dashboardGuard] ${pathname} blocked: not authenticated (host=${request.headers.get("host") || ""})`);
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Customer administration stays private even when the general dashboard login is disabled.
  if (pathname.startsWith("/dashboard/customers")) {
    if (await hasValidCliToken(request) || await hasValidToken(request)) return NextResponse.next();
    return NextResponse.redirect(new URL(CUSTOMER_PORTAL_PATH, request.url));
  }

  // Protect all dashboard routes
  if (pathname.startsWith("/dashboard")) {
    let requireLogin = true;

    try {
      const settings = await loadSettings();
      if (settings) {
        requireLogin = settings.requireLogin !== false || !isLocalRequest(request);

        if (settings.tunnelDashboardAccess !== true) {
          const host = (request.headers.get("host") || "").split(":")[0].toLowerCase();
          const tunnelHost = settings.tunnelUrl ? new URL(settings.tunnelUrl).hostname.toLowerCase() : "";
          const tailscaleHost = settings.tailscaleUrl ? new URL(settings.tailscaleUrl).hostname.toLowerCase() : "";
          if ((tunnelHost && host === tunnelHost) || (tailscaleHost && host === tailscaleHost)) {
            return NextResponse.redirect(new URL(CUSTOMER_PORTAL_PATH, request.url));
          }
        }
      }
    } catch {}

    if (!requireLogin) return NextResponse.next();

    if (await hasValidToken(request)) return NextResponse.next();
    return NextResponse.redirect(new URL(CUSTOMER_PORTAL_PATH, request.url));
  }

  return NextResponse.next();
}
