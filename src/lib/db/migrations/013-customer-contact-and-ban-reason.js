const migration = {
  version: 13,
  name: "customer-contact-and-ban-reason",
  up(db) {
    const columns = new Set(db.all("PRAGMA table_info(customers)").map(({ name }) => name));
    if (!columns.has("contact")) {
      db.exec("ALTER TABLE customers ADD COLUMN contact TEXT");
    }
    db.run("UPDATE customers SET contact = email WHERE contact IS NULL AND email <> 'key:' || id");
    if (!columns.has("banReason")) db.exec("ALTER TABLE customers ADD COLUMN banReason TEXT");
  },
};

export default migration;
