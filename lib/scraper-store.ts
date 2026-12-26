import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface MatchOdds {
  home_win?: number;
  draw?: number;
  away_win?: number;
  goals_line?: number;
  over?: number;
  under?: number;
}

export interface LiveMatchRecord {
  event_id?: string;
  game_id: string;
  league: string;
  match_date: string;
  match_time: string;
  home_team: string;
  away_team: string;
  score: string | null;
  ht_score: string | null;
  match_status: string;
  played_seconds: string | null;
  status: "LIVE" | "UPCOMING";
  odds: MatchOdds | null;
  updated_at: string;
  position?: number;
  round_size?: number;
}

export interface ResultMatchRecord {
  game_id: string;
  league: string;
  match_date: string;
  match_time: string;
  home_team: string;
  away_team: string;
  score: string;
  ht_score: string | null;
  odds: MatchOdds | null;
  status: "COMPLETED";
  position?: number;
  round_size?: number;
}

export interface LiveFeedPayload {
  updated_at: string | null;
  today: string;
  live_count: number;
  upcoming_count: number;
  live_matches: LiveMatchRecord[];
  upcoming_matches: LiveMatchRecord[];
}

export interface DaySummary {
  date: string;
  count: number;
  updated_at: string | null;
}

export interface ScraperStatus {
  running: boolean;
  retention_days: number;
  window_start: string;
  window_end: string;
  live_count: number;
  upcoming_count: number;
  last_live_poll: string | null;
  total_results_7d: number;
  days: DaySummary[];
  updated_at: string | null;
}

export const SCRAPER_DATA_DIR =
  process.env.SCRAPER_DATA_DIR ||
  (process.env.NODE_ENV === "production"
    ? path.join(process.cwd(), "scraper", "data")
    : path.join(os.homedir(), ".my-sb-ai-data"));
export const SCRAPER_RESULTS_DIR = path.join(SCRAPER_DATA_DIR, "results");
export const SCRAPER_LIVE_FILE = path.join(SCRAPER_DATA_DIR, "live_matches.json");
export const SCRAPER_STATUS_FILE = path.join(SCRAPER_DATA_DIR, "status.json");

export function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getSevenDayWindow(now = new Date()): string[] {
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    dates.push(toISODate(d));
  }
  return dates;
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function readLiveFeed(): LiveFeedPayload {
  const today = toISODate(new Date());
  return readJsonSafe<LiveFeedPayload>(SCRAPER_LIVE_FILE, {
    updated_at: null,
    today,
    live_count: 0,
    upcoming_count: 0,
    live_matches: [],
    upcoming_matches: [],
  });
}

export function readResultsForDate(dateISO: string): ResultMatchRecord[] {
  const allowed = new Set(getSevenDayWindow());
  if (!allowed.has(dateISO)) return [];
  const filePath = path.join(SCRAPER_RESULTS_DIR, `${dateISO}.json`);
  const parsed = readJsonSafe<{ matches?: ResultMatchRecord[] }>(filePath, {});
  return Array.isArray(parsed.matches) ? parsed.matches : [];
}

export function readAllSevenDayResults(): ResultMatchRecord[] {
  const dates = getSevenDayWindow();
  const all: ResultMatchRecord[] = [];
  for (const d of dates) {
    all.push(...readResultsForDate(d));
  }
  return all;
}

export function readScraperStatus(): ScraperStatus {
  const dates = getSevenDayWindow();
  const live = readLiveFeed();
  const days: DaySummary[] = dates.map((date) => {
    const filePath = path.join(SCRAPER_RESULTS_DIR, `${date}.json`);
    const parsed = readJsonSafe<{ count?: number; updated_at?: string | null }>(
      filePath,
      {},
    );
    return {
      date,
      count: parsed.count ?? 0,
      updated_at: parsed.updated_at ?? null,
    };
  });
  const totalResults = days.reduce((sum, d) => sum + d.count, 0);
  const savedStatus = readJsonSafe<Partial<ScraperStatus>>(
    SCRAPER_STATUS_FILE,
    {},
  );
  const lastPollMs = live.updated_at ? Date.parse(live.updated_at) : 0;
  const isFresh = lastPollMs > 0 && Date.now() - lastPollMs < 60_000;

  return {
    running: isFresh,
    retention_days: 7,
    window_start: dates[dates.length - 1],
    window_end: dates[0],
    live_count: live.live_count,
    upcoming_count: live.upcoming_count,
    last_live_poll: live.updated_at,
    total_results_7d: totalResults,
    days,
    updated_at: savedStatus.updated_at ?? live.updated_at,
  };
}

