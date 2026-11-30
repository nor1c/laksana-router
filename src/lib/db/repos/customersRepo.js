import { UNLIMITED_TOKEN_QUOTA } from "../migrations/010-merge-api-key-customers.js";
import { updateApiKeyRow } from "./apiKeysRepo.js";
import { randomBytes, randomUUID } from "node:crypto";
import { getAdapter } from "../driver.js";
import { ACTIVE_DAY_MS, API_KEY_SERVICE_KINDS, BAN_REASON_LIMIT, CONTACT_LIMIT, CUSTOMER_REQUEST_WINDOW_MS } from "../../../shared/constants/apiKeys.js";
import { creditTokenPack, debitTokenPacks, expiredTokenBalanceSql, listTokenPacks, setTokenPacksFrozen } from "./customerTokenPacks.js";

const CUSTOMER_FIELDS = "id, email, contact, name, tokenQuota, tokenBalance, isActive, activeUntil, bannedAt, banReason, requestsPerMinute, isSuperUser, createdAt, updatedAt";

function optionalText(value, label, limit) {
  if (value == null) return null;
  if (typeof value !== "string" || value.trim().length > limit || value.includes("\0")) {
    throw new Error(`${label} must be text up to ${limit} characters`);
  }
  return value.trim() || null;
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function safeCustomer(row, now = Date.now()) {
  if (!row) return null;
  const isActive = row.isActive === 1 || row.isActive === true;
  const isSuperUser = row.isSuperUser === 1;
  const configuredTokenQuota = row.tokenQuota === UNLIMITED_TOKEN_QUOTA ? null : row.tokenQuota;
  const tokenQuota = isSuperUser ? null : configuredTokenQuota;
  const activeUntil = isSuperUser ? null : row.activeUntil;
  const pendingTokens = isActive && tokenQuota !== null ? row.pendingTokens ?? 0 : 0;
  const remainingActiveMs = activeUntil === null ? null : Math.max(0, activeUntil - (isActive ? now : row.bannedAt ?? now));
  return {
    id: row.id,
    email: row.email === `key:${row.id}` ? null : row.email,
    contact: row.contact,
    banReason: row.banReason,
    name: row.name,
    tokenQuota,
    configuredTokenQuota,
    requestsPerMinute: row.requestsPerMinute,
    isSuperUser,
    remainingTokens: tokenQuota === null ? null : Math.max(0, row.tokenBalance - row.expiredTokens),
    pendingTokens,
    isActive,
    status: !isActive ? "banned" : remainingActiveMs === 0 ? "expired" : "active",
    activeUntil: activeUntil === null ? null : new Date(activeUntil).toISOString(),
    remainingActiveMs,
    createdAt: row.createdAt,
    lastOrderAt: row.lastOrderAt ?? null,
    updatedAt: row.updatedAt,
  };
}

function monthStartIso(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

function estimateTokens(value) {
  const count = (item) => {
    if (typeof item === "string") {
      if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(item)) return 6000;
      return Buffer.byteLength(item, "utf8");
    }
    if (Array.isArray(item)) return item.reduce((total, part) => total + count(part), 0);
    if (!item || typeof item !== "object") return 0;
    if (item.type === "image" || item.type === "input_image") return 6000;
    return Object.entries(item).reduce((total, [key, part]) => {
      if (key === "image_url") return total + 6000;
      if (key === "data" && typeof part === "string" && part.length > 256) return total + 6000;
      return total + Buffer.byteLength(key, "utf8") + count(part);
    }, 0);
  };
  return Math.max(1, Math.ceil(count(value) / 2));
}

function pendingTokensSql(customerId) {
  return `SELECT COALESCE(SUM(tokens), 0) FROM quotaReservations
    WHERE customerId = ${customerId} AND billable = 1 AND expiresAt > ?`;
}

function lastOrderSql(customerId) {
  return `SELECT MAX(createdAt) FROM customerTokenPacks
    WHERE customerId = ${customerId} AND purchaseId IS NOT NULL`;
}

function readCustomer(db, id, now = new Date()) {
  return safeCustomer(db.get(`SELECT ${CUSTOMER_FIELDS},
    (${lastOrderSql("customers.id")}) AS lastOrderAt,
    (${pendingTokensSql("customers.id")}) AS pendingTokens,
    (${expiredTokenBalanceSql("customers.id")}) AS expiredTokens
    FROM customers WHERE id = ?`, [now.toISOString(), now.getTime(), id]), now.getTime());
}

export async function hasActiveCustomers() {
  const db = await getAdapter();
  return Boolean(db.get(`SELECT 1 AS present FROM customers WHERE isActive = 1
    AND (isSuperUser = 1 OR (tokenQuota >= 0 AND (activeUntil IS NULL OR activeUntil > ?))) LIMIT 1`, [Date.now()]));
}

export async function listCustomers() {
  const db = await getAdapter();
  const now = new Date();
  const monthStart = monthStartIso(now);
  const rows = db.all(`SELECT c.*,
    (${lastOrderSql("c.id")}) AS lastOrderAt,
    (SELECT COUNT(*) FROM apiKeys k WHERE k.customerId = c.id) AS keyCount,
    (SELECT COALESCE(SUM(u.promptTokens + u.completionTokens), 0) FROM usageHistory u WHERE u.customerId = c.id AND u.timestamp >= ?) AS usedTokens,
    (SELECT COUNT(*) FROM usageHistory u WHERE u.customerId = c.id AND u.timestamp >= ?) AS requestCount,
    (${pendingTokensSql("c.id")}) AS pendingTokens,
    (${expiredTokenBalanceSql("c.id")}) AS expiredTokens
    FROM customers c ORDER BY c.createdAt DESC`, [monthStart, monthStart, now.toISOString(), now.getTime()]);
  return rows.map((row) => ({
    ...safeCustomer(row, now.getTime()),
    keyCount: row.keyCount,
    usedTokens: Number(row.usedTokens) || 0,
    requestCount: Number(row.requestCount) || 0,
  }));
}

export async function getCustomerById(id, { includeTokenPacks = false } = {}) {
  const db = await getAdapter();
  const now = new Date();
  const customer = readCustomer(db, id, now);
  if (customer && includeTokenPacks) {
    customer.tokenPacks = listTokenPacks(db, id, now.getTime());
  }
  return customer;
}

function getActiveUntil(patch, now) {
  if (patch.activeUntil !== undefined && patch.activeDays !== undefined) {
    throw new Error("Active period must use either a date or a number of days");
  }
  if (patch.activeDays !== undefined) {
    const end = now + patch.activeDays * ACTIVE_DAY_MS;
    if (!Number.isSafeInteger(patch.activeDays) || patch.activeDays < 1 || !Number.isFinite(new Date(end).getTime())) {
      throw new Error("Active period requires a valid number of days");
    }
    return end;
  }
  if (patch.activeUntil == null) return patch.activeUntil;
  const value = patch.activeUntil;
  const dateOnly = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const iso = typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value);
  const time = dateOnly || iso ? Date.parse(value) : NaN;
  const end = time + (dateOnly ? ACTIVE_DAY_MS : 0);
  if (!Number.isFinite(end) || new Date(time).toISOString().slice(0, 10) !== value.slice(0, 10) || end <= now) {
    throw new Error("Active period requires a valid future date");
  }
  return end;
}

