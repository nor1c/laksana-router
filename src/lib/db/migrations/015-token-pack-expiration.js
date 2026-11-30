import { TABLES } from "../schema.js";

const migration = {
  version: 15,
  name: "token-pack-expiration",
  up(db) {
    const existing = new Set(db.all("PRAGMA table_info(customerTokenPacks)").map(({ name }) => name));
    for (const column of ["expiresAt", "frozenAt", "purchasePeriod"]) {
      if (!existing.has(column)) {
        db.exec(`ALTER TABLE customerTokenPacks ADD COLUMN ${column} ${TABLES.customerTokenPacks.columns[column]}`);
      }
    }
  },
};

export default migration;
