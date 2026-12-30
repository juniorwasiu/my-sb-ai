import { randomBytes } from "node:crypto";
import { getSupabaseConfig, supabaseRest } from "./supabase-server";

export type PatternSource = "auto" | "ai" | "user";
export type PatternLifecycle = "NEW" | "TESTING" | "WATCHING" | "PROVEN" | "RETIRED";

export type PatternConditionField =
  | "league"
  | "team"
  | "opponent"
  | "strength"
  | "home_away"
  | "form"
  | "halftime"
  | "slot"
  | "time"
  | "h2h"
  | "odds_range"
  | "market";

export type PatternConditionOp = "eq" | "in" | "gte" | "lte" | "between";

export interface PatternCondition {
  field: PatternConditionField;
  op: PatternConditionOp;
  value: string | number | string[] | [number, number];
}

export interface PatternWindowScore {
  picks: number;
  wins: number;
  losses: number;
  winRatePct: number;
  wilsonLowPct: number;
  wilsonHighPct: number;
  impliedProbPct: number | null;
  edgePct: number | null;
  returnUnits: number | null;
  roiPct: number | null;
  verifiedPrematchCount: number;
  oddsGapLabel: "VERIFIED_PREMATCH" | "PARTIAL_PREMATCH_GAP" | "NO_PREMATCH_ODDS";
}

export interface PatternScores {
  today: PatternWindowScore;
  d7: PatternWindowScore;
  d30: PatternWindowScore;
  allTime: PatternWindowScore;
  unseenPicks: number;
  zScore: number;
  requiredZ: number;
  patternsTriedCount: number;
  verdict: string;
}

export interface PatternRecord {
  id: string;
  ownerId: string;
  name: string;
  source: PatternSource;
  conditions: PatternCondition[];
  pick: string;
  market: string;
  lifecycleState: PatternLifecycle;
  patternsTriedRank: number | null;
  scores: PatternScores;
  createdAt: string;
  updatedAt: string;
}

export interface CanonicalMatchForPattern {
  fixture_key: string;
  league: string;
  match_date: string;
  match_time: string;
  kickoff_at: string | null;
  round_slot: number | null;
  home_team: string;
  away_team: string;
  home_goals: number;
  away_goals: number;
  ht_home_goals: number | null;
  ht_away_goals: number | null;
  /** Verified pre-match odds ONLY (captured_at < kickoff_at). Null if absent or untimed! */
  prematch_odds: Record<string, number | null> | null;
}

export interface PreKickoffContext {
  league: string;
  homeTeam: string;
  awayTeam: string;
  slot: number | null;
  hourWat: number | null;
  /** Strictly prior PPG diff (home - away) from matches before kickoff */
  ppgDiff: number | null;
  strengthTier: "strong_home_vs_weak_away" | "balanced" | "weak_home_vs_strong_away" | "insufficient";
  homeFormPpg: number | null;
  awayFormPpg: number | null;
  homeHtLeadRate: number | null;
  h2hHomeWinRate: number | null;
  h2hMatches: number;
  prematchOdd: number | null;
}

const MAX_AUTO_CONDITIONS = 3;
const MIN_PROVEN_UNSEEN_PICKS = 1000;
const MIN_WATCHING_UNSEEN_PICKS = 250;
const MIN_TESTING_UNSEEN_PICKS = 30;

/**
 * Computes 95% Wilson score interval for a binomial proportion.
 */
