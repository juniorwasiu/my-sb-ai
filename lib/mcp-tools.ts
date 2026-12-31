import {
  getTrackedBookings,
  settleTrackedBookings,
} from "./booking-tracker";
import { findSlashCommand, type SlashCommandDef } from "./commands";
import {
  getLabDashboardData,
  getLabRunById,
  getWorkingLabContextForAI,
  parseLabSpec,
  reuseStrategyAndBook,
  runFullLab,
  runScopedLab,
  verifyAndSettleLabRuns,
  type LabRun,
} from "./lab-engine";
import { sendFormattedEmail } from "./mailer";
import {
  getOwnerBetsSummary,
  runOnDemandAnalysis,
  runOnDemandBookOrPaper,
} from "./on-demand-engine";
import { saveOwnerIdea } from "./pattern-engine";
import { PROJECT_LINKS } from "./project-links";
import {
  getLivePreMatchOdds,
  querySupabaseHistory,
  runOddsBenchmark,
  runStatisticalAudit,
} from "./supabase-analytics";
import {
  backtestCustomRule,
  computeTeamOrLeagueStats,
  parseScoreGoals,
  queryLiveMatches,
  queryMatchResults,
  readAllSevenDayResults,
  readLiveFeed,
  readScraperStatus,
  trackPositionAcrossRounds,
  type LiveFeedPayload,
  type LiveMatchRecord,
  type ResultMatchRecord,
} from "./scraper-store";
import {
  bookVFootballSelections,
  fetchVFootballEvents,
  type BookSelectionInput,
} from "./sporty-booker";

export interface McpJsonSchema {
  type: "object";
  properties: Record<string, Record<string, unknown>>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface McpExecutionContext {
  ownerId?: string;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: McpJsonSchema;
  execute: (
    args: Record<string, unknown>,
    context?: McpExecutionContext,
  ) => Promise<unknown>;
}

const DEFAULT_LOCAL_OWNER_ID = "00000000-0000-4000-8000-000000000001";

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface McpResourceContent {
  uri: string;
  mimeType: string;
  text: string;
}

export interface McpPromptArgument {
  name: string;
  description: string;
  required?: boolean;
}

export interface McpPromptDefinition {
  name: string;
  description: string;
  arguments: McpPromptArgument[];
}

export interface McpPromptResult {
  description: string;
  messages: Array<{
    role: "user" | "assistant";
    content: {
      type: "text";
      text: string;
    };
  }>;
}

type LabStrategyStat =
  ReturnType<typeof getWorkingLabContextForAI>["workingStrategies"][number];

type AnyMatchRecord = LiveMatchRecord | ResultMatchRecord;

function stripNullish<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) {
      out[k] = v;
    }
  }
  return out as Partial<T>;
}

