"use client";

import * as React from "react";
import {
  Activity,
  Cpu,
  Database,
  HardDrive,
  MemoryStick,
  RefreshCw,
  Server,
} from "lucide-react";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";

interface MonitorResponse {
  timestamp: string;
  health: "HEALTHY" | "WARNING" | "DEGRADED";
  issues: string[];
  system: {
    hostname: string;
    platform: string;
    release: string;
    nodeVersion: string;
    env: string;
    systemUptimeSec: number;
    appUptimeSec: number;
    smtpConfigured: boolean;
  };
  memory: {
    totalMb: number;
    usedMb: number;
    freeMb: number;
    usedPct: number;
    processRssMb: number;
    processHeapUsedMb: number;
    processHeapTotalMb: number;
  };
  cpu: {
    cores: number;
    model: string;
    load1m: number;
    load5m: number;
    load15m: number;
    loadPct: number;
  };
  disk: {
    available: boolean;
    totalGb: number;
    usedGb: number;
    freeGb: number;
    usedPct: number;
    scraperDataDir: string;
    scraperDataMb: number;
    scraperFiles: number;
  };
  scraper: {
    running: boolean;
    liveCount: number;
    upcomingCount: number;
    totalResults7d: number;
    lastPollAt: string | null;
    lastPollAgeSec: number | null;
    windowStart: string;
    windowEnd: string;
    days: { date: string; count: number; updated_at: string | null }[];
  };
}

