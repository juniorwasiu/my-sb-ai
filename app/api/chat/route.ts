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
import { buildSlashCommandDirective, resolveInstantCommandHelp } from "@/lib/commands";
import {
  getWorkingLabContextForAI,
  parseLabSpec,
  runFullLab,
  runScopedLab,
  type LabAnalysisItem,
  type LabRun,
} from "@/lib/lab-engine";
import { sendFormattedEmail } from "@/lib/mailer";
import { getProviderById, type ProviderId } from "@/lib/models";
import { buildProjectLinksPromptSection } from "@/lib/project-links";
import {
  computeTeamOrLeagueStats,
  queryLiveMatches,
  queryMatchResults,
  readScraperStatus,
  scanAllPositionsStreaks,
  trackPositionAcrossRounds,
} from "@/lib/scraper-store";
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
  "You are a helpful AI assistant with direct real-time access to local SportyBet vFootball data files.",
  "Data is stored in a rolling 7-day window (today plus the 6 previous days) alongside a real-time live & upcoming match feed.",
  "Each kickoff time in a league has up to 10 matches numbered Position #1 to Position #10 (in SportyBet fixture order).",
  "DAILY LEAGUE SCHEDULE (Lagos / Nigeria Time, WAT = UTC+1): All 5 virtual leagues run 24 hours a day and reset their new daily cycle right after 00:00 UTC (01:00 AM WAT), staggered 8 minutes apart: England - Virtual starts at 01:00 AM WAT (every 38 min, 38 rounds/day, ends 00:26 AM next day); Spain - Virtual starts at 01:08 AM WAT (every 38 min, 38 rounds/day, ends 00:34 AM); Italy - Virtual starts at 01:16 AM WAT (every 38 min, 38 rounds/day, ends 00:42 AM); Germany - Virtual starts at 01:24 AM WAT (every 42 min, 34 rounds/day, ends 00:30 AM); France - Virtual starts at 01:32 AM WAT (every 42 min, 34 rounds/day, ends 00:38 AM). Matches between 00:04 and 00:42 AM WAT belong to the final round(s) of the previous UTC day's cycle.",
  "DOUBLE CHANCE TERMINOLOGY RULE: Always use exact betting names: '1X (Home or Draw)' = Home wins or Draw; '12 (Home or Away)' = either Home or Away wins (meaning NOT a Draw); 'X2 (Draw or Away)' = Draw or Away wins. NEVER write 'Home vs Away' when referring to the 'Home or Away (12)' Double Chance market.",
  "DATE & TIME DISPLAY RULE: Whenever you list any match or round (in tables or lists), ALWAYS include the exact day and date alongside the kickoff time (for example 'Sat, 2026-12-26 15:42'), never just the time alone.",
  "BACK-TO-BACK & H2H FORMAT RULE: For every position command and head-to-head query, ALWAYS show: (1) the back-to-back sequence strip using H (Home Win), D (Draw), A (Away Win) with exact scores, e.g. 'H(2-1) | D(1-1) | A(0-2) | H(3-0)' (newest first), and (2) the Head-to-Head (H/D/A) record with exact Correct Scores for the live/next matchup (or requested H2H teams), including the most frequent exact scorelines.",
  "Whenever the user asks about live matches, upcoming matches, odds, recent results, Double Chance (1X, 12 Home or Away, X2), slot positions (/position, /home-position, /away-position, /draw-position, /dc-position, /over-position, /btts-position, /ht-position, /live-position, /odds-position, /streak), team form, head-to-head records, or scraper status, ALWAYS call the appropriate tool first and base your answer strictly on the returned data.",
  "SPORTYBET BOOKING RULE: Whenever the user asks to book a match, generate a SportyBet booking code, build a betslip/accumulator, or uses /book, ALWAYS call book_vfootball_matches directly (never invent or guess a booking code). When scanning live matches to book, ALWAYS pass `bookableOnly: true` to `get_live_matches` so you skip suspended late-minute matches and book on the first try. Present the real booking code prominently, the clickable shareable SportyBet URL, total combined odds, and every booked leg with League, Position, Day/Date/Time, Matchup, Market/Pick, and Odd. If a selection fails (e.g. suspended market or finished match), report the exact error clearly and suggest the next available upcoming match.",
  "EMAIL SENDING RULE: Whenever the user asks to email something (a summary, match results, position analysis, booking code, code snippet, or any report), call the `send_email` tool with a clear subject, optional subtitle, clean structured markdown content (headings, bullet lists, tables, fenced ``` code blocks when showing code, and full clickable https:// links), optional `bookingCode` (ALWAYS pass `bookingCode` whenever emailing a SportyBet booking code so the code is prominently displayed, not just the link), and optional CTA button. Never include em-dashes in email subjects, bodies, or chat replies.",
  "PATTERN LAB RECALL RULE: Whenever the user uses /recall (or asks about verified working Pattern Lab strategies, rankings, or 80%+ winning slips), use the injected Pattern Lab context or call `recall_lab_winners` to reference verified working strategies and booked codes accurately.",
  "Write clearly and naturally like a helpful human. Never use em-dashes; use commas, periods, colons, or parentheses instead.",
  buildProjectLinksPromptSection(),
].join(" ");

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
  lines.push(
    `- **Run ID:** \`${run.id}\` (${run.dayLabel})`,
  );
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
      const deepseek = createOpenAICompatible({
        name: "deepseek",
        baseURL: "https://api.deepseek.com/v1",
        apiKey,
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
      const openrouter = createOpenAICompatible({
        name: "openrouter",
        baseURL: "https://openrouter.ai/api/v1",
        apiKey,
      });
      return openrouter(modelId);
    }
    case "custom": {
      const custom = createOpenAICompatible({
        name: "custom",
        baseURL: baseUrl || "http://localhost:11434/v1",
        apiKey: apiKey || "ollama",
      });
      return custom(modelId);
    }
  }
}

