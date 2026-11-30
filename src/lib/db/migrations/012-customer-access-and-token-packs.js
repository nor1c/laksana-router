import { TABLES, buildCreateTableSql } from "../schema.js";

export function seedLegacyTokenPacks(db, now = new Date()) {
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const customers = db.all(`SELECT c.id, c.tokenQuota, c.createdAt,
    COALESCE((SELECT SUM(u.promptTokens + u.completionTokens) FROM usageHistory u
      WHERE u.customerId = c.id AND u.timestamp >= ?), 0) AS used
    FROM customers c WHERE c.tokenQuota > 0
      AND NOT EXISTS (SELECT 1 FROM customerTokenPacks p WHERE p.customerId = c.id)`, [month]);
  for (const { id, tokenQuota, createdAt, used } of customers) {
    const balance = Math.max(0, tokenQuota - used);
    db.run(`INSERT INTO customerTokenPacks(customerId, tokens, remainingTokens, createdAt)
      VALUES(?, ?, ?, ?)`, [id, tokenQuota, balance, createdAt]);
    db.run("UPDATE customers SET tokenBalance = ? WHERE id = ?", [balance, id]);
  }
}

const migration = {
  version: 12,
  name: "customer-access-and-token-packs",
  up(db) {
    for (const [table, columns] of Object.entries({
      customers: ["tokenBalance", "activeUntil", "bannedAt"],
      quotaReservations: ["billable"],
      usageHistory: ["quotaReservationId"],
    })) {
      const existing = new Set(db.all(`PRAGMA table_info(${table})`).map(({ name }) => name));
      for (const column of columns) {
        if (!existing.has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${TABLES[table].columns[column]}`);
      }
    }
    const packs = TABLES.customerTokenPacks;
    db.exec(buildCreateTableSql("customerTokenPacks", packs));
    for (const index of packs.indexes) db.exec(index);
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_uh_quota_reservation
      ON usageHistory(quotaReservationId) WHERE quotaReservationId IS NOT NULL`);
    db.run("UPDATE customers SET bannedAt = ? WHERE isActive = 0 AND bannedAt IS NULL", [Date.now()]);
    db.run(`UPDATE quotaReservations SET billable = 0 WHERE customerId IN (SELECT id FROM customers WHERE isActive = 0)`);
    seedLegacyTokenPacks(db);
  },
};

export default migration;
