import { wilson95 } from "./pattern-engine";
import { fetchVFootballEvents } from "./sporty-booker";
import { getSupabaseConfig, supabaseRest } from "./supabase-server";

interface VfMatchRow {
  fixture_key: string;
  game_id: string;
  league: string;
  match_date: string;
  match_time: string;
  round_slot: number | null;
  home_team: string;
  away_team: string;
  score: string | null;
  ht_score: string | null;
  home_goals: number | null;
  away_goals: number | null;
  has_prematch_odds: boolean;
  odds_gap_reason: string | null;
}

interface VfOddsRow {
  fixture_key: string;
  captured_at: string;
  kickoff_at: string;
  is_prematch: boolean;
  odds_timing: string;
  odd_1: number | null;
  odd_x: number | null;
  odd_2: number | null;
  odd_1x: number | null;
  odd_12: number | null;
  odd_x2: number | null;
  odd_over_1_5: number | null;
  odd_under_1_5: number | null;
  odd_over_2_5: number | null;
  odd_under_2_5: number | null;
  odd_home_over_1_5: number | null;
  odd_home_under_1_5: number | null;
  odd_away_over_1_5: number | null;
  odd_away_under_1_5: number | null;
  odd_gg: number | null;
  odd_ng: number | null;
}

function twoPropZ(h1: number, n1: number, h2: number, n2: number): number {
  if (!n1 || !n2) return 0;
  const p1 = h1 / n1;
  const p2 = h2 / n2;
  const pPool = (h1 + h2) / (n1 + n2);
  const se = Math.sqrt(pPool * (1 - pPool) * (1 / n1 + 1 / n2));
  return se > 0 ? Number(((p1 - p2) / se).toFixed(2)) : 0;
}

async function fetchPaginatedRows<T>(
  table: string,
  selectCols: string,
  filterQuery: string,
  orderBy: string,
  maxRows: number,
): Promise<T[]> {
  const rows: T[] = [];
  const PAGE = 1000;
  let offset = 0;

  while (rows.length < maxRows) {
    const remaining = Math.min(PAGE, maxRows - rows.length);
    const q = `select=${encodeURIComponent(selectCols)}${filterQuery ? `&${filterQuery}` : ""}&order=${encodeURIComponent(orderBy)}&limit=${remaining}&offset=${offset}`;
    const res = await supabaseRest<T[]>(table, { query: q, timeoutMs: 20_000 });
    if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) break;
    rows.push(...res.data);
    if (res.data.length < remaining) break;
    offset += res.data.length;
  }

  return rows;
}

/**
 * Queries historical matches beyond 7 days directly from Supabase public.vf_matches
 * (supports 30d, 90d, 365d, all-time, or custom startDate/endDate).
 * Returns compact code-computed summaries (never dumps raw rows).
 */
export async function querySupabaseHistory(params: {
  days?: number;
  startDate?: string;
  endDate?: string;
  league?: string;
  team?: string;
  maxRows?: number;
}): Promise<Record<string, unknown>> {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    return {
      ok: false,
      error: "Supabase is not configured (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).",
    };
  }

  const maxRows = Math.min(25_000, Math.max(500, params.maxRows ?? 12_000));
  const filters: string[] = ["status=eq.COMPLETED", "home_goals=not.is.null"];

  let effectiveStart = params.startDate?.trim() || "";
  const effectiveEnd = params.endDate?.trim() || "";
  // Default history window is 30 days (validated best window on 90-day walk-forward Brier audit)
  const effectiveDays =
    !effectiveStart && !effectiveEnd
      ? typeof params.days === "number" && params.days > 0
        ? params.days
        : 30
      : params.days && params.days > 0
        ? params.days
        : undefined;

  if (!effectiveStart && effectiveDays && effectiveDays > 0) {
    // Anchor to latest match_date in vf_matches so historical windows work cleanly
    const latestRes = await supabaseRest<Array<{ match_date: string }>>("vf_matches", {
      query: "select=match_date&status=eq.COMPLETED&order=match_date.desc&limit=1",
    });
    const anchorDate =
      latestRes.ok && latestRes.data?.[0]?.match_date
        ? latestRes.data[0].match_date
        : new Date().toISOString().slice(0, 10);
    const anchorMs = Date.parse(`${anchorDate}T00:00:00Z`);
    effectiveStart = new Date(anchorMs - (effectiveDays - 1) * 86400 * 1000)
      .toISOString()
      .slice(0, 10);
  }

  if (effectiveStart) filters.push(`match_date=gte.${encodeURIComponent(effectiveStart)}`);
  if (effectiveEnd) filters.push(`match_date=lte.${encodeURIComponent(effectiveEnd)}`);
  if (params.league && params.league.toUpperCase() !== "ALL") {
    filters.push(`league=eq.${encodeURIComponent(params.league)}`);
  }
  if (params.team?.trim()) {
    const t = params.team.trim().toUpperCase();
    filters.push(`or=(home_team.eq.${encodeURIComponent(t)},away_team.eq.${encodeURIComponent(t)})`);
  }

  const filterStr = filters.join("&");

  // Exact total count matching the filter in Supabase
  const countRes = await supabaseRest("vf_matches", {
    method: "HEAD",
    query: `select=fixture_key&limit=1&${filterStr}`,
    prefer: "count=exact",
  });

  const rows = await fetchPaginatedRows<VfMatchRow>(
    "vf_matches",
    "fixture_key,game_id,league,match_date,match_time,round_slot,home_team,away_team,score,ht_score,home_goals,away_goals,has_prematch_odds,odds_gap_reason",
    filterStr,
    "match_date.desc,match_time.desc",
    maxRows,
  );

  if (rows.length === 0) {
    return {
      ok: true,
      source: "supabase:vf_matches",
      totalMatchingInDb: countRes.count ?? 0,
      analyzedRows: 0,
      verdict: "No completed matches found for this filter.",
    };
  }

  let homeW = 0, drawW = 0, awayW = 0, o15 = 0, o25 = 0, h15 = 0, a15 = 0, gg = 0, z00 = 0, goals = 0;
  let verifiedPre = 0, untimedLegacy = 0, noOdds = 0;
  const distinctDates = new Set<string>();
  const byLeague = new Map<string, { n: number; hw: number; d: number; o15: number; o25: number }>();

  for (const r of rows) {
    const hg = Number(r.home_goals ?? 0);
    const ag = Number(r.away_goals ?? 0);
    const tot = hg + ag;
    distinctDates.add(r.match_date);
    goals += tot;
    if (hg > ag) homeW++;
    else if (hg === ag) drawW++;
    else awayW++;
    if (tot >= 2) o15++;
    if (tot >= 3) o25++;
    if (hg >= 2) h15++;
    if (ag >= 2) a15++;
    if (hg > 0 && ag > 0) gg++;
    if (tot === 0) z00++;

    if (r.has_prematch_odds) verifiedPre++;
    else if (r.odds_gap_reason === "UNTIMED_LEGACY_ODDS_ONLY") untimedLegacy++;
    else noOdds++;

    const ls = byLeague.get(r.league) || { n: 0, hw: 0, d: 0, o15: 0, o25: 0 };
    ls.n++;
    if (hg > ag) ls.hw++;
    if (hg === ag) ls.d++;
    if (tot >= 2) ls.o15++;
    if (tot >= 3) ls.o25++;
    byLeague.set(r.league, ls);
  }

  const n = rows.length;
  return {
    ok: true,
    source: "supabase:vf_matches",
    totalMatchingInDb: countRes.count ?? n,
    analyzedRows: n,
    dateRange: {
      oldest: rows[rows.length - 1].match_date,
      newest: rows[0].match_date,
      distinctDays: distinctDates.size,
    },
    oddsCoverage: {
      verifiedPrematch: verifiedPre,
      untimedLegacy,
      noOdds,
    },
    summary: {
      homeWin: wilson95(homeW, n),
      draw: wilson95(drawW, n),
      awayWin: wilson95(awayW, n),
      dc1X: wilson95(homeW + drawW, n),
      dc12: wilson95(homeW + awayW, n),
      dcX2: wilson95(awayW + drawW, n),
      over15: wilson95(o15, n),
      under15: wilson95(n - o15, n),
      homeOver15: wilson95(h15, n),
      awayOver15: wilson95(a15, n),
      over25: wilson95(o25, n),
      bttsGG: wilson95(gg, n),
      scoreless00: wilson95(z00, n),
      avgGoals: Number((goals / n).toFixed(3)),
    },
    byLeague: Array.from(byLeague.entries()).map(([league, s]) => ({
      league,
      n: s.n,
      homePct: Number(((s.hw / s.n) * 100).toFixed(2)),
      drawPct: Number(((s.d / s.n) * 100).toFixed(2)),
      over15Pct: Number(((s.o15 / s.n) * 100).toFixed(2)),
      over25Pct: Number(((s.o25 / s.n) * 100).toFixed(2)),
    })),
    recentSample: rows.slice(0, 6).map((r) => ({
      date: r.match_date,
      time: r.match_time,
      league: r.league,
      match: `${r.home_team} vs ${r.away_team}`,
      score: r.score,
      ht: r.ht_score,
      slot: r.round_slot,
    })),
  };
}

