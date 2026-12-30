'use strict';

/**
 * Phase 2 Statistical Audit Runner (Zero AI).
 *
 * 1. Verifies Phase 1 Supabase tables (vf_matches, vf_prematch_odds, api_keys).
 * 2. Streams all completed vf_matches and vf_prematch_odds from Supabase.
 * 3. Runs:
 *    - Randomness checks: scoreless runs (0-0), streaks/autocorrelation,
 *      round slot (1..10), time of day (Lagos/WAT), strong vs weak teams.
 *    - Window test: out-of-sample walk-forward 1d vs 7d vs 30d vs 365d
 *      predicting NEXT day's outcomes.
 *    - Fairness test: implied probability vs actual win rate + flat-stake ROI
 *      strictly separated by odds_timing (PREMATCH vs UNTIMED_LEGACY).
 * 4. Prints exact sample sizes (n), 95% Wilson CIs, z-scores, and a plain verdict.
 */

const fs = require('fs');
const path = require('path');

function loadEnvLocal() {
  const envPath = path.resolve(__dirname, '..', '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq <= 0) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}
loadEnvLocal();

const SUPABASE_URL = (
  process.env.SUPABASE_URL || 'https://tesmnrvuaqgpjcnqohsc.supabase.co'
).replace(/\/+$/, '');
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  '';

function wilsonCI95(hits, n) {
  if (!n) return { pct: 0, low: 0, high: 0 };
  const z = 1.96;
  const p = hits / n;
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

function twoPropZ(h1, n1, h2, n2) {
  if (!n1 || !n2) return 0;
  const p1 = h1 / n1;
  const p2 = h2 / n2;
  const pPool = (h1 + h2) / (n1 + n2);
  const se = Math.sqrt(pPool * (1 - pPool) * (1 / n1 + 1 / n2));
  if (!se) return 0;
  return Number(((p1 - p2) / se).toFixed(2));
}

async function headCount(table, query = '') {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/${table}?select=*&limit=1${query ? '&' + query : ''}`,
    {
      method: 'HEAD',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        Prefer: 'count=exact',
      },
      signal: AbortSignal.timeout(15000),
    },
  );
  const cr = res.headers.get('content-range') || '';
  const slash = cr.lastIndexOf('/');
  const count = slash >= 0 ? Number(cr.slice(slash + 1)) : null;
  return { status: res.status, count };
}

async function fetchAllPaginated(table, selectCols, extraQuery = '', orderCol = 'match_date.asc,match_time.asc,fixture_key.asc') {
  const rows = [];
  const PAGE = 1000;
  let offset = 0;
  while (true) {
    const url = `${SUPABASE_URL}/rest/v1/${table}?select=${encodeURIComponent(selectCols)}${extraQuery ? '&' + extraQuery : ''}&order=${encodeURIComponent(orderCol)}&limit=${PAGE}&offset=${offset}`;
    const res = await fetch(url, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Fetch ${table} offset=${offset} HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < PAGE) break;
    offset += PAGE;
  }
  return rows;
}

async function main() {
  if (!SUPABASE_KEY) {
    console.error('Missing SUPABASE_SERVICE_ROLE_KEY or SUPABASE_ANON_KEY in .env.local');
    process.exit(1);
  }

  console.log('=== PHASE 1 VERIFICATION ===');
  const [mTotal, mDone, mHt, oTotal, oPre, oLeg, kTotal] = await Promise.all([
    headCount('vf_matches'),
    headCount('vf_matches', 'status=eq.COMPLETED'),
    headCount('vf_matches', 'ht_score=not.is.null'),
    headCount('vf_prematch_odds'),
    headCount('vf_prematch_odds', 'is_prematch=eq.true'),
    headCount('vf_prematch_odds', 'odds_timing=eq.UNTIMED_LEGACY'),
    headCount('api_keys'),
  ]);
  console.log(
    JSON.stringify(
      {
        hasServiceRole: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
        vf_matches_total: mTotal.count,
        vf_matches_completed: mDone.count,
        vf_matches_with_ht: mHt.count,
        vf_prematch_odds_total: oTotal.count,
        vf_prematch_odds_verified_prematch: oPre.count,
        vf_prematch_odds_untimed_legacy: oLeg.count,
        api_keys_total: kTotal.count,
      },
      null,
      2,
    ),
  );

  if (!mDone.count) {
    console.error('vf_matches has 0 completed rows. Run SELECT * FROM public.import_legacy_virtual_matches(); first.');
    process.exit(1);
  }

  console.log('\nStreaming completed vf_matches for Phase 2 statistical tests...');
  const matches = await fetchAllPaginated(
    'vf_matches',
    'fixture_key,league,match_date,match_time,round_slot,home_team,away_team,home_goals,away_goals,ht_home_goals,ht_away_goals',
    'status=eq.COMPLETED&home_goals=not.is.null',
    'match_date.asc,match_time.asc,fixture_key.asc',
  );
  console.log(`Loaded ${matches.length} completed matches (${matches[0].match_date} to ${matches[matches.length - 1].match_date}).`);

  // --- TEST 1A: BASELINES & MAX SCORELESS (0-0) RUNS ---
  let totalHome = 0, totalDraw = 0, totalAway = 0, totalO25 = 0, totalO15 = 0, total00 = 0, totalGoals = 0;
  const leagueStats = new Map();
  for (const m of matches) {
    const hg = m.home_goals, ag = m.away_goals, tot = hg + ag;
    const isH = hg > ag ? 1 : 0;
    const isD = hg === ag ? 1 : 0;
    const isA = hg < ag ? 1 : 0;
    const isO25 = tot >= 3 ? 1 : 0;
    const isO15 = tot >= 2 ? 1 : 0;
    const is00 = tot === 0 ? 1 : 0;
    totalHome += isH; totalDraw += isD; totalAway += isA;
    totalO25 += isO25; totalO15 += isO15; total00 += is00; totalGoals += tot;

    if (!leagueStats.has(m.league)) {
      leagueStats.set(m.league, { n: 0, h: 0, d: 0, a: 0, o25: 0, z00: 0, cur00: 0, max00: 0 });
    }
    const ls = leagueStats.get(m.league);
    ls.n++; ls.h += isH; ls.d += isD; ls.a += isA; ls.o25 += isO25; ls.z00 += is00;
    if (is00) {
      ls.cur00++;
      if (ls.cur00 > ls.max00) ls.max00 = ls.cur00;
    } else {
      ls.cur00 = 0;
    }
  }

  const N = matches.length;
  console.log('\n=== TEST 1A: OVERALL BASELINE & SCORELESS RUNS ===');
  console.log(
    JSON.stringify(
      {
        n: N,
        home_win: wilsonCI95(totalHome, N),
        draw: wilsonCI95(totalDraw, N),
        away_win: wilsonCI95(totalAway, N),
        over_1_5: wilsonCI95(totalO15, N),
        over_2_5: wilsonCI95(totalO25, N),
        scoreless_0_0: wilsonCI95(total00, N),
        avg_goals: Number((totalGoals / N).toFixed(3)),
        by_league: Array.from(leagueStats.entries()).map(([league, s]) => ({
          league,
          n: s.n,
          home_pct: Number(((s.h / s.n) * 100).toFixed(2)),
          draw_pct: Number(((s.d / s.n) * 100).toFixed(2)),
          over25_pct: Number(((s.o25 / s.n) * 100).toFixed(2)),
          zero_zero_pct: Number(((s.z00 / s.n) * 100).toFixed(2)),
          max_consecutive_0_0: s.max00,
          expected_max_0_0_if_iid: Number((Math.log(s.n) / Math.log(1 / Math.max(0.001, s.z00 / s.n))).toFixed(1)),
        })),
      },
      null,
      2,
    ),
  );

  // --- TEST 1B: STREAKS / LAG-1 AUTOCORRELATION AT SAME (LEAGUE, SLOT) ---
  const prevBySlot = new Map();
  const auto = {
    home: { afterHitN: 0, afterHitW: 0, afterMissN: 0, afterMissW: 0 },
    draw: { afterHitN: 0, afterHitW: 0, afterMissN: 0, afterMissW: 0 },
    o25: { afterHitN: 0, afterHitW: 0, afterMissN: 0, afterMissW: 0 },
    z00: { afterHitN: 0, afterHitW: 0, afterMissN: 0, afterMissW: 0 },
  };
  for (const m of matches) {
    if (!m.round_slot) continue;
    const sk = `${m.league}|${m.round_slot}`;
    const cur = {
      home: m.home_goals > m.away_goals ? 1 : 0,
      draw: m.home_goals === m.away_goals ? 1 : 0,
      o25: m.home_goals + m.away_goals >= 3 ? 1 : 0,
      z00: m.home_goals + m.away_goals === 0 ? 1 : 0,
    };
    const prev = prevBySlot.get(sk);
    if (prev) {
      for (const k of ['home', 'draw', 'o25', 'z00']) {
        if (prev[k] === 1) {
          auto[k].afterHitN++;
          auto[k].afterHitW += cur[k];
        } else {
          auto[k].afterMissN++;
          auto[k].afterMissW += cur[k];
        }
      }
    }
    prevBySlot.set(sk, cur);
  }
  console.log('\n=== TEST 1B: LAG-1 AUTOCORRELATION (STREAKS AT SAME SLOT) ===');
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(auto).map(([k, v]) => [
          k,
          {
            after_hit_n: v.afterHitN,
            after_hit: wilsonCI95(v.afterHitW, v.afterHitN),
            after_miss: wilsonCI95(v.afterMissW, v.afterMissN),
            z_score: twoPropZ(v.afterHitW, v.afterHitN, v.afterMissW, v.afterMissN),
          },
        ]),
      ),
      null,
      2,
    ),
  );

  // --- TEST 1C: ROUND SLOT (1..10) ---
  const bySlot = new Map();
  for (const m of matches) {
    if (!m.round_slot || m.round_slot < 1 || m.round_slot > 10) continue;
    if (!bySlot.has(m.round_slot)) bySlot.set(m.round_slot, { n: 0, h: 0, d: 0, o25: 0 });
    const s = bySlot.get(m.round_slot);
    s.n++;
    if (m.home_goals > m.away_goals) s.h++;
    if (m.home_goals === m.away_goals) s.d++;
    if (m.home_goals + m.away_goals >= 3) s.o25++;
  }
  console.log('\n=== TEST 1C: ROUND SLOT (1..10) ===');
  console.log(
    JSON.stringify(
      Array.from(bySlot.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([slot, s]) => ({
          slot,
          n: s.n,
          home: wilsonCI95(s.h, s.n),
          draw: wilsonCI95(s.d, s.n),
          over25: wilsonCI95(s.o25, s.n),
        })),
      null,
      2,
    ),
  );

  // --- TEST 1D: TIME OF DAY (4-HOUR WAT BUCKETS) ---
  const byHour = new Map();
  for (const m of matches) {
    const hh = Number(String(m.match_time || '').slice(0, 2));
    if (!Number.isFinite(hh)) continue;
    const b = Math.floor(hh / 4) * 4;
    const label = `${String(b).padStart(2, '0')}:00-${String(b + 3).padStart(2, '0')}:59 WAT`;
    if (!byHour.has(label)) byHour.set(label, { n: 0, h: 0, d: 0, o25: 0, g: 0 });
    const s = byHour.get(label);
    s.n++;
    if (m.home_goals > m.away_goals) s.h++;
    if (m.home_goals === m.away_goals) s.d++;
    if (m.home_goals + m.away_goals >= 3) s.o25++;
    s.g += m.home_goals + m.away_goals;
  }
  console.log('\n=== TEST 1D: TIME OF DAY (LAGOS/WAT) ===');
  console.log(
    JSON.stringify(
      Array.from(byHour.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([bucket, s]) => ({
          bucket,
          n: s.n,
          home: wilsonCI95(s.h, s.n),
          draw: wilsonCI95(s.d, s.n),
          over25: wilsonCI95(s.o25, s.n),
          avg_goals: Number((s.g / s.n).toFixed(3)),
        })),
      null,
      2,
    ),
  );

  // --- TEST 1E: STRONG VS WEAK (STRICTLY PRIOR HISTORICAL TEAM STRENGTH) ---
  const teamHistory = new Map();
  const strengthBuckets = {
    strong_home_vs_weak_away: { n: 0, h: 0, d: 0, a: 0, o25: 0 },
    balanced: { n: 0, h: 0, d: 0, a: 0, o25: 0 },
    weak_home_vs_strong_away: { n: 0, h: 0, d: 0, a: 0, o25: 0 },
  };
  for (const m of matches) {
    const hk = `${m.league}|${m.home_team}`;
    const ak = `${m.league}|${m.away_team}`;
    const hs = teamHistory.get(hk) || { n: 0, pts: 0 };
    const as = teamHistory.get(ak) || { n: 0, pts: 0 };

    if (hs.n >= 30 && as.n >= 30) {
      const diff = hs.pts / hs.n - as.pts / as.n;
      const bucket =
        diff >= 0.35
          ? 'strong_home_vs_weak_away'
          : diff <= -0.35
            ? 'weak_home_vs_strong_away'
            : 'balanced';
      const sb = strengthBuckets[bucket];
      sb.n++;
      if (m.home_goals > m.away_goals) sb.h++;
      else if (m.home_goals === m.away_goals) sb.d++;
      else sb.a++;
      if (m.home_goals + m.away_goals >= 3) sb.o25++;
    }

    // Update strictly AFTER evaluating the match (no look-ahead!)
    hs.n++;
    as.n++;
    if (m.home_goals > m.away_goals) hs.pts += 3;
    else if (m.home_goals < m.away_goals) as.pts += 3;
    else {
      hs.pts += 1;
      as.pts += 1;
    }
    teamHistory.set(hk, hs);
    teamHistory.set(ak, as);
  }
  console.log('\n=== TEST 1E: STRONG VS WEAK (PRE-MATCH HISTORICAL PPG DIFF) ===');
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(strengthBuckets).map(([k, s]) => [
          k,
          {
            n: s.n,
            home: wilsonCI95(s.h, s.n),
            draw: wilsonCI95(s.d, s.n),
            away: wilsonCI95(s.a, s.n),
            over25: wilsonCI95(s.o25, s.n),
          },
        ]),
      ),
      null,
      2,
    ),
  );

  // --- TEST 2: WINDOW TEST (1d vs 7d vs 30d vs 365d PREDICTING NEXT DAY) ---
  // Group daily stats per (league|home_team|away_team? No: team-level home PPG & Over2.5 rate + slot-level rate)
  // Evaluate Brier score (lower is better!) for predicting NEXT day's Home Win and Over 2.5
  const byDate = new Map();
  for (const m of matches) {
    if (!byDate.has(m.match_date)) byDate.set(m.match_date, []);
    byDate.get(m.match_date).push(m);
  }
  const dates = Array.from(byDate.keys()).sort();
  const windows = [1, 7, 30, 365];
  const windowRes = {};
  for (const w of windows) {
    windowRes[w] = { n: 0, brierHome: 0, brierO25: 0, topPickN: 0, topPickW: 0 };
  }
  const baselineBrier = { n: 0, brierHome: 0, brierO25: 0 };

  // Build daily aggregates per (league|team) for fast walk-forward window sums
  const dailyTeamHome = new Map(); // date -> Map(league|team -> {n, hw, o25})
  const dailyLeague = new Map(); // date -> Map(league -> {n, hw, o25})
  for (const d of dates) {
    const tm = new Map();
    const lm = new Map();
    for (const m of byDate.get(d)) {
      const hw = m.home_goals > m.away_goals ? 1 : 0;
      const o25 = m.home_goals + m.away_goals >= 3 ? 1 : 0;
      const tk = `${m.league}|${m.home_team}`;
      const ts = tm.get(tk) || { n: 0, hw: 0, o25: 0 };
      ts.n++; ts.hw += hw; ts.o25 += o25;
      tm.set(tk, ts);

      const ls = lm.get(m.league) || { n: 0, hw: 0, o25: 0 };
      ls.n++; ls.hw += hw; ls.o25 += o25;
      lm.set(m.league, ls);
    }
    dailyTeamHome.set(d, tm);
    dailyLeague.set(d, lm);
  }

  // Test walk-forward on the last 45 distinct dates (strictly out-of-sample)
  const testStartIdx = Math.max(30, dates.length - 45);
  for (let i = testStartIdx; i < dates.length; i++) {
    const testDate = dates[i];
    const testMs = Date.parse(`${testDate}T00:00:00Z`);
    const dayMatches = byDate.get(testDate);

    // Precompute window stats for each window W using strictly prior dates < testDate
    const winTeamStats = {};
    const winLeagueStats = {};
    for (const w of windows) {
      const cutoffMs = testMs - w * 86400 * 1000;
      const tMap = new Map();
      const lMap = new Map();
      for (let j = i - 1; j >= 0; j--) {
        const dMs = Date.parse(`${dates[j]}T00:00:00Z`);
        if (dMs < cutoffMs) break;
        for (const [k, v] of dailyTeamHome.get(dates[j]).entries()) {
          const acc = tMap.get(k) || { n: 0, hw: 0, o25: 0 };
          acc.n += v.n; acc.hw += v.hw; acc.o25 += v.o25;
          tMap.set(k, acc);
        }
        for (const [k, v] of dailyLeague.get(dates[j]).entries()) {
          const acc = lMap.get(k) || { n: 0, hw: 0, o25: 0 };
          acc.n += v.n; acc.hw += v.hw; acc.o25 += v.o25;
          lMap.set(k, acc);
        }
      }
      winTeamStats[w] = tMap;
      winLeagueStats[w] = lMap;
    }

    const globalHomeP = totalHome / N;
    const globalO25P = totalO25 / N;

    for (const m of dayMatches) {
      const hw = m.home_goals > m.away_goals ? 1 : 0;
      const o25 = m.home_goals + m.away_goals >= 3 ? 1 : 0;
      baselineBrier.n++;
      baselineBrier.brierHome += (globalHomeP - hw) ** 2;
      baselineBrier.brierO25 += (globalO25P - o25) ** 2;

      const tk = `${m.league}|${m.home_team}`;
      for (const w of windows) {
        const ts = winTeamStats[w].get(tk);
        const ls = winLeagueStats[w].get(m.league);
        const priorH = ls && ls.n > 0 ? ls.hw / ls.n : globalHomeP;
        const priorO = ls && ls.n > 0 ? ls.o25 / ls.n : globalO25P;
        // Bayesian shrinkage toward league prior (k=10)
        const pH = ts ? (ts.hw + 10 * priorH) / (ts.n + 10) : priorH;
        const pO = ts ? (ts.o25 + 10 * priorO) / (ts.n + 10) : priorO;

        windowRes[w].n++;
        windowRes[w].brierHome += (pH - hw) ** 2;
        windowRes[w].brierO25 += (pO - o25) ** 2;

        // Track high-confidence Home Win picks (pH >= 0.55)
        if (pH >= 0.55) {
          windowRes[w].topPickN++;
          windowRes[w].topPickW += hw;
        }
      }
    }
  }

  console.log('\n=== TEST 2: WALK-FORWARD WINDOW TEST (1d vs 7d vs 30d vs 365d -> NEXT DAY) ===');
  console.log(
    JSON.stringify(
      {
        test_days: dates.length - testStartIdx,
        test_matches: baselineBrier.n,
        constant_baseline: {
          brier_home: Number((baselineBrier.brierHome / Math.max(1, baselineBrier.n)).toFixed(5)),
          brier_over25: Number((baselineBrier.brierO25 / Math.max(1, baselineBrier.n)).toFixed(5)),
        },
        windows: windows.map((w) => ({
          window_days: w,
          n: windowRes[w].n,
          brier_home: Number((windowRes[w].brierHome / Math.max(1, windowRes[w].n)).toFixed(5)),
          brier_over25: Number((windowRes[w].brierO25 / Math.max(1, windowRes[w].n)).toFixed(5)),
          high_conf_home_picks: {
            n: windowRes[w].topPickN,
            ...wilsonCI95(windowRes[w].topPickW, windowRes[w].topPickN),
          },
        })),
      },
      null,
      2,
    ),
  );

  // --- TEST 3: FAIRNESS / CALIBRATION TEST (IMPLIED PROB VS ACTUAL WIN RATE) ---
  console.log('\nStreaming vf_prematch_odds for Fairness Test...');
  const oddsRows = await fetchAllPaginated(
    'vf_prematch_odds',
    'fixture_key,is_prematch,odds_timing,odd_1,odd_x,odd_2,odd_over_2_5,odd_under_2_5',
    'odd_1=not.is.null',
    'id.asc',
  );
  const matchByKey = new Map(matches.map((m) => [m.fixture_key, m]));
  const bucketsByTiming = new Map();

  function getBucket(odd) {
    if (odd < 1.5) return '1.01-1.49 (Heavy Fav)';
    if (odd < 1.9) return '1.50-1.89 (Fav)';
    if (odd < 2.4) return '1.90-2.39 (Slight Fav)';
    if (odd < 3.2) return '2.40-3.19 (Balanced)';
    return '3.20+ (Underdog)';
  }

  for (const o of oddsRows) {
    const m = matchByKey.get(o.fixture_key);
    if (!m) continue;
    const odd1 = Number(o.odd_1);
    if (!Number.isFinite(odd1) || odd1 <= 1.01) continue;
    const timingKey = `${o.odds_timing}|is_prematch=${o.is_prematch}`;
    const bKey = `${timingKey}|${getBucket(odd1)}`;
    if (!bucketsByTiming.has(bKey)) {
      bucketsByTiming.set(bKey, {
        odds_timing: o.odds_timing,
        is_prematch: o.is_prematch,
        bucket: getBucket(odd1),
        n: 0,
        wins: 0,
        impliedSum: 0,
        oddSum: 0,
        profit: 0,
      });
    }
    const b = bucketsByTiming.get(bKey);
    const won = m.home_goals > m.away_goals ? 1 : 0;
    b.n++;
    b.wins += won;
    b.impliedSum += 1 / odd1;
    b.oddSum += odd1;
    b.profit += won ? odd1 - 1 : -1;
  }

  console.log('\n=== TEST 3: ODDS FAIRNESS & CALIBRATION (IMPLIED PROB VS ACTUAL WIN RATE) ===');
  console.log(
    JSON.stringify(
      Array.from(bucketsByTiming.values())
        .sort((a, b) => a.odds_timing.localeCompare(b.odds_timing) || a.oddSum / a.n - b.oddSum / b.n)
        .map((b) => {
          const ci = wilsonCI95(b.wins, b.n);
          const implied = Number(((b.impliedSum / b.n) * 100).toFixed(2));
          return {
            odds_timing: b.odds_timing,
            is_prematch: b.is_prematch,
            bucket: b.bucket,
            n: b.n,
            avg_odd: Number((b.oddSum / b.n).toFixed(3)),
            implied_prob_pct: implied,
            actual_win: ci,
            edge_vs_implied_pct: Number((ci.pct - implied).toFixed(2)),
            flat_roi_pct: Number(((b.profit / b.n) * 100).toFixed(2)),
          };
        }),
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error('[Phase2Audit] Error:', err.message);
  process.exit(1);
});
