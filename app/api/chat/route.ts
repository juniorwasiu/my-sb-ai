import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  pruneMessages,
  stepCountIs,
  streamText,
  tool,
  toUIMessageStream,
  type ModelMessage,
  type UIMessage,
} from "ai";
import { z } from "zod";
import {
  buildSlashCommandDirective,
  findSlashCommand,
  resolveInstantCommandHelp,
} from "@/lib/commands";
import {
  createDeepSeekReasoningFetch,
  isDeepSeekModel,
} from "@/lib/deepseek-fetch";
import {
  getWorkingLabContextForAI,
  parseLabSpec,
  runFullLab,
  runScopedLab,
  type LabAnalysisItem,
  type LabRun,
} from "@/lib/lab-engine";

type LabStrategyStat =
  ReturnType<typeof getWorkingLabContextForAI>["workingStrategies"][number];
import { sendFormattedEmail } from "@/lib/mailer";
import {
  getProviderById,
  getSameFamilyFallbackModels,
  type ProviderId,
} from "@/lib/models";
import { buildProjectLinksPromptSection } from "@/lib/project-links";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import {
  backtestCustomRule,
  computeTeamOrLeagueStats,
  queryLiveMatches,
  queryMatchResults,
  readLiveFeed,
  readScraperStatus,
  scanAllPositionsStreaks,
  trackPositionAcrossRounds,
  type LiveFeedPayload,
  type LiveMatchRecord,
} from "@/lib/scraper-store";
import {
  getTrackedBookings,
  settleTrackedBookings,
} from "@/lib/booking-tracker";
import { resolveOwnerFromRequest } from "@/lib/mcp-keys";
import {
  getOwnerBetsSummary,
  runOnDemandAnalysis,
  runOnDemandBookOrPaper,
  type OnDemandAnalysisResult,
  type OnDemandBookOrPaperResult,
  type OwnerBetsSummaryResult,
} from "@/lib/on-demand-engine";
import {
  bookVFootballSelections,
  verifyBookingCode,
} from "@/lib/sporty-booker";
import {
  answersToolApproval,
  readChatRequest,
  toolApprovalSecret,
} from "../chat-request";
import { isAllowedRequestContext } from "../request-context";

export const maxDuration = 60;

const SYSTEM_BASE_INSTRUCTION = [
  "You are a helpful human-sounding AI assistant with direct real-time access to local SportyBet vFootball data (rolling 7-day results + live/upcoming feed; kickoff rounds have up to 10 matches numbered Position #1 to #10).",
  "SCHEDULE (Lagos/WAT = UTC+1, resets 01:00 AM WAT / 00:00 UTC, 8m stagger): England 01:00 (38m, 38/day, ends 00:26), Spain 01:08 (38m, 38/day, ends 00:34), Italy 01:16 (38m, 38/day, ends 00:42), Germany 01:24 (42m, 34/day, ends 00:30), France 01:32 (42m, 34/day, ends 00:38). Matches 00:04-00:42 AM WAT are the previous UTC day's final rounds.",
  "DOUBLE CHANCE: Always write '1X (Home or Draw)', '12 (Home or Away)' (either team wins, NOT a Draw; NEVER write 'Home vs Away'), and 'X2 (Draw or Away)'.",
  '1.5 GOALS TERMINOLOGY: "1.5" or "Over 1.5" means 2 or more total match goals (home + away >= 2). "Under 1.5" means 0 or 1 total goal. "Home 1.5" (Home Over 1.5) means the Home team alone scores 2+ goals (homeGoals >= 2). "Away 1.5" (Away Over 1.5) means the Away team alone scores 2+ goals (awayGoals >= 2).',
  "DISPLAY RULES: Always include day, date, and kickoff time (e.g. 'Sat, 2026-12-26 15:42'). For position and H2H queries, include: (1) newest-first back-to-back strip like 'H(2-1) | D(1-1) | A(0-2)' and (2) H2H (H/D/A) with frequent exact scores for the live/next matchup.",
  "TOOLS FIRST: Always call the matching tool before answering about live/upcoming matches, odds, results, positions, streaks, team/H2H stats, scraper status, or custom rule backtests.",
  "BOOKING: On /book or booking requests, always call book_vfootball_matches (never invent codes). Use bookableOnly=true when scanning live matches. Show the code, clickable SportyBet URL, total odds, and every leg (League, Pos, Day/Date/Time, Matchup, Pick, Odd).",
  "BOOKING TRACKER: All Real SportyBet Booking Codes (chat, Lab, live, match, and API) are automatically saved and tracked via get_tracked_bookings. A booking code only counts as WON if 100% of its legs win (any single lost leg makes the code LOST), while individual match/leg wins are also tracked and reported.",
  "EMAIL: On /email requests, call send_email with clean markdown (headings, lists, tables, fenced code blocks, clickable https:// links) and always pass bookingCode when emailing a booking code.",
  "PATTERN LAB: On /recall or strategy queries, use injected lab context or recall_lab_winners, prioritizing positive Expected Value (evPct > 0) when live odds are available.",
  "HONESTY RULES: Never call any pick safe or guaranteed. Show losses as clearly as wins. Explicitly say 'no edge found' when 0 patterns meet the PROVEN bar (profitable on 1,000+ unseen picks by more than chance). Never send raw match rows; keep summaries short (top 3 patterns and top 3 picks; details on request).",
  "STYLE: Be natural, direct, and concise. Never use em-dashes; use commas, periods, colons, or parentheses.",
  buildProjectLinksPromptSection(),
].join(" ");

