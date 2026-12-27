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
  Mail,
  RefreshCw,
  Repeat,
  Send,
  ShieldCheck,
  Sparkles,
  Ticket,
  X,
  XCircle,
} from "lucide-react";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

interface OptionalEvRoiFields {
  roiPct?: number;
  netProfitUnits?: number;
  avgOdd?: number;
  evPct?: number;
}

const LAST_EMAIL_STORAGE_KEY = "my_ai_last_email_recipient";

function readFiniteNumber(obj: unknown, key: keyof OptionalEvRoiFields): number | null {
  if (!obj || typeof obj !== "object") return null;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function computeLegMetricsFallback(
  legs?: Array<{ status?: string; odd?: number }>,
): OptionalEvRoiFields {
  if (!Array.isArray(legs) || legs.length === 0) return {};
  let settled = 0;
  let profit = 0;
  let oddSum = 0;
  for (const leg of legs) {
    if (leg.status !== "WON" && leg.status !== "LOST") continue;
    const odd = typeof leg.odd === "number" && Number.isFinite(leg.odd) && leg.odd > 0 ? leg.odd : 1;
    settled += 1;
    oddSum += odd;
    profit += leg.status === "WON" ? odd - 1 : -1;
  }
  if (settled === 0) return {};
  return {
    netProfitUnits: Number(profit.toFixed(2)),
    roiPct: Number(((profit / settled) * 100).toFixed(1)),
    avgOdd: Number((oddSum / settled).toFixed(2)),
  };
}

function extractEvRoi(
  primary?: unknown,
  secondary?: unknown,
  fallbackLegs?: Array<{ status?: string; odd?: number }>,
): OptionalEvRoiFields {
  const computed = computeLegMetricsFallback(fallbackLegs);
  const roiPct =
    readFiniteNumber(primary, "roiPct") ??
    readFiniteNumber(secondary, "roiPct") ??
    computed.roiPct;
  const netProfitUnits =
    readFiniteNumber(primary, "netProfitUnits") ??
    readFiniteNumber(secondary, "netProfitUnits") ??
    computed.netProfitUnits;
  const avgOdd =
    readFiniteNumber(primary, "avgOdd") ??
    readFiniteNumber(secondary, "avgOdd") ??
    computed.avgOdd;
  const evPct =
    readFiniteNumber(primary, "evPct") ??
    readFiniteNumber(secondary, "evPct") ??
    undefined;
  return { roiPct, netProfitUnits, avgOdd, evPct };
}

function formatSignedPct(val: number): string {
  const fixed = Math.abs(val) >= 100 ? val.toFixed(0) : val.toFixed(1);
  return val > 0 ? `+${fixed}%` : `${fixed}%`;
}

function formatSignedUnits(val: number): string {
  const fixed = val.toFixed(2);
  return val > 0 ? `+${fixed}u` : `${fixed}u`;
}

function getProfitBadgeClass(val: number): string {
  if (val > 0) {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  }
  if (val < 0) {
    return "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400";
  }
  return "border-zinc-200 bg-muted/40 text-muted-foreground dark:border-zinc-800";
}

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

function getFullCodeStatus(settlement: SettlementSummary): {
  label: "CODE WON" | "CODE LOST" | "PENDING";
  badgeClass: string;
} {
  if (settlement.lostLegs > 0) {
    return {
      label: "CODE LOST",
      badgeClass:
        "border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-400",
    };
  }
  if (
    settlement.totalLegs > 0 &&
    settlement.wonLegs === settlement.totalLegs &&
    settlement.pendingLegs === 0
  ) {
    return {
      label: "CODE WON",
      badgeClass:
        "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    };
  }
  return {
    label: "PENDING",
    badgeClass:
      "border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-400",
  };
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
  const [emailOpen, setEmailOpen] = React.useState(false);
  const [emailTo, setEmailTo] = React.useState("");
  const [sendingEmail, setSendingEmail] = React.useState(false);
  const [emailFeedback, setEmailFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LAST_EMAIL_STORAGE_KEY);
      if (saved) setEmailTo(saved);
    } catch {
      // localStorage may be unavailable
    }
  }, []);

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

  const handleSendEmailRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!run) return;
    const recipient = emailTo.trim();
    if (!recipient || !recipient.includes("@")) {
      setEmailFeedback({
        type: "error",
        message: "Please enter a valid recipient email address.",
      });
      return;
    }

    setSendingEmail(true);
    setEmailFeedback(null);

    try {
      try {
        window.localStorage.setItem(LAST_EMAIL_STORAGE_KEY, recipient);
      } catch {
        // Ignore storage errors
      }

      const runLegs = run.analyses.flatMap((a) => a.booking.legs);
      const metrics = extractEvRoi(run.settlement, run, runLegs);
      const firstBooked = run.analyses.find((a) => a.booking.booking_code);

      const lines: string[] = [
        `Pattern Lab Run Summary: ${run.id}`,
        `Mode: ${run.mode}${run.spec ? ` | Spec: ${run.spec}` : ""}`,
        `Date: ${run.dayLabel || formatDateTime(run.createdAt)}`,
        `Settlement: ${run.settlement.status} (${run.settlement.hitRatePct}% hit rate, ${run.settlement.wonLegs}W / ${run.settlement.lostLegs}L / ${run.settlement.pendingLegs}P)`,
      ];

      const metricParts: string[] = [];
      if (typeof metrics.roiPct === "number") {
        metricParts.push(`ROI: ${formatSignedPct(metrics.roiPct)}`);
      }
      if (typeof metrics.netProfitUnits === "number") {
        metricParts.push(`Net Profit: ${formatSignedUnits(metrics.netProfitUnits)}`);
      }
      if (typeof metrics.avgOdd === "number") {
        metricParts.push(`Avg Odd: ${metrics.avgOdd.toFixed(2)}`);
      }
      if (typeof metrics.evPct === "number") {
        metricParts.push(`EV: ${formatSignedPct(metrics.evPct)}`);
      }
      if (metricParts.length > 0) {
        lines.push(`Performance: ${metricParts.join(" | ")}`);
      }

      lines.push("", "Analyses and Booking Codes:");

      run.analyses.forEach((a, idx) => {
        const codePart = a.booking.booking_code
          ? `Booking Code: ${a.booking.booking_code} (Total Odds ${a.booking.total_odds.toFixed(2)})`
          : "Booking Code: Unavailable";
        lines.push(
          `${idx + 1}. ${a.name} (${getShortLeague(a.league)}, Pos #${a.position}, Market: ${a.market})`,
        );
        lines.push(
          `   Status: ${a.settlement.status} (${a.settlement.hitRatePct}%) | Confidence: ${a.confidence}% | ${codePart}`,
        );
        if (a.booking.share_url) {
          lines.push(`   SportyBet Link: ${a.booking.share_url}`);
        }
      });

      const res = await fetch("/api/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: recipient,
          subject: `Pattern Lab Run ${run.id} | ${run.settlement.status} (${run.settlement.hitRatePct}%)`,
          subtitle: `${run.mode}${run.spec ? ` (${run.spec})` : ""} | ${run.analyses.length} analyses`,
          content: lines.join("\n"),
          bookingCode: firstBooked?.booking.booking_code ?? undefined,
          ctaLabel: firstBooked?.booking.share_url
            ? "Open SportyBet Slip"
            : undefined,
          ctaUrl: firstBooked?.booking.share_url ?? undefined,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
      };

      if (!res.ok || !json.ok) {
        setEmailFeedback({
          type: "error",
          message: json.error || "Could not send email for this run.",
        });
        return;
      }

      setEmailFeedback({
        type: "success",
        message: `Run summary sent to ${recipient}.`,
      });
    } catch {
      setEmailFeedback({
        type: "error",
        message: "Network error while sending run summary email.",
      });
    } finally {
      setSendingEmail(false);
    }
  };

  const reusedCount = run
    ? run.analyses.filter((a) => a.reusedFromWinner).length
    : 0;
  const freshCount = run ? run.analyses.length - reusedCount : 0;
  const runAllLegs = React.useMemo(
    () => (run ? run.analyses.flatMap((a) => a.booking.legs) : []),
    [run],
  );
  const runMetrics = React.useMemo(
    () => (run ? extractEvRoi(run.settlement, run, runAllLegs) : {}),
    [run, runAllLegs],
  );

  return (
    <div className="flex min-h-dvh flex-col overflow-x-hidden bg-background pb-20 text-foreground md:pb-6">
      {/* Header */}
      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <Link
            href="/lab"
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-3.5 shrink-0" />
            <span className="truncate">Pattern Lab</span>
          </Link>
          <div
            title={runId || "Run Detail"}
            className="min-w-0 truncate font-mono text-xs font-semibold sm:text-sm"
          >
            {runId || "Run Detail"}
          </div>
          <div className="hidden md:flex">
            <AppNav />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {run && (
            <Button
              type="button"
              variant={emailOpen ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setEmailOpen((prev) => !prev);
                setEmailFeedback(null);
              }}
              className="h-9 shrink-0 gap-1.5 px-2.5 text-xs"
            >
              <Mail className="size-3.5" />
              <span className="hidden sm:inline">Email Run</span>
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleVerifyNow()}
            disabled={verifying}
            className="h-9 shrink-0 gap-1.5 px-2.5 text-xs"
          >
            {verifying ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            <span>Verify Now</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 overflow-x-hidden px-3 py-4 sm:px-4">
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
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"
            >
              <ArrowLeft className="size-3.5" />
              Back to Pattern Lab
            </Link>
          </div>
        ) : (
          <>
            {/* Run Hero Card */}
            <section className="min-w-0 rounded-2xl border border-zinc-200 bg-card p-4 shadow-sm sm:p-5 dark:border-zinc-800">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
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
                      <span className="max-w-full break-words rounded-md border bg-muted/50 px-2 py-0.5 text-xs font-medium">
                        Spec: {run.spec}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${getSettlementBadgeClass(run.settlement.status)}`}
                    >
                      {run.settlement.status} ({run.settlement.hitRatePct}%)
                    </span>
                    {run.settlement.totalLegs > 0 && run.settlement.pendingLegs === 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="size-3 shrink-0" />
                        <span>Completed (All Played)</span>
                      </span>
                    ) : run.settlement.settledLegs > 0 ? (
                      <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                        In Progress ({run.settlement.settledLegs}/
                        {run.settlement.totalLegs} played)
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                        Pending ({run.settlement.pendingLegs} left)
                      </span>
                    )}
                  </div>

                  <h1 className="min-w-0 break-all font-mono text-base font-bold sm:text-lg">
                    {run.id}
                  </h1>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="size-3.5 shrink-0" />
                      {run.dayLabel || formatDateTime(run.createdAt)}
                    </span>
                    <span>
                      {run.analyses.length} analyses ({reusedCount} reused 100% |{" "}
                      {freshCount} new)
                    </span>
                  </div>
                </div>

                <div className="flex w-full flex-col gap-2 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center">
                  <Button
                    type="button"
                    size="sm"
                    variant={emailOpen ? "secondary" : "outline"}
                    onClick={() => {
                      setEmailOpen((prev) => !prev);
                      setEmailFeedback(null);
                    }}
                    className="h-10 w-full shrink-0 gap-1.5 text-xs font-semibold sm:h-9 sm:w-auto"
                  >
                    <Mail className="size-3.5" />
                    <span>Email Run</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleVerifyNow()}
                    disabled={verifying}
                    className="h-10 w-full shrink-0 gap-1.5 text-xs font-semibold sm:h-9 sm:w-auto"
                  >
                    {verifying ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3.5" />
                    )}
                    <span>Verify Now</span>
                  </Button>
                </div>
              </div>

              {emailOpen && (
                <form
                  onSubmit={(e) => void handleSendEmailRun(e)}
                  className="mt-3 flex flex-col gap-2 rounded-xl border border-zinc-200 bg-muted/30 p-3 dark:border-zinc-800"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-foreground">
                      Email this run summary and booking codes
                    </span>
                    <button
                      type="button"
                      onClick={() => setEmailOpen(false)}
                      className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label="Close email form"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <Input
                      type="email"
                      value={emailTo}
                      onChange={(e) => setEmailTo(e.target.value)}
                      placeholder="Recipient email (e.g. you@example.com)"
                      className="h-9 flex-1 text-xs"
                      disabled={sendingEmail}
                      required
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={sendingEmail || !emailTo.trim()}
                      className="h-9 w-full shrink-0 gap-1.5 text-xs font-semibold sm:w-auto"
                    >
                      {sendingEmail ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Send className="size-3.5" />
                      )}
                      <span>{sendingEmail ? "Sending..." : "Send Email"}</span>
                    </Button>
                  </div>
                  {emailFeedback && (
                    <div
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                        emailFeedback.type === "success"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                          : "border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-300"
                      }`}
                    >
                      {emailFeedback.type === "success" ? (
                        <CheckCircle2 className="size-3.5 shrink-0" />
                      ) : (
                        <XCircle className="size-3.5 shrink-0" />
                      )}
                      <span>{emailFeedback.message}</span>
                    </div>
                  )}
                </form>
              )}

              {/* Settlement Strip */}
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="rounded-xl border border-emerald-400/80 bg-emerald-500/5 p-2.5 text-center shadow-sm shadow-emerald-500/15 dark:border-emerald-600/80">
                  <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    Full Codes Won
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400">
                    {
                      run.analyses.filter(
                        (a) => getFullCodeStatus(a.settlement).label === "CODE WON",
                      ).length
                    }
                    /{run.analyses.length}
                  </div>
                </div>
                <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">
                    Matches Won Rate
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold">
                    {run.settlement.hitRatePct}%
                  </div>
                </div>
                <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">
                    Matches Won
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400">
                    {run.settlement.wonLegs}/{run.settlement.totalLegs}
                  </div>
                </div>
                <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">
                    Matches Lost
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-rose-600 dark:text-rose-400">
                    {run.settlement.lostLegs}
                  </div>
                </div>
                <div className="col-span-2 rounded-xl border bg-muted/30 p-2.5 text-center sm:col-span-1">
                  <div className="text-[11px] text-muted-foreground">
                    Pending Legs
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-amber-600 dark:text-amber-400">
                    {run.settlement.pendingLegs}
                  </div>
                </div>
              </div>

              {(typeof runMetrics.roiPct === "number" ||
                typeof runMetrics.netProfitUnits === "number" ||
                typeof runMetrics.avgOdd === "number" ||
                typeof runMetrics.evPct === "number") && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-xs">
                  {typeof runMetrics.roiPct === "number" && (
                    <span
                      className={`rounded-md border px-2 py-0.5 font-semibold ${getProfitBadgeClass(runMetrics.roiPct)}`}
                    >
                      ROI {formatSignedPct(runMetrics.roiPct)}
                    </span>
                  )}
                  {typeof runMetrics.netProfitUnits === "number" && (
                    <span
                      className={`rounded-md border px-2 py-0.5 font-semibold ${getProfitBadgeClass(runMetrics.netProfitUnits)}`}
                    >
                      Net Profit {formatSignedUnits(runMetrics.netProfitUnits)}
                    </span>
                  )}
                  {typeof runMetrics.avgOdd === "number" && (
                    <span className="rounded-md border border-zinc-200 bg-muted/40 px-2 py-0.5 text-muted-foreground dark:border-zinc-800">
                      Avg Odd {runMetrics.avgOdd.toFixed(2)}
                    </span>
                  )}
                  {typeof runMetrics.evPct === "number" && (
                    <span
                      className={`rounded-md border px-2 py-0.5 font-semibold ${getProfitBadgeClass(runMetrics.evPct)}`}
                    >
                      EV {formatSignedPct(runMetrics.evPct)}
                    </span>
                  )}
                </div>
              )}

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
                const analysisMetrics = extractEvRoi(
                  analysis.settlement,
                  analysis,
                  analysis.booking.legs,
                );
                const analysisCodeWon =
                  getFullCodeStatus(analysis.settlement).label === "CODE WON";

                return (
                  <article
                    key={analysis.id}
                    className={`flex min-w-0 flex-col gap-4 rounded-2xl border bg-card p-4 sm:p-5 ${
                      analysisCodeWon
                        ? "border-emerald-400/80 shadow-md shadow-emerald-500/15 dark:border-emerald-600/80 dark:shadow-emerald-500/10"
                        : "border-zinc-200 shadow-sm dark:border-zinc-800"
                    }`}
                  >
                    {/* Top row */}
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-bold">
                            #{index + 1}
                          </span>
                          <h2 className="min-w-0 break-words text-sm font-bold sm:text-base">
                            {analysis.name}
                          </h2>
                          {analysis.reusedFromWinner ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              <ShieldCheck className="size-3" />
                              Reused 100% Winner
                            </span>
                          ) : (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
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

                        {(typeof analysisMetrics.roiPct === "number" ||
                          typeof analysisMetrics.netProfitUnits === "number" ||
                          typeof analysisMetrics.avgOdd === "number" ||
                          typeof analysisMetrics.evPct === "number") && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                            {typeof analysisMetrics.roiPct === "number" && (
                              <span
                                className={`rounded-md border px-2 py-0.5 font-semibold ${getProfitBadgeClass(analysisMetrics.roiPct)}`}
                              >
                                ROI {formatSignedPct(analysisMetrics.roiPct)}
                              </span>
                            )}
                            {typeof analysisMetrics.netProfitUnits === "number" && (
                              <span
                                className={`rounded-md border px-2 py-0.5 font-semibold ${getProfitBadgeClass(analysisMetrics.netProfitUnits)}`}
                              >
                                Net {formatSignedUnits(analysisMetrics.netProfitUnits)}
                              </span>
                            )}
                            {typeof analysisMetrics.avgOdd === "number" && (
                              <span className="rounded-md border border-zinc-200 bg-muted/40 px-2 py-0.5 text-muted-foreground dark:border-zinc-800">
                                Avg Odd {analysisMetrics.avgOdd.toFixed(2)}
                              </span>
                            )}
                            {typeof analysisMetrics.evPct === "number" && (
                              <span
                                className={`rounded-md border px-2 py-0.5 font-semibold ${getProfitBadgeClass(analysisMetrics.evPct)}`}
                              >
                                EV {formatSignedPct(analysisMetrics.evPct)}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex w-full flex-col items-start gap-2 sm:w-auto sm:shrink-0 sm:flex-row sm:items-center">
                        {(() => {
                          const codeStatus = getFullCodeStatus(analysis.settlement);
                          return (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${codeStatus.badgeClass}`}
                                title="Full code status: all legs on the booking code must win"
                              >
                                {codeStatus.label}
                              </span>
                              <span className="inline-flex items-center rounded-full border border-zinc-200 bg-muted/40 px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground dark:border-zinc-800">
                                Matches Won: {analysis.settlement.wonLegs}/
                                {analysis.settlement.totalLegs}
                              </span>
                            </div>
                          );
                        })()}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isReusing}
                          onClick={() => void handleReuseAnalysis(analysis)}
                          className="h-10 w-full gap-1.5 text-xs font-semibold sm:h-9 sm:w-auto"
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
                    <div className="grid grid-cols-1 gap-2.5 rounded-xl border bg-muted/25 p-3 sm:grid-cols-3 sm:gap-3">
                      {(
                        [
                          { key: "daily", label: "Daily" },
                          { key: "mid_week", label: "Mid-Week" },
                          { key: "all_7d", label: "All 7 Days" },
                        ] as const
                      ).map(({ key, label }) => {
                        const stat = analysis.timeframeStats?.[key];
                        const pct = stat?.hitRatePct ?? 0;
                        return (
                          <div key={key} className="flex min-w-0 flex-col gap-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="truncate font-medium text-muted-foreground">
                                {label}
                              </span>
                              <span className="shrink-0 font-mono font-bold text-foreground">
                                {pct}%{" "}
                                <span className="font-normal text-muted-foreground">
                                  ({stat?.hits ?? 0}/{stat?.total ?? 0})
                                </span>
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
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
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <div className="break-words text-[11px] font-medium text-muted-foreground">
                          Back-to-Back Sequence (Newest First: H = Home, D = Draw, A = Away)
                        </div>
                        <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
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
                      <div className="min-w-0 break-words rounded-xl border bg-muted/20 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                        {analysis.rationale}
                      </div>
                    )}

                    {/* Real SportyBet Booking Code Box */}
                    <div
                      className={`flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between ${
                        analysisCodeWon
                          ? "border-emerald-400/80 bg-emerald-500/10 shadow-sm shadow-emerald-500/15 dark:border-emerald-600/80"
                          : "border-primary/25 bg-primary/5"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Ticket className="size-5 shrink-0 text-primary" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-medium text-muted-foreground">
                            Real SportyBet Booking Code
                          </div>
                          {analysis.booking.booking_code ? (
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              <span className="break-all font-mono text-base font-extrabold tracking-wider text-foreground">
                                {analysis.booking.booking_code}
                              </span>
                              <span className="font-mono text-xs text-muted-foreground">
                                Total Odds: {analysis.booking.total_odds.toFixed(2)}
                              </span>
                            </div>
                          ) : (
                            <div className="break-words text-xs text-amber-700 dark:text-amber-400">
                              {analysis.booking.error ||
                                "Booking code unavailable for this slot."}
                            </div>
                          )}
                        </div>
                      </div>

                      {analysis.booking.booking_code && (
                        <div className="grid w-full grid-cols-1 gap-2 sm:flex sm:w-auto sm:shrink-0 sm:items-center">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void handleCopyCode(analysis.booking.booking_code!)
                            }
                            className="min-h-[40px] w-full gap-1.5 text-xs font-semibold sm:min-h-[36px] sm:w-auto"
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
                              className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 sm:min-h-[36px] sm:w-auto"
                            >
                              <span>Open SportyBet Slip</span>
                              <ExternalLink className="size-3.5 shrink-0" />
                            </a>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Reuse result inline notice */}
                    {reuseInfo && (
                      <div className="flex flex-col gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                        {reuseInfo.bookingCode ? (
                          <>
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              <span className="font-semibold">
                                Fresh Reused Booking Code:
                              </span>
                              <span className="break-all font-mono font-bold">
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
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-md border bg-background px-2.5 py-1 font-semibold text-primary hover:bg-muted"
                                >
                                  <span>SportyBet Slip</span>
                                  <ExternalLink className="size-3 shrink-0" />
                                </a>
                              )}
                              {reuseInfo.runId && (
                                <Link
                                  href={`/lab/${reuseInfo.runId}`}
                                  className="inline-flex min-h-[36px] items-center gap-1 font-semibold text-primary hover:underline"
                                >
                                  <span>Open New Run</span>
                                  <ArrowRight className="size-3 shrink-0" />
                                </Link>
                              )}
                            </div>
                          </>
                        ) : (
                          <div className="flex min-w-0 items-center gap-2 text-amber-700 dark:text-amber-400">
                            <XCircle className="size-4 shrink-0" />
                            <span className="break-words">{reuseInfo.error}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Booked Legs */}
                    {analysis.booking.legs.length > 0 && (
                      <div className="flex min-w-0 flex-col gap-2">
                        <div className="text-xs font-semibold text-muted-foreground">
                          Booked Legs ({analysis.booking.legs.length})
                        </div>

                        {/* Mobile Leg Cards (< md) */}
                        <div className="grid gap-2 md:hidden">
                          {analysis.booking.legs.map((leg) => (
                            <div
                              key={`${analysis.id}_${leg.game_id}_${leg.pick}`}
                              className="flex min-w-0 flex-col gap-2 rounded-xl border border-zinc-200 bg-muted/20 p-3 text-xs dark:border-zinc-800"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <span className="font-mono">
                                    {leg.match_date} {leg.match_time}
                                  </span>
                                  <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                                    {getShortLeague(leg.league)}
                                  </span>
                                  <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono font-semibold text-primary">
                                    Pos #{leg.position}
                                  </span>
                                </div>
                                <span
                                  className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${getLegBadgeClass(leg.status)}`}
                                >
                                  {leg.status}
                                </span>
                              </div>

                              <Link
                                href={`/match/${leg.game_id}?from=${encodeURIComponent(`/lab/${run.id}`)}`}
                                className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
                              >
                                <span className="min-w-0 break-words">
                                  {leg.home_team} vs {leg.away_team}
                                </span>
                                <ArrowRight className="size-3 shrink-0" />
                              </Link>

                              <div className="grid grid-cols-3 gap-1.5 rounded-lg border bg-background/70 px-2 py-1.5 text-[11px]">
                                <div className="min-w-0">
                                  <div className="text-[10px] text-muted-foreground">
                                    Pick
                                  </div>
                                  <div className="break-words font-mono font-semibold text-foreground">
                                    {leg.pick} ({leg.market})
                                  </div>
                                </div>
                                <div className="min-w-0 text-center">
                                  <div className="text-[10px] text-muted-foreground">
                                    Odd
                                  </div>
                                  <div className="font-mono font-semibold text-foreground">
                                    {leg.odd.toFixed(2)}
                                  </div>
                                </div>
                                <div className="min-w-0 text-right">
                                  <div className="text-[10px] text-muted-foreground">
                                    Final Score
                                  </div>
                                  <div className="font-mono font-bold text-foreground">
                                    {leg.final_score ?? "Pending"}
                                  </div>
                                  {leg.ht_score ? (
                                    <div className="font-mono text-[10px] text-muted-foreground">
                                      HT {leg.ht_score}
                                    </div>
                                  ) : null}
                                </div>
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
                                      href={`/match/${leg.game_id}?from=${encodeURIComponent(`/lab/${run.id}`)}`}
                                      className="inline-flex items-center gap-1 text-primary hover:underline"
                                    >
                                      <span>
                                        {leg.home_team} vs {leg.away_team}
                                      </span>
                                      <ArrowRight className="size-3" />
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
