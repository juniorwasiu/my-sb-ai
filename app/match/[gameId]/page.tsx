"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  History,
  Loader2,
  Radio,
  RefreshCw,
  ShieldCheck,
  Swords,
  Ticket,
  Trophy,
} from "lucide-react";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import type { MatchOdds } from "@/lib/scraper-store";

interface MatchDetailRecord {
  event_id?: string;
  game_id: string;
  league: string;
  match_date: string;
  match_time: string;
  home_team: string;
  away_team: string;
  score: string | null;
  ht_score: string | null;
  match_status?: string;
  played_seconds?: string | null;
  status: "LIVE" | "UPCOMING" | "COMPLETED";
  odds: MatchOdds | null;
  updated_at?: string;
  position: number;
  round_size: number;
}

interface DoubleChanceOption {
  code: string;
  label: string;
  hit: boolean | null;
}

interface DoubleChanceInfo {
  has_score: boolean;
  outcome: "HOME" | "DRAW" | "AWAY" | "PENDING";
  result_code: "H" | "D" | "A" | "-";
  total_goals: number | null;
  over_2_5: boolean | null;
  btts: boolean | null;
  options: DoubleChanceOption[];
}

interface PositionRoundItem {
  date: string;
  time: string;
  league: string;
  position: number;
  round_size: number;
  game_id: string;
  home_team: string;
  away_team: string;
  score: string;
  correct_score: string;
  ht_score: string | null;
  result_code: "H" | "D" | "A" | "-";
  outcome: string;
  total_goals: number;
}

interface StreakInfo {
  currentStreak: number;
  currentDrought: number;
  longestStreak: number;
}

interface PositionTrackPayload {
  league_filter: string;
  position: number;
  rounds_analyzed: number;
  back_to_back_sequence: {
    legend: string;
    hda: string;
    hda_with_scores: string;
    double_chance_12: string;
    top_correct_scores: { score: string; count: number }[];
  };
  summary: {
    home_wins: number;
    home_win_pct: number;
    draws: number;
    draw_pct: number;
    away_wins: number;
    away_win_pct: number;
    dc_1X_pct: number;
    dc_12_pct: number;
    dc_X2_pct: number;
    over_2_5_pct: number;
    btts_pct: number;
    avg_total_goals: number;
  };
  streaks: {
    home_win: StreakInfo;
    draw: StreakInfo;
    away_win: StreakInfo;
    dc_12_home_or_away: StreakInfo;
    over_2_5: StreakInfo;
    btts_gg: StreakInfo;
  };
  rounds: PositionRoundItem[];
}

interface H2HRecentMatch {
  game_id: string;
  league: string;
  match_date: string;
  match_time: string;
  home_team: string;
  away_team: string;
  score: string;
  ht_score: string | null;
  result_code: string;
  correct_score: string;
}

interface H2HPayload {
  matches_analyzed: number;
  avg_total_goals: number;
  over_2_5_count: number;
  over_2_5_pct: number;
  btts_count: number;
  btts_pct: number;
  home_wins: number;
  draws: number;
  away_wins: number;
  dc_1X_pct: number;
  dc_12_pct: number;
  dc_X2_pct: number;
  sequence_hda_newest_first: string;
  correct_score_counts: { score: string; count: number }[];
  team?: string;
  wins?: number;
  losses?: number;
  win_pct?: number;
  recent_matches: H2HRecentMatch[];
}

interface MatchDetailApiResponse {
  found: boolean;
  error?: string;
  source?: "LIVE" | "UPCOMING" | "RESULT";
  updated_at?: string | null;
  match?: MatchDetailRecord;
  double_chance?: DoubleChanceInfo;
  position_track?: PositionTrackPayload;
  h2h?: H2HPayload;
}

function formatDateWithWeekday(dateISO: string): string {
  const parts = dateISO.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateISO;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const day = d.toLocaleDateString("en-US", { weekday: "short" });
  const month = d.toLocaleDateString("en-US", { month: "short" });
  return `${day}, ${parts[2]} ${month} (${dateISO})`;
}

function formatDateCompact(dateISO: string): string {
  const parts = dateISO.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateISO;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const day = d.toLocaleDateString("en-US", { weekday: "short" });
  const month = d.toLocaleDateString("en-US", { month: "short" });
  return `${day}, ${parts[2]} ${month}`;
}

