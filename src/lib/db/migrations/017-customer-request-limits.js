import { TABLES, buildCreateTableSql } from "../schema.js";

const migration = {
  version: 17,
  name: "customer-request-limits",
  up(db) {
    const columns = new Set(db.all("PRAGMA table_info(customers)").map(({ name }) => name));
    for (const name of ["requestsPerMinute", "isSuperUser"]) {
      if (!columns.has(name)) db.exec(`ALTER TABLE customers ADD COLUMN ${name} ${TABLES.customers.columns[name]}`);
    }
    const table = TABLES.customerRequestStarts;
    db.exec(buildCreateTableSql("customerRequestStarts", table));
    for (const index of table.indexes) db.exec(index);
  },
};

export default migration;
