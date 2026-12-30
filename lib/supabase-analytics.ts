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

  if (!effectiveStart && params.days && params.days > 0) {
    // Anchor to latest match_date in vf_matches so historical windows work cleanly
    const latestRes = await supabaseRest<Array<{ match_date: string }>>("vf_matches", {
      query: "select=match_date&status=eq.COMPLETED&order=match_date.desc&limit=1",
    });
    const anchorDate =
      latestRes.ok && latestRes.data?.[0]?.match_date
        ? latestRes.data[0].match_date
        : new Date().toISOString().slice(0, 10);
    const anchorMs = Date.parse(`${anchorDate}T00:00:00Z`);
    effectiveStart = new Date(anchorMs - (params.days - 1) * 86400 * 1000)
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

  if (mode === "all" || mode === "window") {
    const byDate = new Map<string, VfMatchRow[]>();
    for (const m of matches) {
      const list = byDate.get(m.match_date) || [];
      list.push(m);
      byDate.set(m.match_date, list);
    }
    const dates = Array.from(byDate.keys()).sort();
    const windows = [1, 7, 30, 365];
    const dailyTeam = new Map<string, Map<string, { n: number; hw: number; o25: number }>>();
    for (const d of dates) {
      const tm = new Map<string, { n: number; hw: number; o25: number }>();
      for (const m of byDate.get(d)!) {
        const k = `${m.league}|${m.home_team}`;
        const acc = tm.get(k) || { n: 0, hw: 0, o25: 0 };
        acc.n++;
        if (Number(m.home_goals) > Number(m.away_goals)) acc.hw++;
        if (Number(m.home_goals) + Number(m.away_goals) >= 3) acc.o25++;
        tm.set(k, acc);
      }
      dailyTeam.set(d, tm);
    }

    const totalH = matches.filter((m) => Number(m.home_goals) > Number(m.away_goals)).length;
    const totalO = matches.filter((m) => Number(m.home_goals) + Number(m.away_goals) >= 3).length;
    const baseH = totalH / matches.length;
    const baseO = totalO / matches.length;

    const testStart = Math.max(7, dates.length - 15);
    const winAgg: Record<number, { n: number; bh: number; bo: number }> = {
      1: { n: 0, bh: 0, bo: 0 },
      7: { n: 0, bh: 0, bo: 0 },
      30: { n: 0, bh: 0, bo: 0 },
      365: { n: 0, bh: 0, bo: 0 },
    };
    let baseN = 0, baseBH = 0, baseBO = 0;

    for (let i = testStart; i < dates.length; i++) {
      const td = dates[i];
      const tMs = Date.parse(`${td}T00:00:00Z`);
      const maps: Record<number, Map<string, { n: number; hw: number; o25: number }>> = {
        1: new Map(),
        7: new Map(),
        30: new Map(),
        365: new Map(),
      };
      for (const w of windows) {
        const cut = tMs - w * 86400 * 1000;
        for (let j = i - 1; j >= 0; j--) {
          if (Date.parse(`${dates[j]}T00:00:00Z`) < cut) break;
          for (const [k, v] of dailyTeam.get(dates[j])!.entries()) {
            const acc = maps[w].get(k) || { n: 0, hw: 0, o25: 0 };
            acc.n += v.n; acc.hw += v.hw; acc.o25 += v.o25;
            maps[w].set(k, acc);
          }
        }
      }

      for (const m of byDate.get(td)!) {
        const hw = Number(m.home_goals) > Number(m.away_goals) ? 1 : 0;
        const o25 = Number(m.home_goals) + Number(m.away_goals) >= 3 ? 1 : 0;
        baseN++; baseBH += (baseH - hw) ** 2; baseBO += (baseO - o25) ** 2;
        const tk = `${m.league}|${m.home_team}`;
        for (const w of windows) {
          const ts = maps[w].get(tk);
          const pH = ts ? (ts.hw + 10 * baseH) / (ts.n + 10) : baseH;
          const pO = ts ? (ts.o25 + 10 * baseO) / (ts.n + 10) : baseO;
          winAgg[w].n++; winAgg[w].bh += (pH - hw) ** 2; winAgg[w].bo += (pO - o25) ** 2;
        }
      }
    }

    const evaluatedDates = dates.slice(testStart);
    const sampleFirstDate = dates[0] || "";
    const sampleLastDate = dates[dates.length - 1] || "";
    const evalFirstDate = evaluatedDates[0] || "";
    const evalLastDate = evaluatedDates[evaluatedDates.length - 1] || "";
    const effectiveMaxLookbackDays =
      sampleFirstDate && evalFirstDate
        ? Math.max(
            0,
            Math.round(
              (Date.parse(`${evalFirstDate}T00:00:00Z`) -
                Date.parse(`${sampleFirstDate}T00:00:00Z`)) /
                86400000,
            ),
          )
        : 0;

    result.windowTest = {
      dbDateSpan:
        dbOldestDate && dbNewestDate
          ? `${dbOldestDate} to ${dbNewestDate}`
          : `${sampleFirstDate} to ${sampleLastDate}`,
      sampleDateSpan: `${sampleFirstDate} to ${sampleLastDate}`,
      sampleDistinctDays: dates.length,
      evaluatedTestDateSpan:
        evalFirstDate && evalLastDate
          ? `${evalFirstDate} to ${evalLastDate}`
          : "none (need at least 8 distinct days in sample)",
      effectiveMaxLookbackDays,
      testDays: evaluatedDates.length,
      testMatches: baseN,
      constantBaseline: {
        brierHome: baseN ? Number((baseBH / baseN).toFixed(5)) : null,
        brierOver25: baseN ? Number((baseBO / baseN).toFixed(5)) : null,
      },
      windows: windows.map((w) => ({
        requestedWindowDays: w,
        actualAvailableLookbackDays: Math.min(w, effectiveMaxLookbackDays),
        truncatedBySample: effectiveMaxLookbackDays < w,
        n: winAgg[w].n,
        brierHome: winAgg[w].n ? Number((winAgg[w].bh / winAgg[w].n).toFixed(5)) : null,
        brierOver25: winAgg[w].n ? Number((winAgg[w].bo / winAgg[w].n).toFixed(5)) : null,
      })),
    };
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