function validateQuota(value, minimum) {
  if (value !== null && (!Number.isSafeInteger(value) || value < minimum)) {
    throw new Error(`Token quota must be an integer of at least ${minimum} or unlimited`);
  }
}

function validateCustomerInput({ email, contact, name, tokenQuota, firstTokenPack }) {
  const normalizedEmail = email == null || email === "" ? null : normalizeEmail(email);
  const cleanName = typeof name === "string" ? name.trim() : "";
  if (normalizedEmail !== null && (normalizedEmail.length > CONTACT_LIMIT || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail))) throw new Error("A valid email is required");
  if (!cleanName || cleanName.length > 120) throw new Error("Name must be 1 to 120 characters");
  if (firstTokenPack !== undefined) {
    if (tokenQuota !== undefined || !Number.isSafeInteger(firstTokenPack?.tokens) || firstTokenPack.tokens < 1) {
      throw new Error("First token pack requires a positive whole number of tokens and must be used without tokenQuota");
    }
    tokenQuota = firstTokenPack.tokens;
  }
  validateQuota(tokenQuota, 1);
  return { email: normalizedEmail, contact: optionalText(contact === undefined ? normalizedEmail : contact, "Contact", CONTACT_LIMIT), name: cleanName, tokenQuota };
}

function validateRequestsPerMinute(value) {
  if (value !== null && (!Number.isSafeInteger(value) || value < 1)) {
    throw new Error("Requests per minute must be a positive whole number or unlimited");
  }
}

