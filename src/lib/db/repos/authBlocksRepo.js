import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";

// Persisted lockout state for dashboard sign-in, stored in the generic kv table
// so an IP block survives a process restart.
const SCOPE = "authLoginBlocks";

export async function getAuthBlock(key) {
  const db = await getAdapter();
  const row = db.get(`SELECT value FROM kv WHERE scope = ? AND key = ?`, [SCOPE, key]);
  return row ? parseJson(row.value, null) : null;
}

export async function deleteAuthBlock(key) {
  const db = await getAdapter();
  db.run(`DELETE FROM kv WHERE scope = ? AND key = ?`, [SCOPE, key]);
}

// Atomic read-modify-write so concurrent failures cannot overwrite each other's
// counter increments. `updater` is synchronous and returns the next state, or
// null to drop the record.
export async function mutateAuthBlock(key, updater) {
  const db = await getAdapter();
  let next;
  db.transaction(() => {
    const row = db.get(`SELECT value FROM kv WHERE scope = ? AND key = ?`, [SCOPE, key]);
    next = updater(row ? parseJson(row.value, null) : null);
    if (next === null || next === undefined) {
      db.run(`DELETE FROM kv WHERE scope = ? AND key = ?`, [SCOPE, key]);
      return;
    }
    db.run(
      `INSERT INTO kv(scope, key, value) VALUES(?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
      [SCOPE, key, stringifyJson(next)]
    );
  });
  return next ?? null;
}
