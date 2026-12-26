"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight, ExternalLink, Radio, RefreshCw, Search } from "lucide-react";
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

export default function LiveMatchesPage() {
  const [data, setData] = React.useState<LiveApiResponse | null>(null);
  const [statusFilter, setStatusFilter] = React.useState<
    "ALL" | "LIVE" | "UPCOMING"
  >("ALL");
  const [league, setLeague] = React.useState("ALL");
  const [search, setSearch] = React.useState("");
  const [loading, setLoading] = React.useState(true);

  const fetchLive = React.useCallback(async () => {
    try {
      const params = new URLSearchParams({
        status: statusFilter,
        league,
        team: search.trim(),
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
      setLoading(false);
    }
  }, [statusFilter, league, search]);

  React.useEffect(() => {
    void fetchLive();
    const timer = window.setInterval(() => {
      void fetchLive();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [fetchLive]);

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
            {data?.scraper_running ? "Live (5s)" : "Waiting"}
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
                      key={m.game_id}
                      href={`/match/${m.game_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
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
                  {upcomingMatches.map((m) => (
                    <Link
                      key={m.game_id}
                      href={`/match/${m.game_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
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

                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 text-sm font-semibold">
                          <span className="break-words">
                            {m.home_team} vs {m.away_team}
                          </span>
                          <span className="ml-1.5 font-mono text-[10px] font-normal text-muted-foreground">
                            #{m.game_id}
                          </span>
                        </div>
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                      </div>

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
                        <span className="font-medium text-primary">Details</span>
                      </div>
                    </Link>
                  ))}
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
                        <th className="px-3 py-2 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {upcomingMatches.map((m) => (
                        <tr key={m.game_id} className="hover:bg-muted/30">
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
                            <Link
                              href={`/match/${m.game_id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
                            >
                              <span>Details</span>
                              <ExternalLink className="size-3" />
                            </Link>
                          </td>
                        </tr>
                      ))}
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
