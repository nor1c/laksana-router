export default {
  version: 11,
  name: "remove-customer-passwords",
  up(db) {
    if (db.all("PRAGMA table_info(customers)").some(({ name }) => name === "passwordHash")) {
      db.exec("ALTER TABLE customers DROP COLUMN passwordHash");
    }
  },
};