function stripNullish<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) {
      out[k] = v;
    }
  }
  return out as Partial<T>;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.")
  ) {
    return true;
  }
  const m172 = host.match(/^172\.(\d{1,3})\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function validateCustomBaseUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const candidate = (rawUrl || "http://localhost:11434/v1").trim();
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Invalid custom provider baseUrl." };
  }

  const isProd = process.env.NODE_ENV === "production";
  const allowLocal = process.env.ALLOW_LOCAL_CUSTOM_BASE_URL === "true";

  if (isProd && !allowLocal) {
    if (parsed.protocol !== "https:") {
      return {
        ok: false,
        error: "Custom provider baseUrl must use https: in production.",
      };
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return {
        ok: false,
        error:
          "Custom provider baseUrl cannot target localhost or private network addresses in production.",
      };
    }
  } else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: "Custom provider baseUrl must use http: or https:.",
    };
  }

  return { ok: true, url: parsed.toString().replace(/\/$/, "") };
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
  // Estimate Double Chance odds from 1X2 when exact DC quote is not stored in live feed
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

interface LiveEvSnapshot {
  nextMatch: string | null;
  liveOdd: number | null;
  impliedProbPct: number | null;
  evPct: number | null;
}

function computeLiveEvForStrategy(
  strategy: Pick<
    LabStrategyStat,
    "league" | "position" | "market" | "allTimeRuns" | "allTimeWinRate" | "confidence"
  >,
  liveFeed: LiveFeedPayload,
): LiveEvSnapshot {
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
      nextMatch: null,
      liveOdd: null,
      impliedProbPct: null,
      evPct: null,
    };
  }

  const nextMatch = `${upcoming.match_date} ${upcoming.match_time} ${upcoming.home_team} vs ${upcoming.away_team}`;
  const liveOdd = extractLiveOddForMarket(upcoming, strategy.market);
  if (!liveOdd || liveOdd <= 1) {
    return {
      nextMatch,
      liveOdd: null,
      impliedProbPct: null,
      evPct: null,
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

function isRetryableModelError(error: unknown): boolean {
  const msg = (
    error instanceof Error ? error.message : String(error ?? "")
  ).toLowerCase();
  return (
    msg.includes("model") &&
    (msg.includes("not found") ||
      msg.includes("does not exist") ||
      msg.includes("invalid") ||
      msg.includes("unsupported") ||
      msg.includes("deprecated") ||
      msg.includes("unavailable") ||
      msg.includes("not available"))
  ) ||
    msg.includes("overloaded") ||
    msg.includes("capacity") ||
    msg.includes("503") ||
    msg.includes("529") ||
    msg.includes("404");
}

function extractLatestUserText(messages: UIMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== "user") continue;
    const textParts = msg.parts
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text);
    if (textParts.length > 0) return textParts.join("\n");
  }
  return "";
}

function createInstantTextResponse(text: string) {
  const id = `cmd_help_${Date.now()}`;
  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      writer.write({ type: "text-start", id });
      writer.write({ type: "text-delta", id, delta: text });
      writer.write({ type: "text-end", id });
      writer.write({
        type: "message-metadata",
        messageMetadata: {
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        },
      });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

function formatLabAnalysisLine(item: LabAnalysisItem, idx: number): string {
  const tag = item.reusedFromWinner ? "Reused 100% Winner" : "New Discovery";
  const bookingPart =
    item.booking.ok && item.booking.booking_code
      ? item.booking.share_url
        ? `Code: **[${item.booking.booking_code}](${item.booking.share_url})** (${item.booking.total_odds.toFixed(2)}x, ${item.booking.legs.length} leg${item.booking.legs.length === 1 ? "" : "s"})`
        : `Code: **${item.booking.booking_code}** (${item.booking.total_odds.toFixed(2)}x)`
      : `Booking: ${item.booking.error || "No open upcoming match"}`;
  return `${idx + 1}. **${item.name}** (${item.league}, Pos #${item.position}, ${item.market}, ${tag}) | ${bookingPart}`;
}

function formatInstantLabResponse(opts: {
  mode: "FULL_5" | "SCOPED";
  run: LabRun;
  reusedCount: number;
  freshCount: number;
  spec?: string;
  autoFullRun?: LabRun | null;
}): string {
  const { mode, run, reusedCount, freshCount, spec, autoFullRun } = opts;
  const bookedCodes = run.analyses
    .map((a) => a.booking.booking_code)
    .filter((c): c is string => Boolean(c));

  const lines: string[] = [];
  if (mode === "FULL_5") {
    lines.push(`**Pattern Lab Completed (${run.analyses.length} Analyses)**`);
  } else {
    lines.push(`**Scoped Pattern Lab Completed (\`${spec ?? run.spec ?? ""}\`)**`);
  }

  lines.push("");
  lines.push(`- **Run ID:** \`${run.id}\` (${run.dayLabel})`);
  lines.push(
    `- **Strategies:** ${reusedCount} reused 100% winner${reusedCount === 1 ? "" : "s"}, ${freshCount} new ${freshCount === 1 ? "analysis" : "analyses"}`,
  );
  lines.push(
    `- **Booked Codes (${bookedCodes.length}):** ${bookedCodes.length > 0 ? bookedCodes.map((c) => `\`${c}\``).join(", ") : "None available right now"}`,
  );

  if (autoFullRun) {
    const autoCodes = autoFullRun.analyses
      .map((a) => a.booking.booking_code)
      .filter((c): c is string => Boolean(c));
    lines.push(
      `- **Auto-Activated Full /lab (5):** Run [\`${autoFullRun.id}\`](/lab/${autoFullRun.id}) (${autoCodes.length} booking code${autoCodes.length === 1 ? "" : "s"} generated)`,
    );
  }

  lines.push("");
  lines.push("**Analyses & SportyBet Codes:**");
  run.analyses.forEach((item, idx) => {
    lines.push(formatLabAnalysisLine(item, idx));
  });

  lines.push("");
  lines.push(
    `Links: [Open Run Detail (/lab/${run.id})](/lab/${run.id}) | [Open Pattern Lab Dashboard (/lab)](/lab)`,
  );
  lines.push("");
  lines.push(
    "_Saved directly to Pattern Lab with 0 AI tokens used and zero effect on AI chat memory. Type `/recall` in any prompt to bring verified working strategies into chat._",
  );

  return lines.join("\n");
}

function resolveApiKey(provider: ProviderId, clientKey: string): string {
  if (clientKey) return clientKey;
  const cfg = getProviderById(provider);
  return process.env[cfg.envVar]?.trim() ?? "";
}

