"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  Award,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Filter,
  FlaskConical,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Repeat,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  XCircle,
} from "lucide-react";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  EliteBookingRecord,
  LabAnalysisItem,
  LabDashboardPayload,
  LabRun,
  LabTimeframe,
  SettlementSummary,
  StrategyRecord,
} from "@/lib/lab-engine";

type LabTab = "runs" | "rankings" | "elite80" | "timeframes";
type RankSort = "all_time" | "today";
type TimeframeFilter = "ALL" | LabTimeframe;

interface ReuseBannerState {
  strategyId: string;
  strategyName: string;
  bookingCode: string | null;
  shareUrl: string | null;
  totalOdds: number;
  runId: string | null;
  error?: string;
}

const LEAGUE_OPTIONS = [
  { value: "ALL", label: "ALL Leagues" },
  { value: "England - Virtual", label: "England" },
  { value: "Spain - Virtual", label: "Spain" },
  { value: "Italy - Virtual", label: "Italy" },
  { value: "Germany - Virtual", label: "Germany" },
  { value: "France - Virtual", label: "France" },
] as const;

const TIMEFRAME_META: Record<
  LabTimeframe,
  { label: string; short: string; desc: string }
> = {
  daily: { label: "Daily (Today)", short: "Daily", desc: "Today's completed rounds" },
  mid_week: { label: "Mid-Week (3d)", short: "Mid-Week", desc: "Last 3 days window" },
  all_7d: { label: "All 7 Days", short: "7-Day", desc: "Full 7-day rolling window" },
};

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getShortLeague(league: string): string {
  if (league === "ALL") return "ALL Leagues";
  return league.replace(/\s*-\s*Virtual$/i, "");
}

function getSettlementBadgeClass(status: SettlementSummary["status"]): string {
  switch (status) {
    case "WON":
      return "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";
    case "PARTIAL":
      return "border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-400";
    case "LOST":
      return "border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-400";
    default:
      return "border-sky-500/30 bg-sky-500/15 text-sky-700 dark:text-sky-400";
  }
}