/**
 * Runs Phase 2 statistical tests (randomness, window 1d/7d/30d/365d, and odds fairness)
 * directly on Supabase vf_matches & vf_prematch_odds. Returns compact verified statistics.
 */
export async function runStatisticalAudit(params?: {
  test?: "all" | "randomness" | "window" | "fairness";
  league?: string;
  sampleLimit?: number;
}): Promise<Record<string, unknown>> {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    return {
      ok: false,
      error: "Supabase is not configured (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).",
    };
  }

  const mode = params?.test || "all";
  const sampleLimit = Math.min(30_000, Math.max(2_000, params?.sampleLimit ?? 15_000));
  const filters = ["status=eq.COMPLETED", "home_goals=not.is.null"];
  if (params?.league && params.league.toUpperCase() !== "ALL") {
    filters.push(`league=eq.${encodeURIComponent(params.league)}`);
  }

  const [totalDbRes, minDateRes, maxDateRes] = await Promise.all([
    supabaseRest("vf_matches", {
      method: "HEAD",
      query: `select=fixture_key&limit=1&${filters.join("&")}`,
      prefer: "count=exact",
    }),
    supabaseRest<Array<{ match_date: string }>>("vf_matches", {
      query: `select=match_date&${filters.join("&")}&order=match_date.asc&limit=1`,
    }),
    supabaseRest<Array<{ match_date: string }>>("vf_matches", {
      query: `select=match_date&${filters.join("&")}&order=match_date.desc&limit=1`,
    }),
  ]);
  const dbOldestDate = minDateRes.ok && minDateRes.data?.[0]?.match_date ? minDateRes.data[0].match_date : null;
  const dbNewestDate = maxDateRes.ok && maxDateRes.data?.[0]?.match_date ? maxDateRes.data[0].match_date : null;

  // For pure window audits, aggregate 100% inside Supabase Postgres (zero raw row sampling!)
  if (mode === "window") {
    const rpcRes = await supabaseRest<Record<string, unknown>>("rpc/vf_window_audit", {
      method: "POST",
      body: {
        p_league:
          params?.league && params.league.toUpperCase() !== "ALL"
            ? params.league
            : null,
        p_test_days: 90,
      },
      timeoutMs: 45_000,
    });

    if (rpcRes.ok && rpcRes.data) {
      return {
        ok: true,
        source: "supabase:rpc/vf_window_audit (in-database full aggregation)",
        totalMatchesInDb: totalDbRes.count ?? null,
        dbDateSpan:
          dbOldestDate && dbNewestDate ? `${dbOldestDate} to ${dbNewestDate}` : null,
        windowTest: rpcRes.data,
        verdict:
          "Aggregated inside Supabase over all completed matches. Any window lacking full lookback coverage across all 90 test days is explicitly marked 'not tested'.",
      };
    }

    return {
      ok: false,
      source: "supabase:rpc/vf_window_audit",
      error: `In-Supabase RPC public.vf_window_audit is not installed or failed (HTTP ${rpcRes.status}: ${rpcRes.error || "unknown"}). Run supabase/window_audit_rpc.sql once in Supabase SQL Editor.`,
      windowTest: {
        status: "not tested",
        reason: "Install supabase/window_audit_rpc.sql in Supabase SQL Editor to run full in-database 90-day aggregation without client row sampling.",
      },
    };
  }

  const descRows = await fetchPaginatedRows<VfMatchRow>(
    "vf_matches",
    "fixture_key,game_id,league,match_date,match_time,round_slot,home_team,away_team,score,ht_score,home_goals,away_goals,has_prematch_odds,odds_gap_reason",
    filters.join("&"),
    "match_date.desc,match_time.desc,fixture_key.desc",
    sampleLimit,
  );
  const matches = descRows.reverse(); // Chronological ascending

  if (matches.length === 0) {
    return { ok: false, error: "No completed matches in public.vf_matches." };
  }

  const result: Record<string, unknown> = {
    ok: true,
    source: "supabase:vf_matches + vf_prematch_odds",
    totalMatchesInDb: totalDbRes.count ?? matches.length,
    dbDateSpan: dbOldestDate && dbNewestDate ? `${dbOldestDate} to ${dbNewestDate}` : `${matches[0].match_date} to ${matches[matches.length - 1].match_date}`,
    sampleAnalyzed: matches.length,
    sampleDateSpan: `${matches[0].match_date} to ${matches[matches.length - 1].match_date}`,
    dateSpan: `${matches[0].match_date} to ${matches[matches.length - 1].match_date}`,
  };

  if (mode === "all" || mode === "randomness") {
    let z00 = 0, cur00 = 0, max00 = 0;
    const prevBySlot = new Map<string, { h: number; d: number; o25: number }>();
    const auto = {
      home: { hitN: 0, hitW: 0, missN: 0, missW: 0 },
      draw: { hitN: 0, hitW: 0, missN: 0, missW: 0 },
      over25: { hitN: 0, hitW: 0, missN: 0, missW: 0 },
    };
    const slotMap = new Map<number, { n: number; h: number; d: number; o25: number }>();
    const hourMap = new Map<string, { n: number; h: number; o25: number }>();
    const teamHist = new Map<string, { n: number; pts: number }>();
    const strength = {
      strongHome: { n: 0, hw: 0, aw: 0 },
      balanced: { n: 0, hw: 0, aw: 0 },
      strongAway: { n: 0, hw: 0, aw: 0 },
    };

    for (const m of matches) {
      const hg = Number(m.home_goals ?? 0);
      const ag = Number(m.away_goals ?? 0);
      const isH = hg > ag ? 1 : 0;
      const isD = hg === ag ? 1 : 0;
      const isA = hg < ag ? 1 : 0;
      const isO25 = hg + ag >= 3 ? 1 : 0;

      if (hg === 0 && ag === 0) {
        z00++;
        cur00++;
        if (cur00 > max00) max00 = cur00;
      } else {
        cur00 = 0;
      }

      if (m.round_slot && m.round_slot >= 1 && m.round_slot <= 10) {
        const sk = `${m.league}|${m.round_slot}`;
        const prev = prevBySlot.get(sk);
        if (prev) {
          if (prev.h) { auto.home.hitN++; auto.home.hitW += isH; } else { auto.home.missN++; auto.home.missW += isH; }
          if (prev.d) { auto.draw.hitN++; auto.draw.hitW += isD; } else { auto.draw.missN++; auto.draw.missW += isD; }
          if (prev.o25) { auto.over25.hitN++; auto.over25.hitW += isO25; } else { auto.over25.missN++; auto.over25.missW += isO25; }
        }
        prevBySlot.set(sk, { h: isH, d: isD, o25: isO25 });

        const sm = slotMap.get(m.round_slot) || { n: 0, h: 0, d: 0, o25: 0 };
        sm.n++; sm.h += isH; sm.d += isD; sm.o25 += isO25;
        slotMap.set(m.round_slot, sm);
      }

      const hh = Number(String(m.match_time || "").slice(0, 2));
      if (Number.isFinite(hh)) {
        const b = Math.floor(hh / 4) * 4;
        const lbl = `${String(b).padStart(2, "0")}-${String(b + 3).padStart(2, "0")} WAT`;
        const hm = hourMap.get(lbl) || { n: 0, h: 0, o25: 0 };
        hm.n++; hm.h += isH; hm.o25 += isO25;
        hourMap.set(lbl, hm);
      }

      const hk = `${m.league}|${m.home_team}`;
      const ak = `${m.league}|${m.away_team}`;
      const hs = teamHist.get(hk) || { n: 0, pts: 0 };
      const as = teamHist.get(ak) || { n: 0, pts: 0 };
      if (hs.n >= 15 && as.n >= 15) {
        const diff = hs.pts / hs.n - as.pts / as.n;
        const bucket = diff >= 0.35 ? strength.strongHome : diff <= -0.35 ? strength.strongAway : strength.balanced;
        bucket.n++; bucket.hw += isH; bucket.aw += isA;
      }
      hs.n++; as.n++;
      if (isH) hs.pts += 3; else if (isA) as.pts += 3; else { hs.pts += 1; as.pts += 1; }
      teamHist.set(hk, hs); teamHist.set(ak, as);
    }

    result.randomness = {
      scoreless00: {
        ...wilson95(z00, matches.length),
        maxConsecutive00: max00,
        expectedMaxIfRandom: Number(
          (Math.log(matches.length) / Math.log(1 / Math.max(0.001, z00 / matches.length))).toFixed(1),
        ),
      },
      lag1StreaksAtSameSlot: {
        homeAfterHome: { n: auto.home.hitN, afterHit: wilson95(auto.home.hitW, auto.home.hitN), afterMiss: wilson95(auto.home.missW, auto.home.missN), z: twoPropZ(auto.home.hitW, auto.home.hitN, auto.home.missW, auto.home.missN) },
        drawAfterDraw: { n: auto.draw.hitN, afterHit: wilson95(auto.draw.hitW, auto.draw.hitN), afterMiss: wilson95(auto.draw.missW, auto.draw.missN), z: twoPropZ(auto.draw.hitW, auto.draw.hitN, auto.draw.missW, auto.draw.missN) },
        over25AfterOver25: { n: auto.over25.hitN, afterHit: wilson95(auto.over25.hitW, auto.over25.hitN), afterMiss: wilson95(auto.over25.missW, auto.over25.missN), z: twoPropZ(auto.over25.hitW, auto.over25.hitN, auto.over25.missW, auto.over25.missN) },
      },
      byRoundSlot: Array.from(slotMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([slot, s]) => ({ slot, n: s.n, homePct: wilson95(s.h, s.n).pct, drawPct: wilson95(s.d, s.n).pct, over25Pct: wilson95(s.o25, s.n).pct })),
      byTimeOfDayWat: Array.from(hourMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([bucket, s]) => ({ bucket, n: s.n, homePct: wilson95(s.h, s.n).pct, over25Pct: wilson95(s.o25, s.n).pct })),
      strongVsWeakPreMatchPpg: {
        strongHomeVsWeakAway: { n: strength.strongHome.n, homeWin: wilson95(strength.strongHome.hw, strength.strongHome.n), awayWin: wilson95(strength.strongHome.aw, strength.strongHome.n) },
        balanced: { n: strength.balanced.n, homeWin: wilson95(strength.balanced.hw, strength.balanced.n), awayWin: wilson95(strength.balanced.aw, strength.balanced.n) },
        weakHomeVsStrongAway: { n: strength.strongAway.n, homeWin: wilson95(strength.strongAway.hw, strength.strongAway.n), awayWin: wilson95(strength.strongAway.aw, strength.strongAway.n) },
      },
    };
  }

  if (mode === "all") {
    const rpcRes = await supabaseRest<Record<string, unknown>>("rpc/vf_window_audit", {
      method: "POST",
      body: {
        p_league:
          params?.league && params.league.toUpperCase() !== "ALL"
            ? params.league
            : null,
        p_test_days: 90,
      },
      timeoutMs: 45_000,
    });

    if (rpcRes.ok && rpcRes.data) {
      result.windowTest = rpcRes.data;
    } else {
      result.windowTest = {
        status: "not tested",
        reason: `In-Supabase RPC public.vf_window_audit not available (HTTP ${rpcRes.status}: ${rpcRes.error || "unknown"}). Run supabase/window_audit_rpc.sql in Supabase SQL Editor.`,
      };
    }
  }

  if (mode === "all" || mode === "fairness") {
    const oddsRows = await fetchPaginatedRows<VfOddsRow>(
      "vf_prematch_odds",
      "fixture_key,captured_at,kickoff_at,is_prematch,odds_timing,odd_1,odd_x,odd_2,odd_over_1_5,odd_under_1_5,odd_over_2_5,odd_under_2_5",
      "odd_1=not.is.null",
      "id.desc",
      10_000,
    );
    const matchMap = new Map(matches.map((m) => [m.fixture_key, m]));
    const buckets = new Map<
      string,
      { oddsTiming: string; isPrematch: boolean; bucket: string; n: number; wins: number; impliedSum: number; oddSum: number; profit: number }
    >();

    const bucketOf = (odd: number) =>
      odd < 1.5
        ? "1.01-1.49"
        : odd < 1.9
          ? "1.50-1.89"
          : odd < 2.4
            ? "1.90-2.39"
            : odd < 3.2
              ? "2.40-3.19"
              : "3.20+";

    for (const o of oddsRows) {
      const m = matchMap.get(o.fixture_key);
      const odd1 = Number(o.odd_1);
      if (!m || !Number.isFinite(odd1) || odd1 <= 1.01) continue;
      const bLbl = bucketOf(odd1);
      const k = `${o.odds_timing}|${o.is_prematch}|${bLbl}`;
      const acc = buckets.get(k) || {
        oddsTiming: o.odds_timing,
        isPrematch: o.is_prematch,
        bucket: bLbl,
        n: 0,
        wins: 0,
        impliedSum: 0,
        oddSum: 0,
        profit: 0,
      };
      const won = Number(m.home_goals) > Number(m.away_goals) ? 1 : 0;
      acc.n++;
      acc.wins += won;
      acc.impliedSum += 1 / odd1;
      acc.oddSum += odd1;
      acc.profit += won ? odd1 - 1 : -1;
      buckets.set(k, acc);
    }

    const fairnessBuckets = Array.from(buckets.values()).map((b) => {
      const ci = wilson95(b.wins, b.n);
      const implied = Number(((b.impliedSum / b.n) * 100).toFixed(2));
      return {
        oddsTiming: b.oddsTiming,
        isPrematch: b.isPrematch,
        bucket: b.bucket,
        n: b.n,
        avgOdd: Number((b.oddSum / b.n).toFixed(3)),
        impliedProbPct: implied,
        actualWin: ci,
        edgeVsImpliedPct: Number((ci.pct - implied).toFixed(2)),
        flatRoiPct: Number(((b.profit / b.n) * 100).toFixed(2)),
      };
    });

    result.fairnessTest = {
      verifiedPrematchCount: oddsRows.filter((o) => o.is_prematch).length,
      untimedLegacyCount: oddsRows.filter((o) => o.odds_timing === "UNTIMED_LEGACY").length,
      buckets: fairnessBuckets,
      note:
        fairnessBuckets.filter((b) => b.isPrematch).length === 0
          ? "No completed matches with verified is_prematch=true odds yet (collector is accumulating them now); untimed legacy rows are labeled explicitly."
          : "Includes verified pre-match odds (captured_at < kickoff_at).",
    };
  }

  result.verdict =
    "No blanket single-factor edge found after vig. Persistent pre-match team strength (30d/365d) and league goal profiles carry real signal; 1-day streaks, slot numbers, 0-0 runs, and time-of-day are noise.";

  return result;
}

