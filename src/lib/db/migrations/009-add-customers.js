export default {
  version: 9,
  name: "add-customer-accounts-and-usage-attribution",
  up(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      passwordHash TEXT NOT NULL,
      tokenQuota INTEGER NOT NULL DEFAULT 0,
      isActive INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )`);

    const apiKeyColumns = new Set(db.all("PRAGMA table_info(apiKeys)").map((row) => row.name));
    if (!apiKeyColumns.has("customerId")) db.exec("ALTER TABLE apiKeys ADD COLUMN customerId TEXT");

    const usageColumns = new Set(db.all("PRAGMA table_info(usageHistory)").map((row) => row.name));
    if (!usageColumns.has("customerId")) db.exec("ALTER TABLE usageHistory ADD COLUMN customerId TEXT");

    db.exec(`CREATE TABLE IF NOT EXISTS quotaReservations (
      id TEXT PRIMARY KEY,
      customerId TEXT NOT NULL,
      tokens INTEGER NOT NULL,
      promptTokens INTEGER NOT NULL DEFAULT 0,
      completionTokens INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      expiresAt TEXT NOT NULL
    )`);

    const reservationColumns = new Set(db.all("PRAGMA table_info(quotaReservations)").map((row) => row.name));
    if (!reservationColumns.has("promptTokens")) db.exec("ALTER TABLE quotaReservations ADD COLUMN promptTokens INTEGER NOT NULL DEFAULT 0");
    if (!reservationColumns.has("completionTokens")) db.exec("ALTER TABLE quotaReservations ADD COLUMN completionTokens INTEGER NOT NULL DEFAULT 0");

    db.exec("CREATE INDEX IF NOT EXISTS idx_qr_customer_expiry ON quotaReservations(customerId, expiresAt)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_ak_customer ON apiKeys(customerId)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_customers_active ON customers(isActive)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_uh_customer_ts ON usageHistory(customerId, timestamp DESC)");
  },
};