export default function PatternLabPage() {
  const [data, setData] = React.useState<LabDashboardPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [activeTab, setActiveTab] = React.useState<LabTab>("runs");
  const [rankSort, setRankSort] = React.useState<RankSort>("all_time");
  const [timeframeFilter, setTimeframeFilter] =
    React.useState<TimeframeFilter>("ALL");
  const [leagueFilter, setLeagueFilter] = React.useState<string>("ALL");

  const [specInput, setSpecInput] = React.useState("");
  const [minOddInput, setMinOddInput] = React.useState("");
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [reusingId, setReusingId] = React.useState<string | null>(null);
  const [copiedCode, setCopiedCode] = React.useState<string | null>(null);

  const [statusNotice, setStatusNotice] = React.useState<{
    type: "success" | "error";
    message: string;
    runId?: string;
    bookingCode?: string | null;
    shareUrl?: string | null;
  } | null>(null);

  const [reuseResults, setReuseResults] = React.useState<
    Record<string, ReuseBannerState>
  >({});

  const fetchDashboard = React.useCallback(async () => {
    try {
      const res = await fetch("/api/lab", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as LabDashboardPayload;
        setData(json);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void fetchDashboard();
    const timer = window.setInterval(() => {
      void fetchDashboard();
    }, 25000);
    return () => window.clearInterval(timer);
  }, [fetchDashboard]);

  const copyBookingCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => {
        setCopiedCode((prev) => (prev === code ? null : prev));
      }, 1800);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts
    }
  };

  const parsedMinOdd = React.useMemo(() => {
    const val = Number(minOddInput.trim());
    return Number.isFinite(val) && val >= 1.05 && val <= 500 ? val : null;
  }, [minOddInput]);

  const handleRunFull = async () => {
    setBusyAction("run_full");
    setStatusNotice(null);
    try {
      const res = await fetch("/api/lab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "run_full",
          ...(parsedMinOdd ? { minOdd: parsedMinOdd } : {}),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        run?: LabRun;
        reusedCount?: number;
        freshCount?: number;
        dashboard?: LabDashboardPayload;
      };
      if (!res.ok || !json.ok) {
        setStatusNotice({
          type: "error",
          message: json.error || "Failed to run Full /lab (5).",
        });
        return;
      }
      if (json.dashboard) setData(json.dashboard);
      const firstCode = json.run?.analyses.find((a) => a.booking.booking_code);
      setStatusNotice({
        type: "success",
        message: `Full /lab (5) complete: ${json.reusedCount ?? 0} reused 100% winners, ${json.freshCount ?? 0} fresh analyses.`,
        runId: json.run?.id,
        bookingCode: firstCode?.booking.booking_code ?? null,
        shareUrl: firstCode?.booking.share_url ?? null,
      });
      setActiveTab("runs");
    } catch {
      setStatusNotice({
        type: "error",
        message: "Network error while running Full /lab (5).",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunScoped = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = specInput.trim();
    if (!trimmed) return;
    setBusyAction("run_scoped");
    setStatusNotice(null);
    try {
      const res = await fetch("/api/lab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "run_scoped",
          spec: trimmed,
          ...(parsedMinOdd ? { minOdd: parsedMinOdd } : {}),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        run?: LabRun;
        autoFullRun?: LabRun | null;
        dashboard?: LabDashboardPayload;
      };
      if (!res.ok || !json.ok) {
        setStatusNotice({
          type: "error",
          message: json.error || "Scoped run failed.",
        });
        return;
      }
      if (json.dashboard) setData(json.dashboard);
      const firstCode = json.run?.analyses.find((a) => a.booking.booking_code);
      const cascadeNote = json.autoFullRun
        ? " (Auto-ran Full /lab first.)"
        : "";
      setStatusNotice({
        type: "success",
        message: `Scoped run "${trimmed}" finished with ${json.run?.analyses.length ?? 0} analyses.${cascadeNote}`,
        runId: json.run?.id,
        bookingCode: firstCode?.booking.booking_code ?? null,
        shareUrl: firstCode?.booking.share_url ?? null,
      });
      setSpecInput("");
      setActiveTab("runs");
    } catch {
      setStatusNotice({
        type: "error",
        message: "Network error while running scoped analysis.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerify = async () => {
    setBusyAction("verify");
    setStatusNotice(null);
    try {
      const res = await fetch("/api/lab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify" }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        newlySettledLegs?: number;
        newlySettledAnalyses?: number;
        newElite80Count?: number;
        dashboard?: LabDashboardPayload;
      };
      if (!res.ok || !json.ok) {
        setStatusNotice({
          type: "error",
          message: json.error || "Verification failed.",
        });
        return;
      }
      if (json.dashboard) setData(json.dashboard);
      setStatusNotice({
        type: "success",
        message: `Verified results: ${json.newlySettledLegs ?? 0} legs settled, ${json.newlySettledAnalyses ?? 0} analyses updated, ${json.newElite80Count ?? 0} new 80%+ slips.`,
      });
    } catch {
      setStatusNotice({
        type: "error",
        message: "Network error while verifying results.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleReuseStrategy = async (strategyId: string, strategyName: string) => {
    setReusingId(strategyId);
    setStatusNotice(null);
    try {
      const res = await fetch("/api/lab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reuse",
          strategyId,
          ...(parsedMinOdd ? { minOdd: parsedMinOdd } : {}),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        run?: LabRun;
        analysis?: LabAnalysisItem;
        dashboard?: LabDashboardPayload;
      };
      if (!res.ok || !json.ok) {
        const errMsg = json.error || "Could not reuse strategy.";
        setReuseResults((prev) => ({
          ...prev,
          [strategyId]: {
            strategyId,
            strategyName,
            bookingCode: null,
            shareUrl: null,
            totalOdds: 0,
            runId: null,
            error: errMsg,
          },
        }));
        setStatusNotice({ type: "error", message: errMsg });
        return;
      }
      if (json.dashboard) setData(json.dashboard);
      const bookingCode = json.analysis?.booking.booking_code ?? null;
      const shareUrl = json.analysis?.booking.share_url ?? null;
      const totalOdds = json.analysis?.booking.total_odds ?? 0;
      const runId = json.run?.id ?? null;

      setReuseResults((prev) => ({
        ...prev,
        [strategyId]: {
          strategyId,
          strategyName,
          bookingCode,
          shareUrl,
          totalOdds,
          runId,
          error: json.analysis?.booking.ok
            ? undefined
            : json.analysis?.booking.error || "No upcoming bookable match right now.",
        },
      }));

      setStatusNotice({
        type: "success",
        message: bookingCode
          ? `Reused "${strategyName}" and booked new slip ${bookingCode} (Odds ${totalOdds.toFixed(2)}).`
          : `Reused "${strategyName}" and logged new run.`,
        runId: runId ?? undefined,
        bookingCode,
        shareUrl,
      });
    } catch {
      setStatusNotice({
        type: "error",
        message: "Network error while reusing strategy.",
      });
    } finally {
      setReusingId(null);
    }
  };

  const summary = data?.summary;
  const runs = data?.runs ?? [];
  const rankedStrategies =
    rankSort === "all_time"
      ? (data?.rankings?.byAllTime ?? [])
      : (data?.rankings?.byToday ?? []);
  const elite80 = data?.elite80 ?? [];

  const filteredTimeframeStrategies = React.useMemo(() => {
    const all = data?.rankings?.byAllTime ?? [];
    return all.filter((s) => {
      const tfMatch =
        timeframeFilter === "ALL" || s.timeframe === timeframeFilter;
      const leagueMatch =
        leagueFilter === "ALL" ||
        s.league === leagueFilter ||
        (leagueFilter === "ALL" && s.league === "ALL");
      return tfMatch && leagueMatch;
    });
  }, [data?.rankings?.byAllTime, timeframeFilter, leagueFilter]);

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold sm:text-base">
            <FlaskConical className="size-4 shrink-0 text-emerald-500" />
            <span className="truncate">Pattern Lab</span>
          </div>

          {data?.active ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
              Active
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              Idle
            </span>
          )}

          <div className="hidden md:block">
            <AppNav />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => void handleRunFull()}
            disabled={busyAction !== null}
            className="h-8 gap-1.5 px-2.5 text-xs"
          >
            {busyAction === "run_full" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Play className="size-3.5" />
            )}
            <span>Run Full /lab (5)</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleVerify()}
            disabled={busyAction !== null}
            className="h-8 gap-1.5 px-2.5 text-xs"
          >
            {busyAction === "verify" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            <span>Verify Results</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 overflow-x-hidden px-3 py-4 pb-20 sm:px-4 md:pb-6">
        {/* Inline Scoped Runner */}
        <form
          onSubmit={(e) => void handleRunScoped(e)}
          className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs sm:flex-row sm:items-center"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground sm:shrink-0">
            <Target className="size-4 text-primary" />
            <span>Scoped Lab</span>
          </div>
          <Input
            value={specInput}
            onChange={(e) => setSpecInput(e.target.value)}
            placeholder="e.g. england over 2.5 or 12"
            className="h-9 flex-1 text-xs sm:text-sm"
            disabled={busyAction !== null}
          />
          <Input
            type="number"
            step="0.1"
            min="1.1"
            max="500"
            value={minOddInput}
            onChange={(e) => setMinOddInput(e.target.value)}
            placeholder="Min odd (e.g. 2.5)"
            aria-label="Minimum Odd Target"
            className="h-9 w-full font-mono text-xs sm:w-36"
            disabled={busyAction !== null}
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={busyAction !== null || !specInput.trim()}
            className="h-9 shrink-0 gap-1.5 px-3 text-xs font-semibold"
          >
            {busyAction === "run_scoped" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            <span>Run Scoped</span>
          </Button>
        </form>

        {/* Action Feedback Banner */}
        {statusNotice && (
          <div
            className={`flex flex-col gap-2 rounded-xl border p-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
              statusNotice.type === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                : "border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-300"
            }`}
          >
            <div className="flex items-start gap-2">
              {statusNotice.type === "success" ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 size-4 shrink-0" />
              )}
              <span className="font-medium">{statusNotice.message}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {statusNotice.bookingCode && statusNotice.shareUrl && (
                <a
                  href={statusNotice.shareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-background px-2 py-1 font-mono text-[11px] font-bold text-foreground hover:bg-muted"
                >
                  <span>{statusNotice.bookingCode}</span>
                  <ExternalLink className="size-3" />
                </a>
              )}
              {statusNotice.runId && (
                <Link
                  href={`/lab/${statusNotice.runId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
                >
                  <span>Open Run Detail</span>
                  <ArrowRight className="size-3" />
                </Link>
              )}
            </div>
          </div>
        )}

        {/* Summary KPI Strip */}
        <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-xl border bg-card p-3 shadow-xs">
            <div className="text-[11px] text-muted-foreground sm:text-xs">
              Active Strategies
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-bold sm:text-2xl">
                {summary?.totalStrategies ?? 0}
              </span>
              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                {summary?.activeWinners100Count ?? 0} at 100%
              </span>
            </div>
          </div>

          <div className="rounded-xl border bg-card p-3 shadow-xs">
            <div className="text-[11px] text-muted-foreground sm:text-xs">
              Total Runs
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-bold sm:text-2xl">
                {summary?.totalRuns ?? 0}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {summary?.fullRunsCount ?? 0} Full | {summary?.scopedRunsCount ?? 0} Scoped
              </span>
            </div>
          </div>

          <div className="rounded-xl border bg-card p-3 shadow-xs">
            <div className="text-[11px] text-muted-foreground sm:text-xs">
              Settled Win Rate
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-bold sm:text-2xl">
                {summary?.overallHitRatePct ?? 0}%
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {summary?.wonLegs ?? 0}/{summary?.settledLegs ?? 0} legs
              </span>
            </div>
          </div>

          <div className="rounded-xl border bg-card p-3 shadow-xs">
            <div className="text-[11px] text-muted-foreground sm:text-xs">
              80%+ Elite Slips
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-xl font-bold text-amber-600 sm:text-2xl dark:text-amber-400">
                {summary?.elite80Count ?? 0}
              </span>
              <span className="text-[11px] text-muted-foreground">
                Today: {summary?.todayWinRatePct ?? 0}%
              </span>
            </div>
          </div>
        </section>

        {/* 4 Clean Tabs (horizontally scrollable on mobile) */}
        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto rounded-xl border bg-card p-2">
          <Button
            type="button"
            size="sm"
            variant={activeTab === "runs" ? "default" : "ghost"}
            onClick={() => setActiveTab("runs")}
            className="h-8 shrink-0 gap-1.5 text-xs"
          >
            <Layers className="size-3.5" />
            <span>Runs ({runs.length})</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "rankings" ? "default" : "ghost"}
            onClick={() => setActiveTab("rankings")}
            className="h-8 shrink-0 gap-1.5 text-xs"
          >
            <Trophy className="size-3.5" />
            <span>Rankings ({data?.rankings?.byAllTime?.length ?? 0})</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "elite80" ? "default" : "ghost"}
            onClick={() => setActiveTab("elite80")}
            className="h-8 shrink-0 gap-1.5 text-xs"
          >
            <Award className="size-3.5" />
            <span>80%+ Winners ({elite80.length})</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "timeframes" ? "default" : "ghost"}
            onClick={() => setActiveTab("timeframes")}
            className="h-8 shrink-0 gap-1.5 text-xs"
          >
            <Filter className="size-3.5" />
            <span>Timeframes & Leagues</span>
          </Button>
        </div>

        {/* Tab Content */}
        {loading ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            Loading Pattern Lab dashboard...
          </div>
        ) : activeTab === "runs" ? (
          /* TAB 1: RUNS */
          <section className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-card/60 p-3 shadow-md shadow-slate-900/5 sm:p-4 dark:border-slate-800 dark:shadow-black/25">
            {runs.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center">
                <FlaskConical className="size-8 text-muted-foreground" />
                <div className="text-sm font-semibold">No Pattern Lab runs yet</div>
                <p className="max-w-md text-xs text-muted-foreground">
                  Click &quot;Run Full /lab (5)&quot; to analyze 7-day, 3-day, and daily
                  vFootball position patterns and generate real SportyBet booking codes.
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleRunFull()}
                  disabled={busyAction !== null}
                  className="gap-1.5"
                >
                  <Play className="size-3.5" />
                  Run Full /lab (5)
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {runs.map((run) => {
                  const reusedCount = run.analyses.filter(
                    (a) => a.reusedFromWinner,
                  ).length;
                  const freshCount = run.analyses.length - reusedCount;
                  const bookedAnalyses = run.analyses.filter(
                    (a) => a.booking.booking_code,
                  );

                  return (
                    <article
                      key={run.id}
                      className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200/90 bg-card p-4 shadow-sm shadow-slate-900/5 dark:border-slate-800 dark:shadow-black/20"
                    >
                      <div className="flex flex-col gap-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${
                                run.mode === "FULL_5"
                                  ? "bg-primary/15 text-primary"
                                  : "bg-violet-500/15 text-violet-700 dark:text-violet-400"
                              }`}
                            >
                              {run.mode}
                            </span>
                            {run.spec && (
                              <span className="rounded-md border bg-muted/50 px-2 py-0.5 text-[11px] font-medium">
                                {run.spec}
                              </span>
                            )}
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {run.id}
                            </span>
                          </div>

                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${getSettlementBadgeClass(run.settlement.status)}`}
                          >
                            {run.settlement.status}
                            {run.settlement.settledLegs > 0
                              ? ` (${run.settlement.hitRatePct}%)`
                              : ""}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>{run.dayLabel || formatTimestamp(run.createdAt)}</span>
                          <span>
                            {run.analyses.length} analyses ({reusedCount} reused |{" "}
                            {freshCount} new)
                          </span>
                          <span className="font-mono">
                            {run.settlement.wonLegs}W / {run.settlement.lostLegs}L /{" "}
                            {run.settlement.pendingLegs}P
                          </span>
                        </div>

                        {/* Booking codes list */}
                        <div className="flex flex-wrap gap-1.5">
                          {bookedAnalyses.length > 0 ? (
                            bookedAnalyses.map((item) => {
                              const code = item.booking.booking_code!;
                              return (
                                <div
                                  key={item.id}
                                  className="inline-flex items-center gap-1 rounded-lg border bg-muted/30 px-2 py-1 text-[11px]"
                                >
                                  <span className="font-medium text-muted-foreground">
                                    {getShortLeague(item.league)} #{item.position}{" "}
                                    {item.market}:
                                  </span>
                                  {item.booking.share_url ? (
                                    <a
                                      href={item.booking.share_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 font-mono font-bold text-primary hover:underline"
                                    >
                                      <span>{code}</span>
                                      <ExternalLink className="size-3" />
                                    </a>
                                  ) : (
                                    <span className="font-mono font-bold">{code}</span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void copyBookingCode(code)}
                                    className="ml-0.5 text-muted-foreground hover:text-foreground"
                                    title="Copy booking code"
                                  >
                                    {copiedCode === code ? (
                                      <Check className="size-3 text-emerald-500" />
                                    ) : (
                                      <Copy className="size-3" />
                                    )}
                                  </button>
                                </div>
                              );
                            })
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              No active booking codes recorded for this run.
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t pt-3">
                        <span className="text-[11px] text-muted-foreground">
                          {formatTimestamp(run.createdAt)}
                        </span>
                        <Link
                          href={`/lab/${run.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                        >
                          <span>Open Detail Page -&gt;</span>
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : activeTab === "rankings" ? (
          /* TAB 2: RANKINGS */
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3">
              <div className="text-xs font-medium text-muted-foreground">
                Strategy Leaderboard ranked by verified settlement wins
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={rankSort === "all_time" ? "default" : "outline"}
                  onClick={() => setRankSort("all_time")}
                  className="h-8 text-xs"
                >
                  All-Time Wins
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={rankSort === "today" ? "default" : "outline"}
                  onClick={() => setRankSort("today")}
                  className="h-8 text-xs"
                >
                  Today&apos;s Wins
                </Button>
              </div>
            </div>

            {rankedStrategies.length === 0 ? (
              <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
                No strategies tracked yet. Run Full /lab (5) to start building rankings.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5">
                {rankedStrategies.map((s: StrategyRecord, idx: number) => {
                  const reuseInfo = reuseResults[s.id];
                  const isReusing = reusingId === s.id;
                  return (
                    <div
                      key={s.id}
                      className="flex flex-col gap-3 rounded-xl border bg-card p-3.5 shadow-xs"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/15 font-mono text-xs font-bold text-primary">
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-sm">{s.name}</span>
                              {s.lastRunWorked100 && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                  <ShieldCheck className="size-3" />
                                  100% Reused
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                                {getShortLeague(s.league)}
                              </span>
                              <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono font-semibold text-primary">
                                Pos #{s.position}
                              </span>
                              <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
                                {s.market}
                              </span>
                              <span className="rounded border px-1.5 py-0.5">
                                {TIMEFRAME_META[s.timeframe]?.short ?? s.timeframe}
                              </span>
                              <span>Confidence: {s.confidence}%</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                          <div className="rounded-lg border bg-muted/30 px-2.5 py-1 text-center">
                            <div className="text-[10px] text-muted-foreground">
                              All-Time
                            </div>
                            <div className="font-mono text-xs font-bold">
                              {s.allTimeWins}/{s.allTimeRuns} ({s.allTimeWinRate}%)
                            </div>
                          </div>
                          <div className="rounded-lg border bg-muted/30 px-2.5 py-1 text-center">
                            <div className="text-[10px] text-muted-foreground">
                              Today
                            </div>
                            <div className="font-mono text-xs font-bold">
                              {s.todayWins}/{s.todayRuns} ({s.todayWinRate}%)
                            </div>
                          </div>

                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isReusing}
                            onClick={() => void handleReuseStrategy(s.id, s.name)}
                            className="h-8 gap-1.5 text-xs"
                          >
                            {isReusing ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Repeat className="size-3.5" />
                            )}
                            <span>Reuse &amp; Book New</span>
                          </Button>
                        </div>
                      </div>

                      {reuseInfo && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
                          {reuseInfo.bookingCode ? (
                            <>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                                  New Booking Code:
                                </span>
                                <span className="font-mono font-bold">
                                  {reuseInfo.bookingCode}
                                </span>
                                <span className="text-muted-foreground">
                                  Odds {reuseInfo.totalOdds.toFixed(2)}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                {reuseInfo.shareUrl && (
                                  <a
                                    href={reuseInfo.shareUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 font-medium text-primary hover:bg-muted"
                                  >
                                    <span>SportyBet Slip</span>
                                    <ExternalLink className="size-3" />
                                  </a>
                                )}
                                {reuseInfo.runId && (
                                  <Link
                                    href={`/lab/${reuseInfo.runId}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                                  >
                                    <span>Run Detail</span>
                                    <ArrowRight className="size-3" />
                                  </Link>
                                )}
                              </div>
                            </>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400">
                              {reuseInfo.error || "No bookable upcoming match found."}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ) : activeTab === "elite80" ? (
          /* TAB 3: 80%+ WINNERS */
          <section className="flex flex-col gap-3">
            {elite80.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border bg-card p-8 text-center">
                <Award className="size-8 text-amber-500" />
                <div className="text-sm font-semibold">
                  No 80%+ settled winners recorded yet
                </div>
                <p className="max-w-md text-xs text-muted-foreground">
                  Once booked Pattern Lab slips settle at 80% or 100% hit rate, they appear
                  here automatically with one-click reuse to book fresh upcoming matches.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {elite80.map((item: EliteBookingRecord) => {
                  const reuseInfo = reuseResults[item.strategyId];
                  const isReusing = reusingId === item.strategyId;
                  return (
                    <article
                      key={`${item.runId}_${item.analysisId}`}
                      className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-500/30 bg-card p-4 shadow-xs"
                    >
                      <div className="flex flex-col gap-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-sm">
                              {item.strategyName}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                                {getShortLeague(item.league)}
                              </span>
                              <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono font-semibold text-primary">
                                Pos #{item.position}
                              </span>
                              <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
                                {item.market}
                              </span>
                              <span className="rounded border px-1.5 py-0.5">
                                {TIMEFRAME_META[item.timeframe]?.short ?? item.timeframe}
                              </span>
                            </div>
                          </div>

                          <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-extrabold text-emerald-700 dark:text-emerald-400">
                            {item.hitRatePct}%
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 rounded-xl border bg-muted/30 p-2.5 text-center">
                          <div>
                            <div className="text-[10px] text-muted-foreground">
                              Booking Code
                            </div>
                            <a
                              href={item.shareUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs font-bold text-primary hover:underline"
                            >
                              <span>{item.bookingCode}</span>
                              <ExternalLink className="size-3" />
                            </a>
                          </div>
                          <div>
                            <div className="text-[10px] text-muted-foreground">
                              Legs Won
                            </div>
                            <div className="mt-0.5 font-mono text-xs font-bold">
                              {item.wonLegs}/{item.totalLegs}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-muted-foreground">
                              Total Odds
                            </div>
                            <div className="mt-0.5 font-mono text-xs font-bold">
                              {item.totalOdds.toFixed(2)}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span>Settled: {formatTimestamp(item.settledAt)}</span>
                          <Link
                            href={`/lab/${item.runId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                          >
                            <span>View Original Run</span>
                            <ExternalLink className="size-3" />
                          </Link>
                        </div>

                        {reuseInfo && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
                            {reuseInfo.bookingCode ? (
                              <>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    Fresh Slip:
                                  </span>
                                  <span className="font-mono font-bold">
                                    {reuseInfo.bookingCode}
                                  </span>
                                  <span>(Odds {reuseInfo.totalOdds.toFixed(2)})</span>
                                </div>
                                {reuseInfo.shareUrl && (
                                  <a
                                    href={reuseInfo.shareUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 font-semibold text-primary hover:bg-muted"
                                  >
                                    <span>Open SportyBet</span>
                                    <ExternalLink className="size-3" />
                                  </a>
                                )}
                              </>
                            ) : (
                              <span className="text-amber-700 dark:text-amber-400">
                                {reuseInfo.error}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        disabled={isReusing}
                        onClick={() =>
                          void handleReuseStrategy(item.strategyId, item.strategyName)
                        }
                        className="w-full gap-1.5 text-xs font-semibold"
                      >
                        {isReusing ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Repeat className="size-3.5" />
                        )}
                        <span>Reuse Analysis &amp; Book New</span>
                      </Button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          /* TAB 4: TIMEFRAMES & LEAGUES */
          <section className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-card/60 p-3 shadow-md shadow-slate-900/5 sm:p-4 dark:border-slate-800 dark:shadow-black/25">
            {/* Timeframe summary cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {(["daily", "mid_week", "all_7d"] as LabTimeframe[]).map((tf) => {
                const entry = data?.timeframeBreakdown?.[tf];
                const meta = TIMEFRAME_META[tf];
                const isSelected = timeframeFilter === tf;
                return (
                  <button
                    key={tf}
                    type="button"
                    onClick={() =>
                      setTimeframeFilter((prev) => (prev === tf ? "ALL" : tf))
                    }
                    className={`flex flex-col gap-2 rounded-2xl border p-4 text-left transition-colors ${
                      isSelected
                        ? "border-primary bg-primary/5"
                        : "bg-card hover:bg-muted/30"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{meta.label}</span>
                      <span className="font-mono text-xs font-bold text-primary">
                        {entry?.winRatePct ?? 0}% win
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">{meta.desc}</div>
                    <div className="mt-1 grid grid-cols-3 gap-2 border-t pt-2 text-center">
                      <div>
                        <div className="text-[10px] text-muted-foreground">
                          Strategies
                        </div>
                        <div className="font-mono text-xs font-bold">
                          {entry?.strategies ?? 0}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-muted-foreground">
                          Avg Conf
                        </div>
                        <div className="font-mono text-xs font-bold">
                          {entry?.avgConfidence ?? 0}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-muted-foreground">
                          Wins / Runs
                        </div>
                        <div className="font-mono text-xs font-bold">
                          {entry?.wins ?? 0}/{entry?.runs ?? 0}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Filter controls */}
            <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={timeframeFilter === "ALL" ? "default" : "outline"}
                  onClick={() => setTimeframeFilter("ALL")}
                  className="h-7 text-xs"
                >
                  All Timeframes
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={timeframeFilter === "daily" ? "default" : "outline"}
                  onClick={() => setTimeframeFilter("daily")}
                  className="h-7 text-xs"
                >
                  Daily (Today)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={timeframeFilter === "mid_week" ? "default" : "outline"}
                  onClick={() => setTimeframeFilter("mid_week")}
                  className="h-7 text-xs"
                >
                  Mid-Week (3d)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={timeframeFilter === "all_7d" ? "default" : "outline"}
                  onClick={() => setTimeframeFilter("all_7d")}
                  className="h-7 text-xs"
                >
                  All 7 Days
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {LEAGUE_OPTIONS.map((opt) => (
                  <Button
                    key={opt.value}
                    type="button"
                    size="sm"
                    variant={leagueFilter === opt.value ? "default" : "outline"}
                    onClick={() => setLeagueFilter(opt.value)}
                    className="h-7 text-xs"
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>

            {/* Filtered strategies */}
            {filteredTimeframeStrategies.length === 0 ? (
              <div className="rounded-xl border bg-card p-8 text-center text-xs text-muted-foreground">
                No strategies match this timeframe and league filter yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {filteredTimeframeStrategies.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-col gap-2 rounded-xl border bg-card p-3.5 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{s.name}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{getShortLeague(s.league)}</span>
                          <span>|</span>
                          <span className="font-mono font-semibold text-primary">
                            Pos #{s.position}
                          </span>
                          <span>|</span>
                          <span className="font-mono font-semibold text-foreground">
                            {s.market}
                          </span>
                          <span>|</span>
                          <span>{TIMEFRAME_META[s.timeframe]?.short ?? s.timeframe}</span>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-md bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                        {s.confidence}%
                      </span>
                    </div>

                    {s.timeframeStats && (
                      <div className="grid grid-cols-3 gap-1.5 rounded-lg border bg-muted/30 p-2 text-center font-mono text-[11px]">
                        <div>
                          <div className="text-[10px] text-muted-foreground">Daily</div>
                          <div className="font-bold">
                            {s.timeframeStats.daily.hitRatePct}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-muted-foreground">3-Day</div>
                          <div className="font-bold">
                            {s.timeframeStats.mid_week.hitRatePct}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-muted-foreground">7-Day</div>
                          <div className="font-bold">
                            {s.timeframeStats.all_7d.hitRatePct}%
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span>
                        All-Time: {s.allTimeWins}/{s.allTimeRuns} ({s.allTimeWinRate}%)
                      </span>
                      <span>
                        Today: {s.todayWins}/{s.todayRuns} ({s.todayWinRate}%)
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      <MobileBottomNav />
    </div>
  );
}