export function parseScoreGoals(score: string | null | undefined): [number, number] | null {
  if (!score) return null;
  const m = String(score).trim().match(/^(\d+)\s*[-:]\s*(\d+)$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

export function queryLiveMatches(filters: {
  status?: "ALL" | "LIVE" | "UPCOMING";
  league?: string;
  team?: string;
  limit?: number;
}) {
  const feed = readLiveFeed();
  const status = filters.status ?? "ALL";
  let rows: LiveMatchRecord[] = [];
  if (status === "LIVE") rows = [...feed.live_matches];
  else if (status === "UPCOMING") rows = [...feed.upcoming_matches];
  else rows = [...feed.live_matches, ...feed.upcoming_matches];

  if (filters.league && filters.league !== "ALL") {
    const lq = filters.league.toLowerCase();
    rows = rows.filter((r) => r.league.toLowerCase().includes(lq));
  }
  if (filters.team && filters.team.trim()) {
    const tq = filters.team.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.home_team.toLowerCase().includes(tq) ||
        r.away_team.toLowerCase().includes(tq) ||
        r.game_id.toLowerCase().includes(tq),
    );
  }
  const total = rows.length;
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 500);
  return {
    updated_at: feed.updated_at,
    live_count: feed.live_count,
    upcoming_count: feed.upcoming_count,
    total_matching: total,
    matches: rows.slice(0, limit),
  };
}

export function queryMatchResults(filters: {
  date?: string;
  league?: string;
  team?: string;
  search?: string;
  limit?: number;
}) {
  let rows: ResultMatchRecord[];
  const dateFilter = (filters.date ?? "TODAY").trim();
  const windowDates = getSevenDayWindow();

  if (dateFilter === "ALL") {
    rows = readAllSevenDayResults();
  } else if (dateFilter === "TODAY") {
    rows = readResultsForDate(windowDates[0]);
  } else {
    rows = readResultsForDate(dateFilter);
  }

  if (filters.league && filters.league !== "ALL") {
    const lq = filters.league.toLowerCase();
    rows = rows.filter((r) => r.league.toLowerCase().includes(lq));
  }
  const term = (filters.team || filters.search || "").trim().toLowerCase();
  if (term) {
    rows = rows.filter(
      (r) =>
        r.home_team.toLowerCase().includes(term) ||
        r.away_team.toLowerCase().includes(term) ||
        r.game_id.toLowerCase().includes(term) ||
        r.score.toLowerCase().includes(term),
    );
  }

  const total = rows.length;
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 1000);
  return {
    window_dates: windowDates,
    date_filter: dateFilter,
    total_matching: total,
    matches: rows.slice(0, limit),
  };
}

