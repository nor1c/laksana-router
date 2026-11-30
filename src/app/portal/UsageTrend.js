const count = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const tooltipDay = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });

export default function UsageTrend({ chart }) {
  const peak = Math.max(0, ...chart.map((point) => point.usedTokens));
  const labelEvery = Math.ceil(chart.length / 7);

  return (
    <section aria-labelledby="usage-trend" className="rounded-2xl border border-border bg-surface p-4 shadow-soft sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="usage-trend" className="text-sm font-semibold">Usage over time</h2>
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-text-muted">
          <li className="flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-primary" />Input</li>
          <li className="flex items-center gap-1.5"><span className="size-2 rounded-[2px] bg-info/65" />Output</li>
        </ul>
      </div>
      {peak === 0 ? (
        <p className="grid h-40 place-items-center text-center text-sm text-text-muted">No token usage in this period.</p>
      ) : (
        <div className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 sm:gap-x-3">
          <div aria-hidden="true" className="flex h-36 flex-col justify-between py-0.5 text-right text-[11px] leading-none text-text-muted tabular-nums">
            <span>{compact.format(peak)}</span>
            <span>{compact.format(Math.round(peak / 2))}</span>
            <span>0</span>
          </div>
          <div className="min-w-0">
            <div role="list" aria-label="Daily input and output tokens" className="relative flex h-36 items-stretch gap-px border-y border-border sm:gap-1">
              <div aria-hidden="true" className="absolute inset-x-0 top-1/2 border-t border-dashed border-border" />
              {chart.map(({ time, inputTokens, outputTokens, cachedTokens, cacheReadRate }, index) => {
                const total = inputTokens + outputTokens;
                const center = (index + 0.5) * 100 / chart.length;
                const hitRate = cacheReadRate === null ? "—" : percent.format(cacheReadRate);
                const cacheDetail = cacheReadRate === null ? "cache hit rate unavailable" : `${hitRate} of input tokens cached`;
                const detail = `${day.format(time)} · ${count.format(total)} total tokens · ${count.format(inputTokens)} input · ${count.format(outputTokens)} output · ${count.format(cachedTokens)} cached · ${cacheDetail}`;
                return (
                  <div key={time} role="listitem" className="min-w-0 flex-1">
                    <button type="button" aria-label={detail} className="peer flex h-full w-full items-end justify-center hover:bg-surface-2 focus:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
                      <span aria-hidden="true" className="flex w-full max-w-12 flex-col justify-end overflow-hidden rounded-t-sm" style={{ height: `${100 * total / peak}%` }}>
                        <span className="bg-info/65" style={{ flexGrow: outputTokens }} />
                        <span className="bg-primary" style={{ flexGrow: inputTokens }} />
                      </span>
                    </button>
                    <div aria-hidden="true" className="pointer-events-none absolute bottom-full z-10 mb-2 hidden w-48 max-w-full rounded-xl border border-border-subtle bg-surface text-xs shadow-(--shadow-elev) peer-hover:block peer-focus:block"
                      style={{ left: `clamp(0px, calc(${center}% - 6rem), calc(100% - 12rem))` }}>
                      <p className="px-3 pt-2.5 font-semibold text-text-main">{tooltipDay.format(time)}</p>
                      <dl className="tabular-nums">
                        <div className="flex items-baseline justify-between gap-2 px-3 pt-2.5">
                          <dt className="flex items-center gap-1.5 text-text-muted"><span className="size-2 rounded-[2px] bg-primary" />Input</dt>
                          <dd className="font-medium text-text-main">{count.format(inputTokens)}</dd>
                        </div>
                        <div className="flex items-baseline justify-between gap-2 px-3 pt-1.5">
                          <dt className="flex items-center gap-1.5 text-text-muted"><span className="size-2 rounded-[2px] bg-info/65" />Output</dt>
                          <dd className="font-medium text-text-main">{count.format(outputTokens)}</dd>
                        </div>
                        <div className="flex items-baseline justify-between gap-2 px-3 pt-1.5">
                          <dt className="text-text-muted">Cached</dt>
                          <dd className="font-medium text-text-main">{count.format(cachedTokens)}</dd>
                        </div>
                        <div className="flex items-baseline justify-between gap-2 px-3 pb-2.5 pt-1.5">
                          <dt className="whitespace-nowrap text-text-muted">Cache hit rate</dt>
                          <dd className="font-medium text-text-main">{hitRate}</dd>
                        </div>
                        <div className="flex items-baseline justify-between gap-2 rounded-b-xl border-t border-border bg-surface-2/70 px-3 py-2">
                          <dt className="font-medium text-text-muted">Total</dt>
                          <dd className="text-sm font-semibold text-text-main">{count.format(total)}</dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                );
              })}
            </div>
            <div aria-hidden="true" className="relative mt-2 h-4 text-[11px] text-text-muted">
              {chart.map(({ time }, index) => {
                const last = index === chart.length - 1;
                if (index > 0 && !last && (index % labelEvery !== 0 || index >= chart.length - labelEvery)) return null;
                const edge = chart.length > 7 && (index === 0 || last);
                const position = edge ? (last ? "right-0" : "left-0") : "-translate-x-1/2";
                const visibility = index === 0 || last ? "" : "even:hidden sm:even:block";
                return <time key={time} dateTime={new Date(time).toISOString()} className={`absolute whitespace-nowrap ${position} ${visibility}`}
                  style={edge ? undefined : { left: `${(index + 0.5) * 100 / chart.length}%` }}>{day.format(time)}</time>;
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
