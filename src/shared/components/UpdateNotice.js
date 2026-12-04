"use client";

import { useEffect, useState } from "react";

const DISMISSED_VERSION_KEY = "laksana-router:update-dismissed-version";

/**
 * Post-sign-in update banner. The dashboard layout only renders behind the
 * dashboard session, so this runs after an admin has signed in.
 *
 * The check goes to /api/version/update rather than the public /api/version
 * endpoint because the instructions depend on how this host supervises the
 * server, which unauthenticated callers should not be able to read.
 */
export default function UpdateNotice() {
  const [info, setInfo] = useState(null);
  const [copiedIndex, setCopiedIndex] = useState(-1);

  useEffect(() => {
    let cancelled = false;

    fetch("/api/version/update", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.hasUpdate) return;
        // A dismissed version stays dismissed until the next release appears.
        try {
          if (window.localStorage.getItem(DISMISSED_VERSION_KEY) === data.latestVersion) return;
        } catch {
          // Storage can be unavailable (private mode); show the banner anyway.
        }
        setInfo(data);
      })
      .catch(() => {
        // A failed version check must never disturb the dashboard.
      });

    return () => { cancelled = true; };
  }, []);

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISSED_VERSION_KEY, info?.latestVersion || "");
    } catch {
      // Ignore storage failures; hiding for this render is still correct.
    }
    setInfo(null);
  };

  const copy = async (command, index) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(-1), 2000);
    } catch {
      // Clipboard access can be denied; the command stays selectable.
    }
  };

  return <UpdateNoticeBanner info={info} copiedIndex={copiedIndex} onCopy={copy} onDismiss={dismiss} />;
}

export function UpdateNoticeBanner({ info, copiedIndex = -1, onCopy, onDismiss }) {
  if (!info?.hasUpdate) return null;

  const steps = Array.isArray(info.steps) ? info.steps : [];

  return (
    <section
      aria-labelledby="update-notice-heading"
      className="mx-6 mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-amber-700 dark:text-amber-300 lg:mx-10"
    >
      <div className="flex items-start gap-2">
        <span className="material-symbols-outlined text-[20px] leading-6" aria-hidden="true">upgrade</span>

        <div className="min-w-0 flex-1">
          <h2 id="update-notice-heading" className="text-sm font-semibold">
            Update available: v{info.latestVersion}
          </h2>
          <p className="mt-0.5 text-xs text-current/80">
            You are running v{info.currentVersion}. Run this on the host that serves the dashboard
            {info.runtime ? ` (detected: ${info.runtime})` : ""}:
          </p>

          <ol className="mt-2 flex flex-col gap-2">
            {steps.map((step, index) => (
              <li key={step.command} className="flex flex-col gap-1">
                <span className="text-xs font-medium">{step.label}</span>
                <div className="flex items-start gap-2">
                  <code className="min-w-0 flex-1 overflow-x-auto rounded border border-amber-500/30 bg-bg px-2 py-1 font-mono text-[11px] text-text">
                    {step.command}
                  </code>
                  <button
                    type="button"
                    onClick={() => onCopy?.(step.command, index)}
                    className="shrink-0 rounded border border-amber-500/40 px-2 py-1 text-[11px] font-medium hover:bg-amber-500/20"
                    aria-label={`Copy command: ${step.command}`}
                  >
                    {copiedIndex === index ? "Copied" : "Copy"}
                  </button>
                </div>
              </li>
            ))}
          </ol>

          <p className="mt-2 text-[11px] text-current/70">
            Reload this page once the new version is running; the banner disappears when
            /api/version reports no update.
          </p>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="shrink-0 text-current/70 hover:text-current"
          aria-label="Dismiss update notice"
        >
          <span className="material-symbols-outlined text-[18px]">close</span>
        </button>
      </div>
    </section>
  );
}