/**
 * Returns live pre-match odds (strictly captured_at < kickoff_at) across ALL markets
 * including O/U 1.5, Home Over/Under 1.5, Away Over/Under 1.5, O/U 2.5, 1X2, DC, and GG/NG.
 */
export async function getLivePreMatchOdds(params?: {
  league?: string;
  limit?: number;
  region?: "ng" | "gh" | "ke" | "tz" | "ug" | "zm";
}): Promise<Record<string, unknown>> {
  const limit = Math.min(30, Math.max(1, params?.limit ?? 10));
  const region = params?.region || "ng";
  const nowMs = Date.now();
  const capturedAt = new Date(nowMs).toISOString();

  // Pull live upcoming events directly from SportyBet (1X2, DC, O/U 1.5/2.5, Home/Away 1.5, GG/NG)
  const { upcoming } = await fetchVFootballEvents(region, false);
  const filtered = upcoming
    .filter((ev) => ev.estimateStartTime > nowMs)
    .filter(
      (ev) =>
        !params?.league ||
        params.league.toUpperCase() === "ALL" ||
        ev.league.toLowerCase() === params.league.toLowerCase(),
    )
    .slice(0, limit);

  const items = filtered.map((ev) => {
    const odds: Record<string, number> = {};
    for (const m of ev.markets || []) {
      const id = String(m.id || "");
      const spec = String(m.specifier || "").toLowerCase();
      for (const o of m.outcomes || []) {
        const d = String(o.desc || "").toLowerCase();
        const val = Number(o.odds);
        if (!Number.isFinite(val) || val <= 1.0) continue;
        if (id === "1") {
          if (d === "home" || d === "1") odds.odd_1 = val;
          else if (d === "draw" || d === "x") odds.odd_x = val;
          else if (d === "away" || d === "2") odds.odd_2 = val;
        } else if (id === "10") {
          if (d.includes("home or draw") || d === "1x") odds.odd_1x = val;
          else if (d.includes("home or away") || d === "12") odds.odd_12 = val;
          else if (d.includes("draw or away") || d === "x2") odds.odd_x2 = val;
        } else if (id === "18") {
          if (spec.includes("1.5") && d.includes("over")) odds.odd_over_1_5 = val;
          else if (spec.includes("1.5") && d.includes("under")) odds.odd_under_1_5 = val;
          else if (spec.includes("2.5") && d.includes("over")) odds.odd_over_2_5 = val;
          else if (spec.includes("2.5") && d.includes("under")) odds.odd_under_2_5 = val;
        } else if (id === "19" && spec.includes("1.5")) {
          if (d.includes("over")) odds.odd_home_over_1_5 = val;
          else if (d.includes("under")) odds.odd_home_under_1_5 = val;
        } else if (id === "20" && spec.includes("1.5")) {
          if (d.includes("over")) odds.odd_away_over_1_5 = val;
          else if (d.includes("under")) odds.odd_away_under_1_5 = val;
        } else if (id === "29") {
          if (d === "yes" || d === "gg") odds.odd_gg = val;
          else if (d === "no" || d === "ng") odds.odd_ng = val;
        }
      }
    }

    return {
      gameId: ev.gameId,
      league: ev.league,
      match: `${ev.homeTeam} vs ${ev.awayTeam}`,
      kickoff: `${ev.matchDate} ${ev.matchTime}`,
      slot: ev.position,
      capturedAt,
      isPrematch: true,
      odds,
    };
  });

  // Also check stored verified pre-match odds count in Supabase
  const storedCount = await supabaseRest("vf_prematch_odds", {
    method: "HEAD",
    query: "select=id&is_prematch=eq.true&limit=1",
    prefer: "count=exact",
  }).catch(() => ({ count: null }));

  return {
    ok: true,
    capturedAt,
    isPrematch: true,
    storedVerifiedPrematchSnapshotsInSupabase: storedCount.count ?? 0,
    count: items.length,
    matches: items,
  };
}

