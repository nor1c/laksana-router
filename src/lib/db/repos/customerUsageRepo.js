import { getAdapter } from "../driver.js";
import { parseJson } from "../helpers/jsonCol.js";
import { usageKeyIdentity } from "./usageRepo.js";
import { CUSTOMER_USAGE_MATCH, usagePeriodStart } from "../helpers/usageScope.js";

const HOUR_MS = 60 * 60 * 1000;
export { USAGE_PERIODS as CUSTOMER_USAGE_PERIODS } from "../helpers/usageScope.js";
export const CUSTOMER_USAGE_PAGE_SIZE = 25;

function totals() {
  return {
    requests: 0, usedTokens: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0,
    cacheWriteTokens: 0, estimatedRequests: 0, unavailableRequests: 0, cost: 0,
    ttftSum: 0, ttftSamples: 0, latencySum: 0, latencySamples: 0,
  };
}

function add(target, row) {
  target.requests += 1;
  target.usedTokens += row.usedTokens;
  target.inputTokens += row.inputTokens;
  target.outputTokens += row.outputTokens;
  target.cachedTokens += row.cachedTokens;
  target.cacheWriteTokens += row.cacheWriteTokens;
  target.cost += row.cost;
  if (row.estimated) target.estimatedRequests += 1;
  if (row.status === "usage unavailable") target.unavailableRequests += 1;
  if (row.ttftMs !== null) {
    target.ttftSum += row.ttftMs;
    target.ttftSamples += 1;
  }
  if (row.latencyMs !== null) {
    target.latencySum += row.latencyMs;
    target.latencySamples += 1;
  }
}

function summarize({ ttftSum, latencySum, ...values }) {
  return {
    ...values,
    avgTtftMs: values.ttftSamples ? ttftSum / values.ttftSamples : null,
    avgLatencyMs: values.latencySamples ? latencySum / values.latencySamples : null,
    cacheReadRate: values.inputTokens ? values.cachedTokens / values.inputTokens : null,
  };
}

function countBy(map, id, labels, row) {
  if (!map.has(id)) map.set(id, { id, ...labels, ...totals() });
  add(map.get(id), row);
}

function rank(map) {
  return [...map.values()]
    .map(summarize)
    .sort((a, b) => b.usedTokens - a.usedTokens || b.requests - a.requests || a.id.localeCompare(b.id));
}

function bucketTime(timestamp, hourly) {
  const date = new Date(timestamp);
  if (hourly) return Math.floor(date.getTime() / HOUR_MS) * HOUR_MS;
  return date.setHours(0, 0, 0, 0);
}

const measured = (value) => Number.isFinite(value) && value >= 0 ? value : null;

export async function getUsageCustomerOptions() {
  const db = await getAdapter();
  return db.all(`
    SELECT id, name FROM customers
    UNION ALL
    SELECT owner.id, 'Customer ' || substr(owner.id, 1, 8)
    FROM (SELECT DISTINCT customerId AS id FROM usageHistory WHERE customerId IS NOT NULL) owner
    WHERE NOT EXISTS (SELECT 1 FROM customers WHERE id = owner.id)
    ORDER BY name COLLATE NOCASE
  `);
}

