// Failed-sign-in policy for the dashboard: three wrong password+PIN attempts
// from the same IP block it for 24 hours. State is persisted (authBlocksRepo),
// so a restart does not clear an active block.
import { deleteAuthBlock, getAuthBlock, mutateAuthBlock } from "@/lib/db/repos/authBlocksRepo.js";

export const ADMIN_MAX_FAILS = 3;
export const ADMIN_BLOCK_MS = 24 * 60 * 60 * 1000;
// A failed attempt older than the block window starts a fresh count.
const FAIL_WINDOW_MS = 24 * 60 * 60 * 1000;

function blockKey(ip) {
  return `admin:${ip || "unknown"}`;
}

function emptyState() {
  return { fails: 0, blockedUntil: 0, lastFailAt: 0 };
}

// Returns the stored state, or null when the record is expired and can be dropped.
function liveState(state, now) {
  if (!state) return null;
  const blockedUntil = Number(state.blockedUntil || 0);
  const lastFailAt = Number(state.lastFailAt || 0);

  if (blockedUntil > 0 && blockedUntil <= now) return null;
  if (blockedUntil === 0 && lastFailAt > 0 && now - lastFailAt > FAIL_WINDOW_MS) return null;
  return state;
}

export async function getAdminLoginLock(ip) {
  const now = Date.now();
  const stored = await getAuthBlock(blockKey(ip));
  const state = liveState(stored, now);
  if (stored && !state) await deleteAuthBlock(blockKey(ip));

  const blockedUntil = Number(state?.blockedUntil || 0);
  if (blockedUntil <= now) return { locked: false };
  return {
    locked: true,
    retryAfter: Math.ceil((blockedUntil - now) / 1000),
    blockedUntil,
  };
}

export async function recordAdminLoginFailure(ip) {
  const now = Date.now();
  const state = await mutateAuthBlock(blockKey(ip), (current) => {
    const base = liveState(current, now) || emptyState();
    base.fails = Number(base.fails || 0) + 1;
    base.lastFailAt = now;
    if (base.fails >= ADMIN_MAX_FAILS) {
      base.fails = 0;
      base.blockedUntil = now + ADMIN_BLOCK_MS;
    }
    return base;
  });

  const blockedUntil = Number(state?.blockedUntil || 0);
  const locked = blockedUntil > now;
  return {
    locked,
    retryAfter: locked ? Math.ceil((blockedUntil - now) / 1000) : 0,
    remainingBeforeLock: locked ? 0 : Math.max(0, ADMIN_MAX_FAILS - Number(state?.fails || 0)),
  };
}

export async function clearAdminLoginFailures(ip) {
  await deleteAuthBlock(blockKey(ip));
}
