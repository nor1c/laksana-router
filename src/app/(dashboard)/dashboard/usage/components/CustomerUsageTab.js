"use client";

import { useEffect, useState } from "react";
import Card from "@/shared/components/Card";
import { fmtTime } from "./UsageTable.js";

const integer = new Intl.NumberFormat();
const count = (value) => value == null ? "—" : integer.format(value);
const ms = (value) => value == null ? "—" : `${count(Math.round(value))} ms`;
const money = (value) => value > 0 && value < 0.0001 ? "<$0.0001" : `$${value.toFixed(4)}`;
const percent = (value) => value == null ? "—" : `${(value * 100).toFixed(1)}%`;
const label = (value) => value || "—";
const rowLayout = "list-none grid-cols-3 items-center gap-3 px-4 py-3.5 @3xl:px-6";
const modelLayout = "@3xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_1.25rem]";
const customerLayout = "@3xl:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))_1.25rem]";

function Icon({ name, className = "" }) {
  return <span aria-hidden="true" className={`material-symbols-outlined ${className}`}>{name}</span>;
}

function DetailFields({ fields }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg bg-surface-2/70 p-3 text-sm @3xl:grid-cols-4">
      {fields.map(([name, value]) => (
        <div key={name} className="min-w-0">
          <dt className="text-xs text-text-muted">{name}</dt>
          <dd className="mt-0.5 wrap-anywhere font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function UsageRow({ title, subtitle, rank, metrics, layout, fields }) {
  return (
    <details className="group border-t border-border-subtle">
      <summary className={`${rowLayout} ${layout} relative grid cursor-pointer rounded-lg hover:bg-surface-2/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden`}>
        <span className={`col-span-3 @3xl:col-span-1 flex min-w-0 items-start gap-3 pr-6 @3xl:pr-0`}>
          {rank != null && <span className="min-w-7 shrink-0 rounded-md bg-surface-2 px-1 py-0.5 text-center text-xs font-medium tabular-nums text-text-muted" aria-label={`Rank ${rank}`}>{rank}</span>}
          <span className="min-w-0 grow">
            <span className="block wrap-anywhere text-sm font-semibold">{title}</span>
            {subtitle && <span className="mt-0.5 block wrap-anywhere text-sm text-text-muted">{subtitle}</span>}
          </span>
        </span>
        {metrics.map(([name, value, title]) => (
          <span key={name} className="min-w-0 text-sm tabular-nums @3xl:text-right">
            <span className="block text-xs text-text-muted @3xl:sr-only">{name}</span>
            <span className="block wrap-anywhere font-medium" title={title}>{value}</span>
          </span>
        ))}
        <Icon name="expand_more" className="absolute top-3.5 right-4 text-[20px]! text-text-muted group-open:rotate-180 @3xl:static" />
      </summary>
      <div className="px-4 pb-4 @3xl:px-6"><DetailFields fields={fields} /></div>
    </details>
  );
}

function RowHeadings({ title, labels, layout }) {
  return (
    <div aria-hidden="true" className={`${rowLayout} ${layout} hidden bg-surface-2/60 text-xs font-medium text-text-muted @3xl:grid`}>
      <span>{title}</span>
      {labels.map((name) => <span key={name} className="text-right">{name}</span>)}
    </div>
  );
}

export default function CustomerUsageTab({ period, customerId, models = false }) {
  const [result, setResult] = useState(null);
  const query = new URLSearchParams({ period, customerId, view: models ? "analytics" : "customers" }).toString();

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/usage/customers?${query}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load usage");
        return response.json();
      })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ query, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ query, error: true });
      });
    return () => controller.abort();
  }, [query]);

  const current = result?.query === query ? result : null;
  if (!current) return <Card><p role="status" className="text-sm text-text-muted">Loading usage…</p></Card>;
  if (current.error) return <Card><p role="alert" className="text-sm text-error">Could not load usage.</p></Card>;
  const layout = models ? modelLayout : customerLayout;
  const labels = models ? ["Used tokens", "Cache read", "Avg. TTFT"] :
    ["Requests", "Last used", "Used tokens", "Cache read", "Avg. TTFT"];
  const rows = models ? current.data.models : current.data.customers.filter(({ id }) => !customerId || id === customerId);

  return (
    <Card padding="none" className="@container">
      <RowHeadings title={models ? "Model" : "Customer"} labels={labels} layout={layout} />
      {!rows.length && <p className="p-6 text-center text-sm text-text-muted">No usage recorded in this period.</p>}
      {rows.map((row, index) => (
        <UsageRow
          key={row.id}
          rank={index + 1}
          title={label(models ? row.model : row.name)}
          subtitle={models ? row.provider : null}
          layout={layout}
          metrics={[
            ...(!models ? [
              ["Requests", count(row.requests)],
              ["Last used", fmtTime(row.lastUsed), row.lastUsed && new Date(row.lastUsed).toLocaleString()],
            ] : []),
            ["Used tokens", count(row.usedTokens)], ["Cache read", count(row.cachedTokens)],
            ["Avg. TTFT", ms(row.avgTtftMs)],
          ]}
          fields={[
            ...(models ? [["Requests", count(row.requests)]] : []), ["Input tokens", count(row.inputTokens)],
            ["Output tokens", count(row.outputTokens)], ["Cache write", count(row.cacheWriteTokens)],
            ["Cache read rate", percent(row.cacheReadRate)], ["TTFT samples", count(row.ttftSamples)],
            ["Avg. latency", ms(row.avgLatencyMs)], ["Upstream cost", money(row.cost)],
            ["Estimated requests", count(row.estimatedRequests)], ["Usage unavailable", count(row.unavailableRequests)],
          ]}
        />
      ))}
    </Card>
  );
}