function buildLanguageModel(
  provider: ProviderId,
  modelId: string,
  apiKey: string,
  baseUrl: string,
) {
  switch (provider) {
    case "openai": {
      const openai = createOpenAI({ apiKey });
      return openai(modelId);
    }
    case "google": {
      const google = createGoogleGenerativeAI({ apiKey });
      return google(modelId);
    }
    case "anthropic": {
      const anthropic = createAnthropic({ apiKey });
      return anthropic(modelId);
    }
    case "deepseek": {
      // createDeepSeekReasoningFetch handles ensureDeepSeekReasoningContent once with captured reasoning
      const deepseek = createOpenAICompatible({
        name: "deepseek",
        baseURL: "https://api.deepseek.com/v1",
        apiKey,
        fetch: createDeepSeekReasoningFetch(),
      });
      return deepseek(modelId);
    }
    case "groq": {
      const groq = createOpenAICompatible({
        name: "groq",
        baseURL: "https://api.groq.com/openai/v1",
        apiKey,
      });
      return groq(modelId);
    }
    case "xai": {
      const xai = createOpenAICompatible({
        name: "xai",
        baseURL: "https://api.x.ai/v1",
        apiKey,
      });
      return xai(modelId);
    }
    case "openrouter": {
      const deepSeekCompat = isDeepSeekModel(modelId)
        ? { fetch: createDeepSeekReasoningFetch() }
        : {};
      const openrouter = createOpenAICompatible({
        name: "openrouter",
        baseURL: "https://openrouter.ai/api/v1",
        apiKey,
        ...deepSeekCompat,
      });
      return openrouter(modelId);
    }
    case "custom": {
      const resolvedBaseUrl = baseUrl || "http://localhost:11434/v1";
      const deepSeekCompat = isDeepSeekModel(modelId, resolvedBaseUrl)
        ? { fetch: createDeepSeekReasoningFetch() }
        : {};
      const custom = createOpenAICompatible({
        name: "custom",
        baseURL: resolvedBaseUrl,
        apiKey: apiKey || "ollama",
        ...deepSeekCompat,
      });
      return custom(modelId);
    }
  }
}

