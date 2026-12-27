"use client";

import * as React from "react";
import Link from "next/link";

interface LabPillState {
  active: boolean;
  elite80Count: number;
}

const POLL_INTERVAL_MS = 30_000;

export function LabStatusPill() {
  const [state, setState] = React.useState<LabPillState | null>(null);

  React.useEffect(() => {
    let cancelled = false;

    async function fetchLabStatus() {
      try {
        const res = await fetch("/api/lab", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as {
          active?: boolean;
          summary?: { elite80Count?: number };
          elite80?: unknown[];
        };
        if (cancelled) return;
        const active = Boolean(data.active);
        const elite80Count =
          typeof data.summary?.elite80Count === "number"
            ? data.summary.elite80Count
            : Array.isArray(data.elite80)
              ? data.elite80.length
              : 0;
        setState({ active, elite80Count });
      } catch {
        // Silently ignore transient network errors
      }
    }

    void fetchLabStatus();
    const timer = window.setInterval(() => {
      void fetchLabStatus();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  if (!state?.active) {
    return null;
  }

  return (
    <Link
      href="/lab"
      target="_blank"
      rel="noopener noreferrer"
      title={
        state.elite80Count > 0
          ? `Pattern Lab is active with ${state.elite80Count} settled 80%+ winner(s). Open /lab in a new tab.`
          : "Pattern Lab is active. Open /lab in a new tab."
      }
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
    >
      <span className="relative flex size-2 shrink-0">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" />
        <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
      </span>
      <span className="whitespace-nowrap">Lab Active</span>
      {state.elite80Count > 0 && (
        <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.2 text-[10px] font-semibold tabular-nums text-emerald-800 dark:text-emerald-200">
          {state.elite80Count}
          <span className="hidden sm:inline"> 80%+</span>
        </span>
      )}
    </Link>
  );
}
