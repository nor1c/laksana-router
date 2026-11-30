import { UNLIMITED_TOKEN_QUOTA } from "../migrations/010-merge-api-key-customers.js";

export function expiredTokenBalanceSql(customerId) {
  return `SELECT COALESCE(SUM(remainingTokens), 0) FROM customerTokenPacks
    WHERE customerId = ${customerId} AND remainingTokens > 0 AND (suspended = 1 OR expiresAt <= COALESCE(frozenAt, ?))`;
}

export function listTokenPacks(db, customerId, now) {
  return db.all(`SELECT id, tokens, remainingTokens, createdAt, expiresAt, frozenAt, suspended
    FROM customerTokenPacks WHERE customerId = ? ORDER BY id DESC`, [customerId]).map((pack) => {
    const { expiresAt, frozenAt, suspended, ...info } = pack;
    const remainingActiveMs = expiresAt === null ? null : Math.max(0, expiresAt - (frozenAt ?? now));
    return {
      ...info,
      expiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
      remainingActiveMs,
      suspended: suspended === 1,
      status: suspended ? "suspended" : remainingActiveMs === 0 ? "expired" : info.remainingTokens === 0 ? "spent" : frozenAt !== null ? "paused" : "active",
    };
  });
}

export function creditTokenPack(db, customerId, tokens, balance, createdAt, {
  purchaseId = null, expiresAt = null, frozenAt = null, purchasePeriod = null,
} = {}) {
  // Actual provider usage can exceed its reservation. A new pack first covers that deficit.
  const { unspent } = db.get(`SELECT COALESCE(SUM(remainingTokens), 0) AS unspent FROM customerTokenPacks
    WHERE customerId = ? AND remainingTokens > 0`, [customerId]);
  const remaining = Math.max(0, tokens - Math.max(0, unspent - balance));
  db.run(`INSERT INTO customerTokenPacks(customerId, purchaseId, tokens, remainingTokens, createdAt, expiresAt, frozenAt, purchasePeriod)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?)`, [customerId, purchaseId, tokens, remaining, createdAt, expiresAt, frozenAt, purchasePeriod]);
}

export function setTokenPacksFrozen(db, customerId, frozen, now) {
  if (frozen) {
    db.run(`UPDATE customerTokenPacks SET frozenAt = ?
      WHERE customerId = ? AND expiresAt > ? AND frozenAt IS NULL`, [now, customerId, now]);
  } else {
    db.run(`UPDATE customerTokenPacks SET expiresAt = expiresAt + (? - frozenAt), frozenAt = NULL
      WHERE customerId = ? AND frozenAt IS NOT NULL AND suspended = 0`, [now, customerId]);
  }
}

export function debitTokenPacks(db, customerId, tokens, requestStartedAt) {
  const now = Date.now();
  // Outstanding requests can finish after a pack expires. Packs bought during a
  // request can also cover overage, provided they are still active at settlement.
  const eligibility = requestStartedAt === undefined ? "" : `AND suspended = 0 AND (expiresAt IS NULL OR
    expiresAt > CASE WHEN createdAt <= ? THEN ? ELSE ? END)`;
  const params = requestStartedAt === undefined ? [customerId] : [customerId, requestStartedAt, Date.parse(requestStartedAt), now];
  while (tokens > 0) {
    const pack = db.get(`SELECT id, remainingTokens FROM customerTokenPacks
      WHERE customerId = ? AND remainingTokens > 0 ${eligibility} ORDER BY id LIMIT 1`, params);
    if (!pack) break;
    const debit = Math.min(tokens, pack.remainingTokens);
    db.run("UPDATE customerTokenPacks SET remainingTokens = remainingTokens - ? WHERE id = ?", [debit, pack.id]);
    tokens -= debit;
  }
}
export function settleTokenPacks(db, customerId, reservationId, tokens) {
  if (!customerId || reservationId === null || !Number.isSafeInteger(tokens) || tokens <= 0) return;
  const reservation = reservationId && db.get("SELECT createdAt FROM quotaReservations WHERE id = ? AND customerId = ? AND billable = 1",
    [reservationId, customerId]);
  if (reservationId && !reservation) return;
  const { changes } = db.run(`UPDATE customers SET tokenBalance = tokenBalance - ?
    WHERE id = ? AND isActive = 1 AND isSuperUser = 0 AND tokenQuota <> ?`, [tokens, customerId, UNLIMITED_TOKEN_QUOTA]);
  if (changes) debitTokenPacks(db, customerId, tokens, reservation?.createdAt ?? new Date().toISOString());
}