const sportsDataTools = {
  track_position_across_rounds: tool({
    description:
      "Track slot position (1-10 or 'ALL') across rounds in a league (or 'ALL') for lastN (or 'ALL' 7-day rounds). Returns compact summary (including Over 2.5, Over 1.5, Under 1.5, Home Over 1.5, Away Over 1.5, Double Chance 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away)), streaks, live/next match, and up to 15 recent rounds.",
    inputSchema: z.object({
      league: z
        .string()
        .optional()
        .describe("England, Spain, Italy, Germany, France, or 'ALL'"),
      position: z
        .union([z.number().int().min(1).max(10), z.literal("ALL")])
        .describe("Slot 1-10 or 'ALL'"),
      lastN: z
        .union([z.number().int().min(1), z.literal("ALL")])
        .optional()
        .describe("Recent rounds (default 10) or 'ALL'"),
      focus: z
        .enum(["all", "home", "away", "draw", "over", "btts", "ht", "dc"])
        .optional()
        .describe("Focus: all, home, away, draw, over, btts, ht, or dc (1X/12/X2)"),
      date: z
        .string()
        .optional()
        .describe("ALL (7d), TODAY, or YYYY-MM-DD"),
    }),
    execute: async ({ league, position, lastN, focus, date }) => {
      const res = trackPositionAcrossRounds({
        league: league ?? "ALL",
        position,
        lastN: lastN ?? 10,
        focus: focus ?? "all",
        date: date ?? "ALL",
      });

      // Compact 10-row comparison summary when position === "ALL"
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
        const cap = Math.min(res.rounds.length, 15);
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
    },
  }),
  scan_all_positions_streaks: tool({
    description:
      "Scan positions 1-10 in a league (or 'ALL') for longest droughts and hottest active streaks.",
    inputSchema: z.object({
      league: z
        .string()
        .optional()
        .describe("England, Spain, Italy, Germany, France, or 'ALL'"),
      lastN: z
        .union([z.number().int().min(1), z.literal("ALL")])
        .optional()
        .describe("Recent rounds per position (default 15) or 'ALL'"),
    }),
    execute: async ({ league, lastN }) => {
      return scanAllPositionsStreaks({
        league: league ?? "ALL",
        lastN: lastN ?? 15,
      });
    },
  }),
  get_live_matches: tool({
    description:
      "Get live playing and upcoming vFootball matches with scores, clock, slot position, and odds.",
    inputSchema: z.object({
      status: z.enum(["ALL", "LIVE", "UPCOMING"]).optional(),
      league: z.string().optional().describe("Optional league filter"),
      team: z.string().optional().describe("Optional team code or game_id"),
      bookableOnly: z
        .boolean()
        .optional()
        .describe("Set true to return only matches with open odds"),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    execute: async ({ status, league, team, bookableOnly, limit }) => {
      const hasLeagueFilter = Boolean(
        league && league.trim() && league.trim().toUpperCase() !== "ALL",
      );
      const effectiveLimit = limit ?? (hasLeagueFilter ? 10 : 20);
      const res = queryLiveMatches({
        status: status ?? "ALL",
        league: league ?? "ALL",
        team: team ?? "",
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
  }),
  get_match_results: tool({
    description:
      "Query completed vFootball results (FT/HT scores, position, odds) from rolling 7-day files.",
    inputSchema: z.object({
      date: z.string().optional().describe("TODAY, ALL (7d), or YYYY-MM-DD"),
      league: z.string().optional(),
      team: z.string().optional().describe("Team code, game_id, or score"),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    execute: async ({ date, league, team, limit }) => {
      const effectiveLimit = limit ?? 20;
      const res = queryMatchResults({
        date: date ?? "TODAY",
        league: league ?? "ALL",
        team: team ?? "",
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
  }),
  get_team_or_league_stats: tool({
    description:
      "Compute 7-day stats (W/D/L, avg goals, O2.5%, BTTS%, recent scores) for a team, H2H, or league.",
    inputSchema: z.object({
      team: z.string().optional().describe("Team code, e.g. ARS, RMA"),
      opponent: z.string().optional().describe("Second team code for H2H"),
      league: z.string().optional(),
      date: z.string().optional().describe("ALL (default), TODAY, or YYYY-MM-DD"),
    }),
    execute: async ({ team, opponent, league, date }) => {
      return computeTeamOrLeagueStats({
        team,
        opponent,
        league,
        date: date ?? "ALL",
      });
    },
  }),
  get_scraper_status: tool({
    description: "Check 7-day scraper status, available dates, and match counts.",
    inputSchema: z.object({}),
    execute: async () => {
      return readScraperStatus();
    },
  }),
  send_email: tool({
    description:
      "Send a responsive HTML email (zero em-dashes) via Namecheap Private Email SMTP.",
    inputSchema: z.object({
      to: z.string().email(),
      subject: z.string().min(1),
      subtitle: z.string().optional(),
      content: z.string().min(1).describe("Clean markdown rendered into HTML"),
      bookingCode: z
        .string()
        .optional()
        .describe("SportyBet booking code to highlight in a callout box"),
      ctaLabel: z.string().optional(),
      ctaUrl: z.string().url().optional(),
    }),
    execute: async ({
      to,
      subject,
      subtitle,
      content,
      bookingCode,
      ctaLabel,
      ctaUrl,
    }) => {
      return sendFormattedEmail({
        to,
        subject,
        subtitle,
        content,
        bookingCode,
        ctaLabel,
        ctaUrl,
      });
    },
  }),
  book_vfootball_matches: tool({
    description:
      "Generate a real SportyBet vFootball booking code for 1+ upcoming or live matches. Picks: 1/Home, X/Draw, 2/Away, 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away), Over 1.5 (2+ total goals), Under 1.5 (0-1 total goals), Over 2.5, Under 2.5, Home Over 1.5 / Home 1.5 (Home 2+ goals), Away Over 1.5 / Away 1.5 (Away 2+ goals), GG, NG, 1st Half 1X2.",
    inputSchema: z.object({
      selections: z
        .array(
          z.object({
            event_id: z.string().optional(),
            game_id: z.string().optional(),
            league: z.string().optional(),
            position: z.number().int().min(1).max(10).optional(),
            home_team: z.string().optional(),
            away_team: z.string().optional(),
            match: z.string().optional().describe("e.g. 'ARS vs EVE'"),
            status: z.enum(["UPCOMING", "LIVE", "ANY"]).optional(),
            match_time: z.string().optional(),
            pick: z
              .string()
              .describe(
                "Market pick: 1/Home, X/Draw, 2/Away, 1X, 12, X2, 1.5/Over 1.5, Under 1.5, Over 2.5, Under 2.5, Home 1.5/Home Over 1.5, Away 1.5/Away Over 1.5, GG, NG, 1st Half 1X2",
              ),
          }),
        )
        .min(1),
      region: z.enum(["ng", "gh", "ke", "tz", "ug", "zm"]).optional(),
      label: z
        .string()
        .optional()
        .describe("Optional short label describing these picks for the booking tracker"),
    }),
    execute: async ({ selections, region, label }) => {
      const autoParts = selections.slice(0, 3).map((s) => {
        const target =
          s.match ||
          (s.home_team && s.away_team
            ? `${s.home_team} vs ${s.away_team}`
            : null) ||
          (s.position ? `Pos #${s.position}` : s.league || s.game_id || "Match");
        return `${target} (${s.pick})`;
      });
      const overflow =
        selections.length > 3 ? ` +${selections.length - 3} more` : "";
      const resolvedLabel = (
        label?.trim() || `Chat: ${autoParts.join(", ")}${overflow}`
      ).slice(0, 140);
      return bookVFootballSelections(selections, region ?? "ng", {
        source: "chat",
        label: resolvedLabel,
      });
    },
  }),
  get_tracked_bookings: tool({
    description:
      "Settle and read all tracked Real SportyBet Booking Codes (from chat, Lab, live, match, or API). Returns Full Code Wins (code only counts as WON if 100% of legs win) and Total Match Wins, plus recent tracked codes.",
    inputSchema: z.object({
      source: z
        .enum(["all", "chat", "lab", "live", "match", "api"])
        .optional()
        .describe("Optional source filter (default all)"),
      status: z
        .enum(["ALL", "WON", "LOST", "PENDING"])
        .optional()
        .describe("Optional booking code status filter (default ALL)"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .describe("Max recent codes to return (default 15)"),
    }),
    execute: async ({ source, status, limit }) => {
      const settlement = await settleTrackedBookings();
      const effectiveLimit = limit ?? 15;
      const { summary, bookings } = getTrackedBookings({
        source: source && source !== "all" ? source : undefined,
        status: status && status !== "ALL" ? status : undefined,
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
  }),
  verify_booking_code: tool({
    description:
      "Verify an existing SportyBet booking code to check legs, odds, and status.",
    inputSchema: z.object({
      code: z.string(),
      region: z.enum(["ng", "gh", "ke", "tz", "ug", "zm"]).optional(),
    }),
    execute: async ({ code, region }) => {
      return verifyBookingCode(code, region ?? "ng");
    },
  }),
  backtest_custom_rule: tool({
    description:
      "Deterministically backtest an ad-hoc vFootball rule across the 7-day rolling files (e.g. Pos #2 Over 2.5 after a Draw, Over 1.5, Under 1.5, Home Over 1.5, Away Over 1.5, or Home win when odd <= 1.80). Returns exact sample size, hit rate, Wilson lower bound, ROI%, EV%, streaks, and recent triggers.",
    inputSchema: z.object({
      league: z
        .string()
        .optional()
        .describe("Optional league filter (England, Spain, Italy, Germany, France, or ALL)"),
      position: z
        .number()
        .int()
        .min(1)
        .max(10)
        .optional()
        .describe("Optional slot position (1 to 10)"),
      market: z
        .string()
        .min(1)
        .describe(
          "Target market: 1/Home, X/Draw, 2/Away, 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away), 1.5/Over 1.5 (2+ total goals), Under 1.5 (0-1 total goals), Home 1.5/Home Over 1.5 (Home 2+ goals), Away 1.5/Away Over 1.5 (Away 2+ goals), Over 2.5, Under 2.5, GG, NG",
        ),
      prevRoundCondition: z
        .string()
        .optional()
        .describe(
          "Optional condition on the previous round at the same slot (e.g. 'Draw', 'Over 2.5', 'Over 1.5', 'Under 1.5', 'Home Over 1.5', 'Away Over 1.5', 'Away', 'Home', 'Under 2.5', 'GG', 'NG')",
        ),
      minOdd: z.number().positive().optional().describe("Optional minimum pre-match odd filter"),
      maxOdd: z.number().positive().optional().describe("Optional maximum pre-match odd filter"),
      days: z.number().int().min(1).max(7).optional().describe("Lookback window in days (1-7, default 7)"),
    }),
    execute: async ({
      league,
      position,
      market,
      prevRoundCondition,
      minOdd,
      maxOdd,
      days,
    }) => {
      return backtestCustomRule({
        league,
        position,
        market,
        prevRoundCondition,
        minOdd,
        maxOdd,
        days,
      });
    },
  }),
  recall_lab_winners: tool({
    description:
      "Read deduplicated verified Pattern Lab (/lab) strategies (with live next-match odds & EV%), settled 80%+ winners, and compact recent runs.",
    inputSchema: z.object({
      league: z.string().optional(),
      market: z.string().optional(),
      onlyElite80: z.boolean().optional(),
    }),
    execute: async ({ league, market, onlyElite80 }) => {
      const ctx = getWorkingLabContextForAI();
      const liveFeed = readLiveFeed();
      const leagueNeedle = league?.trim().toLowerCase() || "";
      const marketNeedle = market?.trim().toLowerCase() || "";

      const matchLeague = (val: string) =>
        !leagueNeedle || val.toLowerCase().includes(leagueNeedle);
      const matchMarket = (val: string) =>
        !marketNeedle || val.toLowerCase().includes(marketNeedle);

      const elite80 = ctx.elite80
        .filter((e) => matchLeague(e.league) && matchMarket(e.market))
        .slice(0, 10)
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

      if (onlyElite80) {
        return {
          active: ctx.active,
          lastUpdatedAt: ctx.lastUpdatedAt,
          elite80,
        };
      }

      // Deduplicate strategies across workingStrategies, topAllTime, topToday
      const byId = new Map<
        string,
        {
          s: LabStrategyStat;
          tags: Set<string>;
        }
      >();
      const addList = (list: LabStrategyStat[], tag: string) => {
        for (const s of list) {
          if (!matchLeague(s.league) || !matchMarket(s.market)) continue;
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
        .slice(0, 12)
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
        strategies,
        elite80,
        latestRuns,
      };
    },
  }),
};

function buildDeduplicatedRecallContext(specText: string): string {
  const ctx = getWorkingLabContextForAI();
  const liveFeed = readLiveFeed();
  const parsed = specText ? parseLabSpec(specText) : null;

  const leagueNeedle = parsed?.league?.toLowerCase() || "";
  const marketNeedle = parsed?.market?.toLowerCase() || "";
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

  // Deduplicate strategies across workingStrategies, topAllTime, topToday
  const merged = new Map<
    string,
    { s: LabStrategyStat; tags: string[] }
  >();
  const ingest = (list: LabStrategyStat[], tag: string) => {
    for (const s of list) {
      if (!matchesFilter(s)) continue;
      const hit = merged.get(s.id);
      if (hit) {
        if (!hit.tags.includes(tag)) hit.tags.push(tag);
      } else {
        merged.set(s.id, { s, tags: [tag] });
      }
    }
  };
  ingest(ctx.workingStrategies, "100% Working");
  ingest(ctx.topAllTime, "Top All-Time");
  ingest(ctx.topToday, "Top Today");

  const strategies = Array.from(merged.values()).slice(0, 10);
  const elite80 = ctx.elite80.filter(matchesFilter).slice(0, 8);

  const lines: string[] = [
    `VERIFIED PATTERN LAB CONTEXT (/recall${specText ? ` filter: ${specText}` : ""}): Status=${ctx.active ? "ACTIVE" : "INACTIVE"}`,
  ];

  if (strategies.length > 0) {
    lines.push("STRATEGIES (deduplicated, with live next-match odds & EV%):");
    for (const { s, tags } of strategies) {
      const ev = computeLiveEvForStrategy(s, liveFeed);
      const evPart =
        ev.nextMatch && ev.liveOdd !== null
          ? ` | Next: ${ev.nextMatch} @${ev.liveOdd} (Implied ${ev.impliedProbPct}%, EV ${ev.evPct !== null && ev.evPct >= 0 ? "+" : ""}${ev.evPct}%)`
          : ev.nextMatch
            ? ` | Next: ${ev.nextMatch}`
            : "";
      lines.push(
        `- ${s.name} [${tags.join(", ")}] (${s.league}, Pos #${s.position}, ${s.market}, ${s.timeframe}): All-Time ${s.allTimeWins}/${s.allTimeRuns} (${s.allTimeWinRate}%), Today ${s.todayWins}/${s.todayRuns} (${s.todayWinRate}%), Conf ${s.confidence}%${evPart}`,
      );
    }
  } else {
    lines.push("No matching strategies found in Pattern Lab for this filter.");
  }

  if (elite80.length > 0) {
    lines.push("SETTLED 80%+ ELITE WINNERS:");
    for (const e of elite80) {
      lines.push(
        `- ${e.strategyName} (${e.league}, Pos #${e.position}, ${e.market}): ${e.hitRatePct}% (${e.wonLegs}/${e.totalLegs}, ${e.totalOdds.toFixed(2)}x), Code ${e.bookingCode}, /lab/${e.runId}`,
      );
    }
  }

  if (ctx.latestRuns.length > 0) {
    lines.push("LATEST RUNS:");
    for (const r of ctx.latestRuns.slice(0, 3)) {
      const codes = r.analyses
        .map((a) => a.booking.booking_code)
        .filter(Boolean)
        .join(", ");
      lines.push(
        `- ${r.id} (${r.mode}${r.spec ? `:${r.spec}` : ""}, ${r.dayLabel}): ${r.settlement.status} (${r.settlement.wonLegs}/${r.settlement.totalLegs} won, ${r.settlement.pendingLegs} pending)${codes ? ` | Codes: ${codes}` : ""}`,
      );
    }
  }

  lines.push(
    "Prioritize +EV (evPct > 0) plays when recommending picks. Call recall_lab_winners if you need to re-filter.",
  );
  return lines.join("\n");
}

function mergeTurnContextIntoLastUserMessage(
  messages: ModelMessage[],
  turnNotes: string,
): ModelMessage[] {
  const next = [...messages];
  const lastIdx = next.length - 1;
  if (lastIdx >= 0 && next[lastIdx].role === "user") {
    const last = next[lastIdx];
    const prefix = `[Turn Context]\n${turnNotes}\n\n[User Message]\n`;
    if (typeof last.content === "string") {
      next[lastIdx] = {
        ...last,
        content: `${prefix}${last.content}`,
      };
      return next;
    }
    if (Array.isArray(last.content)) {
      next[lastIdx] = {
        ...last,
        content: [
          { type: "text", text: `[Turn Context]\n${turnNotes}` },
          ...last.content,
        ],
      };
      return next;
    }
  }
  next.push({
    role: "user",
    content: `[Turn Context]\n${turnNotes}`,
  });
  return next;
}

export async function POST(req: Request) {
  if (!isAllowedRequestContext(req)) {
    return Response.json(
      { error: "Cross-origin requests are not allowed." },
      { status: 403 },
    );
  }

  const rl = checkRateLimit(req, {
    key: "api:chat",
    limit: 25,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return rateLimitExceededResponse(rl);
  }

  const request = await readChatRequest(req);
  if ("error" in request) {
    return Response.json({ error: request.error }, { status: 400 });
  }
  const {
    messages,
    system,
    provider,
    model,
    fallbackModels,
    apiKey,
    baseUrl,
    attachedResponses,
  } = request;

  // Instant in-chat response for `@@` command explanations and `/help` (works even without an API key!)
  const latestUserText = extractLatestUserText(messages);
  const instantHelp = resolveInstantCommandHelp(latestUserText);
  if (instantHelp) {
    return createInstantTextResponse(instantHelp);
  }

  // Resolve slash command via findSlashCommand() to avoid alias drift
  const trimmedLatest = latestUserText.trim();
  const firstToken = trimmedLatest.startsWith("/")
    ? trimmedLatest.split(/\s+/)[0]
    : "";
  const resolvedSlashCmd = firstToken ? findSlashCommand(firstToken) : undefined;
  const slashRemainder = firstToken
    ? trimmedLatest.slice(firstToken.length).trim()
    : "";

  // Server-resolved owner_id (never trusted from AI or request body)
  const ownerAuth = await resolveOwnerFromRequest(req).catch(() => ({
    authorized: false,
    owner: null,
  }));
  const serverOwnerId =
    ownerAuth.owner?.ownerId || "00000000-0000-4000-8000-000000000001";

  const formatOnDemandAnalysisText = (res: OnDemandAnalysisResult): string => {
    const lines: string[] = [
      `**On-Demand Analysis** (refreshed ${res.refreshedAt}, ${res.openEventsChecked} open pre-match fixtures checked)`,
      `**Verdict:** ${res.verdict}`,
      "",
      "**Top 3 Picks (Testing/Tracking):**",
    ];
    if (res.topPicks.length === 0) {
      lines.push("- No open pre-match picks matched your filter right now.");
    } else {
      res.topPicks.forEach((p, idx) => {
        lines.push(
          `${idx + 1}. **${p.homeTeam} vs ${p.awayTeam}** (${p.league}, kickoff ${p.kickoff}) | Pick: **${p.pick}** @ **${p.odd}** | Implied: ${p.impliedProbPct}% | Est: ${p.estimatedHitPct}% | Edge: ${p.edgePct >= 0 ? "+" : ""}${p.edgePct}% (n=${p.sampleSize}, ${p.patternState})`,
        );
      });
    }
    if (res.topPatterns.length > 0) {
      lines.push("", "**Top 3 Owner Patterns:**");
      res.topPatterns.forEach((pat, idx) => {
        lines.push(
          `${idx + 1}. ${pat.name} [${pat.state}] | Pick: ${pat.pick} | Unseen: ${pat.unseenPicks} | Win: ${pat.winRatePct}% | ROI: ${pat.roiPct !== null ? `${pat.roiPct}%` : "N/A"}`,
        );
      });
    }
    lines.push("", `*${res.honestyNote}*`);
    return lines.join("\n");
  };

  const formatOnDemandBookText = (res: OnDemandBookOrPaperResult): string => {
    const title = res.isPaper
      ? "**Paper Slip Logged (No Booking Code)**"
      : res.ok && res.bookingCode
        ? `**SportyBet Booking Code: \`${res.bookingCode}\`**`
        : "**Booking Failed (Explained)**";
    const lines: string[] = [title];
    if (res.shareUrl) {
      lines.push(`Open Slip: [SportyBet Booking ${res.bookingCode}](${res.shareUrl})`);
    }
    lines.push(
      `**Total Odds:** ${res.totalOdds.toFixed(2)} | **Estimated Slip Chance:** ${res.slipChancePct}% (Implied: ${res.evidence.impliedSlipProbPct}%)`,
      `**Kickoff Times:** ${res.kickoffTimes.length > 0 ? res.kickoffTimes.join(", ") : "None"}`,
      `**Verdict:** ${res.verdict}`,
    );
    if (res.legs.length > 0) {
      lines.push("", "**Selections & Evidence:**");
      res.legs.forEach((l, idx) => {
        lines.push(
          `${idx + 1}. **${l.match}** (${l.league}, ${l.kickoff}) | **${l.pick}** @ ${l.odd.toFixed(2)} | Pattern: ${l.patternName} [${l.patternState}]`,
        );
      });
    }
    if (res.failureReasons.length > 0) {
      lines.push("", "**Failure / Warning Details:**");
      res.failureReasons.forEach((r) => lines.push(`- ${r}`));
    }
    lines.push("", `*${res.honestyNote}*`);
    return lines.join("\n");
  };

  const formatMyBetsText = (res: OwnerBetsSummaryResult): string => {
    const lines: string[] = [
      `**Your Private Bets Summary** (refreshed ${res.refreshedAt})`,
      `- **Real Booking Codes:** ${res.realCodes.won} Won | ${res.realCodes.lost} Lost | ${res.realCodes.pending} Pending (Win Rate: ${res.realCodes.winRatePct}%, Net: ${res.realCodes.netProfitUnits >= 0 ? "+" : ""}${res.realCodes.netProfitUnits}u)`,
      `- **Paper Slips:** ${res.paperSlips.won} Won | ${res.paperSlips.lost} Lost | ${res.paperSlips.pending} Pending (Win Rate: ${res.paperSlips.winRatePct}%, Net: ${res.paperSlips.netProfitUnits >= 0 ? "+" : ""}${res.paperSlips.netProfitUnits}u)`,
      `- **Individual Matches:** ${res.totalMatches.won} Won | ${res.totalMatches.lost} Lost | ${res.totalMatches.pending} Pending (${res.totalMatches.winRatePct}%)`,
    ];
    if (res.recent.length > 0) {
      lines.push("", "**Recent Slips:**");
      res.recent.slice(0, 8).forEach((b, idx) => {
        const tag = b.isPaper ? "PAPER" : b.bookingCode || "CODE";
        lines.push(
          `${idx + 1}. [${tag}] ${b.label} | **${b.status}** | Odds ${b.totalOdds.toFixed(2)} | Legs ${b.legsWon}W/${b.legsLost}L of ${b.totalLegs}`,
        );
      });
    }
    return lines.join("\n");
  };

  // Zero-AI fast path for /analyse, /mybets, /paper, and plain "book <N> odds" requests!
  if (resolvedSlashCmd?.command === "/analyse") {
    const res = await runOnDemandAnalysis(serverOwnerId, slashRemainder);
    return createInstantTextResponse(formatOnDemandAnalysisText(res));
  }
  if (resolvedSlashCmd?.command === "/mybets") {
    const res = await getOwnerBetsSummary(serverOwnerId, 15);
    return createInstantTextResponse(formatMyBetsText(res));
  }
  if (resolvedSlashCmd?.command === "/paper") {
    const res = await runOnDemandBookOrPaper(serverOwnerId, {
      spec: slashRemainder,
      isPaper: true,
      source: "chat",
    });
    return createInstantTextResponse(formatOnDemandBookText(res));
  }
  if (
    /^\/?book\s+(?:me\s+)?\d+(?:\.\d+)?\s*odds?\b/i.test(trimmedLatest) ||
    /^\/book\s+\d+(?:\.\d+)?\b/i.test(trimmedLatest)
  ) {
    const spec = trimmedLatest.replace(/^\/?book\s+/i, "").trim();
    const res = await runOnDemandBookOrPaper(serverOwnerId, {
      spec,
      isPaper: false,
      source: "chat",
    });
    return createInstantTextResponse(formatOnDemandBookText(res));
  }

  // Zero AI memory pollution for /lab (/die, /run-lab, /analyze): intercept directly on server (0 AI tokens)
  if (resolvedSlashCmd?.command === "/lab") {
    const spec = slashRemainder;
    try {
      if (!spec) {
        const res = await runFullLab();
        return createInstantTextResponse(
          formatInstantLabResponse({
            mode: "FULL_5",
            run: res.run,
            reusedCount: res.reusedCount,
            freshCount: res.freshCount,
          }),
        );
      }
      const parsed = parseLabSpec(spec);
      const isMinOddOnly =
        parsed.minOdd !== null &&
        !parsed.league &&
        !parsed.position &&
        !parsed.market &&
        !parsed.timeframe;

      if (isMinOddOnly) {
        const res = await runFullLab(undefined, parsed.minOdd);
        return createInstantTextResponse(
          formatInstantLabResponse({
            mode: "FULL_5",
            run: res.run,
            reusedCount: res.reusedCount,
            freshCount: res.freshCount,
            spec: `Min Odd >= ${parsed.minOdd}`,
          }),
        );
      }

      const res = await runScopedLab(spec, undefined, parsed.minOdd);
      const reusedCount = res.run.analyses.filter((a) => a.reusedFromWinner).length;
      const freshCount = res.run.analyses.length - reusedCount;
      return createInstantTextResponse(
        formatInstantLabResponse({
          mode: "SCOPED",
          run: res.run,
          reusedCount,
          freshCount,
          spec,
          autoFullRun: res.autoFullRun,
        }),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return createInstantTextResponse(
        `**Pattern Lab Error:** Could not complete \`${trimmedLatest}\`: ${msg}\n\nOpen [Pattern Lab (/lab)](/lab) to inspect current runs.`,
      );
    }
  }

  let validatedBaseUrl = baseUrl;
  if (provider === "custom") {
    const check = validateCustomBaseUrl(baseUrl);
    if (!check.ok) {
      return Response.json({ error: check.error }, { status: 400 });
    }
    validatedBaseUrl = check.url;
  }

  const resolvedKey = resolveApiKey(provider, apiKey);
  if (provider !== "custom" && !resolvedKey) {
    const providerCfg = getProviderById(provider);
    return Response.json(
      {
        error: `Missing API key for ${providerCfg.name}. Click "API Keys" in the top bar to add your key (or set ${providerCfg.envVar} in .env.local).`,
      },
      { status: 400 },
    );
  }

  const approvalSecret = toolApprovalSecret();
  if (approvalSecret === undefined && answersToolApproval(messages)) {
    return Response.json(
      { error: "Set TOOL_APPROVAL_SECRET to use tool approvals." },
      { status: 500 },
    );
  }

  const combinedTools = {
    ...request.frontendTools,
    ...sportsDataTools,
  };

  // Do not blindly concatenate untrusted client `system` overrides into `staticSystem`.
  // Keeping `staticSystem` static also maximizes prompt cache hits across providers.
  const allowClientSystem = process.env.ALLOW_CLIENT_SYSTEM_PROMPT === "true";
  const staticSystem =
    allowClientSystem && system
      ? `${SYSTEM_BASE_INSTRUCTION}\n\n${system}`
      : SYSTEM_BASE_INSTRUCTION;

  const slashDirective = buildSlashCommandDirective(latestUserText);
  const isRecallCommand = resolvedSlashCmd?.command === "/recall";
  const recallContext = isRecallCommand
    ? buildDeduplicatedRecallContext(slashRemainder)
    : null;

  const attachedContext =
    attachedResponses.length > 0
      ? [
          "SAVED RESPONSES ATTACHED BY USER FOR COMPARISON OR RELATION:",
          ...attachedResponses.map(
            (n) =>
              `\n--- SAVED ${n.id} (${n.dayLabel}) | ${n.title} ---\n${n.content}\n--- END ${n.id} ---`,
          ),
          "\nCompare, relate, or answer accurately referencing IDs and timestamps.",
        ].join("\n")
      : null;

  const rawModelMessages = await convertToModelMessages(messages, {
    tools: combinedTools,
  });

  // Prune bulky reasoning traces and stale tool JSON after the latest turn.
  const prunedMessages = pruneMessages({
    messages: rawModelMessages,
    reasoning: "before-last-message",
    toolCalls: "before-last-message",
    emptyMessages: "remove",
  });

  // Merge dynamic per-turn context cleanly into the last user message.
  const dynamicTurnNotes = [slashDirective, recallContext, attachedContext]
    .filter(Boolean)
    .join("\n\n");

  const finalMessages: ModelMessage[] = dynamicTurnNotes
    ? mergeTurnContextIntoLastUserMessage(prunedMessages, dynamicTurnNotes)
    : prunedMessages;

  // For Anthropic, emit the static system prompt as an explicitly cached prefix message.
  const messagesWithSystem: ModelMessage[] =
    provider === "anthropic"
      ? [
          {
            role: "system",
            content: staticSystem,
            providerOptions: {
              anthropic: { cacheControl: { type: "ephemeral" } },
            },
          },
          ...finalMessages,
        ]
      : finalMessages;

  // Build ordered same-model-family candidate list for runtime fallback.
  const candidateModels = Array.from(
    new Set([
      model,
      ...(fallbackModels ?? getSameFamilyFallbackModels(provider, model)),
    ]),
  );

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      let lastError: unknown = null;

      for (let i = 0; i < candidateModels.length; i++) {
        const candidateModel = candidateModels[i];
        const hasNextFallback = i + 1 < candidateModels.length;
        let emittedContent = false;
        let caughtPreStreamError: unknown = null;

        try {
          const result = streamText({
            abortSignal: req.signal,
            model: buildLanguageModel(
              provider,
              candidateModel,
              resolvedKey,
              validatedBaseUrl,
            ),
            messages: messagesWithSystem,
            ...(provider === "anthropic" ? {} : { system: staticSystem }),
            tools: combinedTools,
            stopWhen: stepCountIs(5),
            experimental_toolApprovalSecret: approvalSecret,
          });

          const uiStream = toUIMessageStream({
            stream: result.stream,
            sendReasoning: true,
            messageMetadata: ({ part }) => {
              if (part.type === "finish") {
                const u = part.totalUsage;
                return {
                  provider,
                  model: candidateModel,
                  ...(i > 0 ? { fallbackFrom: model } : {}),
                  usage: {
                    inputTokens: u.inputTokens ?? 0,
                    outputTokens: u.outputTokens ?? 0,
                    totalTokens:
                      u.totalTokens ??
                      (u.inputTokens ?? 0) + (u.outputTokens ?? 0),
                    ...(u.outputTokenDetails?.reasoningTokens !== undefined
                      ? { reasoningTokens: u.outputTokenDetails.reasoningTokens }
                      : {}),
                    ...(u.inputTokenDetails?.cacheReadTokens !== undefined
                      ? { cachedInputTokens: u.inputTokenDetails.cacheReadTokens }
                      : {}),
                  },
                };
              }
              return undefined;
            },
            onError: (error) => {
              if (!emittedContent && hasNextFallback && isRetryableModelError(error)) {
                caughtPreStreamError = error;
              }
              return error instanceof Error ? error.message : String(error);
            },
          });

          const reader = uiStream.getReader();
          let retrying = false;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            if (
              value.type === "error" &&
              !emittedContent &&
              hasNextFallback &&
              (caughtPreStreamError !== null ||
                isRetryableModelError(value.errorText))
            ) {
              lastError = caughtPreStreamError ?? value.errorText;
              retrying = true;
              await reader.cancel().catch(() => {});
              break;
            }

            if (
              value.type === "text-delta" ||
              value.type === "reasoning-delta" ||
              value.type === "tool-input-start" ||
              value.type === "tool-input-available" ||
              value.type === "tool-output-available"
            ) {
              emittedContent = true;
            }

            writer.write(value);
          }

          if (!retrying) {
            return;
          }
        } catch (err) {
          lastError = err;
          if (!emittedContent && hasNextFallback && isRetryableModelError(err)) {
            continue;
          }
          throw err;
        }
      }

      if (lastError) {
        throw lastError instanceof Error
          ? lastError
          : new Error(String(lastError));
      }
    },
    onError: (error) => (error instanceof Error ? error.message : String(error)),
  });

  return createUIMessageStreamResponse({ stream });
}