export function computeTeamOrLeagueStats(filters: {
  team?: string;
  opponent?: string;
  league?: string;
  date?: string;
}) {
  const base = queryMatchResults({
    date: filters.date ?? "ALL",
    league: filters.league,
    limit: 20000,
  });
  let rows = base.matches;

  const teamNorm = filters.team?.trim().toLowerCase();
  const oppNorm = filters.opponent?.trim().toLowerCase();

  if (teamNorm && oppNorm) {
    rows = rows.filter((r) => {
      const h = r.home_team.toLowerCase();
      const a = r.away_team.toLowerCase();
      return (h === teamNorm && a === oppNorm) || (h === oppNorm && a === teamNorm);
    });
  } else if (teamNorm) {
    rows = rows.filter(
      (r) =>
        r.home_team.toLowerCase() === teamNorm ||
        r.away_team.toLowerCase() === teamNorm,
    );
  }

  let totalGoals = 0;
  let over25 = 0;
  let btts = 0;
  let teamWins = 0;
  let teamDraws = 0;
  let teamLosses = 0;
  let homeWins = 0;
  let awayWins = 0;
  let draws = 0;
  let scoredCount = 0;
  const hdaStrip: string[] = [];
  const hdaScoreStrip: string[] = [];
  const scoreFreq = new Map<string, number>();

  for (const r of rows) {
    const g = parseScoreGoals(r.score);
    if (!g) continue;
    scoredCount++;
    const [hg, ag] = g;
    const scoreKey = `${hg}-${ag}`;
    scoreFreq.set(scoreKey, (scoreFreq.get(scoreKey) ?? 0) + 1);
    totalGoals += hg + ag;
    if (hg + ag > 2.5) over25++;
    if (hg > 0 && ag > 0) btts++;
    const code = hg > ag ? "H" : ag > hg ? "A" : "D";
    if (code === "H") homeWins++;
    else if (code === "A") awayWins++;
    else draws++;

    hdaStrip.push(code);
    hdaScoreStrip.push(`${code}(${scoreKey} ${r.home_team}-${r.away_team})`);

    if (teamNorm) {
      const isHome = r.home_team.toLowerCase() === teamNorm;
      const myG = isHome ? hg : ag;
      const theirG = isHome ? ag : hg;
      if (myG > theirG) teamWins++;
      else if (myG === theirG) teamDraws++;
      else teamLosses++;
    }
  }

  const correctScoreCounts = Array.from(scoreFreq.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([score, count]) => ({ score, count }));

  const pct = (n: number) =>
    scoredCount > 0 ? Number(((n / scoredCount) * 100).toFixed(1)) : 0;

  return {
    matches_analyzed: scoredCount,
    avg_total_goals:
      scoredCount > 0 ? Number((totalGoals / scoredCount).toFixed(2)) : 0,
    over_2_5_count: over25,
    over_2_5_pct: pct(over25),
    btts_count: btts,
    btts_pct: pct(btts),
    home_wins: homeWins,
    draws,
    away_wins: awayWins,
    dc_1X_home_or_draw: homeWins + draws,
    dc_1X_pct: pct(homeWins + draws),
    dc_12_home_or_away: homeWins + awayWins,
    dc_12_pct: pct(homeWins + awayWins),
    dc_X2_draw_or_away: draws + awayWins,
    dc_X2_pct: pct(draws + awayWins),
    sequence_hda_newest_first: hdaStrip.slice(0, 20).join(" "),
    sequence_with_correct_scores: hdaScoreStrip.slice(0, 15).join(" | "),
    correct_score_counts: correctScoreCounts,
    ...(teamNorm
      ? {
          team: filters.team,
          wins: teamWins,
          draws: teamDraws,
          losses: teamLosses,
          win_pct: pct(teamWins),
        }
      : {}),
    recent_matches: rows.slice(0, 15).map((r) => {
      const g = parseScoreGoals(r.score);
      const resultCode = g ? (g[0] > g[1] ? "H" : g[1] > g[0] ? "A" : "D") : "-";
      return {
        ...r,
        result_code: resultCode,
        correct_score: r.score,
      };
    }),
  };
}

function ensurePositions<
  T extends {
    league: string;
    match_date: string;
    match_time: string;
    home_team: string;
    game_id: string;
    position?: number;
    round_size?: number;
  },
>(records: T[]): (T & { position: number; round_size: number })[] {
  const groups = new Map<string, T[]>();
  for (const r of records) {
    const key = `${r.league}|${r.match_date}|${r.match_time}`;
    const arr = groups.get(key);
    if (arr) arr.push(r);
    else groups.set(key, [r]);
  }
  const result: (T & { position: number; round_size: number })[] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort(
      (a, b) =>
        a.home_team.localeCompare(b.home_team) ||
        a.game_id.localeCompare(b.game_id),
    );
    sorted.forEach((item, idx) => {
      result.push({
        ...item,
        position: item.position ?? idx + 1,
        round_size: item.round_size ?? sorted.length,
      });
    });
  }
  return result;
}

