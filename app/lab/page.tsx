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
  Ticket,
  Trophy,
  XCircle,
} from "lucide-react";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  BookingSource,
  TrackedBooking,
  TrackedBookingLeg,
  TrackedBookingsResponse,
} from "@/lib/booking-tracker";
import type {
  EliteBookingRecord,
  LabAnalysisItem,
  LabDashboardPayload,
  LabRun,
  LabTimeframe,
  SettlementSummary,
  StrategyRecord,
} from "@/lib/lab-engine";

type LabTab = "runs" | "bookings" | "rankings" | "elite80" | "timeframes";
type RunCompletionFilter = "all" | "completed" | "active";
type RankSort = "all_time" | "today";
type TimeframeFilter = "ALL" | LabTimeframe;
type BookingSourceFilter = "all" | "chat" | "lab" | "live" | "match" | "mcp";
type BookingStatusFilter = "all" | "WON" | "LOST" | "PENDING";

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

interface OptionalEvRoiFields {
  roiPct?: number;
  netProfitUnits?: number;
  avgOdd?: number;
  evPct?: number;
}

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

function getTrackedSourceLabel(source: BookingSource): string {
  switch (source) {
    case "chat":
      return "Chat";
    case "lab":
      return "Lab";
    case "live":
      return "Live";
    case "match":
      return "Match";
    case "mcp":
      return "MCP";
    default:
      return "API";
  }
}

function getTrackedSourceBadgeClass(source: BookingSource): string {
  switch (source) {
    case "chat":
      return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400";
    case "lab":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
    case "live":
      return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400";
    case "match":
      return "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-400";
    case "mcp":
      return "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-400";
    default:
      return "border-zinc-200 bg-muted/50 text-muted-foreground dark:border-zinc-800";
  }
}

