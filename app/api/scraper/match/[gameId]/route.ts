import { NextResponse } from "next/server";
import {
  computeTeamOrLeagueStats,
  parseScoreGoals,
  readAllSevenDayResults,
  readLiveFeed,
  trackPositionAcrossRounds,
  type LiveMatchRecord,
  type ResultMatchRecord,
} from "@/lib/scraper-store";

export const dynamic = "force-dynamic";

type AnyMatchRecord = LiveMatchRecord | ResultMatchRecord;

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
    hg > ag ? ("HOME" as const) : ag > hg ? ("AWAY" as const) : ("DRAW" as const);
  const result_code =
    outcome === "HOME" ? ("H" as const) : outcome === "AWAY" ? ("A" as const) : ("D" as const);
  const is1X = hg >= ag;
  const is12 = hg !== ag;
  const isX2 = ag >= hg;

  return {
    has_score: true,
    outcome,
    result_code,
    total_goals: hg + ag,
    over_2_5: hg + ag > 2.5,
    btts: hg > 0 && ag > 0,
    options: [
      { code: "1X", label: "1X (Home or Draw)", hit: is1X },
      { code: "12", label: "12 (Home or Away)", hit: is12 },
      { code: "X2", label: "X2 (Draw or Away)", hit: isX2 },
    ],
  };
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ gameId: string }> },
) {
  const { gameId: rawGameId } = await context.params;
  const gameId = decodeURIComponent(rawGameId || "").trim();

  if (!gameId) {
    return NextResponse.json(
      { found: false, error: "Missing gameId parameter" },
      { status: 400 },
    );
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
    foundMatch = allResults.find((m) => m.game_id.toLowerCase() === idLower);
    if (foundMatch) {
      source = "RESULT";
      pool = allResults;
    }
  }

  if (!foundMatch) {
    return NextResponse.json(
      { found: false, error: `Match ${gameId} not found in live feed or 7-day results`, game_id: gameId },
      { status: 404 },
    );
  }

  const { position, round_size } = resolveSlotPosition(foundMatch, pool);
  const doubleChance = buildDoubleChance(foundMatch.score);

  const positionTrack = trackPositionAcrossRounds({
    league: foundMatch.league,
    position,
    lastN: 10,
    date: "ALL",
  });

  const h2h = computeTeamOrLeagueStats({
    team: foundMatch.home_team,
    opponent: foundMatch.away_team,
    league: foundMatch.league,
    date: "ALL",
  });

  return NextResponse.json({
    found: true,
    source,
    updated_at: liveFeed.updated_at,
    match: {
      ...foundMatch,
      position,
      round_size,
    },
    double_chance: doubleChance,
    position_track: positionTrack,
    h2h,
  });
}
