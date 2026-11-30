import { TABLES } from "../schema.js";

const migration = {
  version: 16,
  name: "token-pack-suspension",
  up(db) {
    if (!db.all("PRAGMA table_info(customerTokenPacks)").some(({ name }) => name === "suspended")) {
      db.exec(`ALTER TABLE customerTokenPacks ADD COLUMN suspended ${TABLES.customerTokenPacks.columns.suspended}`);
    }
  },
};

export default migration;
