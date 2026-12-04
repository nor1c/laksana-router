"use client";

import { useState, useEffect, useMemo, useCallback, useId, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { isOpenAICompatibleProvider, isAnthropicCompatibleProvider } from "@/shared/constants/providers";

import Card from "./Card";
import CustomerUsageTab from "@/app/(dashboard)/dashboard/usage/components/CustomerUsageTab.js";
import OverviewCards from "@/app/(dashboard)/dashboard/usage/components/OverviewCards";
import UsageTable, { fmt, fmtTime } from "@/app/(dashboard)/dashboard/usage/components/UsageTable";
import { useInView } from "@/shared/hooks/useInView.js";
import { TTFT_GOOD_THRESHOLD_MS, TTFT_ACCEPTABLE_THRESHOLD_MS } from "@/shared/constants/usage.js";
import dynamic from "next/dynamic";
// Panel-sized placeholder for a single topology column, shared with
// topologySkeleton so the two cannot drift (see its comment below).
const TOPOLOGY_PANEL_CLASS = "h-[320px] w-full animate-pulse rounded-lg border border-border bg-bg-subtle/50 sm:h-[480px]";
const topologyPanelSkeleton = <div className={TOPOLOGY_PANEL_CLASS} aria-hidden="true" />;

// ponytail: two independent guards, both needed. `loading:` (below) keeps the
// skeleton up for the whole chunk fetch, so the area never collapses mid-fetch;
// the parent gates keep ~721KB of recharts + reactflow off the critical path so
// the page is interactive first. Drop either one and you regress one half:
// without `loading:` the chart area goes 0px mid-fetch, without a gate the
// heavy chunks land ~300ms earlier and TBT climbs back to ~3.5s.
//
// The two gates are distinct on purpose:
//   idleReadyForTopology — requestIdleCallback. The reactflow topology sits at
//     y≈718, partly inside the 823px viewport, so a visibility gate would fire
//     immediately and change nothing. Idle already keeps its 229KB off first paint.
//   chartsInView — IntersectionObserver on the first recharts chart (y≈1624,
//     far below the fold). Idle fires almost immediately when the main thread
//     frees up, which does NOT keep the 482KB of recharts off the critical path;
//     visibility does, because it cannot fire until the user scrolls.

const ProviderTopology = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/ProviderTopology"), { ssr: false, loading: () => topologyPanelSkeleton });
const UsageChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/UsageChart"), { ssr: false, loading: () => usageChartSkeleton });
const ProviderBarChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/ProviderBarChart"), { ssr: false, loading: () => chartSkeleton });
const TopModelsChart = dynamic(() => import("@/app/(dashboard)/dashboard/usage/components/TopModelsChart"), { ssr: false, loading: () => chartSkeleton });

// Skeleton placeholders sized to match the final content so the layout does
// not shift (CLS) when data arrives. Keep dimensions in sync with the real
// components they replace.
const overviewSkeleton = (
  <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4 sm:gap-4">
    {Array.from({ length: 4 }).map((_, i) => (
      <div key={i} className="h-24 w-full animate-pulse rounded-lg border border-border bg-bg-subtle/50" aria-hidden="true" />
    ))}
  </div>
);

const topologySkeleton = (
  <div className="grid min-w-0 gap-2">
    {topologyPanelSkeleton}
  </div>
);

const usageChartSkeleton = (
  <div className="min-h-[350px] w-full animate-pulse rounded-lg border border-border bg-bg-subtle/50" aria-hidden="true" />
);

const chartSkeleton = (
  <div className="min-h-[300px] w-full animate-pulse rounded-lg border border-border bg-bg-subtle/50" aria-hidden="true" />
);

const tableSkeleton = (
  <div className="h-64 w-full animate-pulse rounded-lg border border-border bg-bg-subtle/50" aria-hidden="true" />
);

function timeAgo(timestamp) {
  const diff = Math.floor((Date.now() - new Date(timestamp)) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

// Auto-update time display every second without re-rendering parent
function TimeAgo({ timestamp }) {
  const [, setTick] = useState(0);
  
  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  
  return <>{timeAgo(timestamp)}</>;
}

const EMPTY_REQUESTS = [];

const requestNumber = new Intl.NumberFormat();
const requestPercent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const requestTimestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const requestColumns = ["Model", "Customer", "In", "Cached", "Out", "Latency", "Status", "When"];

function formatRequestDuration(ms) {
  if (ms == null) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

function getTtftRating(ms) {
  if (ms == null) return null;
  if (ms < TTFT_GOOD_THRESHOLD_MS) return { label: "Good", color: "text-success" };
  if (ms < TTFT_ACCEPTABLE_THRESHOLD_MS) return { label: "Acceptable", color: "text-warning" };
  return { label: "Slow", color: "text-error" };
}

function Requests({ liveRequests = EMPTY_REQUESTS, providers, loading }) {
  return (
    <Card className="min-w-0 overflow-hidden" padding="sm">
      {loading || !liveRequests.length ? (
        <p role="status" className="py-8 text-center text-sm text-text-muted">
          {loading ? "Loading requests." : "No requests yet."}
        </p>
      ) : (
        <div className="max-h-[480px] overflow-auto" tabIndex={0} role="region" aria-label="Live requests">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-bg text-text-muted">
              <tr className="border-b border-border">
                {requestColumns.map((column) => (
                  <th key={column} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{column}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {liveRequests.map((r) => {
                const ttftRating = getTtftRating(r.ttftMs);
                const ok = ["ok", "success", "estimated", "usage unavailable"].includes(r.status);
                const status = ok ? "Success" : r.status.replaceAll("_", " ");
                const provider = providers.find((item) => item.provider === r.provider)?.nodeName ||
                  (isOpenAICompatibleProvider(r.provider) ? "OpenAI compatible" :
                    isAnthropicCompatibleProvider(r.provider) ? "Anthropic compatible" : r.provider);
                const estimateTitle = r.estimated ? "Token count estimated from the request or response" : undefined;
                const estimateMark = r.estimated ? "≈" : "";
                return (
                  <tr key={r.id} className="align-top hover:bg-bg-subtle">
                    <td className="min-w-40 break-all px-3 py-2.5">
                      <div className="font-semibold">{r.model || "—"}</div>
                      <div className="text-text-muted">{provider || "—"}</div>
                    </td>
                    <td className="min-w-32 break-words px-3 py-2.5">
                      {r.customerName || r.apiKeyName || "Unassigned"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums" title={estimateTitle}>
                      {estimateMark}{r.status === "usage unavailable" ? "—" : requestNumber.format(r.promptTokens)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums" title="Cached tokens are included in input tokens">
                      {r.status === "usage unavailable" ? "—" : requestNumber.format(r.cachedTokens)}
                      {r.status !== "usage unavailable" && r.promptTokens > 0 && (
                        <span className="ml-1 text-text-muted">({requestPercent.format(r.cachedTokens / r.promptTokens)})</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums" title={estimateTitle}>
                      {estimateMark}{r.status === "usage unavailable" ? "—" : requestNumber.format(r.completionTokens)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                      <div>{formatRequestDuration(r.latencyMs)} total</div>
                      {ttftRating && (
                        <div className={ttftRating.color} title={ttftRating.label}>
                          {formatRequestDuration(r.ttftMs)} TTFT
                          <span className="sr-only"> ({ttftRating.label})</span>
                        </div>
                      )}
                    </td>
                    <td className={`whitespace-nowrap px-3 py-2.5 capitalize ${ok ? "text-success" : "text-error"}`}>{status}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-text-muted">
                      <time dateTime={r.timestamp} title={requestTimestamp.format(new Date(r.timestamp))}>
                        <TimeAgo timestamp={r.timestamp} />
                      </time>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function sortData(dataMap, pendingMap = {}, sortBy, sortOrder) {
  return Object.entries(dataMap || {})
    .map(([key, data]) => {
      const totalTokens = (data.promptTokens || 0) + (data.completionTokens || 0);
      const totalCost = data.cost || 0;
      // ponytail: cost split is a token-share allocation of the (rate-accurate)
      // server total, not a per-rate recompute. cached is a subset of prompt, so
      // peel it out of the input share. Upgrade to a stored per-component cost
      // breakdown if exact cached-rate cost display is needed.
      const cachedTokens = data.cachedTokens || 0;
      const nonCachedInput = Math.max(0, (data.promptTokens || 0) - cachedTokens);
      const inputCost = totalTokens > 0 ? nonCachedInput * (totalCost / totalTokens) : 0;
      const cachedCost = totalTokens > 0 ? cachedTokens * (totalCost / totalTokens) : 0;
      const outputCost = totalTokens > 0 ? (data.completionTokens || 0) * (totalCost / totalTokens) : 0;
      return { ...data, key, totalTokens, totalCost, inputCost, cachedCost, outputCost, pending: pendingMap[key] || 0 };
    })
    .sort((a, b) => {
      let valA = a[sortBy];
      let valB = b[sortBy];
      if (typeof valA === "string") valA = valA.toLowerCase();
      if (typeof valB === "string") valB = valB.toLowerCase();
      if (valA < valB) return sortOrder === "asc" ? -1 : 1;
      if (valA > valB) return sortOrder === "asc" ? 1 : -1;
      return 0;
    });
}

function getGroupKey(item, keyField) {
  switch (keyField) {
    case "rawModel": return item.rawModel || "Unknown Model";
    case "accountName": return item.accountName || `Account ${item.connectionId?.slice(0, 8)}...` || "Unknown Account";
    default: return item[keyField] || "Unknown";
  }
}

function groupDataByKey(data, keyField) {
  if (!Array.isArray(data)) return [];
  const groups = {};
  data.forEach((item) => {
    const gk = getGroupKey(item, keyField);
    if (!groups[gk]) {
      groups[gk] = {
        groupKey: gk,
        summary: {
          requests: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0,
          totalTokens: 0, cost: 0, inputCost: 0, cachedCost: 0, outputCost: 0,
          lastUsed: null, pending: 0,
          provider: null, rawModel: null
        },
        items: [],
      };
    }
    const s = groups[gk].summary;
    s.requests += item.requests || 0;
    s.promptTokens += item.promptTokens || 0;
    s.completionTokens += item.completionTokens || 0;
    s.cachedTokens += item.cachedTokens || 0;
    s.totalTokens += item.totalTokens || 0;
    s.cost += item.cost || 0;
    s.inputCost += item.inputCost || 0;
    s.cachedCost += item.cachedCost || 0;
    s.outputCost += item.outputCost || 0;
    s.pending += item.pending || 0;
    if (item.lastUsed && (!s.lastUsed || new Date(item.lastUsed) > new Date(s.lastUsed))) {
      s.lastUsed = item.lastUsed;
    }

    const trackUnique = (field) => {
      if (s[field] === null) {
        s[field] = item[field] || undefined;
      } else if (s[field] !== undefined && s[field] !== item[field]) {
        s[field] = undefined;
      }
    };
    trackUnique("provider");
    trackUnique("rawModel");

    groups[gk].items.push(item);
  });
  return Object.values(groups);
}

const MODEL_COLUMNS = [
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const ACCOUNT_COLUMNS = [
  { field: "accountName", label: "Account" },
  { field: "rawModel", label: "Model" },
  { field: "provider", label: "Provider" },
  { field: "requests", label: "Requests", align: "right" },
  { field: "lastUsed", label: "Last Used", align: "right" },
];

const TABLE_OPTIONS = [
  { value: "model", label: "Model" },
  { value: "customer", label: "Customer" },
  { value: "account", label: "Account" },
];

const SECTIONS = [
  ["usage-summary", "Summary"],
  ["usage-requests", "Requests"],
  ["usage-over-time", "Usage over time"],
  ["usage-by-provider", "By provider"],
  ["usage-by-model", "By model"],
  ["usage-breakdown", "Usage by"],
  ["usage-provider-activity", "Provider activity"],
];

const sectionClass = "flex min-w-0 flex-col gap-3 scroll-mt-[calc(var(--usage-toolbar-height,0px)+1rem)]";

const PERIODS = [
  { value: "today", label: "Today" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "60d", label: "60D" },
  { value: "all", label: "All" },
];

function PeriodSelector({ period, setPeriod, fetching }) {
  return (
        <div className="flex w-full items-center gap-2 sm:w-auto sm:self-end">
          <div className="choice-group grid flex-1 grid-cols-6 items-center gap-1 sm:flex sm:flex-none">
            {PERIODS.map((p) => (
              <button type="button"
                key={p.value}
                onClick={() => setPeriod(p.value)}
                disabled={fetching}
                aria-pressed={period === p.value}
                className="choice-button rounded-md px-3 py-1 text-sm font-medium transition-colors"
              >
                {p.label}
              </button>
            ))}
          </div>
          {fetching && (
            <span className="material-symbols-outlined text-[16px] text-text-muted animate-spin">progress_activity</span>
          )}
        </div>
  );
}


export default function UsageStats({ period: periodProp, setPeriod: setPeriodProp, customerId = "", hidePeriodSelector = false } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const contentRef = useRef(null);
  const [activeSection, setActiveSection] = useState(SECTIONS[0][0]);

  useEffect(() => {
    const content = contentRef.current;
    const sections = Array.from(content.querySelectorAll(":scope > section[id]"));
    const scrollContainer = content.closest(".custom-scrollbar");
    const scrollMetrics = scrollContainer ?? document.scrollingElement;
    const scrollTarget = scrollContainer ?? window;
    let frame;

    function updateActiveSection() {
      frame = undefined;
      const { scrollHeight, clientHeight, scrollTop } = scrollMetrics;
      const atBottom = scrollTop > 0 && scrollHeight - clientHeight - scrollTop <= 1;
      const scrollMargin = parseFloat(getComputedStyle(sections[0]).scrollMarginTop) || 0;
      const viewportTop = scrollContainer?.getBoundingClientRect().top ?? 0;
      const activationLine = viewportTop + scrollMargin + 1;
      const current = atBottom
        ? sections.at(-1)
        : sections.findLast((section) => section.getBoundingClientRect().top <= activationLine);
      setActiveSection((current ?? sections[0]).id);
    }

    function scheduleUpdate() {
      frame ??= requestAnimationFrame(updateActiveSection);
    }

    const observer = new ResizeObserver(scheduleUpdate);
    sections.forEach((section) => observer.observe(section));
    if (scrollContainer) observer.observe(scrollContainer);
    scrollTarget.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    scheduleUpdate();

    return () => {
      observer.disconnect();
      scrollTarget.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, []);

  const sortBy = searchParams.get("sortBy") || "rawModel";
  const sortOrder = searchParams.get("sortOrder") || "asc";
  const [result, setResult] = useState(null);
  const [activity, setActivity] = useState(null);
  const [selectedTable, setTableView] = useState("model");
  const tableOptions = customerId ? TABLE_OPTIONS.filter(({ value }) => value !== "customer") : TABLE_OPTIONS;
  const tableView = customerId && selectedTable === "customer" ? "model" : selectedTable;
  const breakdownId = useId();
  const [viewMode, setViewMode] = useState("costs");
  const [providers, setProviders] = useState([]);
  const [idleReadyForTopology, setIdleReadyForTopology] = useState(false);
  const [chartsRef, chartsInView] = useInView("200px");
  const [providerChartRef, providerChartInView] = useInView("200px");
  const [modelChartRef, modelChartInView] = useInView("200px");
  const [periodLocal, setPeriodLocal] = useState("today");
  const period = periodProp ?? periodLocal;
  const setPeriod = setPeriodProp ?? setPeriodLocal;
  const query = new URLSearchParams(customerId ? { period, customerId } : { period }).toString();
  const currentResult = result?.customerId === customerId ? result : null;
  const loading = !currentResult;
  const fetching = Boolean(currentResult && currentResult.query !== query);
  const stats = useMemo(() => currentResult?.data && ({
    ...currentResult.data,
    ...(activity?.customerId === customerId ? activity.data : {}),
  }), [currentResult, activity, customerId]);
  // Hold the reactflow topology (~229KB) until the page is idle, so the first
  // input is not competing with its parse. It sits partly in view, so this is
  // the only gate that can help it — see the note above the dynamic() imports.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(() => setIdleReadyForTopology(true), { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(() => setIdleReadyForTopology(true), 200);
    return () => clearTimeout(timer);
  }, []);
  // Fetch connected providers once, deduplicate by provider type
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetch("/api/providers", { signal: controller.signal }).then((r) => r.ok ? r.json() : null),
      fetch("/api/provider-nodes", { signal: controller.signal }).then((r) => r.ok ? r.json() : null),
    ])
      .then(([d, nodesData]) => {
        if (controller.signal.aborted) return;
        // Build node name lookup for custom providers
        const nodeNameMap = {};
        for (const node of (nodesData?.nodes || [])) {
          nodeNameMap[node.id] = node.name;
        }
        const seen = new Set();
        const unique = (d?.connections || []).reduce((acc, c) => {
          if (c.isActive === false || seen.has(c.provider)) return acc;
          seen.add(c.provider);
          acc.push({ ...c, nodeName: nodeNameMap[c.provider] || null });
          return acc;
        }, []);
        setProviders(unique);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/usage/stats?${query}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ customerId, query, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ customerId, query, data: null });
      });
    return () => controller.abort();
  }, [customerId, query]);

  useEffect(() => {
    const params = customerId ? `?${new URLSearchParams({ customerId })}` : "";
    const stream = new EventSource(`/api/usage/stream${params}`);
    stream.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        setActivity((previous) => ({
          customerId,
          data: { ...(previous?.customerId === customerId ? previous.data : {}), ...data },
        }));
      } catch (error) {
        console.error("[SSE CLIENT] parse error:", error);
      }
    };
    return () => {
      stream.onmessage = null;
      stream.close();
    };
  }, [customerId]);

  function handleBreakdownKeyDown(event) {
    const current = tableOptions.findIndex(({ value }) => value === tableView);
    const last = tableOptions.length - 1;
    let next;
    switch (event.key) {
      case "ArrowLeft": next = current > 0 ? current - 1 : last; break;
      case "ArrowRight": next = current < last ? current + 1 : 0; break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      default: return;
    }
    event.preventDefault();
    setTableView(tableOptions[next].value);
    event.currentTarget.children[next].focus();
  }

  const toggleSort = useCallback((tableType, field) => {
    const params = new URLSearchParams(searchParams.toString());
    if (params.get("sortBy") === field) {
      params.set("sortOrder", params.get("sortOrder") === "asc" ? "desc" : "asc");
    } else {
      params.set("sortBy", field);
      params.set("sortOrder", "asc");
    }
    router.replace(`?${params.toString()}`, { scroll: false });
  }, [searchParams, router]);

  // Compute active table data
  const activeTableConfig = useMemo(() => {
    if (!stats) return null;
    switch (tableView) {
      case "model": {
        const pendingMap = stats.pending?.byModel || {};
        return {
          columns: MODEL_COLUMNS,
          groupedData: groupDataByKey(sortData(stats.byModel, pendingMap, sortBy, sortOrder), "rawModel"),
          storageKey: "usage-stats:expanded-models",
          emptyMessage: "No usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3">
                {group.summary.provider ? (
                  <span className={group.summary.pending > 0 ? "font-medium text-primary" : "font-medium text-text-main"}>{group.summary.provider}</span>
                ) : (
                  <span className="text-text-muted">—</span>
                )}
              </td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className={`px-6 py-3 font-medium transition-colors ${item.pending > 0 ? "text-primary" : ""}`}>{item.rawModel}</td>
              <td className="px-6 py-3"><span className={item.pending > 0 ? "font-medium text-primary" : "font-medium text-text-main"}>{item.provider}</span></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
      case "account": {
        const pendingMap = {};
        if (stats?.pending?.byAccount) {
          Object.entries(stats.byAccount || {}).forEach(([accountKey, data]) => {
            const connPending = stats.pending.byAccount[data.connectionId];
            if (connPending) {
              const modelKey = data.provider ? `${data.rawModel} (${data.provider})` : data.rawModel;
              pendingMap[accountKey] = connPending[modelKey] || 0;
            }
          });
        }
        return {
          columns: ACCOUNT_COLUMNS,
          groupedData: groupDataByKey(sortData(stats.byAccount, pendingMap, sortBy, sortOrder), "accountName"),
          storageKey: "usage-stats:expanded-accounts",
          emptyMessage: "No account-specific usage recorded yet.",
          renderSummaryCells: (group) => (
            <>
              <td className="px-6 py-3">
                {group.summary.rawModel ? (
                  <span className="font-medium text-text-main">{group.summary.rawModel}</span>
                ) : (
                  <span className="text-text-muted">—</span>
                )}
              </td>
              <td className="px-6 py-3">
                {group.summary.provider ? (
                  <span className={group.summary.pending > 0 ? "font-medium text-primary" : "font-medium text-text-main"}>{group.summary.provider}</span>
                ) : (
                  <span className="text-text-muted">—</span>
                )}
              </td>
              <td className="px-6 py-3 text-right">{fmt(group.summary.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(group.summary.lastUsed)}</td>
            </>
          ),
          renderDetailCells: (item) => (
            <>
              <td className={`px-6 py-3 font-medium transition-colors ${item.pending > 0 ? "text-primary" : ""}`}>{item.accountName || `Account ${item.connectionId?.slice(0, 8)}...`}</td>
              <td className={`px-6 py-3 font-medium transition-colors ${item.pending > 0 ? "text-primary" : ""}`}>{item.rawModel}</td>
              <td className="px-6 py-3"><span className={item.pending > 0 ? "font-medium text-primary" : "font-medium text-text-main"}>{item.provider}</span></td>
              <td className="px-6 py-3 text-right">{fmt(item.requests)}</td>
              <td className="px-6 py-3 text-right text-text-muted whitespace-nowrap">{fmtTime(item.lastUsed)}</td>
            </>
          ),
        };
      }
      default: return null;
    }
  }, [stats, tableView, sortBy, sortOrder]);

  const visibleProviders = customerId && stats ? providers.filter(({ provider }) =>
    Object.hasOwn(stats.byProvider, provider) ||
    stats.activeRequests.some((request) => request.provider === provider) ||
    stats.recentRequests.some((request) => request.provider === provider) ||
    stats.errorProvider === provider
  ) : providers;

  if (!stats && !loading) return <div className="text-text-muted">Failed to load usage statistics.</div>;

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[9rem_minmax(0,1fr)] lg:gap-6">
      <nav aria-label="Usage sections" className="flex min-w-0 gap-1 overflow-x-auto lg:sticky lg:top-[calc(var(--usage-toolbar-height,0px)+1rem)] lg:flex-col lg:self-start">
        {SECTIONS.map(([id, label]) => (
          <a
            key={id}
            href={"#" + id}
            aria-current={activeSection === id ? "location" : undefined}
            className="choice-button shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium"
          >
            {label}
          </a>
        ))}
      </nav>
      <div ref={contentRef} className="flex min-w-0 flex-col gap-6">
        {/* Period selector (hidden when controlled by parent) */}
        {!hidePeriodSelector && <PeriodSelector period={period} setPeriod={setPeriod} fetching={fetching} />}

        {/* Overview cards */}
        <section id="usage-summary" className={sectionClass} aria-labelledby="usage-summary-heading">
          <h2 id="usage-summary-heading" className="text-base font-semibold">Summary</h2>
          {loading ? overviewSkeleton : <OverviewCards stats={stats} />}
        </section>

        <section id="usage-requests" className={sectionClass} aria-labelledby="usage-requests-heading">
          <h2 id="usage-requests-heading" className="text-base font-semibold">Requests</h2>
          <Requests liveRequests={stats?.recentRequests} providers={providers} loading={loading} />
        </section>

        {/* Token / Cost chart - sync period. `chartsRef` marks the first recharts
            region; the visibility gate replaces the old idle gate for the
            recharts components below.
            `usageChartSkeleton` reserves space for the chart and metric summary so this swap does
            not move the table. */}
        <section id="usage-over-time" className={sectionClass} aria-labelledby="usage-over-time-heading" ref={chartsRef}>
          <h2 id="usage-over-time-heading" className="text-base font-semibold">Usage over time</h2>
          {loading || !chartsInView ? usageChartSkeleton : <UsageChart period={period} customerId={customerId} />}
        </section>

        {/* Provider and model breakdown charts */}
        <section id="usage-by-provider" className={sectionClass} aria-labelledby="usage-by-provider-heading" ref={providerChartRef}>
          <h2 id="usage-by-provider-heading" className="text-base font-semibold">By provider</h2>
          {loading || !providerChartInView ? chartSkeleton : <ProviderBarChart byProvider={stats.byProvider} />}
        </section>

        <section id="usage-by-model" className={sectionClass} aria-labelledby="usage-by-model-heading" ref={modelChartRef}>
          <h2 id="usage-by-model-heading" className="text-base font-semibold">By model</h2>
          {loading || !modelChartInView ? chartSkeleton : <TopModelsChart byModel={stats.byModel} />}
        </section>

        <section id="usage-breakdown" className={sectionClass} aria-labelledby={`${breakdownId}-heading`}>
          <h2 id={`${breakdownId}-heading`} className="text-base font-semibold">Usage by</h2>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-labelledby={`${breakdownId}-heading`}
              onKeyDown={handleBreakdownKeyDown}
              className="choice-group flex min-w-0 max-w-full gap-1 overflow-x-auto"
            >
              {tableOptions.map(({ value, label }) => (
                <button
                  type="button"
                  key={value}
                  id={`${breakdownId}-tab-${value}`}
                  role="tab"
                  aria-selected={tableView === value}
                  aria-controls={`${breakdownId}-panel-${value}`}
                  tabIndex={tableView === value ? 0 : -1}
                  onClick={() => setTableView(value)}
                  className="choice-button shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
                >
                  {label}
                </button>
              ))}
            </div>
            {tableView !== "customer" && <div role="group" aria-label="Usage measurement" className="choice-group inline-flex items-center gap-1">
              <button type="button"
                onClick={() => setViewMode("costs")}
                aria-pressed={viewMode === "costs" || (tableView !== "model" && viewMode === "timing")}
                className="choice-button rounded-md px-3 py-1 text-sm font-medium transition-colors"
              >
                Costs
              </button>
              <button type="button"
                onClick={() => setViewMode("tokens")}
                aria-pressed={viewMode === "tokens"}
                className="choice-button rounded-md px-3 py-1 text-sm font-medium transition-colors"
              >
                Tokens
              </button>
              {tableView === "model" && (
                <button type="button" onClick={() => setViewMode("timing")} aria-pressed={viewMode === "timing"}
                  className="choice-button rounded-md px-3 py-1 text-sm font-medium transition-colors">
                  Timing
                </button>
              )}
            </div>}
          </div>
          {tableOptions.map(({ value }) => (
            <div
              key={value}
              id={`${breakdownId}-panel-${value}`}
              role="tabpanel"
              aria-labelledby={`${breakdownId}-tab-${value}`}
              hidden={tableView !== value}
              tabIndex={tableView === value ? 0 : undefined}
              className="min-w-0"
            >
              {tableView === value && (value === "customer" || (value === "model" && viewMode === "timing") ? (
                <CustomerUsageTab period={period} customerId={customerId} models={value === "model"} />
              ) : loading ? tableSkeleton : activeTableConfig && (
                <UsageTable
                  columns={activeTableConfig.columns}
                  groupedData={activeTableConfig.groupedData}
                  tableType={tableView}
                  sortBy={sortBy}
                  sortOrder={sortOrder}
                  onToggleSort={toggleSort}
                  viewMode={viewMode === "timing" ? "costs" : viewMode}
                  storageKey={activeTableConfig.storageKey}
                  renderSummaryCells={activeTableConfig.renderSummaryCells}
                  renderDetailCells={activeTableConfig.renderDetailCells}
                  emptyMessage={activeTableConfig.emptyMessage}
                />
              ))}
            </div>
          ))}
        </section>

        {/* Live provider activity */}
        <section id="usage-provider-activity" className={sectionClass} aria-labelledby="usage-provider-activity-heading">
          <h2 id="usage-provider-activity-heading" className="text-base font-semibold">Provider activity</h2>
          {loading || !idleReadyForTopology ? topologySkeleton : (
            <ProviderTopology
              providers={visibleProviders}
              emptyMessage={customerId ? "No connected providers used by this customer" : undefined}
              activeRequests={stats.activeRequests || []}
              lastProvider={stats.recentRequests?.[0]?.provider || ""}
              errorProvider={stats.errorProvider || ""}
            />
          )}
        </section>
      </div>
    </div>
  );
}