function formatUptime(totalSec: number): string {
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatMbToGb(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb} MB`;
}

function barColor(pct: number): string {
  if (pct >= 85) return "bg-red-500";
  if (pct >= 70) return "bg-amber-500";
  return "bg-emerald-500";
}

export default function VpsMonitorPage() {
  const [data, setData] = React.useState<MonitorResponse | null>(null);
  const [loading, setLoading] = React.useState(true);

  const loadMetrics = React.useCallback(async () => {
    try {
      const res = await fetch("/api/monitor", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as MonitorResponse;
        setData(json);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadMetrics();
    const timer = window.setInterval(() => {
      void loadMetrics();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadMetrics]);

  const healthBadgeClass =
    data?.health === "HEALTHY"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      : data?.health === "WARNING"
        ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
        : "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400";

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold sm:text-base">
            <Server className="size-4 text-primary" />
            <span>VPS Monitor</span>
          </div>
          <AppNav className="hidden md:flex" />
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${healthBadgeClass}`}
          >
            <span
              className={`size-2 rounded-full ${
                data?.health === "HEALTHY"
                  ? "animate-pulse bg-emerald-500"
                  : data?.health === "WARNING"
                    ? "bg-amber-500"
                    : "bg-red-500"
              }`}
            />
            {data?.health ?? "CHECKING"}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadMetrics()}
            className="gap-1.5"
          >
            <RefreshCw className="size-3.5" />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 p-3 pb-20 sm:p-4 md:pb-6">
        {loading && !data ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            Loading live VPS metrics...
          </div>
        ) : data ? (
          <>
            {data.issues.length > 0 && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                <div className="font-semibold">Attention Required:</div>
                <ul className="mt-1 list-disc ps-4">
                  {data.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>VPS RAM Used</span>
                  <MemoryStick className="size-4 text-primary" />
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-2xl font-bold">
                    {data.memory.usedPct}%
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {formatMbToGb(data.memory.usedMb)} /{" "}
                    {formatMbToGb(data.memory.totalMb)}
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full transition-all ${barColor(data.memory.usedPct)}`}
                    style={{ width: `${Math.min(100, data.memory.usedPct)}%` }}
                  />
                </div>
                <div className="mt-2 text-[11px] text-muted-foreground">
                  Free: {formatMbToGb(data.memory.freeMb)}
                </div>
              </div>

              <div className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>App Process Memory</span>
                  <Activity className="size-4 text-emerald-500" />
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-2xl font-bold">
                    {data.memory.processRssMb} MB
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    RSS
                  </span>
                </div>
                <div className="mt-2.5 text-xs text-muted-foreground">
                  Heap: {data.memory.processHeapUsedMb} /{" "}
                  {data.memory.processHeapTotalMb} MB
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  App Uptime: {formatUptime(data.system.appUptimeSec)}
                </div>
              </div>

              <div className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>CPU Load ({data.cpu.cores} cores)</span>
                  <Cpu className="size-4 text-indigo-500" />
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-2xl font-bold">
                    {data.cpu.loadPct}%
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    1m: {data.cpu.load1m}
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full transition-all ${barColor(data.cpu.loadPct)}`}
                    style={{ width: `${Math.min(100, data.cpu.loadPct)}%` }}
                  />
                </div>
                <div className="mt-2 truncate text-[11px] text-muted-foreground">
                  5m: {data.cpu.load5m} | 15m: {data.cpu.load15m}
                </div>
              </div>

              <div className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Disk & 7-Day Files</span>
                  <HardDrive className="size-4 text-amber-500" />
                </div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className="text-2xl font-bold">
                    {data.disk.available ? `${data.disk.usedPct}%` : "N/A"}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {data.disk.available
                      ? `${data.disk.freeGb} GB free`
                      : `${data.disk.scraperDataMb} MB data`}
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full transition-all ${barColor(data.disk.usedPct)}`}
                    style={{ width: `${Math.min(100, data.disk.usedPct)}%` }}
                  />
                </div>
                <div className="mt-2 text-[11px] text-muted-foreground">
                  Scraper files: {data.disk.scraperDataMb} MB (
                  {data.disk.scraperFiles} files)
                </div>
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <section className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between border-b pb-2.5">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <Database className="size-4 text-primary" />
                    7-Day Scraper Health
                  </h2>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      data.scraper.running
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "bg-red-500/15 text-red-600 dark:text-red-400"
                    }`}
                  >
                    {data.scraper.running ? "Active" : "Stale"}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <div className="text-[11px] text-muted-foreground">
                      Live Now
                    </div>
                    <div className="mt-0.5 font-mono text-lg font-bold">
                      {data.scraper.liveCount}
                    </div>
                  </div>
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <div className="text-[11px] text-muted-foreground">
                      Upcoming
                    </div>
                    <div className="mt-0.5 font-mono text-lg font-bold">
                      {data.scraper.upcomingCount}
                    </div>
                  </div>
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <div className="text-[11px] text-muted-foreground">
                      7-Day Results
                    </div>
                    <div className="mt-0.5 font-mono text-lg font-bold">
                      {data.scraper.totalResults7d.toLocaleString()}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    Window: {data.scraper.windowStart} to{" "}
                    {data.scraper.windowEnd}
                  </span>
                  <span>
                    Last poll:{" "}
                    {data.scraper.lastPollAgeSec !== null
                      ? `${data.scraper.lastPollAgeSec}s ago`
                      : "Never"}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-7 gap-1.5">
                  {data.scraper.days.map((d) => (
                    <div
                      key={d.date}
                      className="rounded-md border bg-muted/20 p-1.5 text-center"
                    >
                      <div className="font-mono text-[10px] text-muted-foreground">
                        {d.date.slice(5)}
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-semibold">
                        {d.count}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between border-b pb-2.5">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <Server className="size-4 text-primary" />
                    Host & Runtime Details
                  </h2>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    Auto-refresh 5s
                  </span>
                </div>

                <dl className="mt-3 grid gap-2 text-xs">
                  <div className="flex items-center justify-between gap-2 border-b pb-1.5">
                    <dt className="text-muted-foreground">Hostname</dt>
                    <dd className="font-mono font-medium">
                      {data.system.hostname}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-b pb-1.5">
                    <dt className="text-muted-foreground">Platform / OS</dt>
                    <dd className="font-mono font-medium">
                      {data.system.platform}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-b pb-1.5">
                    <dt className="text-muted-foreground">Node.js</dt>
                    <dd className="font-mono font-medium">
                      {data.system.nodeVersion} ({data.system.env})
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-b pb-1.5">
                    <dt className="text-muted-foreground">VPS Uptime</dt>
                    <dd className="font-mono font-medium">
                      {formatUptime(data.system.systemUptimeSec)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-b pb-1.5">
                    <dt className="text-muted-foreground">SMTP Email</dt>
                    <dd
                      className={`font-medium ${
                        data.system.smtpConfigured
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {data.system.smtpConfigured ? "Configured" : "Not Set"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="shrink-0 text-muted-foreground">Data Path</dt>
                    <dd className="truncate font-mono text-[11px] text-muted-foreground">
                      {data.disk.scraperDataDir}
                    </dd>
                  </div>
                </dl>
              </section>
            </div>
          </>
        ) : (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            Unable to load VPS metrics right now.
          </div>
        )}
      </main>

      <MobileBottomNav />
    </div>
  );
}