export async function getCustomerUsage({ period, customerId, keyId, page = 1, now = new Date(), includeUnassigned = false }) {
  const db = await getAdapter();
  const start = usagePeriodStart(period, now.getTime());
  const from = start?.toISOString();
  const scoped = includeUnassigned && customerId;
  const rows = db.all(`
    SELECT u.id, u.timestamp, u.provider, u.model, u.endpoint, u.status, u.promptTokens,
      u.completionTokens, u.cost, u.tokens, u.meta, u.apiKey, u.apiKeyName,
      COALESCE(u.customerId, currentKey.customerId) AS customerId,
      currentKey.id AS currentKeyId
    FROM usageHistory u
    LEFT JOIN apiKeys currentKey ON currentKey.key = u.apiKey
    WHERE ${includeUnassigned ? "" : "(u.customerId IS NOT NULL OR currentKey.customerId IS NOT NULL) AND "}
      u.timestamp <= ? ${from ? "AND u.timestamp >= ?" : ""}
      ${scoped ? `AND ${CUSTOMER_USAGE_MATCH}` : ""}
    ORDER BY u.timestamp DESC, u.id DESC
  `, [now.toISOString(), ...(from ? [from] : []), ...(scoped ? [customerId, customerId] : [])]);

  const keyNames = new Map(db.all("SELECT id, name FROM apiKeys").map(({ id, name }) => [id, name]));
  const customerNames = new Map(db.all("SELECT id, name FROM customers").map(({ id, name }) => [id, name]));
  const providerNames = new Map(db.all("SELECT id, name FROM providerNodes").map(({ id, name }) => [id, name]));
  const customers = new Map();
  const keys = new Map();
  const models = new Map();
  const trend = new Map();
  const recent = [];
  const total = totals();
  const hourly = period === "today" || period === "24h";
  const offset = (page - 1) * CUSTOMER_USAGE_PAGE_SIZE;

  for (const record of rows) {
    const meta = parseJson(record.meta) || {};
    const tokens = parseJson(record.tokens) || {};
    const apiKeyId = meta.apiKeyId || record.currentKeyId || usageKeyIdentity(record.apiKey);
    const owner = record.customerId;
    const customerName = owner ? customerNames.get(owner) || `Customer ${owner.slice(0, 8)}` : "Unassigned";
    const keyName = keyNames.get(apiKeyId) || record.apiKeyName || `Historical key ${apiKeyId.slice(0, 8)}`;
    const inputTokens = record.promptTokens || 0;
    const outputTokens = record.completionTokens || 0;
    const row = {
      id: record.id,
      timestamp: record.timestamp,
      customerName, keyName,
      provider: providerNames.get(record.provider) || record.provider,
      model: record.model,
      endpoint: record.endpoint,
      status: record.status,
      inputTokens, outputTokens,
      usedTokens: inputTokens + outputTokens,
      cachedTokens: tokens.cached_tokens ?? tokens.cache_read_input_tokens ?? tokens.prompt_tokens_details?.cached_tokens ?? 0,
      cacheWriteTokens: tokens.cache_creation_input_tokens ?? tokens.prompt_tokens_details?.cache_creation_tokens ?? 0,
      cost: record.cost || 0,
      estimated: Boolean(tokens.estimated || record.status === "estimated"),
      ttftMs: measured(meta.latency?.ttft),
      latencyMs: measured(meta.latency?.total),
    };
    // The newest row for each customer appears first in the query results.
    if (owner) countBy(customers, owner, { name: customerName, lastUsed: row.timestamp }, row);
    if (customerId && owner !== customerId) continue;
    countBy(keys, apiKeyId, { name: keyName, customerName }, row);
    if (keyId && apiKeyId !== keyId) continue;
    if (total.requests >= offset && recent.length < CUSTOMER_USAGE_PAGE_SIZE) recent.push(row);
    add(total, row);
    countBy(models, JSON.stringify([record.provider, row.model]), { model: row.model, provider: row.provider }, row);
    const time = bucketTime(row.timestamp, hourly);
    if (!trend.has(time)) trend.set(time, totals());
    add(trend.get(time), row);
  }

  const chart = [];
  if (trend.size) {
    const first = start ? bucketTime(start, hourly) : Math.min(...trend.keys());
    const last = bucketTime(now, hourly);
    for (let time = first; time <= last;) {
      chart.push({ time, ...summarize(trend.get(time) || totals()) });
      if (hourly) time += HOUR_MS;
      else {
        const date = new Date(time);
        time = date.setDate(date.getDate() + 1);
      }
    }
  }

  return {
    customers: rank(customers), keys: rank(keys), models: rank(models), chart, recent,
    totals: summarize(total), page, pageSize: CUSTOMER_USAGE_PAGE_SIZE,
  };
}