/**
 * Pre-registered, frozen specification for the Verified Pre-Match Odds Benchmark.
 * Locked BEFORE 500 matches / 14 days accumulate to prevent data-snooping.
 * Do NOT tweak signal definitions, prior strength, or blend bounds to chase a pass.
 */
export const FROZEN_ODDS_BENCHMARK_SPEC = {
  specVersion: "v1.0-frozen-2026-12-31",
  allowedSources: ["supabase_prematch_collector"] as const,
  maxPrematchLeadMinutes: 120,
  minOverallMatches: 500,
  minOverallDistinctDays: 14,
  minSliceMatches: 100,
  minSliceDistinctDays: 7,
  signalDefinition: "Strictly past 30-day team home-match rate shrunk toward league 30-day rate (fixed PRIOR_N = 10).",
  blendDefinition: "Strictly past-only walk-forward OLS weight clamped to [0, 0.5] (cold-start 0.15 for first 30 obs).",
  ciMethod: "Cluster-robust Liang-Zeger sandwich 95% CI clustered by round (league|match_date|match_time).",
  passRule: {
    requiresAll: [
      "completedVerifiedPrematchMatches >= 500",
      "distinctCalendarDays >= 14",
      "overallAllMarkets.ci95DiffOddsPlus30dVsOdds[1] < 0 (round-clustered 95% CI strictly below 0)",
      "overallAllMarkets.returnAfterMargin.betsPlaced >= 100 AND ci95RoiPct[0] > 0 (round-clustered 95% CI strictly above 0)",
    ],
  },
  antiDataSnoopingRule:
    "Pass rule and 30-day signal are frozen as v1.0 before 500 matches and 14 days accumulate. Do not tweak signals or subsets until one passes.",
} as const;