function getTrackedCodeStatusMeta(status: TrackedBooking["status"]): {
  label: "CODE WON" | "CODE LOST" | "PENDING";
  badgeClass: string;
} {
  if (status === "WON") {
    return {
      label: "CODE WON",
      badgeClass:
        "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    };
  }
  if (status === "LOST") {
    return {
      label: "CODE LOST",
      badgeClass:
        "border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-400",
    };
  }
  return {
    label: "PENDING",
    badgeClass:
      "border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-400",
  };
}

function getTrackedLegBadgeClass(status: TrackedBookingLeg["status"]): string {
  if (status === "WON") {
    return "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";
  }
  if (status === "LOST") {
    return "border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-400";
  }
  return "border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-400";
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

function getRunCompletionMeta(settlement: SettlementSummary): {
  isCompleted: boolean;
  label: string;
  badgeClass: string;
} {
  if (settlement.totalLegs === 0) {
    return {
      isCompleted: false,
      label: "No Booked Legs",
      badgeClass:
        "border-zinc-200 bg-muted/40 text-muted-foreground dark:border-zinc-800",
    };
  }
  if (settlement.pendingLegs === 0) {
    return {
      isCompleted: true,
      label: "Completed (All Played)",
      badgeClass:
        "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    };
  }
  if (settlement.settledLegs > 0) {
    return {
      isCompleted: false,
      label: `In Progress (${settlement.settledLegs}/${settlement.totalLegs} played)`,
      badgeClass:
        "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
    };
  }
  return {
    isCompleted: false,
    label: `Pending (${settlement.pendingLegs} left)`,
    badgeClass:
      "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400",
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

export default function PatternLabPage() {
  const [data, setData] = React.useState<LabDashboardPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [activeTab, setActiveTabState] = React.useState<LabTab>("runs");
  const setActiveTab = React.useCallback((tab: LabTab) => {
    setActiveTabState(tab);
    try {
      const url = new URL(window.location.href);
      if (tab === "runs") {
        url.searchParams.delete("tab");
      } else {
        url.searchParams.set("tab", tab);
      }
      window.history.replaceState(null, "", url.pathname + url.search);
    } catch {
      // Ignore history errors
    }
  }, []);

  React.useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const tabParam = sp.get("tab");
      if (
        tabParam === "runs" ||
        tabParam === "bookings" ||
        tabParam === "rankings" ||
        tabParam === "elite80" ||
        tabParam === "timeframes"
      ) {
        setActiveTabState(tabParam);
      }
    } catch {
      // Ignore URL parsing errors
    }
  }, []);
  const [rankSort, setRankSort] = React.useState<RankSort>("all_time");
  const [timeframeFilter, setTimeframeFilter] =
    React.useState<TimeframeFilter>("ALL");
  const [leagueFilter, setLeagueFilter] = React.useState<string>("ALL");

  const [bookingsData, setBookingsData] =
    React.useState<TrackedBookingsResponse | null>(null);
  const [bookingsLoading, setBookingsLoading] = React.useState(true);
  const [bookingSourceFilter, setBookingSourceFilter] =
    React.useState<BookingSourceFilter>("all");
  const [bookingStatusFilter, setBookingStatusFilter] =
    React.useState<BookingStatusFilter>("all");
  const [runCompletionFilter, setRunCompletionFilter] =
    React.useState<RunCompletionFilter>("all");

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

  const inFlightRef = React.useRef(false);
  const bookingsInFlightRef = React.useRef(false);

  const fetchDashboard = React.useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const res = await fetch("/api/lab", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as LabDashboardPayload;
        setData(json);
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  const fetchBookings = React.useCallback(async () => {
    if (bookingsInFlightRef.current) return;
    bookingsInFlightRef.current = true;
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (bookingSourceFilter !== "all") {
        params.set("source", bookingSourceFilter);
      }
      if (bookingStatusFilter !== "all") {
        params.set("status", bookingStatusFilter);
      }
      const res = await fetch(`/api/bookings?${params.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as TrackedBookingsResponse;
        setBookingsData(json);
      }
    } finally {
      bookingsInFlightRef.current = false;
      setBookingsLoading(false);
    }
  }, [bookingSourceFilter, bookingStatusFilter]);

  React.useEffect(() => {
    void fetchDashboard();
    void fetchBookings();

    let timer: number | null = null;

    const startPolling = () => {
      if (timer !== null) return;
      timer = window.setInterval(() => {
        if (!document.hidden) {
          void fetchDashboard();
          void fetchBookings();
        }
      }, 25_000);
    };

    const stopPolling = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopPolling();
      } else {
        void fetchDashboard();
        void fetchBookings();
        startPolling();
      }
    };

    if (!document.hidden) {
      startPolling();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [fetchDashboard, fetchBookings]);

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
      void fetchBookings();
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
  const allRunLegs = React.useMemo(
    () => runs.flatMap((r) => r.analyses.flatMap((a) => a.booking.legs)),
    [runs],
  );
  const summaryMetrics = React.useMemo(
    () => extractEvRoi(summary, data, allRunLegs),
    [summary, data, allRunLegs],
  );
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
    <div className="flex min-h-dvh flex-col overflow-x-hidden bg-background pb-20 text-foreground md:pb-6">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-20 flex flex-col gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-start sm:gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex min-w-0 items-center gap-2 text-sm font-semibold sm:text-base">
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
          </div>

          <div className="hidden md:flex">
            <AppNav />
          </div>
        </div>

        <div className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => void handleRunFull()}
            disabled={busyAction !== null}
            className="h-9 w-full gap-1.5 px-2.5 text-xs sm:h-8 sm:w-auto"
          >
            {busyAction === "run_full" ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin" />
            ) : (
              <Play className="size-3.5 shrink-0" />
            )}
            <span className="truncate">Run Full /lab (5)</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleVerify()}
            disabled={busyAction !== null}
            className="h-9 w-full gap-1.5 px-2.5 text-xs sm:h-8 sm:w-auto"
          >
            {busyAction === "verify" ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5 shrink-0" />
            )}
            <span className="truncate">Verify Results</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-3 py-4 sm:px-4">
        {/* Inline Scoped Runner */}
        <form
          onSubmit={(e) => void handleRunScoped(e)}
          className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs sm:flex-row sm:items-center"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground sm:shrink-0">
            <Target className="size-4 shrink-0 text-primary" />
            <span>Scoped Lab</span>
          </div>
          <Input
            value={specInput}
            onChange={(e) => setSpecInput(e.target.value)}
            placeholder="e.g. england over 2.5 or 12"
            className="h-10 w-full flex-1 text-sm sm:h-9"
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
            className="h-10 w-full font-mono text-sm sm:h-9 sm:w-36 sm:text-xs"
            disabled={busyAction !== null}
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={busyAction !== null || !specInput.trim()}
            className="h-10 w-full shrink-0 gap-1.5 px-3 text-xs font-semibold sm:h-9 sm:w-auto"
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
            className={`flex min-w-0 flex-col gap-2 rounded-xl border p-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
              statusNotice.type === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                : "border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-300"
            }`}
          >
            <div className="flex min-w-0 items-start gap-2">
              {statusNotice.type === "success" ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 size-4 shrink-0" />
              )}
              <span className="min-w-0 break-words font-medium">
                {statusNotice.message}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {statusNotice.bookingCode && statusNotice.shareUrl && (
                <a
                  href={statusNotice.shareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-emerald-500/40 bg-background px-2.5 font-mono text-[11px] font-bold text-foreground hover:bg-muted"
                >
                  <span>{statusNotice.bookingCode}</span>
                  <ExternalLink className="size-3" />
                </a>
              )}
              {statusNotice.runId && (
                <Link
                  href={`/lab/${statusNotice.runId}`}
                  className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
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
          <div className="min-w-0 rounded-xl border bg-card p-3 shadow-xs">
            <div className="truncate text-[11px] text-muted-foreground sm:text-xs">
              Active Strategies
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl font-bold sm:text-2xl">
                {summary?.totalStrategies ?? 0}
              </span>
              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                {summary?.activeWinners100Count ?? 0} at 100%
              </span>
            </div>
          </div>

          <div className="min-w-0 rounded-xl border bg-card p-3 shadow-xs">
            <div className="truncate text-[11px] text-muted-foreground sm:text-xs">
              Total Runs
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl font-bold sm:text-2xl">
                {summary?.totalRuns ?? 0}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {summary?.fullRunsCount ?? 0} Full | {summary?.scopedRunsCount ?? 0} Scoped
              </span>
            </div>
          </div>

          <div className="min-w-0 rounded-xl border border-zinc-200 bg-card p-3 shadow-sm dark:border-zinc-800">
            <div className="truncate text-[11px] text-muted-foreground sm:text-xs">
              Settled Win Rate
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl font-bold sm:text-2xl">
                {summary?.overallHitRatePct ?? 0}%
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {summary?.wonLegs ?? 0}/{summary?.settledLegs ?? 0} legs
              </span>
            </div>
            {(typeof summaryMetrics.roiPct === "number" ||
              typeof summaryMetrics.netProfitUnits === "number" ||
              typeof summaryMetrics.avgOdd === "number" ||
              typeof summaryMetrics.evPct === "number") && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1 font-mono text-[10px]">
                {typeof summaryMetrics.roiPct === "number" && (
                  <span
                    className={`rounded border px-1.5 py-0.5 font-semibold ${getProfitBadgeClass(summaryMetrics.roiPct)}`}
                  >
                    ROI {formatSignedPct(summaryMetrics.roiPct)}
                  </span>
                )}
                {typeof summaryMetrics.netProfitUnits === "number" && (
                  <span
                    className={`rounded border px-1.5 py-0.5 font-semibold ${getProfitBadgeClass(summaryMetrics.netProfitUnits)}`}
                  >
                    {formatSignedUnits(summaryMetrics.netProfitUnits)}
                  </span>
                )}
                {typeof summaryMetrics.avgOdd === "number" && (
                  <span className="rounded border border-zinc-200 bg-muted/40 px-1.5 py-0.5 text-muted-foreground dark:border-zinc-800">
                    Avg {summaryMetrics.avgOdd.toFixed(2)}
                  </span>
                )}
                {typeof summaryMetrics.evPct === "number" && (
                  <span
                    className={`rounded border px-1.5 py-0.5 font-semibold ${getProfitBadgeClass(summaryMetrics.evPct)}`}
                  >
                    EV {formatSignedPct(summaryMetrics.evPct)}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="min-w-0 rounded-xl border bg-card p-3 shadow-xs">
            <div className="truncate text-[11px] text-muted-foreground sm:text-xs">
              80%+ Elite Slips
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl font-bold text-amber-600 sm:text-2xl dark:text-amber-400">
                {summary?.elite80Count ?? 0}
              </span>
              <span className="text-[11px] text-muted-foreground">
                Today: {summary?.todayWinRatePct ?? 0}%
              </span>
            </div>
          </div>
        </section>

        {/* 5 Clean Tabs (horizontally scrollable on mobile) */}
        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto rounded-xl border border-zinc-200 bg-card p-1.5 shadow-sm sm:p-2 dark:border-zinc-800">
          <Button
            type="button"
            size="sm"
            variant={activeTab === "runs" ? "default" : "ghost"}
            onClick={() => setActiveTab("runs")}
            className="min-h-[38px] shrink-0 gap-1.5 px-3 text-xs sm:h-8 sm:min-h-0"
          >
            <Layers className="size-3.5 shrink-0" />
            <span>Runs ({runs.length})</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "bookings" ? "default" : "ghost"}
            onClick={() => setActiveTab("bookings")}
            className="min-h-[38px] shrink-0 gap-1.5 px-3 text-xs sm:h-8 sm:min-h-0"
          >
            <Ticket className="size-3.5 shrink-0" />
            <span>Booked Codes ({bookingsData?.summary?.totalCodes ?? 0})</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "rankings" ? "default" : "ghost"}
            onClick={() => setActiveTab("rankings")}
            className="min-h-[38px] shrink-0 gap-1.5 px-3 text-xs sm:h-8 sm:min-h-0"
          >
            <Trophy className="size-3.5 shrink-0" />
            <span>Rankings ({data?.rankings?.byAllTime?.length ?? 0})</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "elite80" ? "default" : "ghost"}
            onClick={() => setActiveTab("elite80")}
            className="min-h-[38px] shrink-0 gap-1.5 px-3 text-xs sm:h-8 sm:min-h-0"
          >
            <Award className="size-3.5 shrink-0" />
            <span>80%+ Winners ({elite80.length})</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={activeTab === "timeframes" ? "default" : "ghost"}
            onClick={() => setActiveTab("timeframes")}
            className="min-h-[38px] shrink-0 gap-1.5 px-3 text-xs sm:h-8 sm:min-h-0"
          >
            <Filter className="size-3.5 shrink-0" />
            <span>Timeframes &amp; Leagues</span>
          </Button>
        </div>

        {/* Tab Content */}
        {loading && activeTab !== "bookings" ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            Loading Pattern Lab dashboard...
          </div>
        ) : activeTab === "bookings" ? (
          /* TAB: BOOKED CODES TRACKER */
          <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-card/60 p-3 shadow-sm sm:p-4 dark:border-zinc-800">
            {/* Booked Codes KPI Cards */}
            {(() => {
              const bs = bookingsData?.summary;
              const settledCodes = (bs?.codesWon ?? 0) + (bs?.codesLost ?? 0);
              const netProfit = bs?.netProfitUnits ?? 0;
              const roi = bs?.roiPct ?? 0;
              return (
                <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                  <div className="min-w-0 rounded-xl border border-emerald-400/80 bg-card p-3 shadow-md shadow-emerald-500/15 dark:border-emerald-600/80 dark:shadow-emerald-500/10">
                    <div className="truncate text-[11px] font-medium text-emerald-700 sm:text-xs dark:text-emerald-400">
                      Full Codes Won
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-mono text-xl font-bold text-emerald-600 sm:text-2xl dark:text-emerald-400">
                        {bs?.codesWon ?? 0}/{settledCodes}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        {bs?.codeWinRatePct ?? 0}%
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-muted-foreground">
                      All legs on code must win
                    </div>
                  </div>

                  <div className="min-w-0 rounded-xl border border-zinc-200 bg-card p-3 shadow-sm dark:border-zinc-800">
                    <div className="truncate text-[11px] text-muted-foreground sm:text-xs">
                      Codes Lost &amp; Pending
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                      <span className="font-mono text-xl font-bold text-rose-600 sm:text-2xl dark:text-rose-400">
                        {bs?.codesLost ?? 0}{" "}
                        <span className="text-xs font-medium">Lost</span>
                      </span>
                      <span className="font-mono text-sm font-bold text-amber-600 dark:text-amber-400">
                        {bs?.codesPending ?? 0} Pending
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-muted-foreground">
                      Total tracked: {bs?.totalCodes ?? 0} codes
                    </div>
                  </div>

                  <div className="min-w-0 rounded-xl border border-zinc-200 bg-card p-3 shadow-sm dark:border-zinc-800">
                    <div className="truncate text-[11px] text-muted-foreground sm:text-xs">
                      Total Matches Won
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-mono text-xl font-bold sm:text-2xl">
                        {bs?.totalMatchesWon ?? 0}/{bs?.totalMatchesSettled ?? 0}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-primary">
                        {bs?.matchWinRatePct ?? 0}%
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-muted-foreground">
                      Individual legs across all codes
                    </div>
                  </div>

                  <div className="min-w-0 rounded-xl border border-zinc-200 bg-card p-3 shadow-sm dark:border-zinc-800">
                    <div className="truncate text-[11px] text-muted-foreground sm:text-xs">
                      Net Profit / ROI
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span
                        className={`font-mono text-xl font-bold sm:text-2xl ${
                          netProfit > 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : netProfit < 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-foreground"
                        }`}
                      >
                        {formatSignedUnits(netProfit)}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${getProfitBadgeClass(roi)}`}
                      >
                        ROI {formatSignedPct(roi)}
                      </span>
                    </div>
                    <div className="mt-1 text-[10px] text-muted-foreground">
                      Full-code settlement (1u per code)
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Source & Status Filter Pills */}
            <div className="flex flex-col gap-2.5 rounded-xl border border-zinc-200 bg-card p-3 shadow-sm lg:flex-row lg:items-center lg:justify-between dark:border-zinc-800">
              <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:pb-0">
                <span className="mr-1 shrink-0 text-[11px] font-medium text-muted-foreground">
                  Source:
                </span>
                {(
                  [
                    { value: "all", label: "All" },
                    { value: "chat", label: "Chat" },
                    { value: "lab", label: "Lab" },
                    { value: "live", label: "Live" },
                    { value: "match", label: "Match" },
                    { value: "mcp", label: "MCP" },
                  ] as const
                ).map((opt) => (
                  <Button
                    key={opt.value}
                    type="button"
                    size="sm"
                    variant={
                      bookingSourceFilter === opt.value ? "default" : "outline"
                    }
                    onClick={() => setBookingSourceFilter(opt.value)}
                    className="h-8 shrink-0 px-2.5 text-xs sm:h-7"
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>

              <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:pb-0">
                <span className="mr-1 shrink-0 text-[11px] font-medium text-muted-foreground">
                  Status:
                </span>
                {(
                  [
                    { value: "all", label: "All" },
                    { value: "WON", label: "Won" },
                    { value: "LOST", label: "Lost" },
                    { value: "PENDING", label: "Pending" },
                  ] as const
                ).map((opt) => (
                  <Button
                    key={opt.value}
                    type="button"
                    size="sm"
                    variant={
                      bookingStatusFilter === opt.value ? "default" : "outline"
                    }
                    onClick={() => setBookingStatusFilter(opt.value)}
                    className="h-8 shrink-0 px-2.5 text-xs sm:h-7"
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>

            {/* Booked Codes List */}
            {bookingsLoading ? (
              <div className="rounded-xl border border-zinc-200 bg-card p-8 text-center text-sm text-muted-foreground shadow-sm dark:border-zinc-800">
                Loading tracked booking codes...
              </div>
            ) : (bookingsData?.bookings?.length ?? 0) === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-zinc-200 bg-card p-8 text-center shadow-sm dark:border-zinc-800">
                <Ticket className="size-8 text-muted-foreground" />
                <div className="text-sm font-semibold">
                  No booked codes match this filter yet
                </div>
                <p className="max-w-md text-xs text-muted-foreground">
                  Every real SportyBet booking code created from Chat, Pattern Lab,
                  Live, or Match Detail pages is tracked here automatically and
                  verified against final scores.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {(bookingsData?.bookings ?? []).map((booking) => {
                  const statusMeta = getTrackedCodeStatusMeta(booking.status);
                  const isCodeWon = booking.status === "WON";
                  return (
                    <article
                      key={booking.id}
                      className={`flex min-w-0 flex-col justify-between gap-3 rounded-2xl border bg-card p-3.5 sm:p-4 ${
                        isCodeWon
                          ? "border-emerald-400/80 shadow-md shadow-emerald-500/15 dark:border-emerald-600/80 dark:shadow-emerald-500/10"
                          : "border-zinc-200 shadow-sm dark:border-zinc-800"
                      }`}
                    >
                      <div className="flex min-w-0 flex-col gap-2.5">
                        {/* Header row: Booking Code + Source + Full Code Status */}
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="break-all font-mono text-base font-extrabold tracking-wider text-foreground">
                              {booking.bookingCode}
                            </span>
                            <span
                              className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${getTrackedSourceBadgeClass(booking.source)}`}
                            >
                              {getTrackedSourceLabel(booking.source)}
                            </span>
                          </div>

                          <span
                            className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>

                        {booking.label && (
                          <div className="min-w-0 break-words text-xs font-medium text-muted-foreground">
                            {booking.label}
                          </div>
                        )}

                        {/* Stats strip */}
                        <div className="grid grid-cols-3 gap-2 rounded-xl border border-zinc-200 bg-muted/30 p-2 text-center dark:border-zinc-800">
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground">
                              Total Odds
                            </div>
                            <div className="font-mono text-xs font-bold">
                              {booking.totalOdds.toFixed(2)}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground">
                              Matches Won
                            </div>
                            <div className="font-mono text-xs font-bold">
                              {booking.legsWon}/{booking.totalLegs} legs
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground">
                              Net Profit
                            </div>
                            <div
                              className={`font-mono text-xs font-bold ${
                                booking.status === "WON"
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : booking.status === "LOST"
                                    ? "text-rose-600 dark:text-rose-400"
                                    : "text-muted-foreground"
                              }`}
                            >
                              {booking.status === "PENDING"
                                ? "Pending"
                                : formatSignedUnits(booking.netProfitUnits)}
                            </div>
                          </div>
                        </div>

                        {/* Leg breakdown */}
                        {booking.legs.length > 0 && (
                          <div className="flex flex-col divide-y rounded-xl border border-zinc-200 bg-background/60 dark:border-zinc-800">
                            {booking.legs.map((leg, idx) => (
                              <div
                                key={`${booking.id}_${leg.gameId || idx}_${leg.pick}`}
                                className="flex flex-col gap-1.5 px-2.5 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="min-w-0 flex-1">
                                  {leg.gameId ? (
                                    <Link
                                      href={`/match/${leg.gameId}?from=${encodeURIComponent("/lab?tab=bookings")}`}
                                      className="block truncate font-semibold text-primary hover:underline"
                                    >
                                      {leg.home} vs {leg.away}
                                    </Link>
                                  ) : (
                                    <div className="truncate font-semibold text-foreground">
                                      {leg.home} vs {leg.away}
                                    </div>
                                  )}
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                                    <span className="font-mono font-semibold text-foreground">
                                      {leg.pick}
                                      {leg.market && leg.market !== leg.pick
                                        ? ` (${leg.market})`
                                        : ""}
                                    </span>
                                    <span className="font-mono">
                                      Odd {leg.odd.toFixed(2)}
                                    </span>
                                    {leg.finalScore && (
                                      <span className="font-mono font-bold text-foreground">
                                        FT {leg.finalScore}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <span
                                  className={`inline-flex shrink-0 self-start rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold sm:self-center ${getTrackedLegBadgeClass(leg.status)}`}
                                >
                                  {leg.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Footer: timestamp + Copy Code + Open SportyBet */}
                      <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-[11px] text-muted-foreground">
                          {formatTimestamp(booking.createdAt)}
                        </span>
                        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void copyBookingCode(booking.bookingCode)
                            }
                            className="h-9 w-full gap-1.5 text-xs font-semibold sm:h-8 sm:w-auto"
                          >
                            {copiedCode === booking.bookingCode ? (
                              <Check className="size-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="size-3.5" />
                            )}
                            <span>
                              {copiedCode === booking.bookingCode
                                ? "Copied"
                                : "Copy Code"}
                            </span>
                          </Button>
                          {booking.shareUrl && (
                            <a
                              href={booking.shareUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 sm:h-8 sm:w-auto"
                            >
                              <span>Open SportyBet</span>
                              <ExternalLink className="size-3.5 shrink-0" />
                            </a>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : activeTab === "runs" ? (
          /* TAB 1: RUNS */
          <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-card/60 p-3 shadow-sm sm:p-4 dark:border-zinc-800">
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
              <>
                {(() => {
                  const completedRunsCount = runs.filter(
                    (r) =>
                      r.settlement.totalLegs > 0 &&
                      r.settlement.pendingLegs === 0,
                  ).length;
                  const activeRunsCount = runs.length - completedRunsCount;
                  const filteredRuns = runs.filter((r) => {
                    const done =
                      r.settlement.totalLegs > 0 &&
                      r.settlement.pendingLegs === 0;
                    if (runCompletionFilter === "completed") return done;
                    if (runCompletionFilter === "active") return !done;
                    return true;
                  });

                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-card px-3 py-2 shadow-xs dark:border-zinc-800">
                        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:pb-0">
                          <Button
                            type="button"
                            size="sm"
                            variant={
                              runCompletionFilter === "all"
                                ? "default"
                                : "outline"
                            }
                            onClick={() => setRunCompletionFilter("all")}
                            className="h-8 shrink-0 px-2.5 text-xs sm:h-7"
                          >
                            All Runs ({runs.length})
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={
                              runCompletionFilter === "completed"
                                ? "default"
                                : "outline"
                            }
                            onClick={() => setRunCompletionFilter("completed")}
                            className="h-8 shrink-0 gap-1 px-2.5 text-xs sm:h-7"
                          >
                            <CheckCircle2 className="size-3.5 text-emerald-500" />
                            <span>Completed ({completedRunsCount})</span>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={
                              runCompletionFilter === "active"
                                ? "default"
                                : "outline"
                            }
                            onClick={() => setRunCompletionFilter("active")}
                            className="h-8 shrink-0 px-2.5 text-xs sm:h-7"
                          >
                            In Progress / Pending ({activeRunsCount})
                          </Button>
                        </div>
                        <span className="text-[11px] text-muted-foreground">
                          {completedRunsCount} of {runs.length} runs have all legs
                          played
                        </span>
                      </div>

                      {filteredRuns.length === 0 ? (
                        <div className="rounded-xl border bg-card p-6 text-center text-xs text-muted-foreground">
                          No runs match this completion filter yet.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                          {filteredRuns.map((run) => {
                            const reusedCount = run.analyses.filter(
                              (a) => a.reusedFromWinner,
                            ).length;
                            const freshCount =
                              run.analyses.length - reusedCount;
                            const bookedAnalyses = run.analyses.filter(
                              (a) => a.booking.booking_code,
                            );
                            const runLegs = run.analyses.flatMap(
                              (a) => a.booking.legs,
                            );
                            const runMetrics = extractEvRoi(
                              run.settlement,
                              run,
                              runLegs,
                            );
                            const wonCodesInRun = run.analyses.filter(
                              (a) =>
                                getFullCodeStatus(a.settlement).label ===
                                "CODE WON",
                            ).length;
                            const completionMeta = getRunCompletionMeta(
                              run.settlement,
                            );

                            return (
                              <article
                                key={run.id}
                                className={`flex min-w-0 flex-col justify-between gap-3 rounded-2xl border bg-card p-3.5 sm:p-4 ${
                                  wonCodesInRun > 0
                                    ? "border-emerald-400/80 shadow-md shadow-emerald-500/15 dark:border-emerald-600/80 dark:shadow-emerald-500/10"
                                    : "border-zinc-200 shadow-sm dark:border-zinc-800"
                                }`}
                              >
                                <div className="flex min-w-0 flex-col gap-2.5">
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                      <span
                                        className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-bold ${
                                          run.mode === "FULL_5"
                                            ? "bg-primary/15 text-primary"
                                            : "bg-violet-500/15 text-violet-700 dark:text-violet-400"
                                        }`}
                                      >
                                        {run.mode}
                                      </span>
                                      {run.spec && (
                                        <span className="min-w-0 max-w-full break-words rounded-md border bg-muted/50 px-2 py-0.5 text-[11px] font-medium">
                                          {run.spec}
                                        </span>
                                      )}
                                      <span className="min-w-0 break-all font-mono text-[11px] text-muted-foreground">
                                        {run.id}
                                      </span>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${completionMeta.badgeClass}`}
                                      >
                                        {completionMeta.isCompleted && (
                                          <CheckCircle2 className="size-3 shrink-0" />
                                        )}
                                        <span>{completionMeta.label}</span>
                                      </span>
                                      <span
                                        className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold ${getSettlementBadgeClass(run.settlement.status)}`}
                                      >
                                        {run.settlement.status}
                                        {run.settlement.settledLegs > 0
                                          ? ` (${run.settlement.hitRatePct}%)`
                                          : ""}
                                      </span>
                                    </div>
                                  </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="min-w-0 break-words">
                            {run.dayLabel || formatTimestamp(run.createdAt)}
                          </span>
                          <span>
                            {run.analyses.length} codes ({reusedCount} reused |{" "}
                            {freshCount} new)
                          </span>
                          <span className="font-mono font-medium text-emerald-700 dark:text-emerald-400">
                            Full Codes Won:{" "}
                            {
                              run.analyses.filter(
                                (a) =>
                                  getFullCodeStatus(a.settlement).label ===
                                  "CODE WON",
                              ).length
                            }
                            /{run.analyses.length}
                          </span>
                          <span className="font-mono">
                            Matches Won: {run.settlement.wonLegs}/
                            {run.settlement.totalLegs} ({run.settlement.lostLegs}L,{" "}
                            {run.settlement.pendingLegs}P)
                          </span>
                        </div>

                        {(typeof runMetrics.roiPct === "number" ||
                          typeof runMetrics.netProfitUnits === "number" ||
                          typeof runMetrics.avgOdd === "number" ||
                          typeof runMetrics.evPct === "number") && (
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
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
                                Net {formatSignedUnits(runMetrics.netProfitUnits)}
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

                        {/* Booking codes list */}
                        <div className="flex flex-wrap gap-1.5">
                          {bookedAnalyses.length > 0 ? (
                            bookedAnalyses.map((item) => {
                              const code = item.booking.booking_code!;
                              return (
                                <div
                                  key={item.id}
                                  className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg border bg-muted/30 px-2 py-1 text-[11px]"
                                >
                                  <span className="min-w-0 break-words font-medium text-muted-foreground">
                                    {getShortLeague(item.league)} #{item.position}{" "}
                                    {item.market}:
                                  </span>
                                  {item.booking.share_url ? (
                                    <a
                                      href={item.booking.share_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex shrink-0 items-center gap-1 font-mono font-bold text-primary hover:underline"
                                    >
                                      <span>{code}</span>
                                      <ExternalLink className="size-3" />
                                    </a>
                                  ) : (
                                    <span className="shrink-0 font-mono font-bold">
                                      {code}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void copyBookingCode(code)}
                                    className="ml-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                                    title="Copy booking code"
                                    aria-label={`Copy booking code ${code}`}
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

                      <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-[11px] text-muted-foreground">
                          {formatTimestamp(run.createdAt)}
                        </span>
                        <Link
                          href={`/lab/${run.id}`}
                          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 sm:h-8 sm:w-auto"
                        >
                          <span>Open Detail Page</span>
                          <ArrowRight className="size-3.5" />
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
                      )}
                    </>
                  );
                })()}
              </>
            )}
          </section>
        ) : activeTab === "rankings" ? (
          /* TAB 2: RANKINGS */
          <section className="flex flex-col gap-3">
            <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs font-medium text-muted-foreground">
                Strategy Leaderboard ranked by verified settlement wins
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:flex sm:items-center">
                <Button
                  type="button"
                  size="sm"
                  variant={rankSort === "all_time" ? "default" : "outline"}
                  onClick={() => setRankSort("all_time")}
                  className="h-9 text-xs sm:h-8"
                >
                  All-Time Wins
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={rankSort === "today" ? "default" : "outline"}
                  onClick={() => setRankSort("today")}
                  className="h-9 text-xs sm:h-8"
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
              <>
                {/* Mobile Cards (< md) */}
                <div className="grid gap-2.5 md:hidden">
                  {rankedStrategies.map((s: StrategyRecord, idx: number) => {
                    const reuseInfo = reuseResults[s.id];
                    const isReusing = reusingId === s.id;
                    const sMetrics = extractEvRoi(s);
                    return (
                      <article
                        key={s.id}
                        className="flex min-w-0 flex-col gap-3 rounded-xl border border-zinc-200 bg-card p-3.5 shadow-sm dark:border-zinc-800"
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/15 font-mono text-xs font-bold text-primary">
                            #{idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="min-w-0 break-words text-sm font-semibold">
                                {s.name}
                              </span>
                              {s.lastRunWorked100 && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                  <ShieldCheck className="size-3" />
                                  100% Reused
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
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
                              <span>Conf: {s.confidence}%</span>
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="min-w-0 rounded-lg border bg-muted/30 px-2.5 py-1.5 text-center">
                            <div className="text-[10px] text-muted-foreground">
                              All-Time
                            </div>
                            <div className="font-mono text-xs font-bold">
                              {s.allTimeWins}/{s.allTimeRuns} ({s.allTimeWinRate}%)
                            </div>
                          </div>
                          <div className="min-w-0 rounded-lg border bg-muted/30 px-2.5 py-1.5 text-center">
                            <div className="text-[10px] text-muted-foreground">
                              Today
                            </div>
                            <div className="font-mono text-xs font-bold">
                              {s.todayWins}/{s.todayRuns} ({s.todayWinRate}%)
                            </div>
                          </div>
                        </div>

                        {(typeof sMetrics.roiPct === "number" ||
                          typeof sMetrics.netProfitUnits === "number" ||
                          typeof sMetrics.avgOdd === "number" ||
                          typeof sMetrics.evPct === "number") && (
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                            {typeof sMetrics.roiPct === "number" && (
                              <span
                                className={`rounded border px-1.5 py-0.5 font-semibold ${getProfitBadgeClass(sMetrics.roiPct)}`}
                              >
                                ROI {formatSignedPct(sMetrics.roiPct)}
                              </span>
                            )}
                            {typeof sMetrics.netProfitUnits === "number" && (
                              <span
                                className={`rounded border px-1.5 py-0.5 font-semibold ${getProfitBadgeClass(sMetrics.netProfitUnits)}`}
                              >
                                {formatSignedUnits(sMetrics.netProfitUnits)}
                              </span>
                            )}
                            {typeof sMetrics.avgOdd === "number" && (
                              <span className="rounded border border-zinc-200 bg-muted/40 px-1.5 py-0.5 text-muted-foreground dark:border-zinc-800">
                                Avg {sMetrics.avgOdd.toFixed(2)}
                              </span>
                            )}
                            {typeof sMetrics.evPct === "number" && (
                              <span
                                className={`rounded border px-1.5 py-0.5 font-semibold ${getProfitBadgeClass(sMetrics.evPct)}`}
                              >
                                EV {formatSignedPct(sMetrics.evPct)}
                              </span>
                            )}
                          </div>
                        )}

                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isReusing}
                          onClick={() => void handleReuseStrategy(s.id, s.name)}
                          className="h-10 w-full gap-1.5 text-xs font-semibold"
                        >
                          {isReusing ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Repeat className="size-3.5" />
                          )}
                          <span>Reuse &amp; Book New</span>
                        </Button>

                        {reuseInfo && (
                          <div className="flex min-w-0 flex-col gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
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
                                <div className="flex flex-wrap items-center gap-2">
                                  {reuseInfo.shareUrl && (
                                    <a
                                      href={reuseInfo.shareUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex h-8 items-center gap-1 rounded-md border bg-background px-2.5 font-medium text-primary hover:bg-muted"
                                    >
                                      <span>SportyBet Slip</span>
                                      <ExternalLink className="size-3" />
                                    </a>
                                  )}
                                  {reuseInfo.runId && (
                                    <Link
                                      href={`/lab/${reuseInfo.runId}`}
                                      className="inline-flex h-8 items-center gap-1 font-medium text-primary hover:underline"
                                    >
                                      <span>Run Detail</span>
                                      <ArrowRight className="size-3" />
                                    </Link>
                                  )}
                                </div>
                              </>
                            ) : (
                              <span className="break-words text-amber-700 dark:text-amber-400">
                                {reuseInfo.error || "No bookable upcoming match found."}
                              </span>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>

                {/* Desktop Table (md+) */}
                <div className="hidden overflow-x-auto rounded-xl border bg-card shadow-xs md:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        <th className="w-12 px-3 py-2.5">#</th>
                        <th className="px-3 py-2.5">Strategy</th>
                        <th className="px-3 py-2.5">Scope</th>
                        <th className="px-3 py-2.5 text-right">All-Time</th>
                        <th className="px-3 py-2.5 text-right">Today</th>
                        <th className="w-40 px-3 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {rankedStrategies.map((s: StrategyRecord, idx: number) => {
                        const reuseInfo = reuseResults[s.id];
                        const isReusing = reusingId === s.id;
                        const sMetrics = extractEvRoi(s);
                        return (
                          <React.Fragment key={s.id}>
                            <tr className="transition-colors hover:bg-muted/20">
                              <td className="px-3 py-3 align-middle">
                                <span className="inline-flex size-7 items-center justify-center rounded-lg bg-primary/15 font-mono text-xs font-bold text-primary">
                                  #{idx + 1}
                                </span>
                              </td>
                              <td className="px-3 py-3 align-middle">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-sm text-foreground">
                                    {s.name}
                                  </span>
                                  {s.lastRunWorked100 && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                      <ShieldCheck className="size-3" />
                                      100% Reused
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <span>Confidence: {s.confidence}%</span>
                                  {typeof sMetrics.roiPct === "number" && (
                                    <span
                                      className={`rounded border px-1.5 py-0.2 font-mono text-[10px] font-semibold ${getProfitBadgeClass(sMetrics.roiPct)}`}
                                    >
                                      ROI {formatSignedPct(sMetrics.roiPct)}
                                    </span>
                                  )}
                                  {typeof sMetrics.netProfitUnits === "number" && (
                                    <span
                                      className={`rounded border px-1.5 py-0.2 font-mono text-[10px] font-semibold ${getProfitBadgeClass(sMetrics.netProfitUnits)}`}
                                    >
                                      {formatSignedUnits(sMetrics.netProfitUnits)}
                                    </span>
                                  )}
                                  {typeof sMetrics.avgOdd === "number" && (
                                    <span className="rounded border border-zinc-200 bg-muted/40 px-1.5 py-0.2 font-mono text-[10px] dark:border-zinc-800">
                                      Avg {sMetrics.avgOdd.toFixed(2)}
                                    </span>
                                  )}
                                  {typeof sMetrics.evPct === "number" && (
                                    <span
                                      className={`rounded border px-1.5 py-0.2 font-mono text-[10px] font-semibold ${getProfitBadgeClass(sMetrics.evPct)}`}
                                    >
                                      EV {formatSignedPct(sMetrics.evPct)}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3 align-middle">
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                  <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                                    {getShortLeague(s.league)}
                                  </span>
                                  <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono font-semibold text-primary">
                                    Pos #{s.position}
                                  </span>
                                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
                                    {s.market}
                                  </span>
                                  <span className="rounded border px-1.5 py-0.5 text-muted-foreground">
                                    {TIMEFRAME_META[s.timeframe]?.short ?? s.timeframe}
                                  </span>
                                </div>
                              </td>
                              <td className="px-3 py-3 text-right align-middle font-mono font-bold">
                                {s.allTimeWins}/{s.allTimeRuns} ({s.allTimeWinRate}%)
                              </td>
                              <td className="px-3 py-3 text-right align-middle font-mono font-bold">
                                {s.todayWins}/{s.todayRuns} ({s.todayWinRate}%)
                              </td>
                              <td className="px-3 py-3 text-right align-middle">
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
                              </td>
                            </tr>
                            {reuseInfo && (
                              <tr className="bg-muted/30">
                                <td colSpan={6} className="px-4 py-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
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
                                        {reuseInfo.error ||
                                          "No bookable upcoming match found."}
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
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
                      className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-amber-500/30 bg-card p-3.5 shadow-xs sm:p-4"
                    >
                      <div className="flex min-w-0 flex-col gap-2.5">
                        <div className="flex min-w-0 items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="break-words text-sm font-semibold">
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
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground">
                              Booking Code
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1">
                              <a
                                href={item.shareUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex max-w-full items-center gap-1 truncate font-mono text-xs font-bold text-primary hover:underline"
                              >
                                <span className="truncate">{item.bookingCode}</span>
                                <ExternalLink className="size-3 shrink-0" />
                              </a>
                              <button
                                type="button"
                                onClick={() => void copyBookingCode(item.bookingCode)}
                                className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                                title="Copy booking code"
                                aria-label={`Copy booking code ${item.bookingCode}`}
                              >
                                {copiedCode === item.bookingCode ? (
                                  <Check className="size-3 text-emerald-500" />
                                ) : (
                                  <Copy className="size-3" />
                                )}
                              </button>
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground">
                              Legs Won
                            </div>
                            <div className="mt-0.5 font-mono text-xs font-bold">
                              {item.wonLegs}/{item.totalLegs}
                            </div>
                          </div>
                          <div className="min-w-0">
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
                            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                          >
                            <span>View Original Run</span>
                            <ExternalLink className="size-3" />
                          </Link>
                        </div>

                        {reuseInfo && (
                          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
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
                                    className="inline-flex h-8 items-center gap-1 rounded-md border bg-background px-2.5 font-semibold text-primary hover:bg-muted"
                                  >
                                    <span>Open SportyBet</span>
                                    <ExternalLink className="size-3" />
                                  </a>
                                )}
                              </>
                            ) : (
                              <span className="break-words text-amber-700 dark:text-amber-400">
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
                        className="h-10 w-full gap-1.5 text-xs font-semibold sm:h-9"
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
          <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-card/60 p-3 shadow-sm sm:p-4 dark:border-zinc-800">
            {/* Timeframe summary cards */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3">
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
                    className={`flex min-w-0 flex-col gap-2 rounded-2xl border p-3.5 text-left transition-colors sm:p-4 ${
                      isSelected
                        ? "border-primary bg-primary/5"
                        : "bg-card hover:bg-muted/30"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{meta.label}</span>
                      <span className="shrink-0 font-mono text-xs font-bold text-primary">
                        {entry?.winRatePct ?? 0}% win
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">{meta.desc}</div>
                    <div className="mt-1 grid grid-cols-3 gap-2 border-t pt-2 text-center">
                      <div className="min-w-0">
                        <div className="text-[10px] text-muted-foreground">
                          Strategies
                        </div>
                        <div className="font-mono text-xs font-bold">
                          {entry?.strategies ?? 0}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] text-muted-foreground">
                          Avg Conf
                        </div>
                        <div className="font-mono text-xs font-bold">
                          {entry?.avgConfidence ?? 0}%
                        </div>
                      </div>
                      <div className="min-w-0">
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
            <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:pb-0">
                <Button
                  type="button"
                  size="sm"
                  variant={timeframeFilter === "ALL" ? "default" : "outline"}
                  onClick={() => setTimeframeFilter("ALL")}
                  className="h-9 shrink-0 px-3 text-xs sm:h-7 sm:px-2.5"
                >
                  All Timeframes
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={timeframeFilter === "daily" ? "default" : "outline"}
                  onClick={() => setTimeframeFilter("daily")}
                  className="h-9 shrink-0 px-3 text-xs sm:h-7 sm:px-2.5"
                >
                  Daily (Today)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={timeframeFilter === "mid_week" ? "default" : "outline"}
                  onClick={() => setTimeframeFilter("mid_week")}
                  className="h-9 shrink-0 px-3 text-xs sm:h-7 sm:px-2.5"
                >
                  Mid-Week (3d)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={timeframeFilter === "all_7d" ? "default" : "outline"}
                  onClick={() => setTimeframeFilter("all_7d")}
                  className="h-9 shrink-0 px-3 text-xs sm:h-7 sm:px-2.5"
                >
                  All 7 Days
                </Button>
              </div>

              <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:pb-0">
                {LEAGUE_OPTIONS.map((opt) => (
                  <Button
                    key={opt.value}
                    type="button"
                    size="sm"
                    variant={leagueFilter === opt.value ? "default" : "outline"}
                    onClick={() => setLeagueFilter(opt.value)}
                    className="h-9 shrink-0 px-3 text-xs sm:h-7 sm:px-2.5"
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
              <>
                {/* Mobile Cards (< md) */}
                <div className="grid grid-cols-1 gap-2.5 md:hidden">
                  {filteredTimeframeStrategies.map((s) => (
                    <article
                      key={s.id}
                      className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-3.5 shadow-xs"
                    >
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="break-words text-sm font-semibold">
                            {s.name}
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
                          </div>
                        </div>
                        <span className="shrink-0 rounded-md bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                          {s.confidence}%
                        </span>
                      </div>

                      {s.timeframeStats && (
                        <div className="grid grid-cols-3 gap-1.5 rounded-lg border bg-muted/30 p-2 text-center font-mono text-[11px]">
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground">Daily</div>
                            <div className="font-bold">
                              {s.timeframeStats.daily.hitRatePct}%
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground">3-Day</div>
                            <div className="font-bold">
                              {s.timeframeStats.mid_week.hitRatePct}%
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10px] text-muted-foreground">7-Day</div>
                            <div className="font-bold">
                              {s.timeframeStats.all_7d.hitRatePct}%
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[11px] text-muted-foreground">
                        <span className="font-mono">
                          All-Time: {s.allTimeWins}/{s.allTimeRuns} ({s.allTimeWinRate}%)
                        </span>
                        <span className="font-mono">
                          Today: {s.todayWins}/{s.todayRuns} ({s.todayWinRate}%)
                        </span>
                      </div>
                    </article>
                  ))}
                </div>

                {/* Desktop Table (md+) */}
                <div className="hidden overflow-x-auto rounded-xl border bg-card shadow-xs md:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        <th className="px-3 py-2.5">Strategy</th>
                        <th className="px-3 py-2.5">Scope</th>
                        <th className="px-3 py-2.5 text-right">Conf</th>
                        <th className="px-3 py-2.5 text-right">Daily / 3d / 7d</th>
                        <th className="px-3 py-2.5 text-right">All-Time</th>
                        <th className="px-3 py-2.5 text-right">Today</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {filteredTimeframeStrategies.map((s) => (
                        <tr key={s.id} className="transition-colors hover:bg-muted/20">
                          <td className="px-3 py-2.5 align-middle font-semibold text-foreground">
                            {s.name}
                          </td>
                          <td className="px-3 py-2.5 align-middle">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                                {getShortLeague(s.league)}
                              </span>
                              <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono font-semibold text-primary">
                                Pos #{s.position}
                              </span>
                              <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
                                {s.market}
                              </span>
                              <span className="rounded border px-1.5 py-0.5 text-muted-foreground">
                                {TIMEFRAME_META[s.timeframe]?.short ?? s.timeframe}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right align-middle">
                            <span className="rounded-md bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                              {s.confidence}%
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right align-middle font-mono text-[11px]">
                            {s.timeframeStats ? (
                              <span>
                                {s.timeframeStats.daily.hitRatePct}% |{" "}
                                {s.timeframeStats.mid_week.hitRatePct}% |{" "}
                                {s.timeframeStats.all_7d.hitRatePct}%
                              </span>
                            ) : (
                              <span className="text-muted-foreground">-</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right align-middle font-mono font-semibold">
                            {s.allTimeWins}/{s.allTimeRuns} ({s.allTimeWinRate}%)
                          </td>
                          <td className="px-3 py-2.5 text-right align-middle font-mono font-semibold">
                            {s.todayWins}/{s.todayRuns} ({s.todayWinRate}%)
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        )}
      </main>

      <MobileBottomNav />
    </div>
  );
}
