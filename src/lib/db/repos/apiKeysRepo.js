import { createKeyCustomer } from "../migrations/010-merge-api-key-customers.js";
import { randomBytes, randomUUID } from "node:crypto";
import { getAdapter } from "../driver.js";
import { API_KEY_SERVICE_KINDS } from "../../../shared/constants/apiKeys.js";

// Parse a JSON TEXT column with null=all / []=none semantics.
// DB NULL → null (all allowed). DB "[]" → [] (none). DB "[x]" → [x].
function parsePermList(raw) {
  if (raw === null || raw === undefined) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// Serialize back: null → null (DB NULL), [] → "[]", [x] → "[x]"
function serializePermList(val) {
  if (val === null || val === undefined) return null;
  return JSON.stringify(Array.isArray(val) ? val : []);
}

function rowToKey(row) {
  if (!row) return null;
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    machineId: row.machineId,
    isActive: row.isActive === 1 || row.isActive === true,
    createdAt: row.createdAt,
    allowedProviders: parsePermList(row.allowedProviders),
    allowedCombos: parsePermList(row.allowedCombos),
    allowedKinds: [...API_KEY_SERVICE_KINDS],
    customerId: row.customerId || null,
  };
}

export async function getApiKeys() {
  const db = await getAdapter();
  const rows = db.all(`SELECT * FROM apiKeys ORDER BY createdAt ASC`);
  return rows.map(rowToKey);
}

export async function getApiKeyById(id) {
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]);
  return rowToKey(row);
}

export async function createApiKey(name, machineId, customerId = null) {
  if (!machineId) throw new Error("machineId is required");
  const db = await getAdapter();
  const key = customerId
    ? `skc_${randomBytes(32).toString("base64url")}`
    : (await import("@/shared/utils/apiKey.js")).generateApiKeyWithMachine(machineId).key;
  const apiKey = {
    id: randomUUID(),
    name,
    key,
    machineId,
    isActive: true,
    createdAt: new Date().toISOString(),
    allowedProviders: null,
    allowedCombos: customerId ? [] : null,
    allowedKinds: [...API_KEY_SERVICE_KINDS],
    customerId,
  };
  return db.transaction(() => {
    if (customerId && !db.get(`SELECT 1 FROM customers WHERE id = ? AND isActive = 1`, [customerId])) return null;
    if (!apiKey.customerId) apiKey.customerId = createKeyCustomer(db, name, apiKey.createdAt);
    db.run(
      `INSERT INTO apiKeys(id, key, name, machineId, isActive, createdAt, allowedProviders, allowedCombos, allowedKinds, customerId) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [apiKey.id, apiKey.key, apiKey.name, apiKey.machineId, 1, apiKey.createdAt, null, serializePermList(apiKey.allowedCombos), serializePermList(apiKey.allowedKinds), apiKey.customerId]
    );
    return apiKey;
  });
}

export async function updateApiKey(id, data) {
  const db = await getAdapter();
  return db.transaction(() => updateApiKeyRow(db, id, data));
}

export function updateApiKeyRow(db, id, data) {
  const row = db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]);
  if (!row) return null;
  const current = rowToKey(row);
  // Merge: only override fields explicitly present in data
  const merged = { ...current };
  if (data.isActive !== undefined) merged.isActive = data.isActive;
  if (data.name !== undefined) merged.name = data.name;
  if ("allowedProviders" in data) merged.allowedProviders = data.allowedProviders;
  if ("allowedCombos" in data) merged.allowedCombos = data.allowedCombos;
  db.run(
    `UPDATE apiKeys SET key = ?, name = ?, machineId = ?, isActive = ?, allowedProviders = ?, allowedCombos = ?, allowedKinds = ?, customerId = ? WHERE id = ?`,
    [
      merged.key,
      merged.name,
      merged.machineId,
      merged.isActive ? 1 : 0,
      serializePermList(merged.allowedProviders),
      serializePermList(merged.allowedCombos),
      serializePermList(merged.allowedKinds),
      merged.customerId,
      id,
    ]
  );
  return merged;
}

export async function rotateApiKey(id) {
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]);
  if (!row) return null;

  let key;
  if (row.customerId) {
    key = `skc_${randomBytes(32).toString("base64url")}`;
  } else {
    const { generateApiKeyWithMachine } = await import("@/shared/utils/apiKey.js");
    key = generateApiKeyWithMachine(row.machineId).key;
  }

  let result = null;
  db.transaction(() => {
    db.run(`UPDATE usageHistory
      SET meta = json_set(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.apiKeyId', ?),
          apiKeyName = COALESCE(apiKeyName, ?), customerId = COALESCE(customerId, ?)
      WHERE apiKey = ?`, [id, row.name, row.customerId, row.key]);
    if (row.customerId) {
      db.run(`UPDATE requestDetails SET data = json_set(data, '$.customerId', ?)
        WHERE apiKey = ? AND CASE WHEN json_valid(data) THEN json_extract(data, '$.customerId') IS NULL ELSE 0 END`, [row.customerId, row.key]);
    }
    db.run(`UPDATE apiKeys SET key = ? WHERE id = ?`, [key, id]);
    result = rowToKey({ ...row, key });
  });
  return result;
}

export async function deleteApiKey(id) {
  const db = await getAdapter();
  return db.transaction(() => {
    const key = db.get(`SELECT customerId FROM apiKeys WHERE id = ?`, [id]);
    if (!key) return false;
    db.run(`DELETE FROM apiKeys WHERE id = ?`, [id]);
    if (key.customerId && !db.get(`SELECT 1 FROM apiKeys WHERE customerId = ? LIMIT 1`, [key.customerId])) {
      db.run(`DELETE FROM quotaReservations WHERE customerId = ?`, [key.customerId]);
      db.run(`DELETE FROM customerTokenPacks WHERE customerId = ?`, [key.customerId]);
      db.run(`DELETE FROM customers WHERE id = ?`, [key.customerId]);
    }
    return true;
  });
}

export async function hasCustomerApiKey(key) {
  if (typeof key !== "string" || !key) return false;
  const db = await getAdapter();
  return Boolean(db.get(`SELECT 1 AS present FROM apiKeys WHERE key = ? AND customerId IS NOT NULL LIMIT 1`, [key]));
}

export async function validateApiKey(key, { includeBanned = false } = {}) {
  const db = await getAdapter();
  const row = db.get(`SELECT k.*, c.isActive AS customerActive, c.activeUntil, c.banReason, c.isSuperUser, c.requestsPerMinute
    FROM apiKeys k LEFT JOIN customers c ON c.id = k.customerId WHERE k.key = ?`, [key]);
  if (includeBanned && row?.customerActive === 0) {
    return { banned: true, banReason: row.banReason, customerId: row.customerId };
  }
  if (!row || row.isActive !== 1 || (row.customerId && (row.customerActive !== 1 ||
    (!row.isSuperUser && row.activeUntil !== null && row.activeUntil <= Date.now())))) return null;
  const info = { ...rowToKey(row), requestsPerMinute: row.isSuperUser ? null : row.requestsPerMinute };
  return row.isSuperUser ? { ...info, allowedProviders: null, allowedCombos: null, allowedKinds: null } : info;
}