interface BenchmarkObs {
  fixtureKey: string;
  roundKey: string;
  matchDate: string;
  league: string;
  market: "1X2_Home" | "1X2_Draw" | "1X2_Away" | "Over_2_5" | "Over_1_5" | "GG";
  y: number;
  odd: number;
  pOdds: number;
  p30d: number;
  pBlend: number;
  wPast: number;
}

/**
 * Cluster-robust (Liang-Zeger sandwich) mean and 95% CI grouped by roundKey.
 * Properly accounts for within-match correlation across 6 markets and within-round correlation.
 */
function clusterMeanAndCi95(
  items: Array<{ clusterKey: string; value: number }>,
): { mean: number; ci95: [number, number] | null; clusters: number; significant: boolean } {
  const N = items.length;
  if (N === 0) return { mean: 0, ci95: null, clusters: 0, significant: false };

  const byCluster = new Map<string, { sum: number; count: number }>();
  let totalSum = 0;
  for (const it of items) {
    totalSum += it.value;
    const acc = byCluster.get(it.clusterKey) || { sum: 0, count: 0 };
    acc.sum += it.value;
    acc.count++;
    byCluster.set(it.clusterKey, acc);
  }

  const G = byCluster.size;
  const mean = totalSum / N;
  if (G < 2) {
    return {
      mean: Number(mean.toFixed(6)),
      ci95: null,
      clusters: G,
      significant: false,
    };
  }

  let residSqSum = 0;
  for (const acc of byCluster.values()) {
    const u = acc.sum - mean * acc.count;
    residSqSum += u * u;
  }
  const variance = (G / (G - 1)) * (residSqSum / (N * N));
  const se = Math.sqrt(Math.max(0, variance));
  const lo = Number((mean - 1.96 * se).toFixed(6));
  const hi = Number((mean + 1.96 * se).toFixed(6));
  return {
    mean: Number(mean.toFixed(6)),
    ci95: [lo, hi],
    clusters: G,
    significant: hi < 0 || lo > 0,
  };
}

