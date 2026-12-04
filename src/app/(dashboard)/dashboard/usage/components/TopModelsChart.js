"use client";

import { useState, useMemo } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
import Card from "@/shared/components/Card";
import { fmtTokens } from "./format";

const COLORS = ["#6366f1", "#14b8a6", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#10b981", "#f97316"];
const MAX_MODELS = 8;

const truncate = (s, max = 24) => (s && s.length > max ? s.slice(0, max) + "…" : s || "");

// byModel is keyed by "model (provider)", so the same model served by two
// providers would otherwise draw two bars with an identical label.
export function buildModelChartData(byModel, viewMode) {
  if (!byModel) return [];
  const totals = new Map();
  for (const data of Object.values(byModel)) {
    const name = data?.rawModel || "Unknown";
    const entry = totals.get(name) || { name, tokens: 0, requests: 0 };
    entry.tokens += (data?.promptTokens || 0) + (data?.completionTokens || 0);
    entry.requests += data?.requests || 0;
    totals.set(name, entry);
  }
  return [...totals.values()]
    .filter((d) => d[viewMode] > 0)
    .sort((a, b) => b[viewMode] - a[viewMode])
    .slice(0, MAX_MODELS)
    .map((d) => ({ ...d, label: truncate(d.name) }));
}

export default function TopModelsChart({ byModel }) {
  const [viewMode, setViewMode] = useState("tokens");

  const chartData = useMemo(() => buildModelChartData(byModel, viewMode), [byModel, viewMode]);

  const fmt = viewMode === "tokens" ? fmtTokens : String;
  const label = viewMode === "tokens" ? "Tokens" : "Requests";

  return (
    <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
      <div className="flex justify-end">
        <div className="choice-group grid grid-cols-2 items-center gap-1">
          <button type="button"
            onClick={() => setViewMode("tokens")}
            aria-pressed={viewMode === "tokens"}
            className="choice-button rounded-md px-3 py-1 text-sm font-medium transition-colors"
          >
            Tokens
          </button>
          <button type="button"
            onClick={() => setViewMode("requests")}
            aria-pressed={viewMode === "requests"}
            className="choice-button rounded-md px-3 py-1 text-sm font-medium transition-colors"
          >
            Requests
          </button>
        </div>
      </div>

      {!chartData.length ? (
        <div className="h-44 flex items-center justify-center text-text-muted text-sm">No model usage yet</div>
      ) : (
        <ResponsiveContainer width="100%" height={Math.max(180, chartData.length * 34)}>
          <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 16, left: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.1} horizontal={false} />
            <XAxis
              type="number"
              tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.5 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={fmt}
            />
            <YAxis
              type="category"
              dataKey="label"
              tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.7 }}
              tickLine={false}
              axisLine={false}
              width={140}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "var(--color-bg)",
                border: "1px solid var(--color-border)",
                borderRadius: "8px",
                fontSize: "12px",
              }}
              labelFormatter={(_, payload) => payload?.[0]?.payload?.name ?? ""}
              formatter={(value) => [fmt(value), label]}
            />
            <Bar dataKey={viewMode} radius={[0, 4, 4, 0]}>
              {chartData.map((_, i) => (
                <Cell key={i} fill={COLORS[i % COLORS.length]} fillOpacity={0.85} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
    </Card>
  );
}