function computeStreakAndDrought(flagsNewestFirst: boolean[]) {
  let currentStreak = 0;
  for (const hit of flagsNewestFirst) {
    if (hit) currentStreak++;
    else break;
  }
  let currentDrought = 0;
  for (const hit of flagsNewestFirst) {
    if (!hit) currentDrought++;
    else break;
  }
  let longestStreak = 0;
  let running = 0;
  for (const hit of flagsNewestFirst) {
    if (hit) {
      running++;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }
  return { currentStreak, currentDrought, longestStreak };
}

function trackSinglePosition(filters: {
  rawLeague: string;
  isAllLeagues: boolean;
  pos: number;
  isAllRounds: boolean;
  maxRounds: number;
  dateFilter: string;
  focus: "all" | "home" | "away" | "draw" | "over" | "btts" | "ht" | "dc";
}) {
  const { rawLeague, isAllLeagues, pos, isAllRounds, maxRounds, dateFilter, focus } = filters;

  const rawResults = queryMatchResults({
    date: dateFilter,
    league: isAllLeagues ? "ALL" : rawLeague,
    limit: 50000,
  }).matches;

  const withPos = ensurePositions(rawResults)
    .filter((m) => m.position === pos)
    .sort(
      (a, b) =>
        b.match_date.localeCompare(a.match_date) ||
        b.match_time.localeCompare(a.match_time) ||
        a.league.localeCompare(b.league),
    );

  const sample = withPos.slice(0, maxRounds);

  const homeFlags: boolean[] = [];
  const drawFlags: boolean[] = [];
  const awayFlags: boolean[] = [];
  const over25Flags: boolean[] = [];
  const bttsFlags: boolean[] = [];
  const htDrawFlags: boolean[] = [];

  let homeGoalsTotal = 0;
  let awayGoalsTotal = 0;
  let homeCleanSheets = 0;
  let awayCleanSheets = 0;
  let scoredCount = 0;
  const dc1XFlags: boolean[] = [];
  const dc12Flags: boolean[] = [];
  const dcX2Flags: boolean[] = [];
  const posHdaStrip: string[] = [];
  const posHdaScoreStrip: string[] = [];
  const posDc12Strip: string[] = [];
  const posScoreFreq = new Map<string, number>();

  const roundsAll = sample.map((m) => {
    const g = parseScoreGoals(m.score);
    const ht = parseScoreGoals(m.ht_score);
    let outcome: "HOME" | "DRAW" | "AWAY" | "UNKNOWN" = "UNKNOWN";
    let resultCode: "H" | "D" | "A" | "-" = "-";
    let totalGoals = 0;
    let doubleChance: string[] = [];
    if (g) {
      scoredCount++;
      const [hg, ag] = g;
      const scoreKey = `${hg}-${ag}`;
      posScoreFreq.set(scoreKey, (posScoreFreq.get(scoreKey) ?? 0) + 1);
      totalGoals = hg + ag;
      homeGoalsTotal += hg;
      awayGoalsTotal += ag;
      if (ag === 0) homeCleanSheets++;
      if (hg === 0) awayCleanSheets++;

      outcome = hg > ag ? "HOME" : ag > hg ? "AWAY" : "DRAW";
      resultCode = outcome === "HOME" ? "H" : outcome === "AWAY" ? "A" : "D";
      const is1X = outcome === "HOME" || outcome === "DRAW";
      const is12 = outcome === "HOME" || outcome === "AWAY";
      const isX2 = outcome === "DRAW" || outcome === "AWAY";
      homeFlags.push(outcome === "HOME");
      drawFlags.push(outcome === "DRAW");
      awayFlags.push(outcome === "AWAY");
      dc1XFlags.push(is1X);
      dc12Flags.push(is12);
      dcX2Flags.push(isX2);
      over25Flags.push(totalGoals > 2.5);
      bttsFlags.push(hg > 0 && ag > 0);
      posHdaStrip.push(resultCode);
      posHdaScoreStrip.push(`${resultCode}(${scoreKey})`);
      posDc12Strip.push(is12 ? "12" : "X");
      doubleChance = [
        ...(is1X ? ["1X (Home or Draw)"] : []),
        ...(is12 ? ["12 (Home or Away)"] : []),
        ...(isX2 ? ["X2 (Draw or Away)"] : []),
      ];
    }
    if (ht) {
      htDrawFlags.push(ht[0] === ht[1]);
    }
    return {
      date: m.match_date,
      time: m.match_time,
      league: m.league,
      position: m.position,
      round_size: m.round_size,
      game_id: m.game_id,
      home_team: m.home_team,
      away_team: m.away_team,
      score: m.score,
      correct_score: m.score,
      ht_score: m.ht_score,
      result_code: resultCode,
      outcome,
      double_chance: doubleChance,
      home_or_away_12: outcome === "HOME" || outcome === "AWAY",
      total_goals: totalGoals,
      odds: m.odds,
    };
  });

  const pct = (arr: boolean[]) =>
    arr.length > 0
      ? Number(((arr.filter(Boolean).length / arr.length) * 100).toFixed(1))
      : 0;

  const liveFeed = readLiveFeed();
  const liveWithPos = ensurePositions(
    liveFeed.live_matches.filter((m) =>
      isAllLeagues
        ? true
        : m.league.toLowerCase().includes(rawLeague.toLowerCase()),
    ),
  ).filter((m) => m.position === pos);

  const upcomingWithPos = ensurePositions(
    liveFeed.upcoming_matches.filter((m) =>
      isAllLeagues
        ? true
        : m.league.toLowerCase().includes(rawLeague.toLowerCase()),
    ),
  )
    .filter((m) => m.position === pos)
    .sort(
      (a, b) =>
        a.match_date.localeCompare(b.match_date) ||
        a.match_time.localeCompare(b.match_time),
    );

  const activeTarget = liveWithPos[0] ?? upcomingWithPos[0] ?? null;
  const activeMatchH2H = activeTarget
    ? (() => {
        const h2h = computeTeamOrLeagueStats({
          team: activeTarget.home_team,
          opponent: activeTarget.away_team,
          league: activeTarget.league,
          date: "ALL",
        });
        return {
          matchup: `${activeTarget.home_team} (H) vs ${activeTarget.away_team} (A)`,
          match_date: activeTarget.match_date,
          match_time: activeTarget.match_time,
          status: activeTarget.status,
          total_meetings_7d: h2h.matches_analyzed,
          home_wins: h2h.home_wins,
          draws: h2h.draws,
          away_wins: h2h.away_wins,
          sequence_hda_newest_first: h2h.sequence_hda_newest_first,
          sequence_with_correct_scores: h2h.sequence_with_correct_scores,
          correct_score_counts: h2h.correct_score_counts,
        };
      })()
    : null;

  const topCorrectScores = Array.from(posScoreFreq.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([score, count]) => ({ score, count }));

  return {
    league_filter: isAllLeagues ? "ALL (5 Virtual Leagues)" : rawLeague,
    position: pos,
    lastN: isAllRounds ? "ALL (7-Day Window)" : maxRounds,
    focus,
    rounds_analyzed: scoredCount,
    back_to_back_sequence: {
      legend: "H = Home Win, D = Draw, A = Away Win, 12 = Home or Away, X = Draw (newest first)",
      hda: posHdaStrip.slice(0, 20).join(" "),
      hda_with_scores: posHdaScoreStrip.slice(0, 15).join(" | "),
      double_chance_12: posDc12Strip.slice(0, 20).join(" "),
      top_correct_scores: topCorrectScores,
    },
    summary: {
      home_wins: homeFlags.filter(Boolean).length,
      home_win_pct: pct(homeFlags),
      draws: drawFlags.filter(Boolean).length,
      draw_pct: pct(drawFlags),
      away_wins: awayFlags.filter(Boolean).length,
      away_win_pct: pct(awayFlags),
      dc_1X_home_or_draw: dc1XFlags.filter(Boolean).length,
      dc_1X_pct: pct(dc1XFlags),
      dc_12_home_or_away: dc12Flags.filter(Boolean).length,
      dc_12_pct: pct(dc12Flags),
      dc_X2_draw_or_away: dcX2Flags.filter(Boolean).length,
      dc_X2_pct: pct(dcX2Flags),
      over_2_5: over25Flags.filter(Boolean).length,
      over_2_5_pct: pct(over25Flags),
      under_2_5: over25Flags.filter((x) => !x).length,
      btts_gg: bttsFlags.filter(Boolean).length,
      btts_pct: pct(bttsFlags),
      ht_draws: htDrawFlags.filter(Boolean).length,
      ht_draw_pct: pct(htDrawFlags),
      avg_home_goals:
        scoredCount > 0 ? Number((homeGoalsTotal / scoredCount).toFixed(2)) : 0,
      avg_away_goals:
        scoredCount > 0 ? Number((awayGoalsTotal / scoredCount).toFixed(2)) : 0,
      avg_total_goals:
        scoredCount > 0
          ? Number(((homeGoalsTotal + awayGoalsTotal) / scoredCount).toFixed(2))
          : 0,
      home_clean_sheets: homeCleanSheets,
      away_clean_sheets: awayCleanSheets,
    },
    streaks: {
      home_win: computeStreakAndDrought(homeFlags),
      draw: computeStreakAndDrought(drawFlags),
      away_win: computeStreakAndDrought(awayFlags),
      dc_1X_home_or_draw: computeStreakAndDrought(dc1XFlags),
      dc_12_home_or_away: computeStreakAndDrought(dc12Flags),
      dc_X2_draw_or_away: computeStreakAndDrought(dcX2Flags),
      over_2_5: computeStreakAndDrought(over25Flags),
      btts_gg: computeStreakAndDrought(bttsFlags),
    },
    live_now_at_position: liveWithPos[0] ?? null,
    next_upcoming_at_position: upcomingWithPos[0] ?? null,
    active_match_h2h: activeMatchH2H,
    rounds_shown: Math.min(roundsAll.length, 30),
    rounds: roundsAll.slice(0, 30),
  };
}

export function trackPositionAcrossRounds(filters: {
  league?: string;
  position: number | "ALL";
  lastN?: number | "ALL";
  date?: string;
  focus?: "all" | "home" | "away" | "draw" | "over" | "btts" | "ht" | "dc";
}) {
  const rawLeague = (filters.league || "ALL").trim();
  const isAllLeagues = rawLeague.toUpperCase() === "ALL";
  const dateFilter = filters.date || "ALL";
  const focus = filters.focus ?? "all";
  const isAllRounds =
    typeof filters.lastN === "string" &&
    filters.lastN.toUpperCase() === "ALL";
  const maxRounds = isAllRounds
    ? Number.MAX_SAFE_INTEGER
    : Math.max(1, Math.floor(Number(filters.lastN) || 10));

  if (
    typeof filters.position === "string" &&
    filters.position.toUpperCase() === "ALL"
  ) {
    const positions = [];
    for (let pos = 1; pos <= 10; pos++) {
      const res = trackSinglePosition({
        rawLeague,
        isAllLeagues,
        pos,
        isAllRounds,
        maxRounds,
        dateFilter,
        focus,
      });
      if (res.rounds_analyzed > 0) {
        positions.push({
          position: pos,
          rounds_analyzed: res.rounds_analyzed,
          back_to_back_sequence: res.back_to_back_sequence,
          summary: res.summary,
          streaks: res.streaks,
          live_now_at_position: res.live_now_at_position,
          next_upcoming_at_position: res.next_upcoming_at_position,
          active_match_h2h: res.active_match_h2h,
        });
      }
    }
    return {
      league_filter: isAllLeagues ? "ALL (5 Virtual Leagues)" : rawLeague,
      position: "ALL" as const,
      lastN: isAllRounds ? "ALL (7-Day Window)" : maxRounds,
      focus,
      positions_found: positions.length,
      positions,
    };
  }

  const pos = Math.max(1, Math.min(10, Math.floor(Number(filters.position) || 1)));
  return trackSinglePosition({
    rawLeague,
    isAllLeagues,
    pos,
    isAllRounds,
    maxRounds,
    dateFilter,
    focus,
  });
}

export function scanAllPositionsStreaks(filters: {
  league?: string;
  lastN?: number | "ALL";
}) {
  const leagueQuery = (filters.league || "ALL").trim();
  const lastN = filters.lastN ?? 15;
  const positions = [];

  for (let pos = 1; pos <= 10; pos++) {
    const res = trackPositionAcrossRounds({
      league: leagueQuery,
      position: pos,
      lastN,
    });
    if (!("rounds_analyzed" in res) || res.rounds_analyzed === 0) continue;
    positions.push({
      position: pos,
      rounds_analyzed: res.rounds_analyzed,
      back_to_back_hda: res.back_to_back_sequence.hda,
      back_to_back_scores: res.back_to_back_sequence.hda_with_scores,
      home_win_pct: res.summary.home_win_pct,
      draw_pct: res.summary.draw_pct,
      away_win_pct: res.summary.away_win_pct,
      over_2_5_pct: res.summary.over_2_5_pct,
      btts_pct: res.summary.btts_pct,
      draw_drought: res.streaks.draw.currentDrought,
      draw_streak: res.streaks.draw.currentStreak,
      home_win_streak: res.streaks.home_win.currentStreak,
      away_win_streak: res.streaks.away_win.currentStreak,
      over_2_5_streak: res.streaks.over_2_5.currentStreak,
      under_2_5_streak: res.streaks.over_2_5.currentDrought,
      btts_streak: res.streaks.btts_gg.currentStreak,
      live_now: res.live_now_at_position
        ? `${res.live_now_at_position.home_team} vs ${res.live_now_at_position.away_team} (${res.live_now_at_position.score ?? "0-0"} ${res.live_now_at_position.match_status})`
        : null,
      next_upcoming: res.next_upcoming_at_position
        ? `${res.next_upcoming_at_position.match_date} ${res.next_upcoming_at_position.match_time} ${res.next_upcoming_at_position.home_team} vs ${res.next_upcoming_at_position.away_team}`
        : null,
    });
  }

  return {
    league: leagueQuery,
    rounds_scanned_per_position: lastN,
    positions,
  };
}