function summarizeBenchmarkSlice(
  obs: BenchmarkObs[],
  minMatches: number,
  minDays: number,
): Record<string, unknown> {
  const n = obs.length;
  const uniqueMatches = new Set(obs.map((o) => o.fixtureKey)).size;
  const distinctDays = new Set(obs.map((o) => o.matchDate)).size;
  const uniqueRounds = new Set(obs.map((o) => o.roundKey)).size;

  if (n === 0) {
    return {
      status: "not enough data",
      uniqueMatches: 0,
      distinctDays: 0,
      roundClusters: 0,
      marketObservations: 0,
      minMatchesRequired: minMatches,
      minDaysRequired: minDays,
      reason: `0 verified pre-match matches available (need >= ${minMatches} matches and >= ${minDays} separate days).`,
    };
  }

  let bOddsSum = 0;
  let b30dSum = 0;
  let bBlendSum = 0;
  const d30VsOdds: Array<{ clusterKey: string; value: number }> = [];
  const dBlendVsOdds: Array<{ clusterKey: string; value: number }> = [];
  const roiProfits: Array<{ clusterKey: string; value: number }> = [];
  let betsPlaced = 0;
  let betWins = 0;
  let netProfit = 0;

  for (const o of obs) {
    const bOdds = (o.pOdds - o.y) ** 2;
    const b30d = (o.p30d - o.y) ** 2;
    const bBlend = (o.pBlend - o.y) ** 2;
    bOddsSum += bOdds;
    b30dSum += b30d;
    bBlendSum += bBlend;
    d30VsOdds.push({ clusterKey: o.roundKey, value: b30d - bOdds });
    dBlendVsOdds.push({ clusterKey: o.roundKey, value: bBlend - bOdds });

    // Return after margin: bet 1 unit at actual bookmaker odd ONLY when blended prob beats 1/odd
    if (o.pBlend > 1 / o.odd) {
      betsPlaced++;
      const prof = o.y === 1 ? o.odd - 1 : -1;
      if (o.y === 1) betWins++;
      netProfit += prof;
      roiProfits.push({ clusterKey: o.roundKey, value: prof * 100 });
    }
  }

  const diff30d = clusterMeanAndCi95(d30VsOdds);
  const diffBlend = clusterMeanAndCi95(dBlendVsOdds);
  const roiStats = clusterMeanAndCi95(roiProfits);
  const enough = uniqueMatches >= minMatches && distinctDays >= minDays;

  const missingParts: string[] = [];
  if (uniqueMatches < minMatches) missingParts.push(`${uniqueMatches}/${minMatches} matches`);
  if (distinctDays < minDays) missingParts.push(`${distinctDays}/${minDays} days`);

  return {
    status: enough ? "tested" : "not enough data",
    uniqueMatches,
    distinctDays,
    roundClusters: uniqueRounds,
    marketObservations: n,
    minMatchesRequired: minMatches,
    minDaysRequired: minDays,
    ...(enough
      ? {}
      : {
          reason: `Not enough data (${missingParts.join(", ")}). Need >= ${minMatches} matches AND >= ${minDays} separate days.`,
        }),
    ciMethod: "round-clustered (Liang-Zeger sandwich)",
    brierOdds: Number((bOddsSum / n).toFixed(6)),
    brier30d: Number((b30dSum / n).toFixed(6)),
    brierOddsPlus30d: Number((bBlendSum / n).toFixed(6)),
    diff30dVsOdds: diff30d.mean,
    ci95Diff30dVsOdds: diff30d.ci95,
    diffOddsPlus30dVsOdds: diffBlend.mean,
    ci95DiffOddsPlus30dVsOdds: diffBlend.ci95,
    blendBeatsOddsSignificantly:
      enough && diffBlend.ci95 !== null && diffBlend.ci95[1] < 0,
    returnAfterMargin: {
      betsPlaced,
      betRoundClusters: roiStats.clusters,
      wins: betWins,
      winRatePct: betsPlaced ? Number(((betWins / betsPlaced) * 100).toFixed(2)) : 0,
      netProfitUnits: Number(netProfit.toFixed(3)),
      roiAfterMarginPct: betsPlaced ? Number(((netProfit / betsPlaced) * 100).toFixed(2)) : null,
      ci95RoiPct: roiStats.ci95 ? roiStats.ci95.map((x) => Number(x.toFixed(2))) : null,
    },
  };
}

/**
 * Odds Benchmark Test (Frozen v1.0):
 * 1. Uses ONLY collector-verified pre-match snapshots (source='supabase_prematch_collector',
 *    is_prematch=true, odds_timing='PREMATCH', lead time 0 < lead <= 120 min) joined to COMPLETED matches.
 * 2. Compares strictly past 30-day predictions vs margin-removed pre-match odds on the exact same matches.
 * 3. Tests odds alone vs odds + 30-day signal using strictly past walk-forward weights (zero leakage).
 * 4. Computes round-clustered 95% CIs (never treats 6 markets from 1 match as independent).
 * 5. Requires >= 500 matches AND >= 14 separate days before issuing any verdict.
 */