function validateSuperUser(value) {
  if (typeof value !== "boolean") throw new Error("isSuperUser must be a boolean");
}

export async function setAllCustomerRequestLimits(requestsPerMinute) {
  validateRequestsPerMinute(requestsPerMinute);
  const db = await getAdapter();
  return db.run("UPDATE customers SET requestsPerMinute = ?, updatedAt = ?", [
    requestsPerMinute, new Date().toISOString(),
  ]).changes;
}

export async function createCustomer(input = {}) {
  const { requestsPerMinute = null, isSuperUser = false } = input;
  validateRequestsPerMinute(requestsPerMinute);
  validateSuperUser(isSuperUser);
  const { email, contact, name, tokenQuota } = validateCustomerInput(
    isSuperUser && input.tokenQuota === undefined && input.firstTokenPack === undefined ? { ...input, tokenQuota: null } : input
  );
  const db = await getAdapter();
  const now = new Date();
  const nowIso = now.toISOString();
  const activeUntil = getActiveUntil(input, now.getTime()) ?? null;
  const packExpiresAt = getActiveUntil(input.firstTokenPack ?? {}, now.getTime()) ?? null;
  const id = randomUUID();
  const machineId = randomUUID();
  const generated = { key: `skc_${randomBytes(32).toString("base64url")}` };
  return db.transaction(() => {
    db.run(`INSERT INTO customers(id, email, contact, name, tokenQuota, tokenBalance, activeUntil, requestsPerMinute, isSuperUser, createdAt, updatedAt)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [id, email ?? `key:${id}`, contact, name, tokenQuota ?? UNLIMITED_TOKEN_QUOTA, tokenQuota ?? 0, activeUntil, requestsPerMinute, Number(isSuperUser), nowIso, nowIso]);
    if (tokenQuota !== null) creditTokenPack(db, id, tokenQuota, 0, nowIso, { expiresAt: packExpiresAt });
    db.run(`INSERT INTO apiKeys(id, key, name, machineId, isActive, createdAt, allowedProviders, allowedCombos, allowedKinds, customerId)
      VALUES(?, ?, ?, ?, 1, ?, NULL, '[]', ?, ?)`, [randomUUID(), generated.key, name, machineId, nowIso, JSON.stringify(API_KEY_SERVICE_KINDS), id]);
    return { ...readCustomer(db, id, now), apiKey: generated.key };
  });
}

function updateTokenPacks(db, current, patch, now, isActive) {
  const nowIso = now.toISOString();
  let balance = current.tokenBalance;
  let quota = current.tokenQuota;
  const { tokenQuota, unlimitedTokens, addTokens } = patch;
  if (tokenQuota !== undefined) validateQuota(tokenQuota, 0);
  if (unlimitedTokens !== undefined && (typeof unlimitedTokens !== "boolean" || tokenQuota !== undefined)) {
    throw new Error("unlimitedTokens must be a boolean and used without tokenQuota");
  }
  if (addTokens !== undefined) {
    const { purchaseId, tokens } = addTokens ?? {};
    if (typeof purchaseId !== "string" || !/^[\w-]{1,80}$/.test(purchaseId) || !Number.isSafeInteger(tokens) || tokens < 1) {
      throw new Error("Token pack requires a purchase ID and a positive whole number of tokens");
    }
  }
  if (quota === UNLIMITED_TOKEN_QUOTA && (unlimitedTokens === false || typeof tokenQuota === "number")) {
    quota = db.get("SELECT COALESCE(SUM(tokens), 0) AS tokens FROM customerTokenPacks WHERE customerId = ?", [current.id]).tokens;
  }
  if (typeof tokenQuota === "number") {
    const change = tokenQuota - quota;
    if (change > 0) creditTokenPack(db, current.id, change, balance, nowIso);
    if (change < 0 && balance > 0) debitTokenPacks(db, current.id, Math.min(-change, balance));
    balance = change < 0 ? Math.min(balance, Math.max(0, balance + change)) : balance + change;
    quota = tokenQuota;
  }
  if (unlimitedTokens === true || tokenQuota === null) quota = UNLIMITED_TOKEN_QUOTA;
  if (addTokens) {
    const { purchaseId, tokens } = addTokens;
    const { activeDays, activeUntil } = addTokens;
    const purchasePeriod = activeDays === undefined && activeUntil == null ? null : JSON.stringify([activeDays, activeUntil]);
    const prior = db.get("SELECT customerId, tokens, purchasePeriod FROM customerTokenPacks WHERE purchaseId = ?", [purchaseId]);
    if (prior && (prior.customerId !== current.id || prior.tokens !== tokens || prior.purchasePeriod !== purchasePeriod)) {
      throw new Error("Token pack purchase ID is already in use");
    }
    if (!prior) {
      const purchased = db.get("SELECT COALESCE(SUM(tokens), 0) AS tokens FROM customerTokenPacks WHERE customerId = ?", [current.id]).tokens;
      if (!Number.isSafeInteger(purchased + tokens) || !Number.isSafeInteger(quota + tokens)) {
        throw new Error("Token pack would exceed the supported total");
      }
      const expiresAt = getActiveUntil(addTokens, now.getTime()) ?? null;
      creditTokenPack(db, current.id, tokens, balance, nowIso, {
        purchaseId, purchasePeriod, expiresAt, frozenAt: !isActive && expiresAt !== null ? now.getTime() : null,
      });
      if (quota !== UNLIMITED_TOKEN_QUOTA) quota += tokens;
      balance += tokens;
    }
  }
  if (patch.updateTokenPack !== undefined) {
    const edit = patch.updateTokenPack;
    if (!edit || !Number.isSafeInteger(edit.id) || edit.id < 1 ||
        (edit.suspended !== undefined && typeof edit.suspended !== "boolean")) throw new Error("Invalid token pack update");
    const pack = db.get("SELECT * FROM customerTokenPacks WHERE id = ? AND customerId = ?", [edit.id, current.id]);
    if (!pack) throw new Error("Token pack not found for this customer");
    const remaining = edit.remainingTokens === undefined ? pack.remainingTokens : edit.remainingTokens;
    if (!Number.isSafeInteger(remaining) || remaining < 0 || remaining > pack.tokens) {
      throw new Error("Token pack balance must be between zero and the original grant");
    }
    if (edit.remainingTokens !== undefined && edit.expectedRemainingTokens !== pack.remainingTokens) {
      throw new Error("Token pack balance changed. Reload it and try again.");
    }
    const nowMs = now.getTime();
    const period = getActiveUntil(edit, nowMs);
    const suspended = edit.suspended ?? pack.suspended === 1;
    let expiresAt = period === undefined ? pack.expiresAt : period;
    let frozenAt = period === undefined ? pack.frozenAt : null;
    if (expiresAt !== null) {
      if (isActive && !suspended && frozenAt !== null) {
        expiresAt += nowMs - frozenAt;
        frozenAt = null;
      } else if ((!isActive || suspended) && expiresAt > nowMs) {
        frozenAt ??= nowMs;
      }
    }
    db.run(`UPDATE customerTokenPacks SET remainingTokens = ?, expiresAt = ?, frozenAt = ?, suspended = ? WHERE id = ?`,
      [remaining, expiresAt, frozenAt, suspended ? 1 : 0, pack.id]);
    balance += remaining - pack.remainingTokens;
  }
  return { quota, balance };
}

export async function updateCustomer(id, patch, keyUpdate) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("Invalid customer update");
  if (patch.requestsPerMinute !== undefined) validateRequestsPerMinute(patch.requestsPerMinute);
  if (patch.isSuperUser !== undefined) validateSuperUser(patch.isSuperUser);
  const db = await getAdapter();
  return db.transaction(() => {
    const current = db.get(`SELECT * FROM customers WHERE id = ?`, [id]);
    if (!current) return null;

    const email = patch.email === undefined ? current.email : normalizeEmail(patch.email);
    const contact = patch.contact !== undefined ? optionalText(patch.contact, "Contact", CONTACT_LIMIT)
      : patch.email !== undefined ? email : current.contact;
    const name = patch.name === undefined ? current.name : (typeof patch.name === "string" ? patch.name.trim() : "");
    if (patch.email !== undefined && (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error("A valid email is required");
    if (!name || name.length > 120) throw new Error("Name must be 1 to 120 characters");
    if (patch.isActive !== undefined && typeof patch.isActive !== "boolean") throw new Error("isActive must be a boolean");

    const key = keyUpdate && db.get(`SELECT customerId FROM apiKeys WHERE id = ?`, [keyUpdate.id]);
    if (keyUpdate && key?.customerId !== id) return null;
    if (keyUpdate?.onlyKey && db.get("SELECT 1 FROM apiKeys WHERE customerId = ? AND id <> ? LIMIT 1", [id, keyUpdate.id])) {
      return { key: updateApiKeyRow(db, keyUpdate.id, keyUpdate.settings) };
    }
    const isActive = patch.isActive ?? current.isActive === 1;
    const banReason = patch.banReason === undefined ? current.banReason : optionalText(patch.banReason, "Ban reason", BAN_REASON_LIMIT);
    if (patch.banReason !== undefined && (isActive || !banReason)) throw new Error("Ban reason is required when supplied for a ban");
    const now = new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const period = getActiveUntil(patch, nowMs);
    let activeUntil = period === undefined ? current.activeUntil : period;
    let bannedAt = current.bannedAt;
    if (!isActive) {
      if (bannedAt === null || period !== undefined) bannedAt = nowMs;
    } else if (bannedAt !== null) {
      if (period === undefined && activeUntil !== null) {
        activeUntil = nowMs + Math.max(0, activeUntil - bannedAt);
      }
      bannedAt = null;
    }
    if (isActive !== (current.isActive === 1)) setTokenPacksFrozen(db, id, !isActive, nowMs);
    const { quota, balance } = updateTokenPacks(db, current, patch, now, isActive);
    const isSuperUser = patch.isSuperUser ?? current.isSuperUser === 1;
    const requestsPerMinute = patch.requestsPerMinute === undefined ? current.requestsPerMinute : patch.requestsPerMinute;
    if ((isSuperUser && current.isSuperUser !== 1) || (!isActive && current.isActive === 1) || (quota === UNLIMITED_TOKEN_QUOTA && current.tokenQuota !== quota)) {
      db.run("UPDATE quotaReservations SET billable = 0 WHERE customerId = ? AND billable = 1", [id]);
    }
    db.run(`UPDATE customers SET email = ?, contact = ?, name = ?, tokenQuota = ?, tokenBalance = ?, isActive = ?,
      activeUntil = ?, bannedAt = ?, banReason = ?, requestsPerMinute = ?, isSuperUser = ?, updatedAt = ? WHERE id = ?`,
      [email, contact, name, quota, balance, isActive ? 1 : 0, activeUntil, bannedAt, isActive ? null : banReason, requestsPerMinute, Number(isSuperUser), nowIso, id]);
    if (isActive && current.isActive === 0) {
      db.run(`UPDATE apiKeys SET isActive = 1 WHERE customerId = ?
        AND (SELECT COUNT(*) FROM apiKeys WHERE customerId = ?) = 1`, [id, id]);
    }
    const customer = readCustomer(db, id, now);
    if (!keyUpdate) return customer;
    return { customer, key: updateApiKeyRow(db, keyUpdate.id, keyUpdate.settings) };
  });
}

export async function deleteCustomer(id) {
  const db = await getAdapter();
  return db.transaction(() => {
    db.run(`DELETE FROM apiKeys WHERE customerId = ?`, [id]);
    db.run(`DELETE FROM quotaReservations WHERE customerId = ?`, [id]);
    db.run(`DELETE FROM customerTokenPacks WHERE customerId = ?`, [id]);
    return (db.run(`DELETE FROM customers WHERE id = ?`, [id])?.changes ?? 0) > 0;
  });
}

export async function getCustomerKeys(customerId) {
  const db = await getAdapter();
  return db.all(`SELECT id, key, name, isActive, createdAt FROM apiKeys WHERE customerId = ? ORDER BY createdAt DESC`, [customerId])
    .map((row) => ({
      id: row.id,
      name: row.name,
      maskedKey: row.key.length > 12 ? `${row.key.slice(0, 8)}...${row.key.slice(-4)}` : "***",
      isActive: row.isActive === 1 || row.isActive === true,
      createdAt: row.createdAt,
    }));
}

export async function getCustomerUsage(customerId, limit = 100) {
  const db = await getAdapter();
  const now = new Date();
  const start = monthStartIso(now);
  const customer = readCustomer(db, customerId, now);
  const totals = db.get(`SELECT COUNT(*) AS requests, COALESCE(SUM(promptTokens + completionTokens), 0) AS tokens,
    COALESCE(SUM(promptTokens), 0) AS promptTokens, COALESCE(SUM(completionTokens), 0) AS completionTokens
    FROM usageHistory WHERE customerId = ? AND timestamp >= ?`, [customerId, start]);
  const rows = db.all(`SELECT timestamp, provider, model, endpoint, promptTokens, completionTokens, status
    FROM usageHistory WHERE customerId = ? AND timestamp >= ? ORDER BY id DESC LIMIT ?`, [customerId, start, limit]);
  return {
    monthStart: start,
    quota: customer ? customer.tokenQuota : 0,
    totals: {
      requests: Number(totals?.requests) || 0,
      tokens: Number(totals?.tokens) || 0,
      promptTokens: Number(totals?.promptTokens) || 0,
      completionTokens: Number(totals?.completionTokens) || 0,
      pendingTokens: customer?.pendingTokens ?? 0,
      remainingTokens: customer ? customer.remainingTokens : 0,
    },
    records: rows,
  };
}

function consumeCustomerRequest(db, customerId, limit, now) {
  if (limit === null) return { allowed: true };
  const cutoff = now - CUSTOMER_REQUEST_WINDOW_MS;
  db.run("DELETE FROM customerRequestStarts WHERE startedAt <= ?", [cutoff]);
  const { total } = db.get("SELECT COUNT(*) AS total FROM customerRequestStarts WHERE customerId = ?", [customerId]);
  if (total >= limit) {
    const { startedAt } = db.get(`SELECT startedAt FROM customerRequestStarts
      WHERE customerId = ? ORDER BY startedAt LIMIT 1 OFFSET ?`, [customerId, total - limit]);
    return { allowed: false, reason: "rpm_exceeded", retryAfter: Math.max(1, Math.ceil((startedAt - cutoff) / 1000)) };
  }
  db.run("INSERT INTO customerRequestStarts(customerId, startedAt) VALUES (?, ?)", [customerId, now]);
  return { allowed: true };
}

export async function reserveCustomerQuota(customerId, body, kind = "llm", endpoint = "", apiKey, checkRequestLimit = false) {
  const db = await getAdapter();
  const now = new Date(Date.now());
  const nowIso = now.toISOString();
  let result = { allowed: false, reason: "quota_exceeded" };
  db.transaction(() => {
    db.run(`DELETE FROM quotaReservations WHERE expiresAt <= ?`, [nowIso]);
    const customer = db.get(`SELECT tokenQuota, tokenBalance, isActive, activeUntil, banReason, isSuperUser, requestsPerMinute FROM customers WHERE id = ?`, [customerId]);
    const key = apiKey && db.get("SELECT isActive FROM apiKeys WHERE id = ? AND key = ? AND customerId = ?",
      [apiKey.id, apiKey.key, customerId]);
    if (customer?.isActive === 0 && (!apiKey || key)) {
      result = { allowed: false, reason: "access_denied", banned: true, banReason: customer.banReason };
      return;
    }
    if (!customer || (!customer.isSuperUser && customer.activeUntil !== null && customer.activeUntil <= now.getTime()) || (apiKey && key?.isActive !== 1)) {
      result = { allowed: false, reason: "access_denied" };
      return;
    }
    const admitRequest = () => checkRequestLimit && !customer.isSuperUser
      ? consumeCustomerRequest(db, customerId, customer.requestsPerMinute, now.getTime())
      : { allowed: true };
    if (customer.isSuperUser || customer.tokenQuota === UNLIMITED_TOKEN_QUOTA) {
      result = admitRequest();
      return;
    }
    if (customer.tokenQuota < 1) return;
    const { pending, expired } = db.get(`SELECT (${pendingTokensSql("?")}) AS pending,
      (${expiredTokenBalanceSql("?")}) AS expired`, [customerId, nowIso, customerId, now.getTime()]);
    const remaining = Math.max(0, customer.tokenBalance - expired - pending);
    const used = customer.tokenQuota - customer.tokenBalance;
    if (remaining === 0) {
      result = { allowed: false, reason: "quota_exceeded", tokenQuota: customer.tokenQuota, used, remaining };
      return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return;
    let input;
    try {
      input = kind === "embedding"
        ? body.input
        : Object.fromEntries(Object.entries(body).filter(([key]) => !["max_tokens", "max_completion_tokens", "max_output_tokens", "stream"].includes(key)));
    } catch {
      return;
    }
    const serializedInput = JSON.stringify(input ?? "");
    const inputBytes = Buffer.byteLength(serializedInput, "utf8");
    if (inputBytes > 10_000_000) {
      result = { allowed: false, reason: "quota_exceeded", tokenQuota: Number(customer.tokenQuota), used, remaining };
      return;
    }
    const promptTokens = estimateTokens(input);
    if (remaining < promptTokens || (kind === "llm" && remaining === promptTokens)) {
      result = { allowed: false, reason: "quota_exceeded", tokenQuota: Number(customer.tokenQuota), used, remaining };
      return;
    }

    result = admitRequest();
    if (!result.allowed) return;

    let outputTokens = 0;
    if (kind === "llm") {
      const outputFields = ["max_tokens", "max_completion_tokens", "max_output_tokens"].filter((field) => body[field] !== undefined);
      if (outputFields.length === 0) outputFields.push(endpoint.includes("/responses") ? "max_output_tokens" : "max_tokens");
      const requestedLimits = outputFields.map((field) => Number(body[field])).filter((value) => Number.isSafeInteger(value) && value >= 0);
      const outputCap = remaining - promptTokens;
      outputTokens = requestedLimits.length > 0
        ? Math.min(outputCap, ...requestedLimits)
        : Math.min(outputCap, 8192);
      for (const field of outputFields) body[field] = outputTokens;
    }
    const reservationTokens = promptTokens + outputTokens;
    const id = randomUUID();
    const expiresAt = new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString();
    db.run(`INSERT INTO quotaReservations(id, customerId, tokens, promptTokens, completionTokens, createdAt, expiresAt) VALUES(?, ?, ?, ?, ?, ?, ?)`, [id, customerId, reservationTokens, promptTokens, outputTokens, nowIso, expiresAt]);
    result = { allowed: true, id, tokenQuota: Number(customer.tokenQuota), used, remaining, reserved: reservationTokens };
  });
  return result;
}

export async function getCustomerQuotaReservationUsage(id) {
  if (!id) return null;
  const db = await getAdapter();
  const row = db.get(`SELECT promptTokens, completionTokens FROM quotaReservations WHERE id = ?`, [id]);
  if (!row) return null;
  return {
    prompt_tokens: Number(row.promptTokens) || 0,
    completion_tokens: Number(row.completionTokens) || 0,
    estimated: true,
  };
}

export async function releaseCustomerQuotaReservation(id) {
  if (!id) return;
  const db = await getAdapter();
  db.run(`DELETE FROM quotaReservations WHERE id = ?`, [id]);
}