export function wilson95(wins: number, n: number): {
  pct: number;
  low: number;
  high: number;
} {
  if (n <= 0) return { pct: 0, low: 0, high: 0 };
  const z = 1.96;
  const p = wins / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const margin =
    (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
  return {
    pct: Number((p * 100).toFixed(2)),
    low: Number((Math.max(0, center - margin) * 100).toFixed(2)),
    high: Number((Math.min(1, center + margin) * 100).toFixed(2)),
  };
}

/**
 * Inverse standard normal CDF approximation (Acklam) for Bonferroni multiple-testing bar.
 * As patternsTried increases, the required z-score rises automatically!
 */
export function requiredZForMultipleTesting(patternsTried: number, alpha = 0.05): number {
  const m = Math.max(1, Math.floor(patternsTried));
  const twoTailedP = Math.max(1e-9, Math.min(0.5, alpha / (2 * m)));
  // Rational approximation for upper-tail normal quantile
  const t = Math.sqrt(-2 * Math.log(twoTailedP));
  const c0 = 2.515517;
  const c1 = 0.802853;
  const c2 = 0.010328;
  const d1 = 1.432788;
  const d2 = 0.189269;
  const d3 = 0.001308;
  const z = t - (c0 + c1 * t + c2 * t * t) / (1 + d1 * t + d2 * t * t + d3 * t * t * t);
  return Number(Math.max(1.96, Math.min(5.5, z)).toFixed(2));
}

export function pickToOddKey(pick: string): string {
  const p = pick.trim().toLowerCase();
  if (p === "1" || p === "home") return "odd_1";
  if (p === "x" || p === "draw") return "odd_x";
  if (p === "2" || p === "away") return "odd_2";
  if (p === "1x") return "odd_1x";
  if (p === "12") return "odd_12";
  if (p === "x2") return "odd_x2";
  if (p === "over 1.5" || p === "1.5") return "odd_over_1_5";
  if (p === "under 1.5") return "odd_under_1_5";
  if (p === "over 2.5") return "odd_over_2_5";
  if (p === "under 2.5") return "odd_under_2_5";
  if (p === "home over 1.5" || p === "home 1.5") return "odd_home_over_1_5";
  if (p === "home under 1.5") return "odd_home_under_1_5";
  if (p === "away over 1.5" || p === "away 1.5") return "odd_away_over_1_5";
  if (p === "away under 1.5") return "odd_away_under_1_5";
  if (p === "gg" || p === "btts") return "odd_gg";
  if (p === "ng") return "odd_ng";
  return "odd_1";
}

export function evaluatePickOnGoals(
  pick: string,
  hg: number,
  ag: number,
): boolean | null {
  const p = pick.trim().toLowerCase();
  const tot = hg + ag;
  if (p === "1" || p === "home") return hg > ag;
  if (p === "x" || p === "draw") return hg === ag;
  if (p === "2" || p === "away") return ag > hg;
  if (p === "1x") return hg >= ag;
  if (p === "12") return hg !== ag;
  if (p === "x2") return ag >= hg;
  if (p === "over 1.5" || p === "1.5") return tot >= 2;
  if (p === "under 1.5") return tot <= 1;
  if (p === "over 2.5") return tot >= 3;
  if (p === "under 2.5") return tot <= 2;
  if (p === "home over 1.5" || p === "home 1.5") return hg >= 2;
  if (p === "home under 1.5") return hg <= 1;
  if (p === "away over 1.5" || p === "away 1.5") return ag >= 2;
  if (p === "away under 1.5") return ag <= 1;
  if (p === "gg" || p === "btts") return hg > 0 && ag > 0;
  if (p === "ng") return hg === 0 || ag === 0;
  return null;
}

/**
 * Evaluates a single condition against strictly pre-kickoff context.
 */
export function matchCondition(
  cond: PatternCondition,
  ctx: PreKickoffContext,
): boolean {
  const { field, op, value } = cond;

  if (field === "league") {
    if (op === "eq") return ctx.league.toLowerCase() === String(value).toLowerCase();
    if (op === "in" && Array.isArray(value)) {
      return value.some((v) => ctx.league.toLowerCase() === String(v).toLowerCase());
    }
    return false;
  }

  if (field === "team") {
    const target = String(value).toLowerCase();
    return (
      ctx.homeTeam.toLowerCase() === target || ctx.awayTeam.toLowerCase() === target
    );
  }

  if (field === "opponent") {
    const target = String(value).toLowerCase();
    return (
      ctx.awayTeam.toLowerCase() === target || ctx.homeTeam.toLowerCase() === target
    );
  }

  if (field === "home_away") {
    // Used alongside team/pick semantics; always satisfied at fixture level
    return value === "home" || value === "away";
  }

  if (field === "strength") {
    if (op === "eq") return ctx.strengthTier === String(value);
    if (ctx.ppgDiff === null) return false;
    if (op === "gte") return ctx.ppgDiff >= Number(value);
    if (op === "lte") return ctx.ppgDiff <= Number(value);
    if (op === "between" && Array.isArray(value) && value.length === 2) {
      return ctx.ppgDiff >= Number(value[0]) && ctx.ppgDiff <= Number(value[1]);
    }
    return false;
  }

  if (field === "form") {
    if (ctx.homeFormPpg === null) return false;
    if (op === "gte") return ctx.homeFormPpg >= Number(value);
    if (op === "lte") return ctx.homeFormPpg <= Number(value);
    if (op === "between" && Array.isArray(value) && value.length === 2) {
      return ctx.homeFormPpg >= Number(value[0]) && ctx.homeFormPpg <= Number(value[1]);
    }
    return false;
  }

  if (field === "halftime") {
    if (ctx.homeHtLeadRate === null) return false;
    if (op === "gte") return ctx.homeHtLeadRate >= Number(value);
    if (op === "lte") return ctx.homeHtLeadRate <= Number(value);
    return false;
  }

  if (field === "slot") {
    if (ctx.slot === null) return false;
    if (op === "eq") return ctx.slot === Number(value);
    if (op === "in" && Array.isArray(value)) {
      return value.map(Number).includes(ctx.slot);
    }
    return false;
  }

  if (field === "time") {
    if (ctx.hourWat === null) return false;
    if (op === "between" && Array.isArray(value) && value.length === 2) {
      return ctx.hourWat >= Number(value[0]) && ctx.hourWat <= Number(value[1]);
    }
    return false;
  }

  if (field === "h2h") {
    if (ctx.h2hHomeWinRate === null || ctx.h2hMatches < 5) return false;
    if (op === "gte") return ctx.h2hHomeWinRate >= Number(value);
    if (op === "lte") return ctx.h2hHomeWinRate <= Number(value);
    return false;
  }

  if (field === "odds_range") {
    if (ctx.prematchOdd === null) return false;
    if (op === "between" && Array.isArray(value) && value.length === 2) {
      return ctx.prematchOdd >= Number(value[0]) && ctx.prematchOdd <= Number(value[1]);
    }
    if (op === "gte") return ctx.prematchOdd >= Number(value);
    if (op === "lte") return ctx.prematchOdd <= Number(value);
    return false;
  }

  if (field === "market") {
    return true;
  }

  return false;
}

/**
 * Strictly computes pre-kickoff features in chronological order.
 * Team strength, form, HT lead rate, and H2H are read BEFORE each match
 * and updated ONLY AFTER the match completes (zero look-ahead leakage).
 */
export function buildPreKickoffSnapshots(
  chronologicalMatches: CanonicalMatchForPattern[],
): Array<{ match: CanonicalMatchForPattern; ctx: Omit<PreKickoffContext, "prematchOdd"> }> {
  const teamStats = new Map<
    string,
    { n: number; pts: number; recentPts: number[]; htLeadN: number; htN: number }
  >();
  const h2hStats = new Map<string, { n: number; homeWins: number }>();

  const out: Array<{
    match: CanonicalMatchForPattern;
    ctx: Omit<PreKickoffContext, "prematchOdd">;
  }> = [];

  for (const m of chronologicalMatches) {
    const hk = `${m.league}|${m.home_team}`;
    const ak = `${m.league}|${m.away_team}`;
    const h2hKey = `${m.league}|${m.home_team}|${m.away_team}`;

    const hs = teamStats.get(hk) || { n: 0, pts: 0, recentPts: [], htLeadN: 0, htN: 0 };
    const as = teamStats.get(ak) || { n: 0, pts: 0, recentPts: [], htLeadN: 0, htN: 0 };
    const h2h = h2hStats.get(h2hKey) || { n: 0, homeWins: 0 };

    const ppgDiff =
      hs.n >= 30 && as.n >= 30 ? Number((hs.pts / hs.n - as.pts / as.n).toFixed(3)) : null;
    const strengthTier: PreKickoffContext["strengthTier"] =
      ppgDiff === null
        ? "insufficient"
        : ppgDiff >= 0.35
          ? "strong_home_vs_weak_away"
          : ppgDiff <= -0.35
            ? "weak_home_vs_strong_away"
            : "balanced";

    const homeFormPpg =
      hs.recentPts.length >= 10
        ? Number(
            (
              hs.recentPts.reduce((a, b) => a + b, 0) / hs.recentPts.length
            ).toFixed(3),
          )
        : null;
    const awayFormPpg =
      as.recentPts.length >= 10
        ? Number(
            (
              as.recentPts.reduce((a, b) => a + b, 0) / as.recentPts.length
            ).toFixed(3),
          )
        : null;
    const homeHtLeadRate =
      hs.htN >= 20 ? Number(((hs.htLeadN / hs.htN) * 100).toFixed(2)) : null;
    const h2hHomeWinRate =
      h2h.n >= 5 ? Number(((h2h.homeWins / h2h.n) * 100).toFixed(2)) : null;
    const hourNum = Number(String(m.match_time || "").slice(0, 2));

    out.push({
      match: m,
      ctx: {
        league: m.league,
        homeTeam: m.home_team,
        awayTeam: m.away_team,
        slot: m.round_slot,
        hourWat: Number.isFinite(hourNum) ? hourNum : null,
        ppgDiff,
        strengthTier,
        homeFormPpg,
        awayFormPpg,
        homeHtLeadRate,
        h2hHomeWinRate,
        h2hMatches: h2h.n,
      },
    });

    // Update rolling histories STRICTLY AFTER recording pre-kickoff context
    const homePts = m.home_goals > m.away_goals ? 3 : m.home_goals === m.away_goals ? 1 : 0;
    const awayPts = m.away_goals > m.home_goals ? 3 : m.home_goals === m.away_goals ? 1 : 0;

    hs.n++;
    hs.pts += homePts;
    hs.recentPts.push(homePts);
    if (hs.recentPts.length > 30) hs.recentPts.shift();
    if (m.ht_home_goals !== null && m.ht_away_goals !== null) {
      hs.htN++;
      if (m.ht_home_goals > m.ht_away_goals) hs.htLeadN++;
    }
    teamStats.set(hk, hs);

    as.n++;
    as.pts += awayPts;
    as.recentPts.push(awayPts);
    if (as.recentPts.length > 30) as.recentPts.shift();
    teamStats.set(ak, as);

    h2h.n++;
    if (m.home_goals > m.away_goals) h2h.homeWins++;
    h2hStats.set(h2hKey, h2h);
  }

  return out;
}

/**
 * Computes lifecycle state strictly from unseen out-of-sample performance and
 * multiple-testing adjusted z-score. "Hot today" can NEVER mark a pattern PROVEN.
 */
export function resolvePatternLifecycle(params: {
  unseenPicks: number;
  edgePct: number | null;
  roiPct: number | null;
  zScore: number;
  requiredZ: number;
}): { state: PatternLifecycle; verdict: string } {
  const { unseenPicks, edgePct, roiPct, zScore, requiredZ } = params;

  if (unseenPicks < MIN_TESTING_UNSEEN_PICKS) {
    return {
      state: "NEW",
      verdict: `Insufficient sample (${unseenPicks} unseen picks; need ${MIN_TESTING_UNSEEN_PICKS} to test, ${MIN_PROVEN_UNSEEN_PICKS} to prove).`,
    };
  }

  if (edgePct === null || roiPct === null) {
    return {
      state: unseenPicks >= MIN_WATCHING_UNSEEN_PICKS ? "WATCHING" : "TESTING",
      verdict: `No verified pre-match odds yet (${unseenPicks} unseen picks); cannot verify profitability against market odds.`,
    };
  }

  if (
    unseenPicks >= MIN_PROVEN_UNSEEN_PICKS &&
    edgePct > 0 &&
    roiPct > 0 &&
    zScore >= requiredZ
  ) {
    return {
      state: "PROVEN",
      verdict: `Proven edge: +${edgePct.toFixed(2)}% over implied prob, +${roiPct.toFixed(2)}% ROI on ${unseenPicks} unseen picks (z=${zScore} >= bar ${requiredZ}).`,
    };
  }

  if (
    unseenPicks >= MIN_WATCHING_UNSEEN_PICKS &&
    (roiPct <= -3.0 || zScore <= -1.5)
  ) {
    return {
      state: "RETIRED",
      verdict: `No edge found (retired): ${roiPct.toFixed(2)}% ROI on ${unseenPicks} unseen picks (z=${zScore}).`,
    };
  }

  if (unseenPicks >= MIN_WATCHING_UNSEEN_PICKS && edgePct > 0 && roiPct > 0) {
    return {
      state: "WATCHING",
      verdict: `Watching: +${roiPct.toFixed(2)}% ROI on ${unseenPicks} unseen picks (need ${MIN_PROVEN_UNSEEN_PICKS}+ unseen picks and z >= ${requiredZ} to prove).`,
    };
  }

  return {
    state: "TESTING",
    verdict:
      edgePct <= 0
        ? `No edge found yet (${edgePct.toFixed(2)}% vs implied prob on ${unseenPicks} unseen picks).`
        : `Testing (${unseenPicks} unseen picks; z=${zScore} vs bar ${requiredZ}).`,
  };
}

function summarizeWindow(
  entries: Array<{ won: boolean; odd: number | null }>,
): PatternWindowScore {
  const picks = entries.length;
  let wins = 0;
  let verifiedPrematchCount = 0;
  let impliedSum = 0;
  let profitSum = 0;

  for (const e of entries) {
    if (e.won) wins++;
    if (e.odd !== null && e.odd > 1.01) {
      verifiedPrematchCount++;
      impliedSum += 1 / e.odd;
      profitSum += e.won ? e.odd - 1 : -1;
    }
  }

  const ci = wilson95(wins, picks);
  const oddsGapLabel: PatternWindowScore["oddsGapLabel"] =
    verifiedPrematchCount === 0
      ? "NO_PREMATCH_ODDS"
      : verifiedPrematchCount === picks
        ? "VERIFIED_PREMATCH"
        : "PARTIAL_PREMATCH_GAP";

  let impliedProbPct: number | null = null;
  let edgePct: number | null = null;
  let returnUnits: number | null = null;
  let roiPct: number | null = null;

  if (verifiedPrematchCount > 0) {
    // Compute implied prob & ROI strictly over verified pre-match odds subset!
    let preWins = 0;
    for (const e of entries) {
      if (e.odd !== null && e.odd > 1.01 && e.won) preWins++;
    }
    const preWinPct = (preWins / verifiedPrematchCount) * 100;
    impliedProbPct = Number(((impliedSum / verifiedPrematchCount) * 100).toFixed(2));
    edgePct = Number((preWinPct - impliedProbPct).toFixed(2));
    returnUnits = Number(profitSum.toFixed(2));
    roiPct = Number(((profitSum / verifiedPrematchCount) * 100).toFixed(2));
  }

  return {
    picks,
    wins,
    losses: picks - wins,
    winRatePct: ci.pct,
    wilsonLowPct: ci.low,
    wilsonHighPct: ci.high,
    impliedProbPct,
    edgePct,
    returnUnits,
    roiPct,
    verifiedPrematchCount,
    oddsGapLabel,
  };
}

/**
 * Evaluates a list of candidate patterns strictly on UNSEEN chronological matches
 * (matches strictly after `unseenAfterDate`), applying multiple-testing correction.
 */
export function evaluatePatternsOutOfSample(params: {
  ownerId: string;
  patterns: Array<{
    id?: string;
    name: string;
    source: PatternSource;
    conditions: PatternCondition[];
    pick: string;
    market: string;
  }>;
  chronologicalMatches: CanonicalMatchForPattern[];
  unseenAfterDate?: string;
  patternsTriedTotal?: number;
  referenceDateISO?: string;
}): {
  evaluated: PatternRecord[];
  provenCount: number;
  verdict: string;
} {
  const {
    ownerId,
    patterns,
    chronologicalMatches,
    unseenAfterDate,
    patternsTriedTotal,
    referenceDateISO,
  } = params;

  const triedCount = Math.max(1, patternsTriedTotal ?? patterns.length);
  const reqZ = requiredZForMultipleTesting(triedCount);
  const snapshots = buildPreKickoffSnapshots(chronologicalMatches);

  const unseenSnapshots = unseenAfterDate
    ? snapshots.filter((s) => s.match.match_date > unseenAfterDate)
    : snapshots;

  const latestDate =
    referenceDateISO ||
    (unseenSnapshots.length > 0
      ? unseenSnapshots[unseenSnapshots.length - 1].match.match_date
      : new Date().toISOString().slice(0, 10));
  const latestMs = Date.parse(`${latestDate}T00:00:00Z`);
  const d7Cutoff = new Date(latestMs - 6 * 86400 * 1000).toISOString().slice(0, 10);
  const d30Cutoff = new Date(latestMs - 29 * 86400 * 1000).toISOString().slice(0, 10);
  const nowISO = new Date().toISOString();

  const evaluated: PatternRecord[] = patterns.map((pat, idx) => {
    // Enforce max 3 conditions on auto-generated combinations
    const safeConditions =
      pat.source === "auto"
        ? pat.conditions.slice(0, MAX_AUTO_CONDITIONS)
        : pat.conditions;

    const oddKey = pickToOddKey(pat.pick);
    const allEntries: Array<{ date: string; won: boolean; odd: number | null }> = [];

    for (const snap of unseenSnapshots) {
      const prematchOdd =
        snap.match.prematch_odds && typeof snap.match.prematch_odds[oddKey] === "number"
          ? snap.match.prematch_odds[oddKey]
          : null;
      const fullCtx: PreKickoffContext = {
        ...snap.ctx,
        prematchOdd,
      };
      const matched = safeConditions.every((c) => matchCondition(c, fullCtx));
      if (!matched) continue;

      const won = evaluatePickOnGoals(
        pat.pick,
        snap.match.home_goals,
        snap.match.away_goals,
      );
      if (won === null) continue;
      allEntries.push({ date: snap.match.match_date, won, odd: prematchOdd });
    }

    const todayScore = summarizeWindow(
      allEntries.filter((e) => e.date === latestDate),
    );
    const d7Score = summarizeWindow(
      allEntries.filter((e) => e.date >= d7Cutoff),
    );
    const d30Score = summarizeWindow(
      allEntries.filter((e) => e.date >= d30Cutoff),
    );
    const allTimeScore = summarizeWindow(allEntries);

    // One-sample z-score vs implied probability strictly over verified pre-match odds
    let zScore = 0;
    if (
      allTimeScore.verifiedPrematchCount >= 10 &&
      allTimeScore.impliedProbPct !== null &&
      allTimeScore.edgePct !== null
    ) {
      const p0 = Math.max(0.01, Math.min(0.99, allTimeScore.impliedProbPct / 100));
      const se = Math.sqrt((p0 * (1 - p0)) / allTimeScore.verifiedPrematchCount);
      if (se > 0) {
        zScore = Number(((allTimeScore.edgePct / 100) / se).toFixed(2));
      }
    }

    const lifecycle = resolvePatternLifecycle({
      unseenPicks: allTimeScore.picks,
      edgePct: allTimeScore.edgePct,
      roiPct: allTimeScore.roiPct,
      zScore,
      requiredZ: reqZ,
    });

    return {
      id: pat.id || `pat_${Date.now()}_${idx}_${randomBytes(2).toString("hex")}`,
      ownerId,
      name: pat.name,
      source: pat.source,
      conditions: safeConditions,
      pick: pat.pick,
      market: pat.market,
      lifecycleState: lifecycle.state,
      patternsTriedRank: idx + 1,
      scores: {
        today: todayScore,
        d7: d7Score,
        d30: d30Score,
        allTime: allTimeScore,
        unseenPicks: allTimeScore.picks,
        zScore,
        requiredZ: reqZ,
        patternsTriedCount: triedCount,
        verdict: lifecycle.verdict,
      },
      createdAt: nowISO,
      updatedAt: nowISO,
    };
  });

  // Sort proven first, then watching, then by ROI / win rate
  const stateRank: Record<PatternLifecycle, number> = {
    PROVEN: 5,
    WATCHING: 4,
    TESTING: 3,
    NEW: 2,
    RETIRED: 1,
  };
  evaluated.sort(
    (a, b) =>
      stateRank[b.lifecycleState] - stateRank[a.lifecycleState] ||
      (b.scores.allTime.roiPct ?? -999) - (a.scores.allTime.roiPct ?? -999) ||
      b.scores.allTime.winRatePct - a.scores.allTime.winRatePct,
  );

  const provenCount = evaluated.filter((p) => p.lifecycleState === "PROVEN").length;
  const verdict =
    provenCount > 0
      ? `${provenCount} pattern(s) cleared the strict PROVEN bar (1,000+ unseen picks, positive ROI, z >= ${reqZ}).`
      : `no edge found: 0 of ${evaluated.length} evaluated patterns cleared the PROVEN bar (1,000+ unseen picks, positive ROI after vig, z >= ${reqZ}).`;

  return { evaluated, provenCount, verdict };
}

/**
 * Generates automatic data-driven candidate combinations (max 3 conditions)
 * built ONLY from building blocks that survived Phase 2 (league profiles,
 * 365d/30d pre-kickoff team strength, and pre-match odds ranges).
 */
export function generateAutoCandidatePatterns(): Array<{
  name: string;
  source: "auto";
  conditions: PatternCondition[];
  pick: string;
  market: string;
}> {
  const leagues = [
    "England - Virtual",
    "France - Virtual",
    "Germany - Virtual",
    "Italy - Virtual",
    "Spain - Virtual",
  ];
  const strengthTiers: Array<{
    tier: "strong_home_vs_weak_away" | "weak_home_vs_strong_away" | "balanced";
    label: string;
    picks: Array<{ pick: string; market: string }>;
  }> = [
    {
      tier: "strong_home_vs_weak_away",
      label: "Strong Home vs Weak Away",
      picks: [
        { pick: "1", market: "1X2" },
        { pick: "Home Over 1.5", market: "Home Team Over/Under" },
        { pick: "Over 1.5", market: "O/U" },
        { pick: "Over 2.5", market: "O/U" },
      ],
    },
    {
      tier: "weak_home_vs_strong_away",
      label: "Weak Home vs Strong Away",
      picks: [
        { pick: "2", market: "1X2" },
        { pick: "X2", market: "Double Chance" },
        { pick: "Away Over 1.5", market: "Away Team Over/Under" },
        { pick: "Over 2.5", market: "O/U" },
      ],
    },
    {
      tier: "balanced",
      label: "Balanced Matchup",
      picks: [
        { pick: "12", market: "Double Chance" },
        { pick: "Over 2.5", market: "O/U" },
        { pick: "Under 2.5", market: "O/U" },
      ],
    },
  ];

  const out: Array<{
    name: string;
    source: "auto";
    conditions: PatternCondition[];
    pick: string;
    market: string;
  }> = [];

  for (const league of leagues) {
    const shortLeague = league.replace(/\s*-\s*Virtual$/i, "");
    for (const st of strengthTiers) {
      for (const p of st.picks) {
        // 2-condition combination: league + pre-kickoff strength
        out.push({
          name: `${shortLeague} | ${st.label} -> ${p.pick}`,
          source: "auto",
          conditions: [
            { field: "league", op: "eq", value: league },
            { field: "strength", op: "eq", value: st.tier },
          ],
          pick: p.pick,
          market: p.market,
        });

        // 3-condition combination: league + strength + lower-vig pre-match odds range (2.00-3.50)
        if (p.pick === "1" || p.pick === "2" || p.pick === "Over 2.5") {
          out.push({
            name: `${shortLeague} | ${st.label} | Odd 2.00-3.50 -> ${p.pick}`,
            source: "auto",
            conditions: [
              { field: "league", op: "eq", value: league },
              { field: "strength", op: "eq", value: st.tier },
              { field: "odds_range", op: "between", value: [2.0, 3.5] },
            ],
            pick: p.pick,
            market: p.market,
          });
        }
      }
    }
  }

  return out;
}

/**
 * Parses a plain-English user idea into structured pattern conditions + pick.
 */
export function parseUserIdeaToPattern(rawText: string): {
  name: string;
  conditions: PatternCondition[];
  pick: string;
  market: string;
  notes: string;
} {
  const lower = String(rawText || "").trim().toLowerCase();
  const conditions: PatternCondition[] = [];

  if (/\b(england|epl|eng)\b/.test(lower)) {
    conditions.push({ field: "league", op: "eq", value: "England - Virtual" });
  } else if (/\b(spain|laliga|esp)\b/.test(lower)) {
    conditions.push({ field: "league", op: "eq", value: "Spain - Virtual" });
  } else if (/\b(italy|serie|ita)\b/.test(lower)) {
    conditions.push({ field: "league", op: "eq", value: "Italy - Virtual" });
  } else if (/\b(germany|bundesliga|ger)\b/.test(lower)) {
    conditions.push({ field: "league", op: "eq", value: "Germany - Virtual" });
  } else if (/\b(france|ligue|fra)\b/.test(lower)) {
    conditions.push({ field: "league", op: "eq", value: "France - Virtual" });
  }

  if (/\bstrong\s+home\b/.test(lower) || /\bweak\s+away\b/.test(lower)) {
    conditions.push({ field: "strength", op: "eq", value: "strong_home_vs_weak_away" });
  } else if (/\bstrong\s+away\b/.test(lower) || /\bweak\s+home\b/.test(lower)) {
    conditions.push({ field: "strength", op: "eq", value: "weak_home_vs_strong_away" });
  } else if (/\bbalanced\b/.test(lower)) {
    conditions.push({ field: "strength", op: "eq", value: "balanced" });
  }

  const slotMatch = lower.match(/\b(?:slot|pos(?:ition)?)\s*#?\s*(10|[1-9])\b/);
  if (slotMatch) {
    conditions.push({ field: "slot", op: "eq", value: Number(slotMatch[1]) });
  }

  const oddRangeMatch = lower.match(/\bodds?\s*(\d+(?:\.\d+)?)\s*(?:to|-)\s*(\d+(?:\.\d+)?)\b/);
  if (oddRangeMatch) {
    conditions.push({
      field: "odds_range",
      op: "between",
      value: [Number(oddRangeMatch[1]), Number(oddRangeMatch[2])],
    });
  }

  let pick = "Over 2.5";
  let market = "O/U";
  if (/\bhome\s*(?:over\s*)?1\.5\b|\bh1\.5\b/.test(lower)) {
    pick = "Home Over 1.5";
    market = "Home Team Over/Under";
  } else if (/\baway\s*(?:over\s*)?1\.5\b|\ba1\.5\b/.test(lower)) {
    pick = "Away Over 1.5";
    market = "Away Team Over/Under";
  } else if (/\bunder\s*1\.5\b|\bu1\.5\b/.test(lower)) {
    pick = "Under 1.5";
    market = "O/U";
  } else if (/\b(?:over\s*)?1\.5\b|\bo1\.5\b|\btwo\s+goals\b/.test(lower)) {
    pick = "Over 1.5";
    market = "O/U";
  } else if (/\bunder\s*2\.5\b|\bu2\.5\b/.test(lower)) {
    pick = "Under 2.5";
    market = "O/U";
  } else if (/\bover\s*2\.5\b|\bo2\.5\b/.test(lower)) {
    pick = "Over 2.5";
    market = "O/U";
  } else if (/\b1x\b|\bhome\s+or\s+draw\b/.test(lower)) {
    pick = "1X";
    market = "Double Chance";
  } else if (/\b12\b|\bhome\s+or\s+away\b|\bno\s+draw\b/.test(lower)) {
    pick = "12";
    market = "Double Chance";
  } else if (/\bx2\b|\bdraw\s+or\s+away\b/.test(lower)) {
    pick = "X2";
    market = "Double Chance";
  } else if (/\bgg\b|\bbtts\b/.test(lower)) {
    pick = "GG";
    market = "GG/NG";
  } else if (/\bng\b|\bno\s+goal\b/.test(lower)) {
    pick = "NG";
    market = "GG/NG";
  } else if (/\bdraw\b/.test(lower)) {
    pick = "X";
    market = "1X2";
  } else if (/\baway\s+win\b|\baway\b/.test(lower)) {
    pick = "2";
    market = "1X2";
  } else if (/\bhome\s+win\b|\bhome\b/.test(lower)) {
    pick = "1";
    market = "1X2";
  }

  return {
    name: String(rawText || "").trim().slice(0, 80) || `User Idea -> ${pick}`,
    conditions,
    pick,
    market,
    notes:
      conditions.length === 0
        ? "No specific filter detected; applies to all fixtures."
        : `Parsed ${conditions.length} condition(s) for pick ${pick}.`,
  };
}

/**
 * Persists patterns strictly scoped to server-resolved ownerId in public.user_patterns.
 */
export async function saveOwnerPatterns(
  ownerId: string,
  patterns: PatternRecord[],
): Promise<{ ok: boolean; saved: number; error: string | null }> {
  const cfg = getSupabaseConfig();
  if (!cfg || !cfg.isServiceRole) {
    return {
      ok: false,
      saved: 0,
      error: "SUPABASE_SERVICE_ROLE_KEY is required to persist owner patterns.",
    };
  }
  if (patterns.length === 0) return { ok: true, saved: 0, error: null };

  const rows = patterns.map((p) => ({
    id: p.id,
    owner_id: ownerId,
    name: p.name,
    source: p.source,
    conditions: p.conditions,
    pick: p.pick,
    market: p.market,
    lifecycle_state: p.lifecycleState,
    patterns_tried_rank: p.patternsTriedRank,
    scores: p.scores,
    updated_at: new Date().toISOString(),
  }));

  const res = await supabaseRest("user_patterns", {
    method: "POST",
    query: "on_conflict=id",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: rows,
  });

  return {
    ok: res.ok,
    saved: res.ok ? rows.length : 0,
    error: res.error,
  };
}

export async function listOwnerPatterns(
  ownerId: string,
  limit = 50,
): Promise<{ ok: boolean; patterns: PatternRecord[]; error: string | null }> {
  const res = await supabaseRest<
    Array<{
      id: string;
      owner_id: string;
      name: string;
      source: PatternSource;
      conditions: PatternCondition[];
      pick: string;
      market: string;
      lifecycle_state: PatternLifecycle;
      patterns_tried_rank: number | null;
      scores: PatternScores;
      created_at: string;
      updated_at: string;
    }>
  >("user_patterns", {
    query: `select=*&owner_id=eq.${encodeURIComponent(ownerId)}&order=updated_at.desc&limit=${Math.min(200, Math.max(1, limit))}`,
  });

  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, patterns: [], error: res.error };
  }

  return {
    ok: true,
    patterns: res.data.map((r) => ({
      id: r.id,
      ownerId: r.owner_id,
      name: r.name,
      source: r.source,
      conditions: Array.isArray(r.conditions) ? r.conditions : [],
      pick: r.pick,
      market: r.market,
      lifecycleState: r.lifecycle_state,
      patternsTriedRank: r.patterns_tried_rank,
      scores: r.scores,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
    error: null,
  };
}

export async function saveOwnerIdea(
  ownerId: string,
  rawText: string,
): Promise<{
  ok: boolean;
  ideaId: string;
  parsed: ReturnType<typeof parseUserIdeaToPattern>;
  error: string | null;
}> {
  const parsed = parseUserIdeaToPattern(rawText);
  const ideaId = `idea_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const res = await supabaseRest("user_ideas", {
    method: "POST",
    body: {
      id: ideaId,
      owner_id: ownerId,
      raw_text: rawText.trim(),
      parsed_conditions: parsed.conditions,
      parsed_pick: parsed.pick,
      status: "NEW",
      notes: parsed.notes,
    },
  });
  return { ok: res.ok, ideaId, parsed, error: res.error };
}