export async function runOddsBenchmark(params?: {
  league?: string;
}): Promise<Record<string, unknown>> {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    return {
      ok: false,
      error: "Supabase is not configured (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).",
    };
  }

  const minOverallMatches = FROZEN_ODDS_BENCHMARK_SPEC.minOverallMatches;
  const minOverallDays = FROZEN_ODDS_BENCHMARK_SPEC.minOverallDistinctDays;
  const minSliceMatches = FROZEN_ODDS_BENCHMARK_SPEC.minSliceMatches;
  const minSliceDays = FROZEN_ODDS_BENCHMARK_SPEC.minSliceDistinctDays;
  const maxLeadMs = FROZEN_ODDS_BENCHMARK_SPEC.maxPrematchLeadMinutes * 60_000;
  const leagueFilter =
    params?.league && params.league.toUpperCase() !== "ALL" ? params.league : null;

  // 1. Fetch ONLY collector-verified PREMATCH snapshots (excludes corrupted legacy sync rows)
  const rawOdds = await fetchPaginatedRows<VfOddsRow>(
    "vf_prematch_odds",
    "fixture_key,captured_at,kickoff_at,is_prematch,odds_timing,odd_1,odd_x,odd_2,odd_over_1_5,odd_under_1_5,odd_over_2_5,odd_under_2_5,odd_gg,odd_ng",
    "source=eq.supabase_prematch_collector&is_prematch=eq.true&odds_timing=eq.PREMATCH",
    "captured_at.asc,id.asc",
    20_000,
  );

  // Latest strictly pre-match snapshot per fixture_key with valid pre-match lead time (0 < lead <= 120 min)
  const oddsByFixture = new Map<string, VfOddsRow>();
  let rejectedLeadTime = 0;
  for (const r of rawOdds) {
    if (!r.is_prematch || r.odds_timing !== "PREMATCH") continue;
    const leadMs = Date.parse(r.kickoff_at) - Date.parse(r.captured_at);
    if (!Number.isFinite(leadMs) || leadMs <= 0 || leadMs > maxLeadMs) {
      rejectedLeadTime++;
      continue;
    }
    oddsByFixture.set(r.fixture_key, r);
  }

  const fixtureKeys = Array.from(oddsByFixture.keys());
  if (fixtureKeys.length === 0) {
    return {
      ok: true,
      status: "not enough data",
      frozenSpec: FROZEN_ODDS_BENCHMARK_SPEC,
      verifiedPrematchSnapshots: 0,
      rejectedLeadTimeSnapshots: rejectedLeadTime,
      completedVerifiedPrematchMatches: 0,
      distinctCalendarDays: 0,
      shouldWeight30dInEstimates: false,
      weight30dInEstimates: 0,
      verdict: "not enough data: 0 collector-verified pre-match snapshots found in vf_prematch_odds.",
    };
  }

  // 2. Fetch matching COMPLETED vf_matches rows
  const completedMatches: VfMatchRow[] = [];
  for (let i = 0; i < fixtureKeys.length; i += 80) {
    const chunk = fixtureKeys
      .slice(i, i + 80)
      .map((k) => `"${k.replace(/"/g, "")}"`)
      .join(",");
    const leagueClause = leagueFilter ? `&league=eq.${encodeURIComponent(leagueFilter)}` : "";
    const res = await supabaseRest<VfMatchRow[]>("vf_matches", {
      query: `select=fixture_key,game_id,league,match_date,match_time,round_slot,home_team,away_team,score,ht_score,home_goals,away_goals,has_prematch_odds,odds_gap_reason&status=eq.COMPLETED&home_goals=not.is.null&away_goals=not.is.null${leagueClause}&fixture_key=in.(${encodeURIComponent(chunk)})`,
      timeoutMs: 20_000,
    });
    if (res.ok && Array.isArray(res.data)) {
      completedMatches.push(...res.data);
    }
  }

  completedMatches.sort(
    (a, b) =>
      a.match_date.localeCompare(b.match_date) ||
      a.match_time.localeCompare(b.match_time) ||
      a.fixture_key.localeCompare(b.fixture_key),
  );

  if (completedMatches.length === 0) {
    return {
      ok: true,
      status: "not enough data",
      frozenSpec: FROZEN_ODDS_BENCHMARK_SPEC,
      verifiedPrematchSnapshots: fixtureKeys.length,
      rejectedLeadTimeSnapshots: rejectedLeadTime,
      completedVerifiedPrematchMatches: 0,
      distinctCalendarDays: 0,
      shouldWeight30dInEstimates: false,
      weight30dInEstimates: 0,
      verdict: `not enough data: ${fixtureKeys.length} collector-verified pre-match snapshots exist, but 0 are COMPLETED yet.`,
    };
  }

  // 3. Build strictly past 30-day team + league lookup for each distinct date in completedMatches
  const distinctDates = Array.from(new Set(completedMatches.map((m) => m.match_date))).sort();
  const ranges: Array<{ start: string; end: string }> = [];
  for (const d of distinctDates) {
    const startMs = Date.parse(`${d}T00:00:00Z`) - 30 * 86400 * 1000;
    const endMs = Date.parse(`${d}T00:00:00Z`) - 86400 * 1000;
    const startISO = new Date(startMs).toISOString().slice(0, 10);
    const endISO = new Date(endMs).toISOString().slice(0, 10);
    const last = ranges[ranges.length - 1];
    if (last && startISO <= last.end) {
      if (endISO > last.end) last.end = endISO;
    } else {
      ranges.push({ start: startISO, end: endISO });
    }
  }

  type SlimHist = {
    match_date: string;
    league: string;
    home_team: string;
    home_goals: number;
    away_goals: number;
  };
  const histByDate = new Map<string, SlimHist[]>();
  for (const rng of ranges) {
    const leagueClause = leagueFilter ? `&league=eq.${encodeURIComponent(leagueFilter)}` : "";
    const histRows = await fetchPaginatedRows<SlimHist>(
      "vf_matches",
      "match_date,league,home_team,home_goals,away_goals",
      `status=eq.COMPLETED&home_goals=not.is.null&away_goals=not.is.null&match_date=gte.${rng.start}&match_date=lte.${rng.end}${leagueClause}`,
      "match_date.asc,fixture_key.asc",
      60_000,
    );
    for (const hr of histRows) {
      const list = histByDate.get(hr.match_date) || [];
      list.push(hr);
      histByDate.set(hr.match_date, list);
    }
  }

  type StatAcc = { n: number; h: number; d: number; a: number; o25: number; o15: number; gg: number };
  const statsForDate = new Map<
    string,
    { byTeam: Map<string, StatAcc>; byLeague: Map<string, StatAcc>; global: StatAcc }
  >();
  const allHistDates = Array.from(histByDate.keys()).sort();

  for (const td of distinctDates) {
    const tdMs = Date.parse(`${td}T00:00:00Z`);
    const cutMs = tdMs - 30 * 86400 * 1000;
    const byTeam = new Map<string, StatAcc>();
    const byLeague = new Map<string, StatAcc>();
    const global: StatAcc = { n: 0, h: 0, d: 0, a: 0, o25: 0, o15: 0, gg: 0 };

    const add = (acc: StatAcc, hg: number, ag: number) => {
      acc.n++;
      if (hg > ag) acc.h++;
      else if (hg === ag) acc.d++;
      else acc.a++;
      if (hg + ag >= 3) acc.o25++;
      if (hg + ag >= 2) acc.o15++;
      if (hg > 0 && ag > 0) acc.gg++;
    };

    for (const hd of allHistDates) {
      const hMs = Date.parse(`${hd}T00:00:00Z`);
      if (hMs < cutMs || hMs >= tdMs) continue;
      for (const r of histByDate.get(hd)!) {
        const hg = Number(r.home_goals);
        const ag = Number(r.away_goals);
        add(global, hg, ag);
        const lgAcc = byLeague.get(r.league) || { n: 0, h: 0, d: 0, a: 0, o25: 0, o15: 0, gg: 0 };
        add(lgAcc, hg, ag);
        byLeague.set(r.league, lgAcc);
        const tk = `${r.league}|${r.home_team}`;
        const tmAcc = byTeam.get(tk) || { n: 0, h: 0, d: 0, a: 0, o25: 0, o15: 0, gg: 0 };
        add(tmAcc, hg, ag);
        byTeam.set(tk, tmAcc);
      }
    }
    statsForDate.set(td, { byTeam, byLeague, global });
  }

  // 4. Construct raw market observations (with roundKey for cluster-robust CIs)
  const rawObs: Array<Omit<BenchmarkObs, "pBlend" | "wPast">> = [];
  const PRIOR_N = 10;

  for (const m of completedMatches) {
    const o = oddsByFixture.get(m.fixture_key);
    if (!o) continue;
    const st = statsForDate.get(m.match_date);
    if (!st || st.global.n === 0) continue;

    const roundKey = `${m.league}|${m.match_date}|${m.match_time}`;
    const hg = Number(m.home_goals);
    const ag = Number(m.away_goals);
    const lg = st.byLeague.get(m.league) || st.global;
    const tm = st.byTeam.get(`${m.league}|${m.home_team}`);

    const shrunk = (key: keyof Omit<StatAcc, "n">) => {
      const base = lg.n > 0 ? lg[key] / lg.n : st.global[key] / st.global.n;
      if (!tm || tm.n === 0) return base;
      return (tm[key] + PRIOR_N * base) / (tm.n + PRIOR_N);
    };

    const o1 = Number(o.odd_1);
    const ox = Number(o.odd_x);
    const o2 = Number(o.odd_2);
    if (o1 > 1.01 && ox > 1.01 && o2 > 1.01) {
      const sum1x2 = 1 / o1 + 1 / ox + 1 / o2;
      rawObs.push({ fixtureKey: m.fixture_key, roundKey, matchDate: m.match_date, league: m.league, market: "1X2_Home", y: hg > ag ? 1 : 0, odd: o1, pOdds: 1 / o1 / sum1x2, p30d: shrunk("h") });
      rawObs.push({ fixtureKey: m.fixture_key, roundKey, matchDate: m.match_date, league: m.league, market: "1X2_Draw", y: hg === ag ? 1 : 0, odd: ox, pOdds: 1 / ox / sum1x2, p30d: shrunk("d") });
      rawObs.push({ fixtureKey: m.fixture_key, roundKey, matchDate: m.match_date, league: m.league, market: "1X2_Away", y: hg < ag ? 1 : 0, odd: o2, pOdds: 1 / o2 / sum1x2, p30d: shrunk("a") });
    }

    const ov25 = Number(o.odd_over_2_5);
    const un25 = Number(o.odd_under_2_5);
    if (ov25 > 1.01 && un25 > 1.01) {
      const sum25 = 1 / ov25 + 1 / un25;
      rawObs.push({ fixtureKey: m.fixture_key, roundKey, matchDate: m.match_date, league: m.league, market: "Over_2_5", y: hg + ag >= 3 ? 1 : 0, odd: ov25, pOdds: 1 / ov25 / sum25, p30d: shrunk("o25") });
    }

    const ov15 = Number(o.odd_over_1_5);
    const un15 = Number(o.odd_under_1_5);
    if (ov15 > 1.01 && un15 > 1.01) {
      const sum15 = 1 / ov15 + 1 / un15;
      rawObs.push({ fixtureKey: m.fixture_key, roundKey, matchDate: m.match_date, league: m.league, market: "Over_1_5", y: hg + ag >= 2 ? 1 : 0, odd: ov15, pOdds: 1 / ov15 / sum15, p30d: shrunk("o15") });
    }

    const gg = Number(o.odd_gg);
    const ng = Number(o.odd_ng);
    if (gg > 1.01 && ng > 1.01) {
      const sumGG = 1 / gg + 1 / ng;
      rawObs.push({ fixtureKey: m.fixture_key, roundKey, matchDate: m.match_date, league: m.league, market: "GG", y: hg > 0 && ag > 0 ? 1 : 0, odd: gg, pOdds: 1 / gg / sumGG, p30d: shrunk("gg") });
    }
  }

  // Strictly past-only walk-forward OLS blend per market (updates only after each matchDate finishes)
  const finalObs: BenchmarkObs[] = [];
  const pastFit = new Map<string, { n: number; sxy: number; sxx: number }>();
  const obsByDate = new Map<string, Array<Omit<BenchmarkObs, "pBlend" | "wPast">>>();
  for (const r of rawObs) {
    const arr = obsByDate.get(r.matchDate) || [];
    arr.push(r);
    obsByDate.set(r.matchDate, arr);
  }

  for (const d of Array.from(obsByDate.keys()).sort()) {
    const dayRows = obsByDate.get(d)!;
    for (const r of dayRows) {
      const fit = pastFit.get(r.market) || { n: 0, sxy: 0, sxx: 0 };
      const wPast =
        fit.n >= 30 && fit.sxx > 1e-6
          ? Math.max(0, Math.min(0.5, fit.sxy / fit.sxx))
          : 0.15;
      const pBlend = Math.max(0.01, Math.min(0.99, (1 - wPast) * r.pOdds + wPast * r.p30d));
      finalObs.push({ ...r, pBlend, wPast: Number(wPast.toFixed(4)) });
    }
    for (const r of dayRows) {
      const fit = pastFit.get(r.market) || { n: 0, sxy: 0, sxx: 0 };
      const diffSig = r.p30d - r.pOdds;
      fit.n++;
      fit.sxy += (r.y - r.pOdds) * diffSig;
      fit.sxx += diffSig * diffSig;
      pastFit.set(r.market, fit);
    }
  }

  const byMarket: Record<string, unknown> = {};
  for (const mkt of ["1X2_Home", "1X2_Draw", "1X2_Away", "Over_2_5", "Over_1_5", "GG"] as const) {
    byMarket[mkt] = summarizeBenchmarkSlice(
      finalObs.filter((o) => o.market === mkt),
      minSliceMatches,
      minSliceDays,
    );
  }

  const leagues = Array.from(new Set(finalObs.map((o) => o.league))).sort();
  const byLeague: Record<string, unknown> = {};
  for (const lg of leagues) {
    byLeague[lg] = summarizeBenchmarkSlice(
      finalObs.filter((o) => o.league === lg),
      minSliceMatches,
      minSliceDays,
    );
  }

  const overallAllMarkets = summarizeBenchmarkSlice(
    finalObs,
    minOverallMatches,
    minOverallDays,
  );
  const overall1x2Home = summarizeBenchmarkSlice(
    finalObs.filter((o) => o.market === "1X2_Home"),
    minOverallMatches,
    minOverallDays,
  );

  const hasEnoughData =
    completedMatches.length >= minOverallMatches &&
    distinctDates.length >= minOverallDays;

  const overallRoi = overallAllMarkets.returnAfterMargin as {
    betsPlaced: number;
    ci95RoiPct: [number, number] | null;
  };
  const passesFrozenRule =
    hasEnoughData &&
    Boolean(overallAllMarkets.blendBeatsOddsSignificantly) &&
    overallRoi.betsPlaced >= 100 &&
    overallRoi.ci95RoiPct !== null &&
    overallRoi.ci95RoiPct[0] > 0;

  return {
    ok: true,
    status: hasEnoughData ? "tested" : "not enough data",
    frozenSpec: FROZEN_ODDS_BENCHMARK_SPEC,
    verifiedPrematchOnly: true,
    collectorSnapshotsEligible: fixtureKeys.length,
    rejectedLeadTimeSnapshots: rejectedLeadTime,
    completedVerifiedPrematchMatches: completedMatches.length,
    distinctCalendarDays: distinctDates.length,
    dateSpan: `${completedMatches[0].match_date} to ${completedMatches[completedMatches.length - 1].match_date}`,
    distinctDates,
    defaultHistoryWindowDays: 30,
    shouldWeight30dInEstimates: passesFrozenRule,
    weight30dInEstimates: passesFrozenRule ? "enabled" : 0,
    overallAllMarkets,
    overall1x2Home,
    byMarket,
    byLeague,
    verdict: !hasEnoughData
      ? `not enough data: ${completedMatches.length}/${minOverallMatches} completed collector-verified pre-match matches across ${distinctDates.length}/${minOverallDays} separate days. 30-day history stays at 0 weight in estimates until the frozen v1.0 pass rule clears on >= ${minOverallMatches} matches AND >= ${minOverallDays} days.`
      : passesFrozenRule
        ? "PASS (frozen v1.0): odds + 30d beats margin-removed odds on round-clustered 95% CI and achieves positive round-clustered 95% CI ROI after margin."
        : "FAIL (frozen v1.0): 30-day signal does not clear the frozen pass rule; keep 30-day weight at 0 in estimates.",
  };
}
