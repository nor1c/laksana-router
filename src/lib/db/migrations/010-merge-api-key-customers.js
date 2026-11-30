import { randomUUID } from "node:crypto";

export const UNLIMITED_TOKEN_QUOTA = -1;

export function createKeyCustomer(db, name, createdAt, hasLegacyPasswordColumn = false) {
  const id = randomUUID();
  const legacyColumn = hasLegacyPasswordColumn ? ", passwordHash" : "";
  const legacyValue = hasLegacyPasswordColumn ? ", ''" : "";
  db.run(`INSERT INTO customers(id, email, name, tokenQuota, isActive, createdAt, updatedAt${legacyColumn})
    VALUES(?, ?, ?, ?, 1, ?, ?${legacyValue})`, [id, `key:${id}`, name, UNLIMITED_TOKEN_QUOTA, createdAt, createdAt]);
  return id;
}

export function backfillKeyCustomers(db) {
  const hasLegacyPasswordColumn = db.all("PRAGMA table_info(customers)").some(({ name }) => name === "passwordHash");
  for (const key of db.all(`SELECT id, key, name, createdAt FROM apiKeys WHERE customerId IS NULL`)) {
    const customerId = createKeyCustomer(db, key.name?.trim() || "API Key", key.createdAt || new Date().toISOString(), hasLegacyPasswordColumn);
    db.run(`UPDATE apiKeys SET customerId = ? WHERE id = ?`, [customerId, key.id]);
    db.run(`UPDATE usageHistory SET customerId = ? WHERE apiKey = ? AND customerId IS NULL`, [customerId, key.key]);
  }
}

const migration = { version: 10, name: "merge-api-key-customers", up: backfillKeyCustomers };

export default migration;
