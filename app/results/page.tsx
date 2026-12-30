"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight, ExternalLink, RefreshCw, Search, Trophy } from "lucide-react";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { DaySummary, ResultMatchRecord } from "@/lib/scraper-store";

interface ResultsApiResponse {
  window_dates: string[];
  date_filter: string;
  total_matching: number;
  total_results_7d: number;
  scraper_running: boolean;
  updated_at: string | null;
  days: DaySummary[];
  matches: ResultMatchRecord[];
}

const LEAGUES = [
  "ALL",
  "England - Virtual",
  "Spain - Virtual",
  "Italy - Virtual",
  "Germany - Virtual",
  "France - Virtual",
];

function parseGoals(score: string): [number, number] | null {
  const m = score.match(/^(\d+)\s*[-:]\s*(\d+)$/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function formatDayShort(dateISO: string): string {
  const parts = dateISO.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateISO;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const day = d.toLocaleDateString("en-US", { weekday: "short" });
  const month = d.toLocaleDateString("en-US", { month: "short" });
  return `${day}, ${parts[2]} ${month}`;
}

function getDoubleChanceBadge(score: string): { label: string; isDecisive: boolean } | null {
  const g = parseGoals(score);
  if (!g) return null;
  const isHome = g[0] > g[1];
  const isAway = g[1] > g[0];
  const label = isHome
    ? "1X (Home or Draw), 12 (Home or Away)"
    : isAway
      ? "12 (Home or Away), X2 (Draw or Away)"
      : "1X (Home or Draw), X2 (Draw or Away)";
  return { label, isDecisive: isHome || isAway };
}

export default function ResultsPage() {
  const [data, setData] = React.useState<ResultsApiResponse | null>(null);
  const [dateFilter, setDateFilter] = React.useState("TODAY");
  const [league, setLeague] = React.useState("ALL");
  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const inFlightRef = React.useRef(false);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const fetchResults = React.useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const params = new URLSearchParams({
        date: dateFilter,
        league,
        search: debouncedSearch,
        limit: dateFilter === "ALL" ? "5000" : "2500",
      });
      const res = await fetch(`/api/scraper/results?${params.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as ResultsApiResponse;
        setData(json);
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [dateFilter, league, debouncedSearch]);

  const shouldPoll = dateFilter === "TODAY" || dateFilter === "ALL";

  React.useEffect(() => {
    void fetchResults();
    if (!shouldPoll) return;

    let timer: number | null = null;

    const startPolling = () => {
      if (timer !== null) return;
      timer = window.setInterval(() => {
        if (!document.hidden) {
          void fetchResults();
        }
      }, 15_000);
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
        void fetchResults();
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
  }, [fetchResults, shouldPoll]);

  const matches = data?.matches ?? [];

  const summary = React.useMemo(() => {
    let goals = 0;
    let over25 = 0;
    let btts = 0;
    let dc12 = 0;
    let counted = 0;
    for (const m of matches) {
      const g = parseGoals(m.score);
      if (!g) continue;
      counted++;
      goals += g[0] + g[1];
      if (g[0] + g[1] > 2.5) over25++;
      if (g[0] > 0 && g[1] > 0) btts++;
      if (g[0] !== g[1]) dc12++;
    }
    return {
      counted,
      avgGoals: counted ? (goals / counted).toFixed(2) : "0.00",
      over25Pct: counted ? ((over25 / counted) * 100).toFixed(1) : "0.0",
      bttsPct: counted ? ((btts / counted) * 100).toFixed(1) : "0.0",
      dc12Pct: counted ? ((dc12 / counted) * 100).toFixed(1) : "0.0",
    };
  }, [matches]);

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold sm:text-base">
            <Trophy className="size-4 shrink-0 text-amber-500" />
            <span className="truncate">Results (7 Days)</span>
          </div>
          <div className="hidden md:block">
            <AppNav />
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="whitespace-nowrap">7d: {data?.total_results_7d ?? 0}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchResults()}
            className="h-8 gap-1.5 px-2.5 text-xs"
          >
            <RefreshCw className="size-3.5" />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-3 py-4 pb-20 sm:px-4 md:pb-6">
        {/* 7-day date selector pills: single scrollable row on mobile */}
        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto rounded-xl border bg-card p-2.5 md:flex-wrap md:overflow-visible md:p-3">
          <Button
            type="button"
            size="sm"
            variant={dateFilter === "ALL" ? "default" : "outline"}
            onClick={() => setDateFilter("ALL")}
            className="h-8 shrink-0 text-xs"
          >
            All 7 Days ({data?.total_results_7d ?? 0})
          </Button>
          {(data?.days ?? []).map((day, idx) => {
            const isSelected =
              dateFilter === day.date || (dateFilter === "TODAY" && idx === 0);
            return (
              <Button
                key={day.date}
                type="button"
                size="sm"
                variant={isSelected ? "default" : "outline"}
                onClick={() => setDateFilter(idx === 0 ? "TODAY" : day.date)}
                className="h-8 shrink-0 text-xs"
              >
                {idx === 0
                  ? `Today (${formatDayShort(day.date)})`
                  : `${formatDayShort(day.date)}`}{" "}
                ({day.count})
              </Button>
            );
          })}
        </div>

        {/* Summary metric cards */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-xl border bg-card p-3">
            <div className="text-[11px] text-muted-foreground sm:text-xs">
              Showing Matches
            </div>
            <div className="mt-1 text-lg font-bold sm:text-xl">
              {matches.length}
              {(data?.total_matching ?? 0) > matches.length && (
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  / {data?.total_matching}
                </span>
              )}
            </div>
          </div>
          <div className="rounded-xl border bg-card p-3">
            <div className="text-[11px] text-muted-foreground sm:text-xs">
              Home or Away (12)
            </div>
            <div className="mt-1 text-lg font-bold sm:text-xl">{summary.dc12Pct}%</div>
          </div>
          <div className="rounded-xl border bg-card p-3">
            <div className="text-[11px] text-muted-foreground sm:text-xs">
              Avg Goals / Match
            </div>
            <div className="mt-1 text-lg font-bold sm:text-xl">{summary.avgGoals}</div>
          </div>
          <div className="rounded-xl border bg-card p-3">
            <div className="text-[11px] text-muted-foreground sm:text-xs">
              Over 2.5 Rate
            </div>
            <div className="mt-1 text-lg font-bold sm:text-xl">{summary.over25Pct}%</div>
          </div>
          <div className="col-span-2 rounded-xl border bg-card p-3 sm:col-span-1">
            <div className="text-[11px] text-muted-foreground sm:text-xs">
              BTTS (GG) Rate
            </div>
            <div className="mt-1 text-lg font-bold sm:text-xl">{summary.bttsPct}%</div>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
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

          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search team, score, or ID..."
              className="h-8 w-full pl-8 text-xs"
            />
          </div>
        </div>

        {loading ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            Loading 7-day results...
          </div>
        ) : matches.length === 0 ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            No completed results found for this filter yet.
          </div>
        ) : (
          <>
            {/* Mobile Cards (< md) */}
            <div className="grid gap-2.5 md:hidden">
              {matches.map((m) => {
                const dc = getDoubleChanceBadge(m.score);
                return (
                  <Link
                    key={`${m.league}_${m.match_date}_${m.match_time}_${m.home_team}_${m.away_team}_${m.game_id}`}
                    href={`/match/${m.game_id}`}
                    className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs transition-colors active:bg-muted/40"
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

                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm font-semibold">
                      <span className="truncate text-right">{m.home_team}</span>
                      <div className="flex flex-col items-center">
                        <span className="rounded-md bg-muted px-2.5 py-0.5 font-mono text-base font-bold">
                          {m.score}
                        </span>
                        {m.ht_score && (
                          <span className="font-mono text-[10px] font-normal text-muted-foreground">
                            HT {m.ht_score}
                          </span>
                        )}
                      </div>
                      <span className="truncate text-left">{m.away_team}</span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[11px]">
                      {dc ? (
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                            dc.isDecisive
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                              : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                          }`}
                        >
                          {dc.label}
                        </span>
                      ) : (
                        <span className="font-mono text-muted-foreground">#{m.game_id}</span>
                      )}
                      <span className="inline-flex items-center gap-0.5 font-medium text-primary">
                        Details
                        <ChevronRight className="size-3.5" />
                      </span>
                    </div>
                  </Link>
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
                    <th className="px-3 py-2 text-center">FT</th>
                    <th className="px-3 py-2 text-center">HT</th>
                    <th className="px-3 py-2 text-center">Double Chance</th>
                    <th className="px-3 py-2 text-right">1X2 Odds</th>
                    <th className="px-3 py-2 text-right">O/U 2.5</th>
                    <th className="px-3 py-2 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {matches.map((m) => {
                    const dc = getDoubleChanceBadge(m.score);
                    return (
                      <tr key={`${m.league}_${m.match_date}_${m.match_time}_${m.home_team}_${m.away_team}_${m.game_id}`} className="hover:bg-muted/30">
                        <td className="px-3 py-2 font-mono font-semibold text-primary">
                          {m.position ? `#${m.position}` : "-"}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-mono text-muted-foreground">
                          {formatDayShort(m.match_date)} ({m.match_date})
                        </td>
                        <td className="px-3 py-2 font-mono">{m.match_time}</td>
                        <td className="px-3 py-2 text-muted-foreground">{m.league}</td>
                        <td className="px-3 py-2 font-medium">
                          {m.home_team} vs {m.away_team}
                          <span className="ml-2 font-mono text-[10px] text-muted-foreground">
                            #{m.game_id}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-center font-mono font-bold">
                          {m.score}
                        </td>
                        <td className="px-3 py-2 text-center font-mono text-muted-foreground">
                          {m.ht_score ?? "-"}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {dc ? (
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                                dc.isDecisive
                                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                                  : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                              }`}
                            >
                              {dc.label}
                            </span>
                          ) : (
                            "-"
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                          {m.odds?.home_win
                            ? `${m.odds.home_win.toFixed(2)} / ${m.odds.draw?.toFixed(2) ?? "-"} / ${m.odds.away_win?.toFixed(2) ?? "-"}`
                            : "-"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                          {m.odds?.over
                            ? `${m.odds.over.toFixed(2)} / ${m.odds.under?.toFixed(2) ?? "-"}`
                            : "-"}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Link
                            href={`/match/${m.game_id}`}
                            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                          >
                            <span>Details</span>
                            <ExternalLink className="size-3" />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>

      <MobileBottomNav />
    </div>
  );
}
