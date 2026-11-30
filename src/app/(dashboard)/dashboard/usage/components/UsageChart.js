"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import Card from "@/shared/components/Card";
import { fmtTokens } from "./format";

const CHART_HEIGHT = 260;
const HOUR_LABEL_WIDTH = 42;
const CHART_Y_AXIS_WIDTH = 60;
const CHART_RIGHT_MARGIN = 12;
const exactNumber = new Intl.NumberFormat();

function UsageTooltip({ active, payload, label, cfg }) {
  if (!active || !payload?.length) return null;

  return (
    <div className="min-w-36 rounded-lg border border-border bg-bg p-3 text-xs text-text-main shadow-md">
      <p className="mb-2 font-semibold">{label}</p>
      {payload.map(({ dataKey, name, value, color }) => (
        <div key={dataKey} className="flex items-center gap-2 py-0.5">
          <span className="size-2 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
          <span>{name}</span>
          <span className="ml-auto pl-4 font-semibold tabular-nums">{cfg.detailFormatter(value)}</span>
        </div>
      ))}
    </div>
  );
}

const RechartsChart = dynamic(() => import("recharts").then(mod => {
  const { ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } = mod;
  function Chart({ data, cfg, hourly }) {
    return (
      <ResponsiveContainer
        width="100%"
        height={CHART_HEIGHT}
        minWidth={hourly ? data.length * HOUR_LABEL_WIDTH + CHART_Y_AXIS_WIDTH + CHART_RIGHT_MARGIN : 0}
      >
        <ComposedChart
          data={data}
          margin={{ top: 12, right: CHART_RIGHT_MARGIN, left: 0, bottom: 0 }}
          barCategoryGap="20%"
          barGap="8%"
          maxBarSize={32}
        >
          <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="3 4" />
          <XAxis
            dataKey="label"
            scale="band"
            tick={{ fontSize: 11, fill: "var(--color-text-muted)" }}
            tickMargin={8}
            minTickGap={22}
            tickLine={false}
            axisLine={false}
            interval={hourly ? 0 : "preserveStartEnd"}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "var(--color-text-muted)" }}
            tickLine={false}
            axisLine={false}
            tickFormatter={cfg.formatter}
            allowDecimals={cfg.allowDecimals ?? false}
            width={CHART_Y_AXIS_WIDTH}
          />
          <Tooltip
            cursor={{ stroke: "var(--color-text-muted)", strokeDasharray: "3 4" }}
            content={<UsageTooltip cfg={cfg} />}
          />
          {cfg.series.map(([key, label, color]) => (
            <Bar
              key={key}
              dataKey={key}
              name={label}
              fill={color}
              fillOpacity={0.35}
              radius={[3, 3, 0, 0]}
              isAnimationActive={false}
            />
          ))}
          {cfg.series.map(([key, label, color]) => (
            <Line
              key={key}
              type="linear"
              dataKey={key}
              name={label}
              stroke={color}
              strokeWidth={2}
              dot={cfg.measurements || data.length === 1 ? { r: 3, fill: color } : false}
              connectNulls={false}
              tooltipType="none"
              isAnimationActive={false}
            />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    );
  }
  Chart.displayName = "RechartsChart";
  return { default: Chart };
}), { ssr: false, loading: () => <div style={{ height: CHART_HEIGHT }} className="w-full rounded-lg bg-bg-subtle/30" role="status" aria-label="Loading chart" /> });

const fmtCost = (n) => `$${(n || 0).toFixed(4)}`;
const fmtMs = (n) => n == null ? "—" : n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`;

const VIEW_CONFIG = {
  Tokens: { formatter: fmtTokens, detailFormatter: exactNumber.format, series: [["tokens", "Total tokens", "#6366f1"]] },
  Requests: { formatter: fmtTokens, detailFormatter: exactNumber.format, series: [["requests", "Total requests", "#14b8a6"]] },
  Cost: { formatter: fmtCost, detailFormatter: fmtCost, allowDecimals: true, series: [["cost", "Total cost", "#f59e0b"]] },
  Cache: { analytics: true, formatter: fmtTokens, detailFormatter: exactNumber.format, series: [["cachedTokens", "Cache read", "#14b8a6"], ["cacheWriteTokens", "Cache write", "#6366f1"]] },
  Timing: { analytics: true, measurements: true, formatter: fmtMs, detailFormatter: fmtMs, series: [["avgTtftMs", "Avg. TTFT", "#6366f1"], ["avgLatencyMs", "Avg. latency", "#14b8a6"]] },
};

export default function UsageChart({ period = "7d", customerId = "" }) {
  const [result, setResult] = useState({});
  const [viewMode, setViewMode] = useState("Tokens");
  const cfg = VIEW_CONFIG[viewMode];
  const hourly = period === "today" || period === "24h";
  const params = new URLSearchParams(customerId ? { period, customerId } : { period });
  if (cfg.analytics) params.set("view", "analytics");
  const url = `/api/usage/${cfg.analytics ? "customers" : "chart"}?${params}`;
  const scope = JSON.stringify([period, customerId]);
  const current = result.scope === scope ? result[url] : null;
  const data = current?.data || [];

  useEffect(() => {
    if (current) return;
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load chart");
        return response.json();
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        const analytics = !Array.isArray(payload);
        const date = new Intl.DateTimeFormat(undefined, hourly
          ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
          : { month: "short", day: "numeric" });
        const data = analytics ? payload.chart.map((point) => ({ ...point, label: date.format(point.time) })) : payload;
        setResult((previous) => ({
          // Keep the two metric groups for this scope so mode switches are instant.
          ...(previous.scope === scope ? previous : {}),
          scope,
          [url]: { data, totals: analytics ? payload.totals : null },
        }));
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult((previous) => ({ ...(previous.scope === scope ? previous : {}), scope, [url]: { error: true } }));
      });
    return () => controller.abort();
  }, [url, current, hourly, scope]);

  const hasData = data.some((point) => cfg.series.some(([key]) =>
    cfg.measurements ? point[key] != null : point[key] > 0));
  return (
    <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="choice-group flex flex-wrap items-center gap-1" role="group" aria-label="Chart metric">
        {Object.keys(VIEW_CONFIG).map((mode) => (
          <button type="button"
            key={mode}
            onClick={() => setViewMode(mode)}
            aria-pressed={viewMode === mode}
            className="choice-button rounded-md px-3 py-1 text-sm font-medium transition-colors"
          >
            {mode}
          </button>
        ))}
        </div>
        {hasData && (
          <dl className="flex flex-wrap gap-x-5 gap-y-2">
            {cfg.series.map(([key, label, color]) => {
              const value = cfg.measurements
                ? current.totals?.[key]
                : data.reduce((sum, point) => sum + (point[key] ?? 0), 0);
              return (
                <div key={key}>
                  <dt className="flex items-center gap-2 text-xs text-text-muted">
                    <span className="size-2 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                    {label}
                  </dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums">{cfg.detailFormatter(value)}</dd>
                </div>
              );
            })}
          </dl>
        )}
      </div>

      {!current ? (
        <div style={{ height: CHART_HEIGHT }} className="flex items-center justify-center text-sm text-text-muted" role="status">Loading chart…</div>
      ) : !hasData ? (
        <div style={{ height: CHART_HEIGHT }} className="flex items-center justify-center text-sm text-text-muted" role="status">{current.error ? "Could not load chart." : "No data for this period."}</div>
      ) : (
        <div className="min-w-0 overflow-x-auto" tabIndex={hourly ? 0 : undefined} role="region" aria-label="Usage chart plot">
          <RechartsChart data={data} cfg={cfg} hourly={hourly} />
        </div>
      )}
    </Card>
  );
}