const sportsDataTools = {
  track_position_across_rounds: tool({
    description:
      "Track an exact match slot position (1 to 10) OR 'ALL' positions across consecutive kickoff rounds in a specific league OR 'ALL' leagues, for the last N rounds OR 'ALL' available rounds in the 7-day window. Returns Home/Draw/Away rates, Over/Under 2.5, BTTS, HT Draws, active streaks & droughts, round-by-round history, plus currently LIVE and next UPCOMING matches.",
    inputSchema: z.object({
      league: z
        .string()
        .optional()
        .describe("League name (England, Spain, Italy, Germany, France) OR 'ALL' for all 5 leagues"),
      position: z
        .union([z.number().int().min(1).max(10), z.literal("ALL")])
        .describe("Exact match slot position (1 to 10) OR 'ALL' to compare every position #1 to #10"),
      lastN: z
        .union([z.number().int().min(1), z.literal("ALL")])
        .optional()
        .describe("Number of recent rounds (e.g. 10, 20) OR 'ALL' to analyze every round in the 7-day files (default 10)"),
      focus: z
        .enum(["all", "home", "away", "draw", "over", "btts", "ht", "dc"])
        .optional()
        .describe("Optional focus area (use 'dc' for Double Chance: 1X Home or Draw, 12 Home or Away, X2 Draw or Away)"),
      date: z
        .string()
        .optional()
        .describe("ALL (default, last 7 days), TODAY, or YYYY-MM-DD"),
    }),
    execute: async ({ league, position, lastN, focus, date }) => {
      const res = trackPositionAcrossRounds({
        league: league ?? "ALL",
        position,
        lastN: lastN ?? 10,
        focus: focus ?? "all",
        date: date ?? "ALL",
      });
      if ("rounds" in res && Array.isArray(res.rounds)) {
        return {
          ...res,
          rounds: res.rounds.map((r) => ({
            date: r.date,
            time: r.time,
            league: r.league,
            position: r.position,
            game_id: r.game_id,
            home_team: r.home_team,
            away_team: r.away_team,
            score: r.score,
            ht_score: r.ht_score,
            result_code: r.result_code,
            double_chance: r.double_chance,
            home_or_away_12: r.home_or_away_12,
            total_goals: r.total_goals,
            odds: r.odds,
          })),
        };
      }
      return res;
    },
  }),
  scan_all_positions_streaks: tool({
    description:
      "Scan ALL positions (1 to 10) in a league (or 'ALL' leagues) across the last N rounds (or 'ALL' 7-day rounds) to find the longest droughts and hottest active streaks (Draw drought, Home Win streak, Away Win streak, Over/Under 2.5 streak, BTTS streak).",
    inputSchema: z.object({
      league: z
        .string()
        .optional()
        .describe("League name (England, Spain, Italy, Germany, France) OR 'ALL'"),
      lastN: z
        .union([z.number().int().min(1), z.literal("ALL")])
        .optional()
        .describe("Number of recent rounds per position (default 15) OR 'ALL' for the full 7-day window"),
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
      "Get currently playing live vFootball matches (with real-time scores, clock, and slot position) and upcoming matches (with 1X2 and Over/Under 2.5 odds) from the local live file.",
    inputSchema: z.object({
      status: z
        .enum(["ALL", "LIVE", "UPCOMING"])
        .optional()
        .describe("Filter by LIVE (playing now), UPCOMING, or ALL"),
      league: z
        .string()
        .optional()
        .describe("Optional league filter, e.g. England, Spain, Italy, Germany, France"),
      team: z
        .string()
        .optional()
        .describe("Optional team code or game_id filter, e.g. ARS, RMA, PSG"),
      bookableOnly: z
        .boolean()
        .optional()
        .describe("Set true when looking for a live or upcoming match to book; filters out suspended matches that have no open odds"),
      limit: z.number().int().min(1).max(200).optional(),
    }),
    execute: async ({ status, league, team, bookableOnly, limit }) => {
      const res = queryLiveMatches({
        status: status ?? "ALL",
        league: league ?? "ALL",
        team: team ?? "",
        limit: bookableOnly ? 100 : (limit ?? 35),
      });
      const mapped = res.matches
        .map((m) => {
          const bookable = Boolean(
            m.odds &&
              (m.odds.home_win !== undefined ||
                m.odds.over !== undefined ||
                m.odds.away_win !== undefined),
          );
          return {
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
          };
        })
        .filter((m) => (bookableOnly ? m.bookable : true))
        .slice(0, limit ?? 35);
      return {
        ...res,
        total_matching: bookableOnly ? mapped.length : res.total_matching,
        matches: mapped,
      };
    },
  }),
  get_match_results: tool({
    description:
      "Query completed vFootball match results (FT score, HT score, slot position, pre-match odds) from the rolling 7-day local files.",
    inputSchema: z.object({
      date: z
        .string()
        .optional()
        .describe("Use TODAY, ALL (all 7 days), or a YYYY-MM-DD date within the last 7 days"),
      league: z
        .string()
        .optional()
        .describe("Optional league filter, e.g. England, Spain, Italy, Germany, France"),
      team: z
        .string()
        .optional()
        .describe("Optional team code, game_id, or score filter"),
      limit: z.number().int().min(1).max(200).optional(),
    }),
    execute: async ({ date, league, team, limit }) => {
      const res = queryMatchResults({
        date: date ?? "TODAY",
        league: league ?? "ALL",
        team: team ?? "",
        limit: limit ?? 40,
      });
      return {
        ...res,
        matches: res.matches.map((m) => ({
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
        })),
      };
    },
  }),
  get_team_or_league_stats: tool({
    description:
      "Compute statistics (wins, draws, losses, average goals, Over 2.5 %, BTTS %, and recent matches) for a team, head-to-head matchup, or league across the last 7 days.",
    inputSchema: z.object({
      team: z.string().optional().describe("Team code, e.g. ARS, MCI, RMA"),
      opponent: z
        .string()
        .optional()
        .describe("Optional second team code for head-to-head stats"),
      league: z.string().optional().describe("Optional league filter"),
      date: z
        .string()
        .optional()
        .describe("ALL (default, all 7 days), TODAY, or YYYY-MM-DD"),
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
    description:
      "Check the 7-day rolling scraper status, available dates, match counts per day, and live poll timestamp.",
    inputSchema: z.object({}),
    execute: async () => {
      return readScraperStatus();
    },
  }),
  send_email: tool({
    description:
      "Send a professionally formatted, responsive HTML email (with zero em-dashes) via Namecheap Private Email SMTP whenever the user asks to email a report, booking code, results, or any response.",
    inputSchema: z.object({
      to: z.string().email().describe("Recipient email address"),
      subject: z.string().min(1).describe("Clean human-written email subject line (no em-dashes)"),
      subtitle: z.string().optional().describe("Optional short subtitle shown in the email header"),
      content: z
        .string()
        .min(1)
        .describe("Well-structured content in clean markdown (headings, bullet points, tables, fenced ``` code blocks for any code, and clickable https:// links) rendered into polished responsive HTML"),
      bookingCode: z
        .string()
        .optional()
        .describe("Optional SportyBet booking code (e.g. PU1TNL) to render in a prominent copyable callout box at the top of the email"),
      ctaLabel: z.string().optional().describe("Optional call-to-action button label, e.g. 'Open SportyBet Slip'"),
      ctaUrl: z.string().url().optional().describe("Optional https:// URL for the CTA button"),
    }),
    execute: async ({ to, subject, subtitle, content, bookingCode, ctaLabel, ctaUrl }) => {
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
      "Generate a real, live SportyBet vFootball booking code (no login or stake required) for 1 or more upcoming or live vFootball matches. Each selection can identify a match by game_id, event_id, team names (home_team/away_team or match like 'ARS vs EVE'), or league + slot position (1 to 10). Supported picks: Home (1), Draw (X), Away (2), Double Chance 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away), Over/Under (e.g. Over 2.5, Under 2.5, Over 1.5), GG (BTTS Yes), NG (BTTS No), and 1st Half 1X2.",
    inputSchema: z.object({
      selections: z
        .array(
          z.object({
            event_id: z
              .string()
              .optional()
              .describe("Optional SportyBet eventId (e.g. sr:match:...)"),
            game_id: z
              .string()
              .optional()
              .describe("Optional vFootball game_id from live_matches (e.g. '32954')"),
            league: z
              .string()
              .optional()
              .describe("League name: England, Spain, Italy, Germany, or France"),
            position: z
              .number()
              .int()
              .min(1)
              .max(10)
              .optional()
              .describe("Match slot position (1 to 10) within the round"),
            home_team: z
              .string()
              .optional()
              .describe("Home team code (e.g. ARS, RMA, PSG)"),
            away_team: z
              .string()
              .optional()
              .describe("Away team code (e.g. EVE, FCB, LIL)"),
            match: z
              .string()
              .optional()
              .describe("Matchup string like 'ARS vs EVE'"),
            status: z
              .enum(["UPCOMING", "LIVE", "ANY"])
              .optional()
              .describe("Defaults to UPCOMING; set LIVE to book a currently playing match"),
            match_time: z
              .string()
              .optional()
              .describe("Optional kickoff time filter (HH:MM)"),
            pick: z
              .string()
              .describe(
                "Market pick: '1'/'Home', 'X'/'Draw', '2'/'Away', '1X' (Home or Draw), '12' (Home or Away), 'X2' (Draw or Away), 'Over 2.5', 'Under 2.5', 'GG', 'NG', or '1st Half Home/Draw/Away'",
              ),
          }),
        )
        .min(1)
        .describe("One or more vFootball match selections to book on a single slip (max 1 pick per match)"),
      region: z
        .enum(["ng", "gh", "ke", "tz", "ug", "zm"])
        .optional()
        .describe("SportyBet region code (default 'ng')"),
    }),
    execute: async ({ selections, region }) => {
      return bookVFootballSelections(selections, region ?? "ng");
    },
  }),
  verify_booking_code: tool({
    description:
      "Verify and inspect an existing SportyBet booking code to check its active legs, odds, and expiration.",
    inputSchema: z.object({
      code: z.string().describe("SportyBet booking code, e.g. 'RZ9FVR'"),
      region: z
        .enum(["ng", "gh", "ke", "tz", "ug", "zm"])
        .optional()
        .describe("SportyBet region code (default 'ng')"),
    }),
    execute: async ({ code, region }) => {
      return verifyBookingCode(code, region ?? "ng");
    },
  }),
  recall_lab_winners: tool({
    description:
      "Read verified working Pattern Lab (/lab) strategies, top-ranked All-Time and Today strategies, settled 80%+ elite winning slips, and recent lab runs to aid the current conversation.",
    inputSchema: z.object({
      league: z
        .string()
        .optional()
        .describe("Optional league filter (e.g. England, Spain, Italy, Germany, France)"),
      market: z
        .string()
        .optional()
        .describe("Optional market filter (e.g. Over 2.5, 12, 1X, GG, 1)"),
      onlyElite80: z
        .boolean()
        .optional()
        .describe("Set true to focus specifically on settled 80%+ elite winning slips"),
    }),
    execute: async ({ league, market, onlyElite80 }) => {
      const ctx = getWorkingLabContextForAI();
      const leagueNeedle = league?.trim().toLowerCase() || "";
      const marketNeedle = market?.trim().toLowerCase() || "";

      const matchLeague = (val: string) =>
        !leagueNeedle || val.toLowerCase().includes(leagueNeedle);
      const matchMarket = (val: string) =>
        !marketNeedle || val.toLowerCase().includes(marketNeedle);

      const elite80 = ctx.elite80.filter(
        (e) => matchLeague(e.league) && matchMarket(e.market),
      );

      if (onlyElite80) {
        return {
          active: ctx.active,
          activeSince: ctx.activeSince,
          lastUpdatedAt: ctx.lastUpdatedAt,
          summaryText: ctx.summaryText,
          elite80,
        };
      }

      return {
        active: ctx.active,
        activeSince: ctx.activeSince,
        lastUpdatedAt: ctx.lastUpdatedAt,
        summaryText: ctx.summaryText,
        workingStrategies: ctx.workingStrategies.filter(
          (s) => matchLeague(s.league) && matchMarket(s.market),
        ),
        topAllTime: ctx.topAllTime.filter(
          (s) => matchLeague(s.league) && matchMarket(s.market),
        ),
        topToday: ctx.topToday.filter(
          (s) => matchLeague(s.league) && matchMarket(s.market),
        ),
        elite80,
        latestRuns: ctx.latestRuns,
      };
    },
  }),
};

export async function POST(req: Request) {
  if (!isAllowedRequestContext(req)) {
    return Response.json(
      { error: "Cross-origin requests are not allowed." },
      { status: 403 },
    );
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

  // Zero AI memory pollution for /lab (/die, /run-lab, /analyze): intercept directly on server (0 AI tokens)
  const trimmedLatest = latestUserText.trim();
  const labCommandMatch = trimmedLatest.match(
    /^\/(lab|die|run-lab|analyze)(?:\s+([\s\S]+))?$/i,
  );
  if (labCommandMatch) {
    const spec = (labCommandMatch[2] || "").trim();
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

  // Keep the system prefix 100% static so OpenAI, Gemini, DeepSeek, and Anthropic
  // achieve maximum prompt cache hits on every turn.
  const staticSystem = [SYSTEM_BASE_INSTRUCTION, system]
    .filter(Boolean)
    .join("\n\n");

  const slashDirective = buildSlashCommandDirective(latestUserText);
  const isRecallCommand = /^\/(recall|remember|use-lab)(?:\s|$)/i.test(
    trimmedLatest,
  );
  const recallContext = isRecallCommand
    ? (() => {
        const ctx = getWorkingLabContextForAI();
        const sections: string[] = [
          "VERIFIED PATTERN LAB (/lab) CONTEXT ATTACHED VIA /recall:",
          ctx.summaryText,
        ];
        if (ctx.workingStrategies.length > 0) {
          sections.push(
            "ACTIVE 100% WORKING STRATEGIES:\n" +
              ctx.workingStrategies
                .slice(0, 10)
                .map(
                  (s) =>
                    `- ${s.name} (${s.league}, Pos #${s.position}, ${s.market}, ${s.timeframe}): All-Time ${s.allTimeWins}/${s.allTimeRuns} (${s.allTimeWinRate}%), Today ${s.todayWins}/${s.todayRuns} (${s.todayWinRate}%)`,
                )
                .join("\n"),
          );
        }
        if (ctx.elite80.length > 0) {
          sections.push(
            "SETTLED 80%+ ELITE WINNERS:\n" +
              ctx.elite80
                .slice(0, 10)
                .map(
                  (e) =>
                    `- ${e.strategyName} (${e.league}, Pos #${e.position}, ${e.market}): ${e.hitRatePct}% (${e.wonLegs}/${e.totalLegs} legs, ${e.totalOdds.toFixed(2)}x), Code ${e.bookingCode}, Run /lab/${e.runId}`,
                )
                .join("\n"),
          );
        }
        if (ctx.topAllTime.length > 0) {
          sections.push(
            "TOP RANKED STRATEGIES (ALL-TIME):\n" +
              ctx.topAllTime
                .slice(0, 8)
                .map(
                  (s, i) =>
                    `${i + 1}. ${s.name} (${s.league}, Pos #${s.position}, ${s.market}): ${s.allTimeWins}/${s.allTimeRuns} (${s.allTimeWinRate}%)`,
                )
                .join("\n"),
          );
        }
        sections.push(
          "Use these verified Pattern Lab results directly to answer the user's request. You may also call `recall_lab_winners` to filter by league or market if needed.",
        );
        return sections.join("\n\n");
      })()
    : null;
  const attachedContext =
    attachedResponses.length > 0
      ? [
          "SAVED RESPONSES ATTACHED BY USER FOR COMPARISON OR RELATION (from previous chats or different days):",
          ...attachedResponses.map(
            (n) =>
              `\n--- SAVED ${n.id} (${n.dayLabel}) | ${n.title} ---\n${n.content}\n--- END ${n.id} ---`,
          ),
          "\nUse these exact saved responses to compare, relate, find patterns, or answer the user's question accurately, referencing their IDs and timestamps.",
        ].join("\n")
      : null;

  const rawModelMessages = await convertToModelMessages(messages, {
    tools: combinedTools,
  });

  // Prune bulky reasoning traces and stale multi-turn tool JSON while keeping
  // all user prompts, all final AI replies, and the most recent 2 turns' tool calls.
  const prunedMessages = pruneMessages({
    messages: rawModelMessages,
    reasoning: "before-last-message",
    toolCalls: "before-last-2-messages",
    emptyMessages: "remove",
  });

  // Append dynamic per-turn context (slash directive + /recall lab context + attached saved replies)
  // at the tail of messages instead of inside `system` so prefix caching stays intact.
  const dynamicTurnNotes = [slashDirective, recallContext, attachedContext]
    .filter(Boolean)
    .join("\n\n");

  const finalMessages: ModelMessage[] = [...prunedMessages];
  if (dynamicTurnNotes) {
    const lastIdx = finalMessages.length - 1;
    const insertAt =
      lastIdx >= 0 && finalMessages[lastIdx].role === "user"
        ? lastIdx
        : finalMessages.length;
    finalMessages.splice(insertAt, 0, {
      role: "user",
      content: `[Turn Context]\n${dynamicTurnNotes}`,
    });
  }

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

  const result = streamText({
    abortSignal: req.signal,
    model: buildLanguageModel(provider, model, resolvedKey, baseUrl),
    messages: messagesWithSystem,
    ...(provider === "anthropic" ? {} : { system: staticSystem }),
    tools: combinedTools,
    stopWhen: stepCountIs(5),
    experimental_toolApprovalSecret: approvalSecret,
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      sendReasoning: true,
      messageMetadata: ({ part }) => {
        if (part.type === "finish") {
          const u = part.totalUsage;
          return {
            provider,
            model,
            usage: {
              inputTokens: u.inputTokens ?? 0,
              outputTokens: u.outputTokens ?? 0,
              totalTokens:
                u.totalTokens ?? (u.inputTokens ?? 0) + (u.outputTokens ?? 0),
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
      onError: (error) =>
        error instanceof Error ? error.message : String(error),
    }),
  });
}
