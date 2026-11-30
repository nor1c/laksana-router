"use client";

export default function EndpointRow({ url, copyId, copied, onCopy }) {
  const isCopied = copied === copyId;
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg bg-surface-2/70 px-3 py-2 sm:gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-3">
        <span className="shrink-0 text-xs font-medium text-text-muted">API base URL</span>
        <code className="select-all wrap-anywhere text-sm text-text-main">{url}</code>
      </div>
      <button
        type="button"
        disabled={!url}
        onClick={() => onCopy(url, copyId)}
        aria-label={isCopied ? "API base URL copied" : "Copy API base URL"}
        className="action-button inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-sm font-medium"
      >
        <span aria-hidden="true" className="material-symbols-outlined text-[17px]!">{isCopied ? "check" : "content_copy"}</span>
        <span className="hidden sm:inline">{isCopied ? "Copied" : "Copy"}</span>
      </button>
      <span role="status" className="sr-only">{isCopied ? "API base URL copied" : ""}</span>
    </div>
  );
}
