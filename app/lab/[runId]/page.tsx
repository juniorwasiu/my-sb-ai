"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FlaskConical,
  Loader2,
  RefreshCw,
  Repeat,
  ShieldCheck,
  Sparkles,
  Ticket,
  XCircle,
} from "lucide-react";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import type {
  BookedLegWithStatus,
  LabAnalysisItem,
  LabRun,
  LabTimeframe,
  SettlementSummary,
} from "@/lib/lab-engine";

interface ReuseResultState {
  bookingCode: string | null;
  shareUrl: string | null;
  totalOdds: number;
  runId: string | null;
  error?: string;
}

const TIMEFRAME_LABELS: Record<LabTimeframe, string> = {
  daily: "Daily (Today)",
  mid_week: "Mid-Week (3d)",
  all_7d: "All 7 Days",
};

function formatDateTime(iso: string | null | undefined): string {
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

function getLegBadgeClass(status: BookedLegWithStatus["status"]): string {
  if (status === "WON") {
    return "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";
  }
  if (status === "LOST") {
    return "border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-400";
  }
  return "border-sky-500/30 bg-sky-500/15 text-sky-700 dark:text-sky-400";
}

function getHdaBadgeClass(code: string): string {
  if (code === "H") {
    return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30";
  }
  if (code === "A") {
    return "bg-sky-500/15 text-sky-700 dark:text-sky-400 border-sky-500/30";
  }
  if (code === "D") {
    return "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30";
  }
  return "bg-muted text-muted-foreground border-border";
}

export default function LabRunDetailPage() {
  const params = useParams<{ runId: string }>();
  const runId = typeof params?.runId === "string" ? params.runId : "";

  const [run, setRun] = React.useState<LabRun | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [verifying, setVerifying] = React.useState(false);
  const [verifyNotice, setVerifyNotice] = React.useState<string | null>(null);
  const [copiedCode, setCopiedCode] = React.useState<string | null>(null);
  const [reusingStrategyId, setReusingStrategyId] = React.useState<string | null>(
    null,
  );
  const [reuseResults, setReuseResults] = React.useState<
    Record<string, ReuseResultState>
  >({});

  const fetchRun = React.useCallback(async () => {
    if (!runId) return;
    try {
      const res = await fetch(`/api/lab/${encodeURIComponent(runId)}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error || `Lab run "${runId}" was not found.`);
        setRun(null);
        return;
      }
      const json = (await res.json()) as LabRun;
      setRun(json);
      setError(null);
    } catch {
      setError("Failed to load Pattern Lab run details.");
    } finally {
      setLoading(false);
    }
  }, [runId]);

  React.useEffect(() => {
    void fetchRun();
  }, [fetchRun]);

  const handleVerifyNow = async () => {
    setVerifying(true);
    setVerifyNotice(null);
    try {
      const res = await fetch("/api/lab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify" }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        newlySettledLegs?: number;
        newlySettledAnalyses?: number;
        newElite80Count?: number;
        error?: string;
      };
      if (res.ok && json.ok) {
        setVerifyNotice(
          `Verified: ${json.newlySettledLegs ?? 0} legs settled, ${json.newlySettledAnalyses ?? 0} analyses updated, ${json.newElite80Count ?? 0} new 80%+ slips.`,
        );
      } else {
        setVerifyNotice(json.error || "Verification request failed.");
      }
      await fetchRun();
    } catch {
      setVerifyNotice("Network error while verifying run.");
    } finally {
      setVerifying(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => {
        setCopiedCode((prev) => (prev === code ? null : prev));
      }, 1800);
    } catch {
      // Clipboard may be unavailable
    }
  };

  const handleReuseAnalysis = async (analysis: LabAnalysisItem) => {
    setReusingStrategyId(analysis.strategyId);
    try {
      const res = await fetch("/api/lab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reuse",
          strategyId: analysis.strategyId,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        run?: LabRun;
        analysis?: LabAnalysisItem;
      };
      if (!res.ok || !json.ok) {
        setReuseResults((prev) => ({
          ...prev,
          [analysis.id]: {
            bookingCode: null,
            shareUrl: null,
            totalOdds: 0,
            runId: null,
            error: json.error || "Could not reuse this analysis.",
          },
        }));
        return;
      }
      setReuseResults((prev) => ({
        ...prev,
        [analysis.id]: {
          bookingCode: json.analysis?.booking.booking_code ?? null,
          shareUrl: json.analysis?.booking.share_url ?? null,
          totalOdds: json.analysis?.booking.total_odds ?? 0,
          runId: json.run?.id ?? null,
          error: json.analysis?.booking.ok
            ? undefined
            : json.analysis?.booking.error || "No upcoming bookable match right now.",
        },
      }));
    } catch {
      setReuseResults((prev) => ({
        ...prev,
        [analysis.id]: {
          bookingCode: null,
          shareUrl: null,
          totalOdds: 0,
          runId: null,
          error: "Network error while booking new slip.",
        },
      }));
    } finally {
      setReusingStrategyId(null);
    }
  };

  const reusedCount = run
    ? run.analyses.filter((a) => a.reusedFromWinner).length
    : 0;
  const freshCount = run ? run.analyses.length - reusedCount : 0;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* Header */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Link
            href="/lab"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span>Pattern Lab</span>
          </Link>
          <div className="min-w-0 truncate font-mono text-xs font-semibold sm:text-sm">
            {runId || "Run Detail"}
          </div>
          <div className="hidden md:block">
            <AppNav />
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void handleVerifyNow()}
          disabled={verifying}
          className="h-8 gap-1.5 px-2.5 text-xs"
        >
          {verifying ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          <span>Verify Now</span>
        </Button>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 overflow-x-hidden px-3 py-4 pb-20 sm:px-4 md:pb-6">
        {loading ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            Loading Pattern Lab run...
          </div>
        ) : !run ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center">
            <FlaskConical className="size-8 text-muted-foreground" />
            <div className="text-base font-semibold">Run Not Found</div>
            <p className="max-w-md text-xs text-muted-foreground">
              {error || "This Pattern Lab run ID does not exist."}
            </p>
            <Link
              href="/lab"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"
            >
              <ArrowLeft className="size-3.5" />
              Back to Pattern Lab
            </Link>
          </div>
        ) : (
          <>
            {/* Run Hero Card */}
            <section className="rounded-2xl border border-slate-200 bg-card p-4 shadow-md shadow-slate-900/5 sm:p-5 dark:border-slate-800 dark:shadow-black/25">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md px-2 py-0.5 font-mono text-xs font-bold ${
                        run.mode === "FULL_5"
                          ? "bg-primary/15 text-primary"
                          : "bg-violet-500/15 text-violet-700 dark:text-violet-400"
                      }`}
                    >
                      {run.mode}
                    </span>
                    {run.spec && (
                      <span className="rounded-md border bg-muted/50 px-2 py-0.5 text-xs font-medium">
                        Spec: {run.spec}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${getSettlementBadgeClass(run.settlement.status)}`}
                    >
                      {run.settlement.status} ({run.settlement.hitRatePct}%)
                    </span>
                  </div>

                  <h1 className="font-mono text-base font-bold sm:text-lg">
                    {run.id}
                  </h1>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="size-3.5" />
                      {run.dayLabel || formatDateTime(run.createdAt)}
                    </span>
                    <span>
                      {run.analyses.length} analyses ({reusedCount} reused 100% |{" "}
                      {freshCount} new)
                    </span>
                  </div>
                </div>

                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleVerifyNow()}
                  disabled={verifying}
                  className="h-9 shrink-0 gap-1.5 text-xs font-semibold"
                >
                  {verifying ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="size-3.5" />
                  )}
                  <span>Verify Now</span>
                </Button>
              </div>

              {/* Settlement Strip */}
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Hit Rate</div>
                  <div className="mt-0.5 font-mono text-lg font-bold">
                    {run.settlement.hitRatePct}%
                  </div>
                </div>
                <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Won Legs</div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400">
                    {run.settlement.wonLegs}
                  </div>
                </div>
                <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Lost Legs</div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-red-600 dark:text-red-400">
                    {run.settlement.lostLegs}
                  </div>
                </div>
                <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">Pending Legs</div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-sky-600 dark:text-sky-400">
                    {run.settlement.pendingLegs}
                  </div>
                </div>
              </div>

              {verifyNotice && (
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="size-4 shrink-0" />
                  <span>{verifyNotice}</span>
                </div>
              )}
            </section>

            {/* Detailed Analysis Cards */}
            <div className="flex flex-col gap-4">
              {run.analyses.map((analysis, index) => {
                const hdaTokens = (analysis.sequenceHda || "")
                  .split(/\s+/)
                  .filter(Boolean);
                const reuseInfo = reuseResults[analysis.id];
                const isReusing = reusingStrategyId === analysis.strategyId;

                return (
                  <article
                    key={analysis.id}
                    className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-card p-4 shadow-md shadow-slate-900/5 sm:p-5 dark:border-slate-800 dark:shadow-black/25"
                  >
                    {/* Top row */}
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-bold">
                            #{index + 1}
                          </span>
                          <h2 className="text-sm font-bold sm:text-base">
                            {analysis.name}
                          </h2>
                          {analysis.reusedFromWinner ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              <ShieldCheck className="size-3" />
                              Reused 100% Winner
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                              <Sparkles className="size-3" />
                              New Discovery
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="rounded bg-muted px-2 py-0.5 font-medium text-foreground">
                            {getShortLeague(analysis.league)}
                          </span>
                          <span className="rounded bg-primary/10 px-2 py-0.5 font-mono font-semibold text-primary">
                            Pos #{analysis.position}
                          </span>
                          <span className="rounded bg-muted px-2 py-0.5 font-mono font-semibold text-foreground">
                            Market: {analysis.market}
                          </span>
                          <span className="rounded border px-2 py-0.5">
                            {TIMEFRAME_LABELS[analysis.timeframe] ?? analysis.timeframe}
                          </span>
                          <span>
                            Confidence: <strong>{analysis.confidence}%</strong> (n=
                            {analysis.sampleSize})
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${getSettlementBadgeClass(analysis.settlement.status)}`}
                        >
                          {analysis.settlement.status} ({analysis.settlement.hitRatePct}%)
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isReusing}
                          onClick={() => void handleReuseAnalysis(analysis)}
                          className="h-8 gap-1.5 text-xs font-semibold"
                        >
                          {isReusing ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Repeat className="size-3.5" />
                          )}
                          <span>Reuse Analysis &amp; Book New</span>
                        </Button>
                      </div>
                    </div>

                    {/* Timeframe Comparison Bar */}
                    <div className="grid grid-cols-1 gap-2 rounded-xl border bg-muted/25 p-3 sm:grid-cols-3">
                      {(
                        [
                          { key: "daily", label: "Daily (Today)" },
                          { key: "mid_week", label: "Mid-Week (3d)" },
                          { key: "all_7d", label: "7-Day Window" },
                        ] as const
                      ).map(({ key, label }) => {
                        const stat = analysis.timeframeStats?.[key];
                        const pct = stat?.hitRatePct ?? 0;
                        return (
                          <div key={key} className="flex flex-col gap-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-muted-foreground">{label}</span>
                              <span className="font-mono font-bold">
                                {pct}%{" "}
                                <span className="font-normal text-muted-foreground">
                                  ({stat?.hits ?? 0}/{stat?.total ?? 0})
                                </span>
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full bg-primary transition-all"
                                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Back-to-Back H/D/A Sequence Strip */}
                    {hdaTokens.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <div className="text-[11px] font-medium text-muted-foreground">
                          Back-to-Back Sequence (Newest First: H = Home, D = Draw, A = Away)
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {hdaTokens.map((code, i) => (
                            <span
                              key={`${analysis.id}-${code}-${i}`}
                              className={`inline-flex size-7 items-center justify-center rounded-md border font-mono text-xs font-bold ${getHdaBadgeClass(code)}`}
                            >
                              {code}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Rationale */}
                    {analysis.rationale && (
                      <div className="rounded-xl border bg-muted/20 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                        {analysis.rationale}
                      </div>
                    )}

                    {/* Real SportyBet Booking Code Box */}
                    <div className="flex flex-col gap-2 rounded-xl border border-primary/25 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-2.5">
                        <Ticket className="size-5 shrink-0 text-primary" />
                        <div>
                          <div className="text-[11px] font-medium text-muted-foreground">
                            Real SportyBet Booking Code
                          </div>
                          {analysis.booking.booking_code ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-base font-extrabold tracking-wider text-foreground">
                                {analysis.booking.booking_code}
                              </span>
                              <span className="font-mono text-xs text-muted-foreground">
                                Total Odds: {analysis.booking.total_odds.toFixed(2)}
                              </span>
                            </div>
                          ) : (
                            <div className="text-xs text-amber-700 dark:text-amber-400">
                              {analysis.booking.error ||
                                "Booking code unavailable for this slot."}
                            </div>
                          )}
                        </div>
                      </div>

                      {analysis.booking.booking_code && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void handleCopyCode(analysis.booking.booking_code!)
                            }
                            className="h-8 gap-1.5 text-xs"
                          >
                            {copiedCode === analysis.booking.booking_code ? (
                              <Check className="size-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="size-3.5" />
                            )}
                            <span>
                              {copiedCode === analysis.booking.booking_code
                                ? "Copied"
                                : "Copy Code"}
                            </span>
                          </Button>

                          {analysis.booking.share_url && (
                            <a
                              href={analysis.booking.share_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                            >
                              <span>Open SportyBet Slip</span>
                              <ExternalLink className="size-3.5" />
                            </a>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Reuse result inline notice */}
                    {reuseInfo && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs">
                        {reuseInfo.bookingCode ? (
                          <>
                            <div className="flex flex-wrap items-center gap-2">
                              <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
                              <span className="font-semibold">
                                Fresh Reused Booking Code:
                              </span>
                              <span className="font-mono font-bold">
                                {reuseInfo.bookingCode}
                              </span>
                              <span className="text-muted-foreground">
                                Odds {reuseInfo.totalOdds.toFixed(2)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {reuseInfo.shareUrl && (
                                <a
                                  href={reuseInfo.shareUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 font-semibold text-primary hover:bg-muted"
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
                                  className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                                >
                                  <span>Open New Run</span>
                                  <ArrowRight className="size-3" />
                                </Link>
                              )}
                            </div>
                          </>
                        ) : (
                          <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
                            <XCircle className="size-4 shrink-0" />
                            <span>{reuseInfo.error}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Booked Legs */}
                    {analysis.booking.legs.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <div className="text-xs font-semibold text-muted-foreground">
                          Booked Legs ({analysis.booking.legs.length})
                        </div>

                        {/* Mobile Leg Cards (< md) */}
                        <div className="grid gap-2 md:hidden">
                          {analysis.booking.legs.map((leg) => (
                            <div
                              key={`${analysis.id}_${leg.game_id}_${leg.pick}`}
                              className="flex flex-col gap-1.5 rounded-xl border bg-muted/20 p-3 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {leg.match_date} {leg.match_time} | Pos #{leg.position}
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${getLegBadgeClass(leg.status)}`}
                                >
                                  {leg.status}
                                </span>
                              </div>

                              <Link
                                href={`/match/${leg.game_id}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                              >
                                <span className="truncate">
                                  {leg.home_team} vs {leg.away_team}
                                </span>
                                <ExternalLink className="size-3 shrink-0" />
                              </Link>

                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                                <span>
                                  Pick:{" "}
                                  <strong className="font-mono text-foreground">
                                    {leg.pick} ({leg.market})
                                  </strong>
                                </span>
                                <span className="font-mono font-semibold text-foreground">
                                  Odd: {leg.odd.toFixed(2)}
                                </span>
                                <span className="font-mono">
                                  Score:{" "}
                                  <strong className="text-foreground">
                                    {leg.final_score ?? "Pending"}
                                  </strong>
                                  {leg.ht_score ? ` (HT ${leg.ht_score})` : ""}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Desktop Leg Table (md+) */}
                        <div className="hidden overflow-x-auto rounded-xl border md:block">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b bg-muted/40 text-muted-foreground">
                              <tr>
                                <th className="px-3 py-2">Date / Time</th>
                                <th className="px-3 py-2">Matchup</th>
                                <th className="px-3 py-2">Pick</th>
                                <th className="px-3 py-2 text-right">Odd</th>
                                <th className="px-3 py-2 text-center">Final Score</th>
                                <th className="px-3 py-2 text-right">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y">
                              {analysis.booking.legs.map((leg) => (
                                <tr
                                  key={`${analysis.id}_${leg.game_id}_${leg.pick}`}
                                  className="hover:bg-muted/20"
                                >
                                  <td className="px-3 py-2 whitespace-nowrap font-mono text-muted-foreground">
                                    {leg.match_date} {leg.match_time}
                                  </td>
                                  <td className="px-3 py-2 font-medium">
                                    <Link
                                      href={`/match/${leg.game_id}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-primary hover:underline"
                                    >
                                      <span>
                                        {leg.home_team} vs {leg.away_team}
                                      </span>
                                      <ExternalLink className="size-3" />
                                    </Link>
                                    <span className="ml-2 font-mono text-[10px] text-muted-foreground">
                                      Pos #{leg.position} | #{leg.game_id}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 font-mono font-semibold">
                                    {leg.pick} ({leg.market})
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono">
                                    {leg.odd.toFixed(2)}
                                  </td>
                                  <td className="px-3 py-2 text-center font-mono font-bold">
                                    {leg.final_score ?? "-"}
                                    {leg.ht_score ? (
                                      <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                                        (HT {leg.ht_score})
                                      </span>
                                    ) : null}
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    <span
                                      className={`inline-block rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${getLegBadgeClass(leg.status)}`}
                                    >
                                      {leg.status}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}
      </main>

      <MobileBottomNav />
    </div>
  );
}