function getResultBadgeClass(code: string): string {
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

interface QuickBookState {
  pick: string;
  loading: boolean;
  bookingCode?: string | null;
  shareUrl?: string | null;
  totalOdds?: number;
  error?: string | null;
}

const QUICK_BOOK_MARKETS = [
  { pick: "1X", label: "1X (Home or Draw)" },
  { pick: "12", label: "12 (Home or Away)" },
  { pick: "X2", label: "X2 (Draw or Away)" },
  { pick: "Over 2.5", label: "Over 2.5" },
  { pick: "1", label: "1 (Home)" },
  { pick: "2", label: "2 (Away)" },
  { pick: "GG", label: "BTTS (GG)" },
] as const;

export default function MatchDetailPage() {
  const params = useParams<{ gameId: string }>();
  const router = useRouter();
  const gameId = typeof params?.gameId === "string" ? params.gameId : "";

  const [fromPath, setFromPath] = React.useState<string | null>(null);
  const [data, setData] = React.useState<MatchDetailApiResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [bookState, setBookState] = React.useState<QuickBookState | null>(null);
  const [copiedCode, setCopiedCode] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  React.useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const rawFrom = sp.get("from");
      if (rawFrom && rawFrom.startsWith("/") && !rawFrom.startsWith("//")) {
        setFromPath(rawFrom);
      }
    } catch {
      // Ignore URL parsing errors
    }
  }, []);

  const handleBackNavigation = React.useCallback(() => {
    if (fromPath) {
      if (typeof window !== "undefined" && window.history.length > 1) {
        router.back();
        return;
      }
      router.push(fromPath);
      return;
    }
    router.push(data?.match?.status === "COMPLETED" ? "/results" : "/live");
  }, [fromPath, router, data?.match?.status]);

  const fetchMatch = React.useCallback(
    async (isManual = false) => {
      if (!gameId || inFlightRef.current) return;
      inFlightRef.current = true;
      if (isManual) setRefreshing(true);
      try {
        const res = await fetch(
          `/api/scraper/match/${encodeURIComponent(gameId)}`,
          { cache: "no-store" },
        );
        const json = (await res.json()) as MatchDetailApiResponse;
        setData(json);
      } catch {
        setData({ found: false, error: "Failed to load match details." });
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [gameId],
  );

  React.useEffect(() => {
    void fetchMatch();
  }, [fetchMatch]);

  const isLive = data?.match?.status === "LIVE";

  React.useEffect(() => {
    if (!isLive) return;

    let timer: number | null = null;

    const startPolling = () => {
      if (timer !== null) return;
      timer = window.setInterval(() => {
        if (!document.hidden) {
          void fetchMatch(false);
        }
      }, 5000);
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
        void fetchMatch(false);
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
  }, [isLive, fetchMatch]);

  const handleCopyCode = async (code: string) => {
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

  const handleQuickBook = async (pick: string) => {
    if (!data?.match) return;
    const m = data.match;
    setBookState({
      pick,
      loading: true,
      bookingCode: null,
      shareUrl: null,
      error: null,
    });
    try {
      const res = await fetch("/api/scraper/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "match",
          label: `${m.home_team} vs ${m.away_team} (${pick})`,
          selections: [
            {
              event_id: m.event_id,
              game_id: m.game_id,
              league: m.league,
              position: m.position,
              home_team: m.home_team,
              away_team: m.away_team,
              status: "UPCOMING",
              match_time: m.match_time,
              pick,
            },
          ],
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        booking_code?: string;
        share_url?: string;
        total_odds?: number;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.booking_code) {
        setBookState({
          pick,
          loading: false,
          error: json.error || "Could not book this market right now.",
        });
        return;
      }
      setBookState({
        pick,
        loading: false,
        bookingCode: json.booking_code ?? null,
        shareUrl: json.share_url ?? null,
        totalOdds: json.total_odds,
        error: null,
      });
    } catch {
      setBookState({
        pick,
        loading: false,
        error: "Network error while booking slip.",
      });
    }
  };

  const match = data?.match;
  const dc = data?.double_chance;
  const track = data?.position_track;
  const h2h = data?.h2h;
  const hdaLetters = (track?.back_to_back_sequence?.hda || "")
    .split(/\s+/)
    .filter(Boolean);

  const backLabel = fromPath?.startsWith("/lab/")
    ? "Back to Run"
    : fromPath?.startsWith("/lab")
      ? "Pattern Lab"
      : match?.status === "COMPLETED"
        ? "Results"
        : "Live";

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={handleBackNavigation}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            <span>{backLabel}</span>
          </button>
          <div className="min-w-0 truncate text-sm font-semibold">
            Match #{gameId || "..."}
          </div>
          <div className="hidden md:block">
            <AppNav />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchMatch(true)}
            disabled={refreshing}
            className="h-8 gap-1.5 px-2.5 text-xs"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 overflow-x-hidden px-3 py-4 pb-20 sm:px-4 md:pb-6">
        {loading ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            Loading match details...
          </div>
        ) : !data?.found || !match ? (
          <div className="flex flex-col items-center gap-4 rounded-xl border bg-card p-8 text-center">
            <div className="text-base font-semibold">Match Not Found</div>
            <p className="max-w-md text-xs text-muted-foreground">
              {data?.error ||
                "This match ID was not found in the current live feed or 7-day results window."}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {fromPath && (
                <button
                  type="button"
                  onClick={handleBackNavigation}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground"
                >
                  <ArrowLeft className="size-3.5" />
                  <span>{backLabel}</span>
                </button>
              )}
              <Link
                href="/live"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium ${
                  fromPath
                    ? "border hover:bg-muted"
                    : "bg-primary text-primary-foreground"
                }`}
              >
                <Radio className="size-3.5" />
                Open Live Matches
              </Link>
              <Link
                href="/results"
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-muted"
              >
                <Trophy className="size-3.5" />
                Open 7-Day Results
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Hero Card */}
            <section className="rounded-2xl border bg-card p-4 shadow-xs sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md bg-primary/15 px-2 py-0.5 font-mono text-[11px] font-bold text-primary">
                    Pos #{match.position}
                    {match.round_size > 1 ? ` / ${match.round_size}` : ""}
                  </span>
                  <span className="font-medium text-foreground">{match.league}</span>
                </div>

                {match.status === "LIVE" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-red-600 dark:text-red-400">
                    <span className="size-1.5 animate-pulse rounded-full bg-red-500" />
                    LIVE {match.match_status ? `(${match.match_status})` : ""}
                    {match.played_seconds ? ` ${match.played_seconds}` : ""}
                  </span>
                ) : match.status === "COMPLETED" ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                    COMPLETED (FT)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                    UPCOMING
                  </span>
                )}
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="size-3.5" />
                  {formatDateWithWeekday(match.match_date)}
                </span>
                <span className="inline-flex items-center gap-1 font-mono">
                  <Clock className="size-3.5" />
                  {match.match_time}
                </span>
                <span className="font-mono text-[11px]">ID: #{match.game_id}</span>
              </div>

              {/* Teams & Score */}
              <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl bg-muted/40 px-3 py-4 sm:px-6">
                <div className="min-w-0 text-right">
                  <div className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                    Home
                  </div>
                  <div className="mt-0.5 break-words text-base font-bold sm:text-xl">
                    {match.home_team}
                  </div>
                </div>

                <div className="flex flex-col items-center justify-center px-2">
                  {match.status === "UPCOMING" ? (
                    <span className="rounded-lg border bg-background px-3 py-1.5 font-mono text-sm font-bold text-muted-foreground sm:text-base">
                      VS
                    </span>
                  ) : (
                    <>
                      <span className="rounded-lg bg-foreground px-3.5 py-1.5 font-mono text-xl font-extrabold text-background sm:text-2xl">
                        {match.score ?? "0-0"}
                      </span>
                      {match.ht_score && (
                        <span className="mt-1 font-mono text-[11px] text-muted-foreground">
                          HT: {match.ht_score}
                        </span>
                      )}
                    </>
                  )}
                </div>

                <div className="min-w-0 text-left">
                  <div className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
                    Away
                  </div>
                  <div className="mt-0.5 break-words text-base font-bold sm:text-xl">
                    {match.away_team}
                  </div>
                </div>
              </div>

              {/* Double Chance Outcome Pills */}
              {dc && (
                <div className="mt-4 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
                      <ShieldCheck className="size-3.5" />
                      Double Chance Markets
                    </span>
                    {dc.has_score && (
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                        <span className="rounded bg-muted px-2 py-0.5">
                          Goals: {dc.total_goals}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 ${
                            dc.over_2_5
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {dc.over_2_5 ? "Over 2.5" : "Under 2.5"}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 ${
                            dc.btts
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {dc.btts ? "BTTS: Yes" : "BTTS: No"}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {dc.options.map((opt) => (
                      <div
                        key={opt.code}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium ${
                          opt.hit === true
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                            : opt.hit === false
                              ? "border-border bg-muted/30 text-muted-foreground opacity-65"
                              : "border-border bg-background text-foreground"
                        }`}
                      >
                        <span>{opt.label}</span>
                        <span className="font-mono text-[11px] font-bold">
                          {opt.hit === true
                            ? "WON"
                            : opt.hit === false
                              ? "LOST"
                              : "OPEN"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {/* Quick 1-Click Book Now for Upcoming Matches */}
              {match.status === "UPCOMING" && (
                <div className="mt-4 flex flex-col gap-2.5 rounded-xl border border-primary/25 bg-primary/5 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Ticket className="size-4 text-primary" />
                      Book Now (1-Click SportyBet Code)
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Select a market to generate a live booking code
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_BOOK_MARKETS.map((opt) => (
                      <Button
                        key={opt.pick}
                        type="button"
                        size="sm"
                        variant={bookState?.pick === opt.pick ? "default" : "outline"}
                        disabled={bookState?.loading}
                        onClick={() => void handleQuickBook(opt.pick)}
                        className="h-8 px-2.5 text-xs"
                      >
                        {bookState?.loading && bookState.pick === opt.pick ? (
                          <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                        ) : null}
                        {opt.label}
                      </Button>
                    ))}
                  </div>

                  {bookState?.bookingCode && (
                    <div className="flex flex-col gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          SportyBet Code:
                        </span>
                        <span className="font-mono text-sm font-extrabold tracking-wider text-foreground">
                          {bookState.bookingCode}
                        </span>
                        {typeof bookState.totalOdds === "number" && (
                          <span className="font-mono text-muted-foreground">
                            Odd {bookState.totalOdds.toFixed(2)}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleCopyCode(bookState.bookingCode!)}
                          className="h-8 gap-1.5 px-2.5 text-xs"
                        >
                          {copiedCode === bookState.bookingCode ? (
                            <Check className="size-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="size-3.5" />
                          )}
                          <span>
                            {copiedCode === bookState.bookingCode ? "Copied" : "Copy Code"}
                          </span>
                        </Button>
                        {bookState.shareUrl && (
                          <a
                            href={bookState.shareUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90"
                          >
                            <span>Open SportyBet</span>
                            <ExternalLink className="size-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {bookState?.error && (
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-400">
                      {bookState.error}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Main 2-column responsive grid */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Odds Breakdown Card */}
              <section className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <BarChart3 className="size-4 text-primary" />
                    Odds Breakdown
                  </h2>
                  <span className="text-[11px] text-muted-foreground">
                    1X2 & Over/Under {match.odds?.goals_line ?? 2.5}
                  </span>
                </div>

                {match.odds &&
                (match.odds.home_win || match.odds.draw || match.odds.away_win || match.odds.over) ? (
                  <div className="flex flex-col gap-3">
                    <div>
                      <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                        1X2 Full Time
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                          <div className="text-[11px] text-muted-foreground">1 (Home)</div>
                          <div className="mt-0.5 font-mono text-base font-bold">
                            {match.odds.home_win?.toFixed(2) ?? "-"}
                          </div>
                        </div>
                        <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                          <div className="text-[11px] text-muted-foreground">X (Draw)</div>
                          <div className="mt-0.5 font-mono text-base font-bold">
                            {match.odds.draw?.toFixed(2) ?? "-"}
                          </div>
                        </div>
                        <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                          <div className="text-[11px] text-muted-foreground">2 (Away)</div>
                          <div className="mt-0.5 font-mono text-base font-bold">
                            {match.odds.away_win?.toFixed(2) ?? "-"}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                        Total Goals (Line {match.odds.goals_line ?? 2.5})
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                          <div className="text-[11px] text-muted-foreground">
                            Over {match.odds.goals_line ?? 2.5}
                          </div>
                          <div className="mt-0.5 font-mono text-base font-bold">
                            {match.odds.over?.toFixed(2) ?? "-"}
                          </div>
                        </div>
                        <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                          <div className="text-[11px] text-muted-foreground">
                            Under {match.odds.goals_line ?? 2.5}
                          </div>
                          <div className="mt-0.5 font-mono text-base font-bold">
                            {match.odds.under?.toFixed(2) ?? "-"}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed p-5 text-center text-xs text-muted-foreground">
                    Odds snapshot is not available for this match.
                  </div>
                )}
              </section>

              {/* 7-Day Head-to-Head Card */}
              <section className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <Swords className="size-4 text-amber-500" />
                    7-Day Head-to-Head
                  </h2>
                  <span className="text-[11px] text-muted-foreground">
                    {h2h?.matches_analyzed ?? 0} meetings in last 7 days
                  </span>
                </div>

                {!h2h || h2h.matches_analyzed === 0 ? (
                  <div className="rounded-xl border border-dashed p-5 text-center text-xs text-muted-foreground">
                    No completed meetings between {match.home_team} and{" "}
                    {match.away_team} in the last 7 days.
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                        <div className="truncate text-[11px] text-muted-foreground">
                          {match.home_team} W
                        </div>
                        <div className="mt-0.5 font-mono text-base font-bold text-emerald-600 dark:text-emerald-400">
                          {h2h.wins ?? h2h.home_wins}
                        </div>
                      </div>
                      <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                        <div className="text-[11px] text-muted-foreground">Draws</div>
                        <div className="mt-0.5 font-mono text-base font-bold text-amber-600 dark:text-amber-400">
                          {h2h.draws}
                        </div>
                      </div>
                      <div className="rounded-xl border bg-muted/30 p-2.5 text-center">
                        <div className="truncate text-[11px] text-muted-foreground">
                          {match.away_team} W
                        </div>
                        <div className="mt-0.5 font-mono text-base font-bold text-sky-600 dark:text-sky-400">
                          {h2h.losses ?? h2h.away_wins}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg border px-2 py-1.5">
                        <div className="text-[10px] text-muted-foreground">Over 2.5</div>
                        <div className="font-mono text-xs font-bold">{h2h.over_2_5_pct}%</div>
                      </div>
                      <div className="rounded-lg border px-2 py-1.5">
                        <div className="text-[10px] text-muted-foreground">BTTS (GG)</div>
                        <div className="font-mono text-xs font-bold">{h2h.btts_pct}%</div>
                      </div>
                      <div className="rounded-lg border px-2 py-1.5">
                        <div className="text-[10px] text-muted-foreground">Avg Goals</div>
                        <div className="font-mono text-xs font-bold">{h2h.avg_total_goals}</div>
                      </div>
                    </div>

                    {h2h.correct_score_counts.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                          Top Correct Scores
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {h2h.correct_score_counts.slice(0, 6).map((cs) => (
                            <span
                              key={cs.score}
                              className="rounded-md border bg-muted/40 px-2 py-0.5 font-mono text-[11px] font-semibold"
                            >
                              {cs.score}{" "}
                              <span className="font-normal text-muted-foreground">
                                ({cs.count}x)
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-col gap-1.5">
                      <div className="text-[11px] font-medium text-muted-foreground">
                        Recent H2H Meetings
                      </div>
                      <div className="flex flex-col divide-y rounded-xl border">
                        {h2h.recent_matches.slice(0, 8).map((rm) => (
                          <Link
                            key={`${rm.match_date}_${rm.game_id}`}
                            href={`/match/${rm.game_id}`}
                            className="flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors hover:bg-muted/40"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium">
                                {rm.home_team} vs {rm.away_team}
                              </div>
                              <div className="font-mono text-[10px] text-muted-foreground">
                                {formatDateCompact(rm.match_date)} at {rm.match_time}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <div className="text-right">
                                <div className="font-mono font-bold">{rm.score}</div>
                                {rm.ht_score && (
                                  <div className="font-mono text-[10px] text-muted-foreground">
                                    HT {rm.ht_score}
                                  </div>
                                )}
                              </div>
                              <span
                                className={`inline-flex size-6 items-center justify-center rounded border font-mono text-[11px] font-bold ${getResultBadgeClass(rm.result_code)}`}
                              >
                                {rm.result_code}
                              </span>
                            </div>
                          </Link>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </section>
            </div>

            {/* Position Track Card (Full width) */}
            <section className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <History className="size-4 text-emerald-500" />
                  Position #{match.position} Track ({match.league})
                </h2>
                <span className="text-[11px] text-muted-foreground">
                  Last {track?.rounds_analyzed ?? 0} completed rounds at slot #{match.position}
                </span>
              </div>

              {!track || track.rounds_analyzed === 0 ? (
                <div className="rounded-xl border border-dashed p-5 text-center text-xs text-muted-foreground">
                  No completed rounds recorded yet at Position #{match.position} for{" "}
                  {match.league}.
                </div>
              ) : (
                <>
                  {/* Back-to-back H/D/A sequence strip */}
                  <div className="flex flex-col gap-1.5">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      Back-to-Back Sequence (Newest First: H = Home, D = Draw, A = Away)
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {hdaLetters.map((code, i) => (
                        <span
                          key={`${code}-${i}`}
                          className={`inline-flex size-7 items-center justify-center rounded-md border font-mono text-xs font-bold ${getResultBadgeClass(code)}`}
                        >
                          {code}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Position percentages */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                    <div className="rounded-xl border bg-muted/30 p-2.5">
                      <div className="text-[11px] text-muted-foreground">Home Win (H)</div>
                      <div className="mt-0.5 font-mono text-base font-bold text-emerald-600 dark:text-emerald-400">
                        {track.summary.home_win_pct}%
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {track.summary.home_wins} / {track.rounds_analyzed}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-muted/30 p-2.5">
                      <div className="text-[11px] text-muted-foreground">Draw (D)</div>
                      <div className="mt-0.5 font-mono text-base font-bold text-amber-600 dark:text-amber-400">
                        {track.summary.draw_pct}%
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        Drought: {track.streaks.draw.currentDrought}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-muted/30 p-2.5">
                      <div className="text-[11px] text-muted-foreground">Away Win (A)</div>
                      <div className="mt-0.5 font-mono text-base font-bold text-sky-600 dark:text-sky-400">
                        {track.summary.away_win_pct}%
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {track.summary.away_wins} / {track.rounds_analyzed}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-muted/30 p-2.5">
                      <div className="text-[11px] text-muted-foreground">12 (Home or Away)</div>
                      <div className="mt-0.5 font-mono text-base font-bold">
                        {track.summary.dc_12_pct}%
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        Streak: {track.streaks.dc_12_home_or_away.currentStreak}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-muted/30 p-2.5">
                      <div className="text-[11px] text-muted-foreground">Over 2.5</div>
                      <div className="mt-0.5 font-mono text-base font-bold">
                        {track.summary.over_2_5_pct}%
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        Avg {track.summary.avg_total_goals} goals
                      </div>
                    </div>
                    <div className="rounded-xl border bg-muted/30 p-2.5">
                      <div className="text-[11px] text-muted-foreground">BTTS (GG)</div>
                      <div className="mt-0.5 font-mono text-base font-bold">
                        {track.summary.btts_pct}%
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        Streak: {track.streaks.btts_gg.currentStreak}
                      </div>
                    </div>
                  </div>

                  {/* Last 10 rounds at this position */}
                  <div className="flex flex-col gap-1.5">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      Last 10 Rounds at Position #{match.position}
                    </div>
                    <div className="flex flex-col divide-y rounded-xl border">
                      {track.rounds.slice(0, 10).map((r) => (
                        <Link
                          key={`${r.date}_${r.time}_${r.game_id}`}
                          href={`/match/${r.game_id}`}
                          className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs transition-colors hover:bg-muted/40"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 font-medium">
                              <span className="truncate">
                                {r.home_team} vs {r.away_team}
                              </span>
                              <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
                            </div>
                            <div className="font-mono text-[10px] text-muted-foreground">
                              {formatDateCompact(r.date)} at {r.time} | #{r.game_id}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <div className="text-right">
                              <div className="font-mono font-bold">{r.score}</div>
                              {r.ht_score && (
                                <div className="font-mono text-[10px] text-muted-foreground">
                                  HT {r.ht_score}
                                </div>
                              )}
                            </div>
                            <span
                              className={`inline-flex size-6 items-center justify-center rounded border font-mono text-[11px] font-bold ${getResultBadgeClass(r.result_code)}`}
                            >
                              {r.result_code}
                            </span>
                          </div>
                        </Link>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </section>
          </>
        )}
      </main>

      <MobileBottomNav />
    </div>
  );
}
