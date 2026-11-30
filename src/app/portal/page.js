import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { CUSTOMER_SESSION_COOKIE, getCustomerSession } from "@/lib/auth/customerSession.js";
import { getCustomerUsage } from "@/lib/db/repos/customerUsageRepo.js";
import { CUSTOMER_LOGIN_PATH, CUSTOMER_PORTAL_PATH, CUSTOMER_PORTAL_PERIODS } from "@/shared/constants/customerPortal.js";
import PortalActions from "./PortalActions.js";
import UsageTrend from "./UsageTrend.js";

const count = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const timeZone = dateTime.resolvedOptions().timeZone;
const tableHead = "bg-surface-2/60 text-xs text-text-muted";

function portalUrl(period) {
  return `${CUSTOMER_PORTAL_PATH}?period=${period}`;
}

function Metric({ label, value, detail }) {
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-soft sm:p-5">
      <dt className="text-xs font-medium text-text-muted sm:text-sm">{label}</dt>
      <dd className="mt-2 wrap-break-word text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">{value}</dd>
      <dd className="mt-1.5 text-xs leading-relaxed text-text-muted">{detail}</dd>
    </div>
  );
}

function Status({ value }) {
  const positive = value === "success" || value === "active";
  const neutral = value === "spent" || !value;
  const style = positive ? "bg-success/12 text-emerald-800 dark:text-emerald-300"
    : neutral ? "bg-surface-2 text-text-muted" : "bg-warning/12 text-amber-900 dark:text-amber-300";
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium capitalize ${style}`}>{value || "Unknown"}</span>;
}

function ModelRanking({ models, periodLabel }) {
  const byName = new Map();
  for (const { model, usedTokens, requests, cachedTokens, inputTokens } of models) {
    const name = model || "Unknown model";
    const entry = byName.get(name) ?? { name, tokens: 0, requests: 0, cached: 0, input: 0 };
    entry.tokens += usedTokens;
    entry.requests += requests;
    entry.cached += cachedTokens;
    entry.input += inputTokens;
    byName.set(name, entry);
  }
  const ranked = [...byName.values()].sort((a, b) => b.tokens - a.tokens || b.requests - a.requests || a.name.localeCompare(b.name));
  const peak = ranked[0]?.tokens || 1;

  return (
    <section aria-labelledby="model-ranking" className="rounded-2xl border border-border bg-surface p-4 shadow-soft sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="model-ranking" className="text-sm font-semibold">Model usage ranking</h2>
        <p className="text-xs text-text-muted">{periodLabel} · Ranked by total tokens</p>
      </div>
      {ranked.length === 0 ? <p className="py-8 text-center text-sm text-text-muted">No model usage in this period.</p> : (
        <ol role="list" className="mt-2 divide-y divide-border">
          {ranked.map(({ name, tokens, requests, cached, input }) => (
            <li key={name} className="py-3">
              <div className="flex items-baseline justify-between gap-3 text-sm font-medium">
                <span className="min-w-0 wrap-anywhere">{name}</span>
                <span className="shrink-0 tabular-nums">{count.format(tokens)} tokens</span>
              </div>
              <div aria-hidden="true" className="my-2 h-2 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-primary" style={{ width: `${100 * tokens / peak}%` }} />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted tabular-nums">
                <span>{count.format(requests)} {requests === 1 ? "request" : "requests"}</span>
                <span>{count.format(cached)} cached tokens</span>
                {input > 0 && <span>{percent.format(cached / input)} cache hit rate</span>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function UsageLogs({ rows, pageSize }) {
  return (
    <section id="usage-logs" aria-labelledby="logs-title" className="scroll-mt-4 overflow-hidden rounded-2xl border border-border bg-surface shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4 sm:px-5">
        <h2 id="logs-title" className="text-sm font-semibold">Usage logs</h2>
        <p className="text-xs text-text-muted">Latest {pageSize} requests · Times in {timeZone}</p>
      </div>
      {rows.length === 0 ? (
        <p className="border-t border-border px-4 py-12 text-center text-sm text-text-muted">No requests recorded in this period.</p>
      ) : (
        <>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-labelledby="logs-title">
            <table className="w-full min-w-[36rem] text-left text-sm">
              <thead className={tableHead}>
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Time</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Model</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Input</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Output</th>
                  <th scope="col" className="py-2.5 pl-3 pr-4 text-right font-medium sm:pr-5">Cached</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => (
                  <tr key={row.id} className="hover:bg-surface-2/45">
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-text-muted sm:px-5"><time dateTime={row.timestamp}>{dateTime.format(new Date(row.timestamp))}</time></td>
                    <td className="max-w-[20rem] wrap-break-word px-3 py-2.5 font-medium">{row.model || "—"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{count.format(row.inputTokens)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{count.format(row.outputTokens)}</td>
                    <td className="py-2.5 pl-3 pr-4 text-right text-text-muted tabular-nums sm:pr-5">{count.format(row.cachedTokens)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function MyTokens({ packs, remainingTokens, pendingTokens }) {
  return (
    <section aria-labelledby="packs-title" className="overflow-hidden rounded-2xl border border-border bg-surface shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
        <h2 id="packs-title" className="text-sm font-semibold">My Tokens</h2>
        <dl className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <dt className="text-xs text-text-muted">Remaining tokens</dt>
          <dd className="text-xl font-semibold tabular-nums text-primary">{remainingTokens === null ? "Unlimited" : count.format(remainingTokens)}</dd>
          {pendingTokens > 0 && <dd className="basis-full text-xs text-text-muted sm:text-right">{count.format(pendingTokens)} reserved by in-flight requests</dd>}
        </dl>
      </div>
      {packs.length > 0 && <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Token packs">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead className={tableHead}>
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Added</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">Granted</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">Remaining</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Expires</th>
              <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {packs.map((pack) => (
              <tr key={pack.id}>
                <td className="px-4 py-2.5 sm:px-5"><time dateTime={pack.createdAt}>{date.format(new Date(pack.createdAt))}</time></td>
                <td className="px-3 py-2.5 text-right tabular-nums">{count.format(pack.tokens)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{count.format(pack.remainingTokens)}</td>
                <td className="px-3 py-2.5 text-text-muted">{pack.suspended && pack.expiresAt ? "Paused" : pack.expiresAt ? <time dateTime={pack.expiresAt}>{date.format(new Date(pack.expiresAt))}</time> : "No expiry"}</td>
                <td className="px-4 py-2.5 sm:px-5"><Status value={pack.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </section>
  );
}

export default async function CustomerPortalPage({ searchParams }) {
  const cookieStore = await cookies();
  const customer = await getCustomerSession(cookieStore.get(CUSTOMER_SESSION_COOKIE)?.value);
  if (!customer) redirect(CUSTOMER_LOGIN_PATH);

  const query = await searchParams;
  const { value: period, label: periodLabel } = CUSTOMER_PORTAL_PERIODS.find(({ value }) => value === query.period) ?? CUSTOMER_PORTAL_PERIODS[0];
  // This mode applies the authenticated owner as a SQL filter, including attribution for older keys.
  const { totals, chart, models, recent, pageSize } = await getCustomerUsage({ customerId: customer.id, period, includeUnassigned: true });

  return (
    <main className="mx-auto flex max-w-[76rem] flex-col gap-5 px-4 py-6 sm:px-6 sm:py-9 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="mb-1 wrap-break-word text-sm text-text-muted">{customer.name}</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Usage dashboard</h1>
        </div>
        <PortalActions />
      </div>
      <MyTokens packs={customer.tokenPacks} remainingTokens={customer.remainingTokens} pendingTokens={customer.pendingTokens} />
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold sm:text-base">API activity</h2>
        <nav aria-label="Usage period" className="choice-group flex shrink-0 gap-1">
          {CUSTOMER_PORTAL_PERIODS.map(({ value, label }) => (
            <Link key={value} href={portalUrl(value)} prefetch={false} scroll={false} aria-current={value === period ? "page" : undefined}
              className="choice-button rounded-md px-2.5 py-1.5 text-xs font-medium">
              {label}
            </Link>
          ))}
        </nav>
      </div>
      <dl aria-label="Usage in the selected period" className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Metric label="Tokens used" value={count.format(totals.usedTokens)}
          detail={`${count.format(totals.inputTokens)} input · ${count.format(totals.outputTokens)} output`} />
        <Metric label="Recorded requests" value={count.format(totals.requests)} detail="Selected period" />
        <Metric label="Cached tokens" value={count.format(totals.cachedTokens)}
          detail={totals.cacheReadRate === null ? "No input tokens" : `Cache hit rate ${percent.format(totals.cacheReadRate)}`} />
      </dl>
      <UsageTrend chart={chart} />
      <ModelRanking models={models} periodLabel={periodLabel} />
      <UsageLogs rows={recent} pageSize={pageSize} />
    </main>
  );
}