function asString(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asNumber(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asBoolean(val: unknown): boolean | undefined {
  if (typeof val === "boolean") return val;
  if (val === "true") return true;
  if (val === "false") return false;
  return undefined;
}

function clampInt(
  val: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = asNumber(val);
  if (n === undefined) return fallback;
  return Math.min(Math.max(Math.floor(n), min), max);
}

function resolveSlotPosition(
  target: AnyMatchRecord,
  pool: AnyMatchRecord[],
): { position: number; round_size: number } {
  const sameRound = pool.filter(
    (m) =>
      m.league === target.league &&
      m.match_date === target.match_date &&
      m.match_time === target.match_time,
  );
  const sorted = [...sameRound].sort(
    (a, b) =>
      a.home_team.localeCompare(b.home_team) ||
      a.game_id.localeCompare(b.game_id),
  );
  const idx = sorted.findIndex((m) => m.game_id === target.game_id);
  const computedPos = idx >= 0 ? idx + 1 : 1;
  const computedSize = sorted.length > 0 ? sorted.length : 1;

  return {
    position: target.position ?? computedPos,
    round_size: target.round_size ?? computedSize,
  };
}

function buildDoubleChance(score: string | null | undefined) {
  const g = parseScoreGoals(score);
  if (!g) {
    return {
      has_score: false,
      outcome: "PENDING" as const,
      result_code: "-" as const,
      total_goals: null as number | null,
      over_2_5: null as boolean | null,
      btts: null as boolean | null,
      options: [
        { code: "1X", label: "1X (Home or Draw)", hit: null as boolean | null },
        { code: "12", label: "12 (Home or Away)", hit: null as boolean | null },
        { code: "X2", label: "X2 (Draw or Away)", hit: null as boolean | null },
      ],
    };
  }

  const [hg, ag] = g;
  const outcome =
    hg > ag
      ? ("HOME" as const)
      : ag > hg
        ? ("AWAY" as const)
        : ("DRAW" as const);
  const result_code =
    outcome === "HOME"
      ? ("H" as const)
      : outcome === "AWAY"
        ? ("A" as const)
        : ("D" as const);

  return {
    has_score: true,
    outcome,
    result_code,
    total_goals: hg + ag,
    over_2_5: hg + ag > 2.5,
    btts: hg > 0 && ag > 0,
    options: [
      { code: "1X", label: "1X (Home or Draw)", hit: hg >= ag },
      { code: "12", label: "12 (Home or Away)", hit: hg !== ag },
      { code: "X2", label: "X2 (Draw or Away)", hit: ag >= hg },
    ],
  };
}

function extractLiveOddForMarket(
  match: LiveMatchRecord,
  market: string,
): number | null {
  const odds = match.odds;
  if (!odds) return null;
  const m = market.trim().toLowerCase();

  if (m === "1" || m === "home" || m === "home win") {
    return typeof odds.home_win === "number" && odds.home_win > 1
      ? odds.home_win
      : null;
  }
  if (m === "x" || m === "draw") {
    return typeof odds.draw === "number" && odds.draw > 1 ? odds.draw : null;
  }
  if (m === "2" || m === "away" || m === "away win") {
    return typeof odds.away_win === "number" && odds.away_win > 1
      ? odds.away_win
      : null;
  }
  if (m.includes("over")) {
    return typeof odds.over === "number" && odds.over > 1 ? odds.over : null;
  }
  if (m.includes("under")) {
    return typeof odds.under === "number" && odds.under > 1 ? odds.under : null;
  }
  const h = odds.home_win;
  const d = odds.draw;
  const a = odds.away_win;
  if (m.startsWith("1x") && h && d && h > 1 && d > 1) {
    return Number((1 / (1 / h + 1 / d)).toFixed(2));
  }
  if (m.startsWith("12") && h && a && h > 1 && a > 1) {
    return Number((1 / (1 / h + 1 / a)).toFixed(2));
  }
  if (m.startsWith("x2") && d && a && d > 1 && a > 1) {
    return Number((1 / (1 / d + 1 / a)).toFixed(2));
  }
  return null;
}

function computeLiveEvForStrategy(
  strategy: Pick<
    LabStrategyStat,
    | "league"
    | "position"
    | "market"
    | "allTimeRuns"
    | "allTimeWinRate"
    | "confidence"
  >,
  liveFeed: LiveFeedPayload,
) {
  const leagueNeedle = strategy.league.trim().toLowerCase();
  const isAllLeagues = !leagueNeedle || leagueNeedle.startsWith("all");

  const upcoming = liveFeed.upcoming_matches.find((m) => {
    const posMatch = m.position === strategy.position;
    const lgMatch =
      isAllLeagues || m.league.toLowerCase().includes(leagueNeedle);
    return posMatch && lgMatch;
  });

  if (!upcoming) {
    return {
      nextMatch: null as string | null,
      liveOdd: null as number | null,
      impliedProbPct: null as number | null,
      evPct: null as number | null,
    };
  }

  const nextMatch = `${upcoming.match_date} ${upcoming.match_time} ${upcoming.home_team} vs ${upcoming.away_team}`;
  const liveOdd = extractLiveOddForMarket(upcoming, strategy.market);
  if (!liveOdd || liveOdd <= 1) {
    return {
      nextMatch,
      liveOdd: null as number | null,
      impliedProbPct: null as number | null,
      evPct: null as number | null,
    };
  }

  const hitRatePct =
    strategy.allTimeRuns > 0 ? strategy.allTimeWinRate : strategy.confidence;
  const impliedProbPct = Number(((1 / liveOdd) * 100).toFixed(1));
  const evPct = Number((((hitRatePct / 100) * liveOdd - 1) * 100).toFixed(1));

  return {
    nextMatch,
    liveOdd: Number(liveOdd.toFixed(2)),
    impliedProbPct,
    evPct,
  };
}

function compactLabRun(run: LabRun) {
  return {
    id: run.id,
    mode: run.mode,
    spec: run.spec,
    minOdd: run.minOdd ?? null,
    createdAt: run.createdAt,
    dayLabel: run.dayLabel,
    settlement: run.settlement,
    analyses: run.analyses.map((a) =>
      stripNullish({
        id: a.id,
        strategyId: a.strategyId,
        name: a.name,
        league: a.league,
        position: a.position,
        market: a.market,
        timeframe: a.timeframe,
        confidence: a.confidence,
        sampleSize: a.sampleSize,
        reusedFromWinner: a.reusedFromWinner,
        bookingCode: a.booking.booking_code ?? undefined,
        shareUrl: a.booking.share_url ?? undefined,
        totalOdds: a.booking.ok ? a.booking.total_odds : undefined,
        legsCount: a.booking.legs.length,
        bookingError: a.booking.ok ? undefined : a.booking.error,
        settlementStatus: a.settlement.status,
        wonLegs: a.settlement.wonLegs,
        totalLegs: a.settlement.totalLegs,
      }),
    ),
  };
}

function formatCompactPositionTrack(
  res: ReturnType<typeof trackPositionAcrossRounds>,
  roundCap = 15,
) {
  if ("positions" in res && Array.isArray(res.positions)) {
    return {
      league_filter: res.league_filter,
      position: "ALL" as const,
      lastN: res.lastN,
      focus: res.focus,
      positions_found: res.positions_found,
      positions: res.positions.map((p) => {
        const summary15 = p.summary as typeof p.summary & {
          over_1_5_pct?: number;
          home_over_1_5_pct?: number;
          away_over_1_5_pct?: number;
        };
        return stripNullish({
          pos: p.position,
          n: p.rounds_analyzed,
          hda: p.back_to_back_sequence.hda_with_scores,
          hwPct: p.summary.home_win_pct,
          dPct: p.summary.draw_pct,
          awPct: p.summary.away_win_pct,
          o25Pct: p.summary.over_2_5_pct,
          over_1_5_pct: summary15.over_1_5_pct,
          home_over_1_5_pct: summary15.home_over_1_5_pct,
          away_over_1_5_pct: summary15.away_over_1_5_pct,
          bttsPct: p.summary.btts_pct,
          dc1XPct: p.summary.dc_1X_pct,
          dc12Pct: p.summary.dc_12_pct,
          dcX2Pct: p.summary.dc_X2_pct,
          drawDrought: p.streaks.draw.currentDrought,
          over25Streak: p.streaks.over_2_5.currentStreak,
          bttsStreak: p.streaks.btts_gg.currentStreak,
          live: p.live_now_at_position
            ? `${p.live_now_at_position.home_team} vs ${p.live_now_at_position.away_team} (${p.live_now_at_position.score ?? "0-0"} ${p.live_now_at_position.match_status})`
            : undefined,
          next: p.next_upcoming_at_position
            ? `${p.next_upcoming_at_position.match_date} ${p.next_upcoming_at_position.match_time} ${p.next_upcoming_at_position.home_team} vs ${p.next_upcoming_at_position.away_team}`
            : undefined,
        });
      }),
    };
  }

  if ("rounds" in res && Array.isArray(res.rounds)) {
    const cap = Math.min(res.rounds.length, roundCap);
    return {
      ...res,
      rounds_shown: cap,
      rounds: res.rounds.slice(0, cap).map((r) =>
        stripNullish({
          date: r.date,
          time: r.time,
          league: r.league,
          pos: r.position,
          id: r.game_id,
          match: `${r.home_team} vs ${r.away_team}`,
          ft: r.score,
          ht: r.ht_score,
          res: r.result_code,
          goals: r.total_goals,
          odds: r.odds,
        }),
      ),
    };
  }

  return res;
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "get_live_matches",
    description:
      "Get live playing and upcoming SportyBet vFootball matches with scores, clock, slot position (1-10), bookable flag, and pre-match odds.",
    inputSchema: {
      type: "object",
      properties: {
        league: {
          type: "string",
          description: "Optional league filter (England, Spain, Italy, Germany, France, or ALL).",
        },
        status: {
          type: "string",
          enum: ["ALL", "LIVE", "UPCOMING"],
          description: "Match status filter (default ALL).",
        },
        search: {
          type: "string",
          description: "Optional search query matching team code or game_id.",
        },
        bookableOnly: {
          type: "boolean",
          description: "Set true to return only matches with open odds.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum matches to return (default 10 when filtered by league, else 20).",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const league = asString(args.league) ?? "ALL";
      const rawStatus = asString(args.status)?.toUpperCase();
      const status: "ALL" | "LIVE" | "UPCOMING" =
        rawStatus === "LIVE" || rawStatus === "UPCOMING" ? rawStatus : "ALL";
      const search = asString(args.search) ?? asString(args.team) ?? "";
      const bookableOnly = asBoolean(args.bookableOnly) ?? false;
      const hasLeagueFilter = Boolean(league && league.toUpperCase() !== "ALL");
      const effectiveLimit = clampInt(
        args.limit,
        hasLeagueFilter ? 10 : 20,
        1,
        100,
      );

      // Single canonical fixture status source shared with book_or_paper_slip & analyse_matches
      const liveEventsRes = await fetchVFootballEvents("ng", false).catch(() => null);
      if (liveEventsRes && (liveEventsRes.live.length > 0 || liveEventsRes.upcoming.length > 0)) {
        const leagueLower = league.trim().toLowerCase();
        const searchLower = search.trim().toLowerCase();
        const rawList =
          status === "LIVE"
            ? liveEventsRes.live
            : status === "UPCOMING"
              ? liveEventsRes.upcoming
              : [...liveEventsRes.live, ...liveEventsRes.upcoming];

        const extractOddsSummary = (ev: (typeof rawList)[number]) => {
          const out: Record<string, number> = {};
          for (const mk of ev.markets || []) {
            const id = String(mk.id || "");
            const spec = String(mk.specifier || "").toLowerCase();
            for (const o of mk.outcomes || []) {
              const d = String(o.desc || "").toLowerCase();
              const val = Number(o.odds);
              if (!Number.isFinite(val) || val <= 1.0) continue;
              if (id === "1") {
                if (d === "home" || d === "1") out.home_win = val;
                else if (d === "draw" || d === "x") out.draw = val;
                else if (d === "away" || d === "2") out.away_win = val;
              } else if (id === "18" && spec.includes("2.5")) {
                if (d.includes("over")) out.over = val;
                else if (d.includes("under")) out.under = val;
              } else if (id === "18" && spec.includes("1.5")) {
                if (d.includes("over")) out.over_1_5 = val;
                else if (d.includes("under")) out.under_1_5 = val;
              }
            }
          }
          return Object.keys(out).length > 0 ? out : null;
        };

        const filtered = rawList
          .filter((ev) => {
            if (hasLeagueFilter && !ev.league.toLowerCase().includes(leagueLower)) return false;
            if (
              searchLower &&
              !ev.homeTeam.toLowerCase().includes(searchLower) &&
              !ev.awayTeam.toLowerCase().includes(searchLower) &&
              !ev.gameId.toLowerCase().includes(searchLower)
            ) {
              return false;
            }
            return true;
          })
          .map((ev) => {
            const odds = extractOddsSummary(ev);
            const bookable =
              ev.status === "UPCOMING" &&
              ev.estimateStartTime > Date.now() + 20_000 &&
              Boolean(odds);
            return stripNullish({
              game_id: ev.gameId,
              league: ev.league,
              position: ev.position || null,
              match_date: ev.matchDate,
              match_time: ev.matchTime,
              kickoff_utc: new Date(ev.estimateStartTime).toISOString(),
              home_team: ev.homeTeam,
              away_team: ev.awayTeam,
              score: ev.score,
              match_status: ev.matchStatus,
              played_seconds: ev.playedSeconds,
              status: ev.status,
              bookable,
              odds,
            });
          })
          .filter((m) => (bookableOnly ? m.bookable : true));

        return {
          source: liveEventsRes.usedLastGoodFallback
            ? "sportybet:factsCenter (last-good fallback; started matches pruned)"
            : "sportybet:factsCenter (canonical live status)",
          updated_at: new Date().toISOString(),
          timezone: "Africa/Lagos (WAT, UTC+01:00)",
          live_count: liveEventsRes.live.length,
          upcoming_count: liveEventsRes.upcoming.length,
          total_matching: filtered.length,
          ...(liveEventsRes.upcomingFetchError
            ? {
                upstream_error: liveEventsRes.upcomingFetchError,
                used_last_good_fallback: liveEventsRes.usedLastGoodFallback,
                last_good_updated_at: liveEventsRes.lastGoodUpdatedAt,
              }
            : {}),
          upcoming_diagnostics: liveEventsRes.upcomingDiagnostics.slice(-4).map((d) => ({
            page: d.page,
            httpStatus: d.httpStatus,
            bizCode: d.bizCode,
            totalNum: d.totalNum,
            eventsCount: d.eventsCount,
            error: d.error,
          })),
          matches: filtered.slice(0, effectiveLimit),
        };
      }

      const res = queryLiveMatches({
        status,
        league,
        team: search,
        limit: bookableOnly ? 100 : effectiveLimit,
      });

      const mapped = res.matches
        .map((m) => {
          const bookable = Boolean(
            m.odds &&
              (m.odds.home_win !== undefined ||
                m.odds.over !== undefined ||
                m.odds.away_win !== undefined),
          );
          return stripNullish({
            game_id: m.game_id,
            league: m.league,
            position: m.position,
            match_date: m.match_date,
            match_time: m.match_time,
            home_team: m.home_team,
            away_team: m.away_team,
            score: m.score,
            ht_score: m.ht_score,
            match_status: m.match_status,
            played_seconds: m.played_seconds,
            status: m.status,
            bookable,
            odds: m.odds,
          });
        })
        .filter((m) => (bookableOnly ? m.bookable : true))
        .slice(0, effectiveLimit);

      return {
        ...res,
        total_matching: bookableOnly ? mapped.length : res.total_matching,
        matches: mapped,
      };
    },
  },
  {
    name: "get_match_results",
    description:
      "Query completed vFootball match results (FT/HT scores, slot position, and pre-match odds) from the rolling 7-day files.",
    inputSchema: {
      type: "object",
      properties: {
        date: {
          type: "string",
          description: "Date filter: TODAY (default), ALL (7-day window), or YYYY-MM-DD.",
        },
        league: {
          type: "string",
          description: "Optional league filter (England, Spain, Italy, Germany, France, or ALL).",
        },
        search: {
          type: "string",
          description: "Optional team code, game_id, or score filter.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum completed results to return (default 20).",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const date = asString(args.date) ?? "TODAY";
      const league = asString(args.league) ?? "ALL";
      const search = asString(args.search) ?? asString(args.team) ?? "";
      const effectiveLimit = clampInt(args.limit, 20, 1, 100);

      const res = queryMatchResults({
        date,
        league,
        team: search,
        limit: effectiveLimit,
      });

      return {
        ...res,
        matches: res.matches.map((m) =>
          stripNullish({
            game_id: m.game_id,
            league: m.league,
            position: m.position,
            match_date: m.match_date,
            match_time: m.match_time,
            home_team: m.home_team,
            away_team: m.away_team,
            score: m.score,
            ht_score: m.ht_score,
            odds: m.odds,
          }),
        ),
      };
    },
  },
  {
    name: "get_match_details",
    description:
      "Get full match details for a game_id including Double Chance outcomes (1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away)), 10-round slot position track, and 7-day head-to-head stats.",
    inputSchema: {
      type: "object",
      properties: {
        game_id: {
          type: "string",
          description: "SportyBet vFootball game_id.",
        },
      },
      required: ["game_id"],
      additionalProperties: false,
    },
    execute: async (args) => {
      const gameId = asString(args.game_id);
      if (!gameId) {
        throw new Error("game_id is required.");
      }

      const liveFeed = readLiveFeed();
      const idLower = gameId.toLowerCase();

      let foundMatch: AnyMatchRecord | undefined = liveFeed.live_matches.find(
        (m) => m.game_id.toLowerCase() === idLower,
      );
      let source: "LIVE" | "UPCOMING" | "RESULT" = "LIVE";
      let pool: AnyMatchRecord[] = liveFeed.live_matches;

      if (!foundMatch) {
        foundMatch = liveFeed.upcoming_matches.find(
          (m) => m.game_id.toLowerCase() === idLower,
        );
        if (foundMatch) {
          source = "UPCOMING";
          pool = liveFeed.upcoming_matches;
        }
      }

      if (!foundMatch) {
        const allResults = readAllSevenDayResults();
        foundMatch = allResults.find(
          (m) => m.game_id.toLowerCase() === idLower,
        );
        if (foundMatch) {
          source = "RESULT";
          pool = allResults;
        }
      }

      if (!foundMatch) {
        return {
          found: false,
          game_id: gameId,
          error: `Match ${gameId} not found in live feed or 7-day results.`,
        };
      }

      const { position, round_size } = resolveSlotPosition(foundMatch, pool);
      const doubleChance = buildDoubleChance(foundMatch.score);

      const positionTrack = formatCompactPositionTrack(
        trackPositionAcrossRounds({
          league: foundMatch.league,
          position,
          lastN: 10,
          date: "ALL",
        }),
        10,
      );

      const h2h = computeTeamOrLeagueStats({
        team: foundMatch.home_team,
        opponent: foundMatch.away_team,
        league: foundMatch.league,
        date: "ALL",
      });

      return {
        found: true,
        source,
        updated_at: liveFeed.updated_at,
        match: stripNullish({
          ...foundMatch,
          position,
          round_size,
        }),
        double_chance: doubleChance,
        position_track: positionTrack,
        h2h,
      };
    },
  },
  {
    name: "track_position_across_rounds",
    description:
      "Track a round slot position (1 to 10 or 'ALL') across consecutive rounds in a league (or 'ALL') for lastN (or 'ALL' 7-day rounds). Returns compact percentages (including over_1_5_pct for 1.5 / Over 1.5 = 2+ total goals, home_over_1_5_pct for Home 1.5 / Home Over 1.5 = Home 2+ goals, away_over_1_5_pct for Away 1.5 / Away Over 1.5 = Away 2+ goals, Over 2.5, BTTS), Double Chance (1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away)), streaks, droughts, live/next match, and up to 15 recent rounds.",
    inputSchema: {
      type: "object",
      properties: {
        league: {
          type: "string",
          description: "England, Spain, Italy, Germany, France, or 'ALL' (default ALL).",
        },
        position: {
          oneOf: [
            { type: "integer", minimum: 1, maximum: 10 },
            { type: "string", enum: ["ALL"] },
          ],
          description: "Slot position 1 to 10, or 'ALL' to compare all 10 slots.",
        },
        lastN: {
          oneOf: [
            { type: "integer", minimum: 1 },
            { type: "string", enum: ["ALL"] },
          ],
          description: "Number of recent rounds (default 10) or 'ALL'.",
        },
        focus: {
          type: "string",
          enum: ["all", "home", "away", "draw", "over", "btts", "ht", "dc"],
          description: "Focus area: all, home, away, draw, over, btts, ht, or dc.",
        },
        date: {
          type: "string",
          description: "ALL (7-day window, default), TODAY, or YYYY-MM-DD.",
        },
      },
      required: ["position"],
      additionalProperties: false,
    },
    execute: async (args) => {
      let position: number | "ALL";
      if (
        typeof args.position === "string" &&
        args.position.trim().toUpperCase() === "ALL"
      ) {
        position = "ALL";
      } else {
        const posNum = asNumber(args.position);
        if (posNum === undefined || posNum < 1 || posNum > 10) {
          throw new Error("position must be an integer between 1 and 10, or 'ALL'.");
        }
        position = Math.floor(posNum);
      }

      let lastN: number | "ALL" = 10;
      if (
        typeof args.lastN === "string" &&
        args.lastN.trim().toUpperCase() === "ALL"
      ) {
        lastN = "ALL";
      } else if (args.lastN !== undefined) {
        const n = asNumber(args.lastN);
        if (n !== undefined && n >= 1) {
          lastN = Math.floor(n);
        }
      }

      const validFocus = new Set([
        "all",
        "home",
        "away",
        "draw",
        "over",
        "btts",
        "ht",
        "dc",
      ]);
      const rawFocus = asString(args.focus)?.toLowerCase() ?? "all";
      const focus = (validFocus.has(rawFocus) ? rawFocus : "all") as
        | "all"
        | "home"
        | "away"
        | "draw"
        | "over"
        | "btts"
        | "ht"
        | "dc";

      const res = trackPositionAcrossRounds({
        league: asString(args.league) ?? "ALL",
        position,
        lastN,
        focus,
        date: asString(args.date) ?? "ALL",
      });

      return formatCompactPositionTrack(res, 15);
    },
  },
  {
    name: "get_team_or_league_stats",
    description:
      "Compute rolling stats (W/D/L, average goals, Over 2.5%, BTTS%, frequent scores, and recent matches) for a team, head-to-head matchup, or league.",
    inputSchema: {
      type: "object",
      properties: {
        team: {
          type: "string",
          description: "Optional team code, e.g. ARS, RMA, PSG.",
        },
        opponent: {
          type: "string",
          description: "Optional second team code for head-to-head stats.",
        },
        league: {
          type: "string",
          description: "Optional league filter (England, Spain, Italy, Germany, France, or ALL).",
        },
        days: {
          type: "integer",
          minimum: 1,
          maximum: 7,
          description: "Optional lookback window in days (1 = TODAY, 7 = ALL 7 days).",
        },
        date: {
          type: "string",
          description: "Optional explicit date filter: ALL, TODAY, or YYYY-MM-DD.",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const explicitDate = asString(args.date);
      const days = asNumber(args.days);
      const resolvedDate =
        explicitDate ?? (days !== undefined && days <= 1 ? "TODAY" : "ALL");

      return computeTeamOrLeagueStats({
        team: asString(args.team),
        opponent: asString(args.opponent),
        league: asString(args.league),
        date: resolvedDate,
      });
    },
  },
  {
    name: "backtest_custom_rule",
    description:
      "Deterministically backtest an ad-hoc vFootball rule across the rolling 7-day files, including 1.5 (Over 1.5 = 2+ total goals), Under 1.5 (0-1 total goals), Home 1.5 (Home Over 1.5 = Home 2+ goals), and Away 1.5 (Away Over 1.5 = Away 2+ goals). Returns exact sample size, hit rate, Wilson lower bound, ROI%, EV%, streaks, and recent triggers.",
    inputSchema: {
      type: "object",
      properties: {
        market: {
          type: "string",
          description:
            "Target market: 1/Home, X/Draw, 2/Away, 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away), 1.5/Over 1.5 (2+ total goals), Under 1.5 (0-1 total goals), Home 1.5/Home Over 1.5 (Home 2+ goals), Away 1.5/Away Over 1.5 (Away 2+ goals), Over 2.5, Under 2.5, GG, NG.",
        },
        league: {
          type: "string",
          description: "Optional league filter (England, Spain, Italy, Germany, France, or ALL).",
        },
        position: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description: "Optional slot position (1 to 10).",
        },
        prevRoundCondition: {
          type: "string",
          description:
            "Optional condition on the previous round at the same slot (e.g. Draw, Over 2.5, Over 1.5, Under 1.5, Home Over 1.5, Away Over 1.5, Away, Home, Under 2.5, GG, NG).",
        },
        minOdd: {
          type: "number",
          description: "Optional minimum pre-match odd filter.",
        },
        maxOdd: {
          type: "number",
          description: "Optional maximum pre-match odd filter.",
        },
        days: {
          type: "integer",
          minimum: 1,
          maximum: 7,
          description: "Lookback window in days (1 to 7, default 7).",
        },
      },
      required: ["market"],
      additionalProperties: false,
    },
    execute: async (args) => {
      const market = asString(args.market);
      if (!market) {
        throw new Error("market is required.");
      }

      const position = asNumber(args.position);
      const minOdd = asNumber(args.minOdd);
      const maxOdd = asNumber(args.maxOdd);
      const days = asNumber(args.days);

      return backtestCustomRule({
        market,
        league: asString(args.league),
        position:
          position !== undefined && position >= 1 && position <= 10
            ? Math.floor(position)
            : undefined,
        prevRoundCondition: asString(args.prevRoundCondition),
        minOdd: minOdd !== undefined && minOdd > 0 ? minOdd : undefined,
        maxOdd: maxOdd !== undefined && maxOdd > 0 ? maxOdd : undefined,
        days:
          days !== undefined && days >= 1 && days <= 7
            ? Math.floor(days)
            : undefined,
      });
    },
  },
  {
    name: "get_scraper_status",
    description:
      "Check 7-day vFootball scraper status, available rolling dates, and completed/live match counts.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute: async () => {
      return readScraperStatus();
    },
  },
  {
    name: "book_vfootball_matches",
    description:
      "Generate a real SportyBet vFootball booking code for 1 or more upcoming/live matches and record it in the booking tracker with source 'mcp'. Supported markets: 1/Home, X/Draw, 2/Away, 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away), 1.5 / Over 1.5 (2+ total goals), Under 1.5 (0-1 total goals), Home 1.5 / Home Over 1.5 (Home 2+ goals), Away 1.5 / Away Over 1.5 (Away 2+ goals), Over 2.5, Under 2.5, GG, NG, 1st Half 1X2.",
    inputSchema: {
      type: "object",
      properties: {
        selections: {
          type: "array",
          minItems: 1,
          description: "One or more vFootball selections to book.",
          items: {
            type: "object",
            properties: {
              league: { type: "string" },
              match_query: {
                type: "string",
                description: "Matchup query, e.g. 'ARS vs EVE'.",
              },
              home_team: { type: "string" },
              away_team: { type: "string" },
              game_id: { type: "string" },
              event_id: { type: "string" },
              position: { type: "integer", minimum: 1, maximum: 10 },
              status: { type: "string", enum: ["UPCOMING", "LIVE", "ANY"] },
              match_time: { type: "string" },
              market: {
                type: "string",
                description:
                  "Market pick, e.g. '1', 'X', '2', '1X', '12', 'X2', 'Over 1.5' (2+ total goals), 'Under 1.5', 'Home Over 1.5' / 'Home 1.5' (Home 2+ goals), 'Away Over 1.5' / 'Away 1.5' (Away 2+ goals), 'Over 2.5', 'Under 2.5', 'GG', 'NG'.",
              },
            },
            required: ["market"],
          },
        },
        region: {
          type: "string",
          enum: ["ng", "gh", "ke", "tz", "ug", "zm"],
          description: "SportyBet region (default 'ng').",
        },
        label: {
          type: "string",
          description: "Optional short label for the booking tracker.",
        },
      },
      required: ["selections"],
      additionalProperties: false,
    },
    execute: async (args) => {
      if (!Array.isArray(args.selections) || args.selections.length === 0) {
        throw new Error("selections must be a non-empty array.");
      }

      const mapped: BookSelectionInput[] = args.selections.map((item, idx) => {
        if (!item || typeof item !== "object") {
          throw new Error(`Selection at index ${idx} must be an object.`);
        }
        const obj = item as Record<string, unknown>;
        const pick = asString(obj.market) ?? asString(obj.pick);
        if (!pick) {
          throw new Error(`Selection at index ${idx} is missing 'market'.`);
        }
        const rawStatus = asString(obj.status)?.toUpperCase();
        const status: "UPCOMING" | "LIVE" | "ANY" | undefined =
          rawStatus === "UPCOMING" || rawStatus === "LIVE" || rawStatus === "ANY"
            ? rawStatus
            : undefined;
        const pos = asNumber(obj.position);

        return {
          event_id: asString(obj.event_id),
          game_id: asString(obj.game_id),
          league: asString(obj.league),
          position:
            pos !== undefined && pos >= 1 && pos <= 10
              ? Math.floor(pos)
              : undefined,
          home_team: asString(obj.home_team),
          away_team: asString(obj.away_team),
          match: asString(obj.match_query) ?? asString(obj.match),
          status,
          match_time: asString(obj.match_time),
          pick,
        };
      });

      const autoParts = mapped.slice(0, 3).map((s) => {
        const target =
          s.match ||
          (s.home_team && s.away_team
            ? `${s.home_team} vs ${s.away_team}`
            : null) ||
          (s.position ? `Pos #${s.position}` : s.league || s.game_id || "Match");
        return `${target} (${s.pick})`;
      });
      const overflow =
        mapped.length > 3 ? ` +${mapped.length - 3} more` : "";
      const resolvedLabel = (
        asString(args.label) || `MCP: ${autoParts.join(", ")}${overflow}`
      ).slice(0, 140);

      return bookVFootballSelections(mapped, asString(args.region) ?? "ng", {
        source: "mcp",
        label: resolvedLabel,
      });
    },
  },
  {
    name: "get_tracked_bookings",
    description:
      "Settle pending legs and return tracked SportyBet booking codes with strict Full-Code Wins (a code counts as WON only when 100% of its legs win) and Total Match Wins.",
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["all", "chat", "lab", "live", "match", "api", "mcp"],
          description: "Optional source filter (default all).",
        },
        status: {
          type: "string",
          enum: ["ALL", "WON", "LOST", "PENDING"],
          description: "Optional booking code status filter (default ALL).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum recent booking codes to return (default 15).",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const settlement = await settleTrackedBookings();
      const rawSource = asString(args.source)?.toLowerCase();
      const rawStatus = asString(args.status)?.toUpperCase();
      const effectiveLimit = clampInt(args.limit, 15, 1, 50);

      const { summary, bookings } = getTrackedBookings({
        source: rawSource && rawSource !== "all" ? rawSource : undefined,
        status: rawStatus && rawStatus !== "ALL" ? rawStatus : undefined,
        limit: effectiveLimit,
      });

      const settledCodes = summary.codesWon + summary.codesLost;
      return {
        newlySettledLegs: settlement.newlySettledLegs,
        newlySettledCodes: settlement.newlySettledCodes,
        fullCodeWins: {
          codesWon: summary.codesWon,
          codesLost: summary.codesLost,
          codesPending: summary.codesPending,
          settledCodes,
          totalCodes: summary.totalCodes,
          codeWinRatePct: summary.codeWinRatePct,
          netProfitUnits: summary.netProfitUnits,
          roiPct: summary.roiPct,
        },
        totalMatchWins: {
          totalMatchesWon: summary.totalMatchesWon,
          totalMatchesLost: summary.totalMatchesLost,
          totalMatchesPending: summary.totalMatchesPending,
          totalMatchesSettled: summary.totalMatchesSettled,
          matchWinRatePct: summary.matchWinRatePct,
        },
        recentCodes: bookings.map((b) =>
          stripNullish({
            code: b.bookingCode,
            shareUrl: b.shareUrl,
            source: b.source,
            label: b.label,
            createdAt: b.createdAt,
            settledAt: b.settledAt,
            status: b.status,
            totalOdds: b.totalOdds,
            netProfitUnits: b.netProfitUnits,
            matchesWon: `${b.legsWon}/${b.totalLegs}`,
            legsLost: b.legsLost,
            legsPending: b.legsPending,
            legs: b.legs.map((l) =>
              stripNullish({
                match: `${l.home} vs ${l.away}`,
                league: l.league,
                kickoff: l.kickoff,
                pick: l.pick,
                odd: l.odd,
                status: l.status,
                score: l.finalScore,
                ht: l.htScore,
              }),
            ),
          }),
        ),
      };
    },
  },
  {
    name: "run_pattern_lab",
    description:
      "Run automated Pattern Lab actions: 'full' (5 analyses + real SportyBet booking codes), 'scoped' (targeted spec supporting 1.5 / Over 1.5 = 2+ total goals, Under 1.5, Home 1.5 / Home Over 1.5 = Home 2+ goals, Away 1.5 / Away Over 1.5 = Away 2+ goals, Over/Under 2.5, 1X/12/X2, GG/NG), 'verify' (settle completed lab legs), or 'reuse' (re-book a proven strategyId).",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["full", "scoped", "verify", "reuse"],
          description: "Pattern Lab action mode.",
        },
        spec: {
          type: "string",
          description:
            "Required for mode='scoped', e.g. '1.5', 'england home 1.5 4 odds', 'spain away 1.5', 'england over 2.5', or 'spain 12 @3.0'.",
        },
        minOdd: {
          type: "number",
          description: "Optional minimum target total odd filter.",
        },
        strategyId: {
          type: "string",
          description: "Required for mode='reuse'.",
        },
        region: {
          type: "string",
          enum: ["ng", "gh", "ke", "tz", "ug", "zm"],
          description: "Optional SportyBet region (default 'ng').",
        },
      },
      required: ["mode"],
      additionalProperties: false,
    },
    execute: async (args) => {
      const mode = asString(args.mode)?.toLowerCase();
      const region = asString(args.region);
      const minOdd = asNumber(args.minOdd) ?? null;

      switch (mode) {
        case "full": {
          const res = await runFullLab(region, minOdd);
          return {
            ok: true,
            mode: "full",
            reusedCount: res.reusedCount,
            freshCount: res.freshCount,
            run: compactLabRun(res.run),
          };
        }
        case "scoped": {
          const spec = asString(args.spec);
          if (!spec) {
            throw new Error("spec is required when mode is 'scoped'.");
          }
          const res = await runScopedLab(spec, region, minOdd);
          return {
            ok: true,
            mode: "scoped",
            parsedSpec: res.parsedSpec,
            run: compactLabRun(res.run),
            autoFullRunId: res.autoFullRun?.id ?? null,
          };
        }
        case "verify": {
          const res = verifyAndSettleLabRuns();
          return {
            ok: true,
            mode: "verify",
            newlySettledLegs: res.newlySettledLegs,
            newlySettledAnalyses: res.newlySettledAnalyses,
            newElite80Count: res.newElite80Count,
          };
        }
        case "reuse": {
          const strategyId = asString(args.strategyId);
          if (!strategyId) {
            throw new Error("strategyId is required when mode is 'reuse'.");
          }
          const res = await reuseStrategyAndBook(strategyId, region, minOdd);
          if (!res.ok) {
            return {
              ok: false,
              mode: "reuse",
              error: res.error || "Could not reuse strategy.",
            };
          }
          return {
            ok: true,
            mode: "reuse",
            run: res.run ? compactLabRun(res.run) : null,
            strategy: res.strategy
              ? {
                  id: res.strategy.id,
                  name: res.strategy.name,
                  league: res.strategy.league,
                  position: res.strategy.position,
                  market: res.strategy.market,
                  allTimeWinRate: res.strategy.allTimeWinRate,
                }
              : null,
          };
        }
        default:
          throw new Error(
            "mode must be one of: 'full', 'scoped', 'verify', 'reuse'.",
          );
      }
    },
  },
  {
    name: "get_lab_dashboard",
    description:
      "Read Pattern Lab dashboard status, summary stats, top all-time and today strategies, elite 80%+ winners, and recent runs (or a lightweight summary when summaryOnly=true).",
    inputSchema: {
      type: "object",
      properties: {
        summaryOnly: {
          type: "boolean",
          description: "Set true to return a compact status and summary payload.",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const summaryOnly = asBoolean(args.summaryOnly) ?? false;
      const dashboard = getLabDashboardData();
      const latestRun = dashboard.runs[0] ?? null;

      if (summaryOnly) {
        return {
          active: dashboard.active,
          activeSince: dashboard.activeSince,
          activeMode: latestRun?.mode ?? null,
          activeSpec: latestRun?.spec ?? null,
          lastRunAt: latestRun?.createdAt ?? dashboard.lastUpdatedAt ?? null,
          summary: dashboard.summary,
        };
      }

      return {
        active: dashboard.active,
        activeSince: dashboard.activeSince,
        lastUpdatedAt: dashboard.lastUpdatedAt,
        summary: dashboard.summary,
        timeframeBreakdown: dashboard.timeframeBreakdown,
        topAllTime: dashboard.rankings.byAllTime.slice(0, 10).map((s) => ({
          id: s.id,
          name: s.name,
          league: s.league,
          position: s.position,
          market: s.market,
          timeframe: s.timeframe,
          allTimeWins: s.allTimeWins,
          allTimeRuns: s.allTimeRuns,
          allTimeWinRate: s.allTimeWinRate,
          confidence: s.confidence,
        })),
        topToday: dashboard.rankings.byToday.slice(0, 10).map((s) => ({
          id: s.id,
          name: s.name,
          league: s.league,
          position: s.position,
          market: s.market,
          todayWins: s.todayWins,
          todayRuns: s.todayRuns,
          todayWinRate: s.todayWinRate,
        })),
        elite80: dashboard.elite80.slice(0, 10).map((e) => ({
          runId: e.runId,
          strategyName: e.strategyName,
          league: e.league,
          position: e.position,
          market: e.market,
          hitRatePct: e.hitRatePct,
          wonLegs: e.wonLegs,
          totalLegs: e.totalLegs,
          totalOdds: e.totalOdds,
          bookingCode: e.bookingCode,
        })),
        recentRuns: dashboard.runs.slice(0, 10).map(compactLabRun),
      };
    },
  },
  {
    name: "get_lab_run_detail",
    description:
      "Retrieve full details for a specific Pattern Lab run by runId, including all analyses, timeframe stats, and booked legs.",
    inputSchema: {
      type: "object",
      properties: {
        runId: {
          type: "string",
          description: "Pattern Lab run ID.",
        },
      },
      required: ["runId"],
      additionalProperties: false,
    },
    execute: async (args) => {
      const runId = asString(args.runId);
      if (!runId) {
        throw new Error("runId is required.");
      }

      const run = getLabRunById(runId);
      if (!run) {
        return {
          found: false,
          runId,
          error: `Lab run "${runId}" not found.`,
        };
      }
      return {
        found: true,
        run,
      };
    },
  },
  {
    name: "recall_lab_winners",
    description:
      "Recall deduplicated verified working Pattern Lab strategies cross-checked against live upcoming odds and Expected Value (EV%), plus settled 80%+ elite winners.",
    inputSchema: {
      type: "object",
      properties: {
        spec: {
          type: "string",
          description:
            "Optional filter spec, e.g. 'england over 2.5', 'spain pos 2', or '12'.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 30,
          description: "Maximum strategies to return (default 12).",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const spec = asString(args.spec) ?? "";
      const limit = clampInt(args.limit, 12, 1, 30);
      const parsed = spec ? parseLabSpec(spec) : null;

      const ctx = getWorkingLabContextForAI();
      const liveFeed = readLiveFeed();

      const leagueNeedle = parsed?.league?.toLowerCase() ?? "";
      const marketNeedle = parsed?.market?.toLowerCase() ?? "";
      const posFilter = parsed?.position ?? null;

      const matchesFilter = (item: {
        league: string;
        market: string;
        position: number;
      }) => {
        if (leagueNeedle && !item.league.toLowerCase().includes(leagueNeedle)) {
          return false;
        }
        if (marketNeedle && !item.market.toLowerCase().includes(marketNeedle)) {
          return false;
        }
        if (posFilter !== null && item.position !== posFilter) {
          return false;
        }
        return true;
      };

      const byId = new Map<
        string,
        { s: LabStrategyStat; tags: Set<string> }
      >();
      const addList = (list: LabStrategyStat[], tag: string) => {
        for (const s of list) {
          if (!matchesFilter(s)) continue;
          const existing = byId.get(s.id);
          if (existing) {
            existing.tags.add(tag);
          } else {
            byId.set(s.id, { s, tags: new Set([tag]) });
          }
        }
      };

      addList(ctx.workingStrategies, "working100");
      addList(ctx.topAllTime, "topAllTime");
      addList(ctx.topToday, "topToday");

      const strategies = Array.from(byId.values())
        .slice(0, limit)
        .map(({ s, tags }) => {
          const ev = computeLiveEvForStrategy(s, liveFeed);
          return stripNullish({
            id: s.id,
            name: s.name,
            league: s.league,
            position: s.position,
            market: s.market,
            timeframe: s.timeframe,
            tags: Array.from(tags),
            allTime: `${s.allTimeWins}/${s.allTimeRuns} (${s.allTimeWinRate}%)`,
            today:
              s.todayRuns > 0
                ? `${s.todayWins}/${s.todayRuns} (${s.todayWinRate}%)`
                : undefined,
            confidence: s.confidence,
            nextMatch: ev.nextMatch,
            liveOdd: ev.liveOdd,
            impliedProbPct: ev.impliedProbPct,
            evPct: ev.evPct,
          });
        });

      const elite80 = ctx.elite80
        .filter(matchesFilter)
        .slice(0, Math.min(limit, 10))
        .map((e) => ({
          runId: e.runId,
          strategyName: e.strategyName,
          league: e.league,
          position: e.position,
          market: e.market,
          hitRatePct: e.hitRatePct,
          wonLegs: e.wonLegs,
          totalLegs: e.totalLegs,
          totalOdds: e.totalOdds,
          bookingCode: e.bookingCode,
        }));

      const latestRuns = ctx.latestRuns.slice(0, 5).map((r) => ({
        id: r.id,
        mode: r.mode,
        spec: r.spec,
        dayLabel: r.dayLabel,
        settlement: {
          status: r.settlement.status,
          wonLegs: r.settlement.wonLegs,
          totalLegs: r.settlement.totalLegs,
          pendingLegs: r.settlement.pendingLegs,
        },
        codes: r.analyses
          .map((a) => a.booking.booking_code)
          .filter((c): c is string => Boolean(c)),
      }));

      return {
        active: ctx.active,
        activeSince: ctx.activeSince,
        lastUpdatedAt: ctx.lastUpdatedAt,
        filterSpec: spec || null,
        strategies,
        elite80,
        latestRuns,
      };
    },
  },
  {
    name: "send_email",
    description:
      "Send a clean, responsive HTML email (zero em-dashes) via Namecheap Private Email SMTP.",
    inputSchema: {
      type: "object",
      properties: {
        to: {
          type: "string",
          description: "Recipient email address.",
        },
        subject: {
          type: "string",
          description: "Email subject line.",
        },
        content: {
          type: "string",
          description: "Clean markdown content rendered into HTML.",
        },
        subtitle: {
          type: "string",
          description: "Optional subtitle under the email header.",
        },
        bookingCode: {
          type: "string",
          description: "Optional SportyBet booking code displayed in a callout box.",
        },
        ctaLabel: {
          type: "string",
          description: "Optional call-to-action button label.",
        },
        ctaUrl: {
          type: "string",
          description: "Optional call-to-action button https:// URL.",
        },
      },
      required: ["to", "subject", "content"],
      additionalProperties: false,
    },
    execute: async (args) => {
      const to = asString(args.to);
      const subject = asString(args.subject);
      const content = asString(args.content);
      if (!to || !subject || !content) {
        throw new Error("to, subject, and content are required.");
      }

      return sendFormattedEmail({
        to,
        subject,
        content,
        subtitle: asString(args.subtitle),
        bookingCode: asString(args.bookingCode),
        ctaLabel: asString(args.ctaLabel),
        ctaUrl: asString(args.ctaUrl),
      });
    },
  },
  {
    name: "list_project_links",
    description:
      "List all app pages, JSON API routes, and SportyBet vFootball links from lib/project-links.ts.",
    inputSchema: {
      type: "object",
      properties: {
        baseUrl: {
          type: "string",
          description:
            "Optional base URL (e.g. 'https://ai.socialxchange.xyz' or 'http://localhost:3000') to resolve relative paths into full URLs.",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const rawBase = asString(args.baseUrl);
      const cleanBase = rawBase ? rawBase.replace(/\/+$/, "") : null;

      return {
        baseUrl: cleanBase,
        count: PROJECT_LINKS.length,
        links: PROJECT_LINKS.map((l) => ({
          id: l.id,
          label: l.label,
          url: l.url,
          fullUrl:
            cleanBase && l.url.startsWith("/") ? `${cleanBase}${l.url}` : l.url,
          description: l.description,
        })),
      };
    },
  },
  {
    name: "analyse_upcoming",
    description:
      "On-demand locked refresh + code-only ranking of open pre-match fixtures. Returns a short summary (top 3 patterns and top 3 picks, never raw rows) and honestly states 'no edge found' when 0 patterns meet the PROVEN 1,000+ unseen picks bar.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Optional plain-English focus (e.g. 'england over 1.5', 'spain 12', 'strong home').",
        },
        region: {
          type: "string",
          enum: ["ng", "gh", "ke", "tz", "ug", "zm"],
          description: "SportyBet region (default 'ng').",
        },
      },
      additionalProperties: false,
    },
    execute: async (args, context) => {
      const ownerId = context?.ownerId || DEFAULT_LOCAL_OWNER_ID;
      const query = asString(args.query) || "";
      const region = (asString(args.region) || "ng") as
        | "ng"
        | "gh"
        | "ke"
        | "tz"
        | "ug"
        | "zm";
      return runOnDemandAnalysis(ownerId, query, region);
    },
  },
  {
    name: "book_or_paper_slip",
    description:
      "Shared on-demand booking & paper-tracking pipeline: calls refresh(), checks open pre-match markets, ranks candidates (supports targetOdds like 'book 10 odds'), logs the slip privately under server-resolved owner_id, and returns bookingCode (or paper slip), evidence, slipChancePct, kickoffTimes, and explicit failureReasons.",
    inputSchema: {
      type: "object",
      properties: {
        spec: {
          type: "string",
          description:
            "Natural request (e.g. 'book 10 odds', 'england over 1.5 5 odds', '12 3 odds').",
        },
        targetOdds: {
          type: "number",
          description: "Optional minimum combined odds target (e.g. 10).",
        },
        isPaper: {
          type: "boolean",
          description:
            "If true, tracks as a paper slip without generating a SportyBet booking code.",
        },
        region: {
          type: "string",
          enum: ["ng", "gh", "ke", "tz", "ug", "zm"],
          description: "SportyBet region (default 'ng').",
        },
      },
      additionalProperties: false,
    },
    execute: async (args, context) => {
      const ownerId = context?.ownerId || DEFAULT_LOCAL_OWNER_ID;
      const spec = asString(args.spec) || "";
      const targetOdds =
        typeof args.targetOdds === "number" && Number.isFinite(args.targetOdds)
          ? args.targetOdds
          : null;
      const isPaper = Boolean(args.isPaper);
      const region = (asString(args.region) || "ng") as
        | "ng"
        | "gh"
        | "ke"
        | "tz"
        | "ug"
        | "zm";
      return runOnDemandBookOrPaper(ownerId, {
        spec,
        targetOdds,
        isPaper,
        source: "mcp",
        region,
      });
    },
  },
  {
    name: "get_my_bets",
    description:
      "Calls refresh() and returns ONLY the authenticated owner's private real booking codes and paper slips, showing losses as clearly as wins.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "number",
          description: "Max recent slips to return (default 15).",
        },
      },
      additionalProperties: false,
    },
    execute: async (args, context) => {
      const ownerId = context?.ownerId || DEFAULT_LOCAL_OWNER_ID;
      const limit =
        typeof args.limit === "number" && Number.isFinite(args.limit)
          ? Math.max(1, Math.min(50, Math.floor(args.limit)))
          : 15;
      return getOwnerBetsSummary(ownerId, limit);
    },
  },
  {
    name: "save_user_idea",
    description:
      "Parses a plain-English betting pattern idea into structured conditions + pick and saves it privately under the server-resolved owner_id.",
    inputSchema: {
      type: "object",
      properties: {
        rawText: {
          type: "string",
          description:
            "Plain-English pattern idea (e.g. 'England strong home vs weak away home 1.5').",
        },
      },
      required: ["rawText"],
      additionalProperties: false,
    },
    execute: async (args, context) => {
      const ownerId = context?.ownerId || DEFAULT_LOCAL_OWNER_ID;
      const rawText = asString(args.rawText) || "";
      if (!rawText) {
        throw new Error("rawText is required.");
      }
      return saveOwnerIdea(ownerId, rawText);
    },
  },
  {
    name: "analyse_matches",
    description:
      "On-demand locked refresh + code-only ranking of open pre-match vFootball matches. Returns top 3 patterns and top 3 picks (never raw rows) with honest 'no edge found' verdict when 0 patterns meet the PROVEN 1,000+ unseen picks bar.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Optional plain-English focus (e.g. 'england over 1.5', 'spain 12', 'strong home').",
        },
        region: {
          type: "string",
          enum: ["ng", "gh", "ke", "tz", "ug", "zm"],
          description: "SportyBet region (default 'ng').",
        },
      },
      additionalProperties: false,
    },
    execute: async (args, context) => {
      const ownerId = context?.ownerId || DEFAULT_LOCAL_OWNER_ID;
      const query = asString(args.query) || "";
      const region = (asString(args.region) || "ng") as
        | "ng"
        | "gh"
        | "ke"
        | "tz"
        | "ug"
        | "zm";
      return runOnDemandAnalysis(ownerId, query, region);
    },
  },
  {
    name: "query_supabase_history",
    description:
      "Query historical SportyBet vFootball results beyond 7 days (30d, 90d, 365d, all-time, or custom date range) directly from Supabase public.vf_matches (188,000+ rows). Returns compact code-computed summaries with 95% Wilson CIs for 1X2, DC, O/U 1.5, Home/Away 1.5, O/U 2.5, BTTS, and 0-0.",
    inputSchema: {
      type: "object",
      properties: {
        days: {
          type: "number",
          description:
            "Lookback days anchored to latest stored match date (default 30; e.g. 7, 30, 90, 365).",
        },
        startDate: {
          type: "string",
          description: "Optional start date YYYY-MM-DD.",
        },
        endDate: {
          type: "string",
          description: "Optional end date YYYY-MM-DD.",
        },
        league: {
          type: "string",
          description:
            "Optional league filter ('England - Virtual', 'Spain - Virtual', 'Italy - Virtual', 'Germany - Virtual', 'France - Virtual', or 'ALL').",
        },
        team: {
          type: "string",
          description: "Optional 3-letter team code (e.g. 'ARS', 'MCI', 'RMA').",
        },
        maxRows: {
          type: "number",
          description: "Max rows to aggregate (default 12000, max 25000).",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      return querySupabaseHistory({
        days: typeof args.days === "number" ? args.days : undefined,
        startDate: asString(args.startDate) || undefined,
        endDate: asString(args.endDate) || undefined,
        league: asString(args.league) || undefined,
        team: asString(args.team) || undefined,
        maxRows: typeof args.maxRows === "number" ? args.maxRows : undefined,
      });
    },
  },
  {
    name: "get_prematch_odds",
    description:
      "Get live strictly pre-match odds (captured_at < kickoff_at) across ALL markets including O/U 1.5 (odd_over_1_5, odd_under_1_5), Home Team 1.5 (odd_home_over_1_5), Away Team 1.5 (odd_away_over_1_5), O/U 2.5, 1X2, Double Chance (1X/12/X2), and GG/NG, plus verified pre-match snapshot count in Supabase.",
    inputSchema: {
      type: "object",
      properties: {
        league: {
          type: "string",
          description: "Optional league filter or 'ALL'.",
        },
        limit: {
          type: "number",
          description: "Max upcoming matches to return (default 10, max 30).",
        },
        region: {
          type: "string",
          enum: ["ng", "gh", "ke", "tz", "ug", "zm"],
          description: "SportyBet region (default 'ng').",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      return getLivePreMatchOdds({
        league: asString(args.league) || undefined,
        limit: typeof args.limit === "number" ? args.limit : 10,
        region: (asString(args.region) || "ng") as
          | "ng"
          | "gh"
          | "ke"
          | "tz"
          | "ug"
          | "zm",
      });
    },
  },
  {
    name: "run_statistical_audit",
    description:
      "Run Phase 2 statistical tests (randomness: 0-0 runs, lag-1 streaks, slot 1-10, time of day, strong vs weak; window test: 1d vs 7d vs 30d vs 365d walk-forward Brier score; fairness test: implied probability vs actual win rate + flat ROI separated by PREMATCH vs UNTIMED_LEGACY) directly over Supabase.",
    inputSchema: {
      type: "object",
      properties: {
        test: {
          type: "string",
          enum: ["all", "randomness", "window", "fairness"],
          description: "Which test to run (default 'all').",
        },
        league: {
          type: "string",
          description: "Optional league filter or 'ALL'.",
        },
        sampleLimit: {
          type: "number",
          description: "Max completed matches to analyze (default 15000, max 30000).",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      return runStatisticalAudit({
        test: (asString(args.test) || "all") as
          | "all"
          | "randomness"
          | "window"
          | "fairness",
        league: asString(args.league) || undefined,
        sampleLimit:
          typeof args.sampleLimit === "number" ? args.sampleLimit : 15_000,
      });
    },
  },
  {
    name: "run_odds_benchmark",
    description:
      "Frozen v1.0 verified pre-match odds benchmark: uses ONLY collector-verified pre-match snapshots (0 < lead <= 120 min) joined to COMPLETED matches. Compares strictly past 30-day predictions vs margin-removed pre-match odds and tests odds alone vs odds + 30-day signal with round-clustered (Liang-Zeger) 95% CIs by league and market plus return after margin. Requires >= 500 matches AND >= 14 separate days before issuing a verdict.",
    inputSchema: {
      type: "object",
      properties: {
        league: {
          type: "string",
          description: "Optional league filter or 'ALL'.",
        },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      return runOddsBenchmark({
        league: asString(args.league) || undefined,
      });
    },
  },
];

export const MCP_TOOLS_BY_NAME = new Map<string, McpToolDefinition>(
  MCP_TOOLS.map((t) => [t.name, t]),
);

export const MCP_RESOURCES: McpResourceDefinition[] = [
  {
    uri: "sb://live",
    name: "Live and Upcoming vFootball Matches",
    description:
      "Real-time live playing and upcoming SportyBet vFootball matches with scores, slot positions, and odds.",
    mimeType: "application/json",
  },
  {
    uri: "sb://status",
    name: "7-Day Scraper Status",
    description:
      "Current scraper health, 7-day rolling date window, and match counts per day.",
    mimeType: "application/json",
  },
  {
    uri: "sb://lab/summary",
    name: "Pattern Lab Summary",
    description:
      "Active Pattern Lab status, overall hit-rate summary, top strategies, and elite 80%+ winner count.",
    mimeType: "application/json",
  },
  {
    uri: "sb://bookings",
    name: "Tracked SportyBet Bookings",
    description:
      "Settled and pending tracked SportyBet booking codes with strict Full-Code Wins and Total Match Wins.",
    mimeType: "application/json",
  },
];

export async function readMcpResource(
  uri: string,
): Promise<McpResourceContent[]> {
  const normalized = uri.trim();
  let data: unknown;

  switch (normalized) {
    case "sb://live": {
      const tool = MCP_TOOLS_BY_NAME.get("get_live_matches");
      data = tool ? await tool.execute({ status: "ALL", limit: 30 }) : {};
      break;
    }
    case "sb://status": {
      data = readScraperStatus();
      break;
    }
    case "sb://lab/summary": {
      const tool = MCP_TOOLS_BY_NAME.get("get_lab_dashboard");
      data = tool ? await tool.execute({ summaryOnly: true }) : {};
      break;
    }
    case "sb://bookings": {
      const tool = MCP_TOOLS_BY_NAME.get("get_tracked_bookings");
      data = tool ? await tool.execute({ limit: 20 }) : {};
      break;
    }
    default:
      throw new Error(`Unknown resource URI: ${normalized}`);
  }

  return [
    {
      uri: normalized,
      mimeType: "application/json",
      text: JSON.stringify(data, null, 2),
    },
  ];
}

interface PromptSpec {
  name: string;
  command: string;
  arguments: McpPromptArgument[];
}

const PROMPT_SPECS: PromptSpec[] = [
  {
    name: "position",
    command: "/position",
    arguments: [
      { name: "league", description: "England, Spain, Italy, Germany, France, or ALL", required: false },
      { name: "position", description: "Slot 1 to 10, or ALL", required: true },
      { name: "lastN", description: "Recent rounds (default 10) or ALL", required: false },
    ],
  },
  {
    name: "dc-position",
    command: "/dc-position",
    arguments: [
      { name: "league", description: "England, Spain, Italy, Germany, France, or ALL", required: false },
      { name: "position", description: "Slot 1 to 10, or ALL", required: true },
      { name: "lastN", description: "Recent rounds (default 10) or ALL", required: false },
      { name: "option", description: "Optional Double Chance focus: 1X (Home or Draw), 12 (Home or Away), or X2 (Draw or Away)", required: false },
    ],
  },
  {
    name: "lab",
    command: "/lab",
    arguments: [
      { name: "spec", description: "Optional Pattern Lab filter spec (e.g. 'england over 2.5' or '2.5')", required: false },
    ],
  },
  {
    name: "recall",
    command: "/recall",
    arguments: [
      { name: "spec", description: "Optional league, market, or position filter", required: false },
      { name: "question", description: "Question or slip-building request using verified working Lab strategies", required: false },
    ],
  },
  {
    name: "book",
    command: "/book",
    arguments: [
      { name: "selections", description: "Match selections and markets to book (e.g. 'England 2 12, Spain 3 Over 2.5')", required: true },
      { name: "region", description: "SportyBet region: ng, gh, ke, tz, ug, zm (default ng)", required: false },
    ],
  },
  {
    name: "streak",
    command: "/streak",
    arguments: [
      { name: "league", description: "England, Spain, Italy, Germany, France, or ALL", required: true },
      { name: "lastN", description: "Recent rounds per position (default 15)", required: false },
    ],
  },
  {
    name: "h2h",
    command: "/h2h",
    arguments: [
      { name: "team1", description: "First team code (e.g. ARS)", required: true },
      { name: "team2", description: "Second team code (e.g. MCI)", required: true },
    ],
  },
];

function resolvePromptCommand(spec: PromptSpec): SlashCommandDef | undefined {
  return findSlashCommand(spec.command);
}

export const MCP_PROMPTS: McpPromptDefinition[] = PROMPT_SPECS.map((spec) => {
  const cmd = resolvePromptCommand(spec);
  return {
    name: spec.name,
    description: cmd?.shortDesc ?? `Run ${spec.command} workflow`,
    arguments: spec.arguments,
  };
});

export function getMcpPrompt(
  name: string,
  rawArgs?: Record<string, unknown>,
): McpPromptResult {
  const normalized = name.trim().toLowerCase();
  const spec = PROMPT_SPECS.find((p) => p.name === normalized);
  if (!spec) {
    throw new Error(`Unknown prompt: ${name}`);
  }

  const cmd = resolvePromptCommand(spec);
  const args = rawArgs ?? {};
  const argLines = Object.entries(args)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== "")
    .map(([k, v]) => `- ${k}: ${String(v).trim()}`);

  const lines: string[] = [
    `Execute the ${spec.command} workflow using the available my-sb-ai-mcp tools.`,
  ];

  if (cmd) {
    lines.push(`Description: ${cmd.meaning}`);
    lines.push(`Guidance: ${cmd.aiDirective}`);
  }

  if (argLines.length > 0) {
    lines.push("Parameters:");
    lines.push(...argLines);
  }

  lines.push(
    "Formatting rules: Always label Double Chance as '1X (Home or Draw)', '12 (Home or Away)', and 'X2 (Draw or Away)'. Never use em-dashes.",
  );

  return {
    description: cmd?.shortDesc ?? `Workflow for ${spec.command}`,
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: lines.join("\n"),
        },
      },
    ],
  };
}
