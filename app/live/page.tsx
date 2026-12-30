"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  Radio,
  RefreshCw,
  Search,
  Ticket,
  X,
} from "lucide-react";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { LiveMatchRecord } from "@/lib/scraper-store";

interface LiveApiResponse {
  updated_at: string | null;
  live_count: number;
  upcoming_count: number;
  total_matching: number;
  scraper_running: boolean;
  matches: LiveMatchRecord[];
}

const LEAGUES = [
  "ALL",
  "England - Virtual",
  "Spain - Virtual",
  "Italy - Virtual",
  "Germany - Virtual",
  "France - Virtual",
];

function formatDayLabel(dateISO: string): string {
  const parts = dateISO.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateISO;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const day = d.toLocaleDateString("en-US", { weekday: "short" });
  const month = d.toLocaleDateString("en-US", { month: "short" });
  return `${day}, ${parts[2]} ${month} (${dateISO})`;
}

function formatDayShort(dateISO: string): string {
  const parts = dateISO.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateISO;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const day = d.toLocaleDateString("en-US", { weekday: "short" });
  const month = d.toLocaleDateString("en-US", { month: "short" });
  return `${day}, ${parts[2]} ${month}`;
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

export default function LiveMatchesPage() {
  const [data, setData] = React.useState<LiveApiResponse | null>(null);
  const [statusFilter, setStatusFilter] = React.useState<
    "ALL" | "LIVE" | "UPCOMING"
  >("ALL");
  const [league, setLeague] = React.useState("ALL");
  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [openBookGameId, setOpenBookGameId] = React.useState<string | null>(
    null,
  );
  const [bookStates, setBookStates] = React.useState<
    Record<string, QuickBookState>
  >({});
  const [copiedCode, setCopiedCode] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const fetchLive = React.useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const params = new URLSearchParams({
        status: statusFilter,
        league,
        team: debouncedSearch,
        limit: "500",
      });
      const res = await fetch(`/api/scraper/live?${params.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as LiveApiResponse;
        setData(json);
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [statusFilter, league, debouncedSearch]);

  React.useEffect(() => {
    void fetchLive();

    let timer: number | null = null;

    const startPolling = () => {
      if (timer !== null) return;
      timer = window.setInterval(() => {
        if (!document.hidden) {
          void fetchLive();
        }
      }, 10_000);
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
        void fetchLive();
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
  }, [fetchLive]);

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

  const handleQuickBook = async (match: LiveMatchRecord, pick: string) => {
    setOpenBookGameId(match.game_id);
    setBookStates((prev) => ({
      ...prev,
      [match.game_id]: {
        pick,
        loading: true,
        bookingCode: null,
        shareUrl: null,
        error: null,
      },
    }));

    try {
      const res = await fetch("/api/scraper/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "live",
          label: `${match.home_team} vs ${match.away_team} (${pick})`,
          selections: [
            {
              event_id: match.event_id,
              game_id: match.game_id,
              league: match.league,
              position: match.position,
              home_team: match.home_team,
              away_team: match.away_team,
              status: "UPCOMING",
              match_time: match.match_time,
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
        setBookStates((prev) => ({
          ...prev,
          [match.game_id]: {
            pick,
            loading: false,
            error: json.error || "Could not book this market right now.",
          },
        }));
        return;
      }
      setBookStates((prev) => ({
        ...prev,
        [match.game_id]: {
          pick,
          loading: false,
          bookingCode: json.booking_code ?? null,
          shareUrl: json.share_url ?? null,
          totalOdds: json.total_odds,
          error: null,
        },
      }));
    } catch {
      setBookStates((prev) => ({
        ...prev,
        [match.game_id]: {
          pick,
          loading: false,
          error: "Network error while booking slip.",
        },
      }));
    }
  };

  const liveMatches = (data?.matches ?? []).filter((m) => m.status === "LIVE");
  const upcomingMatches = (data?.matches ?? []).filter(
    (m) => m.status === "UPCOMING",
  );

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold sm:text-base">
            <Radio className="size-4 shrink-0 text-emerald-500" />
            <span className="truncate">Live & Upcoming</span>
          </div>
          <div className="hidden md:block">
            <AppNav />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium sm:px-2.5 sm:py-1 sm:text-xs ${
              data?.scraper_running
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
            }`}
          >
            <span
              className={`size-2 rounded-full ${
                data?.scraper_running
                  ? "animate-pulse bg-emerald-500"
                  : "bg-amber-500"
              }`}
            />
            {data?.scraper_running ? "Live (10s)" : "Waiting"}
          </span>
          {data?.updated_at && (
            <span className="hidden lg:inline">
              Updated: {new Date(data.updated_at).toLocaleTimeString()}
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchLive()}
            className="h-8 gap-1.5 px-2.5 text-xs"
          >
            <RefreshCw className="size-3.5" />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-3 py-4 pb-20 sm:px-4 md:pb-6">
        <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["ALL", `All (${(data?.live_count ?? 0) + (data?.upcoming_count ?? 0)})`],
                ["LIVE", `Live (${data?.live_count ?? 0})`],
                ["UPCOMING", `Upcoming (${data?.upcoming_count ?? 0})`],
              ] as const
            ).map(([val, label]) => (
              <Button
                key={val}
                type="button"
                size="sm"
                variant={statusFilter === val ? "default" : "outline"}
                onClick={() => setStatusFilter(val)}
                className="h-8 text-xs"
              >
                {label}
              </Button>
            ))}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              aria-label="Filter by league"
              value={league}
              onChange={(e) => setLeague(e.target.value)}
              className="h-8 w-full rounded-md border bg-background px-2.5 text-xs outline-none sm:w-auto"
            >
              {LEAGUES.map((l) => (
                <option key={l} value={l}>
                  {l === "ALL" ? "All 5 Virtual Leagues" : l}
                </option>
              ))}
            </select>

            <div className="relative w-full sm:w-48">
              <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search team or game ID..."
                className="h-8 w-full pl-8 text-xs"
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            Loading live matches...
          </div>
        ) : (data?.matches?.length ?? 0) === 0 ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            No live or upcoming matches found yet. Make sure the local scraper is
            running (`npm.cmd run scraper` inside `my ai`).
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {liveMatches.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <span className="size-2 animate-pulse rounded-full bg-red-500" />
                  Playing Now ({liveMatches.length})
                </h2>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {liveMatches.map((m) => (
                    <Link
                      key={`${m.league}_${m.match_date}_${m.match_time}_${m.home_team}_${m.away_team}_${m.game_id}`}
                      href={`/match/${m.game_id}`}
                      className="group flex flex-col gap-2 rounded-xl border border-emerald-500/30 bg-card p-3 shadow-xs transition-colors hover:border-emerald-500/60 hover:bg-muted/20"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                          {m.position ? (
                            <span className="shrink-0 rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
                              Pos #{m.position}
                            </span>
                          ) : null}
                          <span className="truncate">{m.league}</span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 font-mono font-semibold text-red-600 dark:text-red-400">
                          {m.match_status}
                          {m.played_seconds ? ` ${m.played_seconds}` : ""}
                        </span>
                      </div>

                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm font-semibold">
                        <span className="truncate text-right">{m.home_team}</span>
                        <span className="rounded-md bg-muted px-2.5 py-0.5 font-mono text-base font-bold">
                          {m.score ?? "0-0"}
                        </span>
                        <span className="truncate text-left">{m.away_team}</span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted-foreground">
                        <span className="truncate">
                          #{m.game_id} | {formatDayShort(m.match_date)} {m.match_time}
                        </span>
                        <span className="inline-flex items-center gap-1 font-medium text-primary group-hover:underline">
                          Details
                          <ChevronRight className="size-3.5" />
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {upcomingMatches.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="text-sm font-semibold">
                  Upcoming Fixtures & Odds ({upcomingMatches.length})
                </h2>

                {/* Mobile Cards (< md) */}
                <div className="grid gap-2.5 md:hidden">
                  {upcomingMatches.map((m) => {
                    const isBookOpen = openBookGameId === m.game_id;
                    const bookState = bookStates[m.game_id];
                    return (
                      <article
                        key={`${m.league}_${m.match_date}_${m.match_time}_${m.home_team}_${m.away_team}_${m.game_id}`}
                        className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                            {m.position ? (
                              <span className="shrink-0 rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
                                Pos #{m.position}
                              </span>
                            ) : null}
                            <span className="truncate">{m.league}</span>
                          </span>
                          <span className="shrink-0 font-mono">
                            {formatDayShort(m.match_date)} {m.match_time}
                          </span>
                        </div>

                        <Link
                          href={`/match/${m.game_id}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0 text-sm font-semibold">
                            <span className="break-words">
                              {m.home_team} vs {m.away_team}
                            </span>
                            <span className="ml-1.5 font-mono text-[10px] font-normal text-muted-foreground">
                              #{m.game_id}
                            </span>
                          </div>
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                        </Link>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-muted-foreground">
                            <span>1: {m.odds?.home_win?.toFixed(2) ?? "-"}</span>
                            <span>X: {m.odds?.draw?.toFixed(2) ?? "-"}</span>
                            <span>2: {m.odds?.away_win?.toFixed(2) ?? "-"}</span>
                            {m.odds?.over && (
                              <span className="text-foreground/80">
                                | O/U: {m.odds.over.toFixed(2)}/{m.odds.under?.toFixed(2) ?? "-"}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant={isBookOpen ? "default" : "outline"}
                              onClick={() =>
                                setOpenBookGameId((prev) =>
                                  prev === m.game_id ? null : m.game_id,
                                )
                              }
                              className="h-7 gap-1 px-2 text-[11px]"
                            >
                              <Ticket className="size-3" />
                              <span>Book Now</span>
                            </Button>
                            <Link
                              href={`/match/${m.game_id}`}
                              className="inline-flex h-7 items-center rounded-md border px-2 font-medium text-primary hover:bg-muted"
                            >
                              Details
                            </Link>
                          </div>
                        </div>

                        {isBookOpen && (
                          <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-2.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-muted-foreground">
                                Pick a market for 1-click SportyBet booking:
                              </span>
                              <button
                                type="button"
                                onClick={() => setOpenBookGameId(null)}
                                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                aria-label="Close quick book"
                              >
                                <X className="size-3.5" />
                              </button>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {QUICK_BOOK_MARKETS.map((opt) => (
                                <Button
                                  key={opt.pick}
                                  type="button"
                                  size="sm"
                                  variant={
                                    bookState?.pick === opt.pick
                                      ? "default"
                                      : "outline"
                                  }
                                  disabled={bookState?.loading}
                                  onClick={() => void handleQuickBook(m, opt.pick)}
                                  className="h-7 px-2 text-[11px]"
                                >
                                  {bookState?.loading &&
                                  bookState.pick === opt.pick ? (
                                    <Loader2 className="mr-1 size-3 animate-spin" />
                                  ) : null}
                                  {opt.label}
                                </Button>
                              ))}
                            </div>

                            {bookState?.bookingCode && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-[11px]">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    Code:
                                  </span>
                                  <span className="font-mono font-bold text-foreground">
                                    {bookState.bookingCode}
                                  </span>
                                  {typeof bookState.totalOdds === "number" && (
                                    <span className="font-mono text-muted-foreground">
                                      (Odd {bookState.totalOdds.toFixed(2)})
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      void handleCopyCode(bookState.bookingCode!)
                                    }
                                    className="h-7 gap-1 px-2 text-[11px]"
                                  >
                                    {copiedCode === bookState.bookingCode ? (
                                      <Check className="size-3 text-emerald-500" />
                                    ) : (
                                      <Copy className="size-3" />
                                    )}
                                    <span>
                                      {copiedCode === bookState.bookingCode
                                        ? "Copied"
                                        : "Copy"}
                                    </span>
                                  </Button>
                                  {bookState.shareUrl && (
                                    <a
                                      href={bookState.shareUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2 font-semibold text-primary-foreground hover:opacity-90"
                                    >
                                      <span>Open SportyBet</span>
                                      <ExternalLink className="size-3" />
                                    </a>
                                  )}
                                </div>
                              </div>
                            )}

                            {bookState?.error && (
                              <div className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-700 dark:text-red-400">
                                {bookState.error}
                              </div>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>

                {/* Desktop Table (md+) */}
                <div className="hidden overflow-x-auto rounded-xl border bg-card md:block">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Pos</th>
                        <th className="px-3 py-2">Day / Date</th>
                        <th className="px-3 py-2">Time</th>
                        <th className="px-3 py-2">League</th>
                        <th className="px-3 py-2">Match</th>
                        <th className="px-3 py-2 text-right">1 (Home)</th>
                        <th className="px-3 py-2 text-right">X (Draw)</th>
                        <th className="px-3 py-2 text-right">2 (Away)</th>
                        <th className="px-3 py-2 text-right">O 2.5</th>
                        <th className="px-3 py-2 text-right">U 2.5</th>
                        <th className="px-3 py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {upcomingMatches.map((m) => {
                        const isBookOpen = openBookGameId === m.game_id;
                        const bookState = bookStates[m.game_id];
                        return (
                          <React.Fragment key={`${m.league}_${m.match_date}_${m.match_time}_${m.home_team}_${m.away_team}_${m.game_id}`}>
                            <tr className="hover:bg-muted/30">
                              <td className="px-3 py-2 font-mono font-semibold text-primary">
                                {m.position ? `#${m.position}` : "-"}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap font-mono text-muted-foreground">
                                {formatDayLabel(m.match_date)}
                              </td>
                              <td className="px-3 py-2 font-mono">{m.match_time}</td>
                              <td className="px-3 py-2 text-muted-foreground">
                                {m.league}
                              </td>
                              <td className="px-3 py-2 font-medium">
                                {m.home_team} vs {m.away_team}
                                <span className="ml-2 font-mono text-[10px] text-muted-foreground">
                                  #{m.game_id}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                {m.odds?.home_win?.toFixed(2) ?? "-"}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                {m.odds?.draw?.toFixed(2) ?? "-"}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                {m.odds?.away_win?.toFixed(2) ?? "-"}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                {m.odds?.over?.toFixed(2) ?? "-"}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                {m.odds?.under?.toFixed(2) ?? "-"}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={isBookOpen ? "default" : "outline"}
                                    onClick={() =>
                                      setOpenBookGameId((prev) =>
                                        prev === m.game_id ? null : m.game_id,
                                      )
                                    }
                                    className="h-7 gap-1 px-2 text-[11px]"
                                  >
                                    <Ticket className="size-3" />
                                    <span>Book Now</span>
                                  </Button>
                                  <Link
                                    href={`/match/${m.game_id}`}
                                    className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                                  >
                                    <span>Details</span>
                                    <ExternalLink className="size-3" />
                                  </Link>
                                </div>
                              </td>
                            </tr>
                            {isBookOpen && (
                              <tr className="bg-muted/25">
                                <td colSpan={11} className="px-3 py-2.5">
                                  <div className="flex flex-col gap-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="mr-1 text-[11px] font-medium text-muted-foreground">
                                          Quick Book ({m.home_team} vs {m.away_team}):
                                        </span>
                                        {QUICK_BOOK_MARKETS.map((opt) => (
                                          <Button
                                            key={opt.pick}
                                            type="button"
                                            size="sm"
                                            variant={
                                              bookState?.pick === opt.pick
                                                ? "default"
                                                : "outline"
                                            }
                                            disabled={bookState?.loading}
                                            onClick={() =>
                                              void handleQuickBook(m, opt.pick)
                                            }
                                            className="h-7 px-2 text-[11px]"
                                          >
                                            {bookState?.loading &&
                                            bookState.pick === opt.pick ? (
                                              <Loader2 className="mr-1 size-3 animate-spin" />
                                            ) : null}
                                            {opt.label}
                                          </Button>
                                        ))}
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => setOpenBookGameId(null)}
                                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                        aria-label="Close quick book"
                                      >
                                        <X className="size-3.5" />
                                      </button>
                                    </div>

                                    {bookState?.bookingCode && (
                                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                            SportyBet Booking Code:
                                          </span>
                                          <span className="font-mono text-sm font-bold text-foreground">
                                            {bookState.bookingCode}
                                          </span>
                                          {typeof bookState.totalOdds === "number" && (
                                            <span className="font-mono text-muted-foreground">
                                              Odd {bookState.totalOdds.toFixed(2)}
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-2">
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={() =>
                                              void handleCopyCode(
                                                bookState.bookingCode!,
                                              )
                                            }
                                            className="h-7 gap-1 px-2.5 text-[11px]"
                                          >
                                            {copiedCode ===
                                            bookState.bookingCode ? (
                                              <Check className="size-3 text-emerald-500" />
                                            ) : (
                                              <Copy className="size-3" />
                                            )}
                                            <span>
                                              {copiedCode ===
                                              bookState.bookingCode
                                                ? "Copied"
                                                : "Copy Code"}
                                            </span>
                                          </Button>
                                          {bookState.shareUrl && (
                                            <a
                                              href={bookState.shareUrl}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
                                            >
                                              <span>Open SportyBet</span>
                                              <ExternalLink className="size-3" />
                                            </a>
                                          )}
                                        </div>
                                      </div>
                                    )}

                                    {bookState?.error && (
                                      <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-700 dark:text-red-400">
                                        {bookState.error}
                                      </div>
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
              </section>
            )}
          </div>
        )}
      </main>

      <MobileBottomNav />
    </div>
  );
}
