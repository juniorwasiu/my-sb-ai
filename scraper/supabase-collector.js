'use strict';

/**
 * Phase 1 Zero-AI Pre-Match Odds & Results Collector for Supabase.
 *
 * - Polls upcoming SportyBet vFootball fixtures & ALL key markets:
 *   1X2 (1), Double Chance (10), O/U 1.5 & 2.5 (18), Home O/U 1.5 (19),
 *   Away O/U 1.5 (20), GG/NG (29).
 * - Strictly enforces pre-match timing: ONLY writes odds snapshots where
 *   captured_at < kickoff_at (never records in-play odds as pre-match!).
 * - Polls completed FT & HT results and upserts them into public.vf_matches
 *   without touching legacy virtual_matches or upcoming_matches.
 *
 * Usage:
 *   node scraper/supabase-collector.js --once   (single pass)
 *   node scraper/supabase-collector.js          (continuous loop)
 */

const fs = require('fs');
const path = require('path');

// Load .env.local from project root without extra dependencies
function loadEnvLocal() {
  const envPath = path.resolve(__dirname, '..', '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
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

const SPORTYBET_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
  Referer: 'https://www.sportybet.com/ng/sport/vFootball',
};

const VIRTUAL_LEAGUES = [
  { tournamentId: 'sv:league:1', league: 'England - Virtual' },
  { tournamentId: 'sv:league:2', league: 'Spain - Virtual' },
  { tournamentId: 'sv:league:3', league: 'Italy - Virtual' },
  { tournamentId: 'sv:league:4', league: 'Germany - Virtual' },
  { tournamentId: 'sv:league:5', league: 'France - Virtual' },
];

const TOURNAMENT_ID_TO_LEAGUE = Object.fromEntries(
  VIRTUAL_LEAGUES.map((v) => [v.tournamentId, v.league]),
);

const PREMATCH_POLL_MS = 30_000;
const RESULTS_POLL_MS = 45_000;
const capturedPreMatchKeys = new Set();

function toLagosDateAndTime(ms) {
  // Format in Africa/Lagos (UTC+1) consistently regardless of host OS timezone
  const dt = new Date(ms);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(dt);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return {
    match_date: `${map.year}-${map.month}-${map.day}`,
    match_time: `${map.hour}:${map.minute}`,
    kickoff_at: dt.toISOString(),
  };
}

function buildFixtureKey(league, matchDate, matchTime, home, away) {
  return `${String(league).trim().toLowerCase()}|${matchDate}|${matchTime}|${String(home).trim().toLowerCase()}|${String(away).trim().toLowerCase()}`;
}

function parseOdd(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 1.0 ? Number(n.toFixed(3)) : null;
}

function parseScore(raw) {
  const cleaned = String(raw || '').trim();
  const m = cleaned.match(/^(\d+)\s*[:\-]\s*(\d+)$/);
  if (!m) return null;
  return {
    score: `${m[1]}-${m[2]}`,
    home_goals: Number(m[1]),
    away_goals: Number(m[2]),
  };
}

function extractAllMarkets(markets = []) {
  const out = {
    odd_1: null,
    odd_x: null,
    odd_2: null,
    odd_1x: null,
    odd_12: null,
    odd_x2: null,
    odd_over_1_5: null,
    odd_under_1_5: null,
    odd_over_2_5: null,
    odd_under_2_5: null,
    odd_home_over_1_5: null,
    odd_home_under_1_5: null,
    odd_away_over_1_5: null,
    odd_away_under_1_5: null,
    odd_gg: null,
    odd_ng: null,
  };

  for (const m of markets || []) {
    const id = String(m.id || '');
    const spec = String(m.specifier || '').toLowerCase();
    const outcomes = Array.isArray(m.outcomes) ? m.outcomes : [];

    if (id === '1') {
      for (const o of outcomes) {
        const d = String(o.desc || '').toLowerCase();
        if (d === 'home' || d === '1') out.odd_1 = parseOdd(o.odds);
        else if (d === 'draw' || d === 'x') out.odd_x = parseOdd(o.odds);
        else if (d === 'away' || d === '2') out.odd_2 = parseOdd(o.odds);
      }
    } else if (id === '10') {
      for (const o of outcomes) {
        const d = String(o.desc || '').toLowerCase();
        if (d.includes('home or draw') || d === '1x') out.odd_1x = parseOdd(o.odds);
        else if (d.includes('home or away') || d === '12') out.odd_12 = parseOdd(o.odds);
        else if (d.includes('draw or away') || d === 'x2') out.odd_x2 = parseOdd(o.odds);
      }
    } else if (id === '18') {
      const is15 = spec === 'total=1.5' || spec.includes('1.5');
      const is25 = spec === 'total=2.5' || spec.includes('2.5');
      for (const o of outcomes) {
        const d = String(o.desc || '').toLowerCase();
        if (is15 && d.includes('over')) out.odd_over_1_5 = parseOdd(o.odds);
        else if (is15 && d.includes('under')) out.odd_under_1_5 = parseOdd(o.odds);
        else if (is25 && d.includes('over')) out.odd_over_2_5 = parseOdd(o.odds);
        else if (is25 && d.includes('under')) out.odd_under_2_5 = parseOdd(o.odds);
      }
    } else if (id === '19' && (spec === 'total=1.5' || spec.includes('1.5'))) {
      for (const o of outcomes) {
        const d = String(o.desc || '').toLowerCase();
        if (d.includes('over')) out.odd_home_over_1_5 = parseOdd(o.odds);
        else if (d.includes('under')) out.odd_home_under_1_5 = parseOdd(o.odds);
      }
    } else if (id === '20' && (spec === 'total=1.5' || spec.includes('1.5'))) {
      for (const o of outcomes) {
        const d = String(o.desc || '').toLowerCase();
        if (d.includes('over')) out.odd_away_over_1_5 = parseOdd(o.odds);
        else if (d.includes('under')) out.odd_away_under_1_5 = parseOdd(o.odds);
      }
    } else if (id === '29') {
      for (const o of outcomes) {
        const d = String(o.desc || '').toLowerCase();
        if (d === 'yes' || d === 'gg') out.odd_gg = parseOdd(o.odds);
        else if (d === 'no' || d === 'ng') out.odd_ng = parseOdd(o.odds);
      }
    }
  }

  return out;
}

async function supabaseUpsert(table, rows, onConflict) {
  if (!SUPABASE_KEY || !rows.length) return { ok: true, count: 0 };
  let total = 0;
  const BATCH = 200;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`,
      {
        method: 'POST',
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(chunk),
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Supabase upsert ${table} HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    total += chunk.length;
  }
  return { ok: true, count: total };
}

function assignRoundSlots(rows) {
  const groups = new Map();
  for (const r of rows) {
    const gk = `${r.league}|${r.match_date}|${r.match_time}`;
    if (!groups.has(gk)) groups.set(gk, []);
    groups.get(gk).push(r);
  }
  for (const list of groups.values()) {
    list.sort(
      (a, b) =>
        a.home_team.localeCompare(b.home_team) ||
        String(a.game_id).localeCompare(String(b.game_id)),
    );
    list.forEach((item, idx) => {
      item.round_slot = idx + 1;
      item.round_size = list.length;
    });
  }
}

async function collectPreMatchOddsOnce() {
  const capturedAtMs = Date.now();
  const capturedAtISO = new Date(capturedAtMs).toISOString();
  const fixtureRows = [];
  const oddsRows = [];

  for (let pageNum = 1; pageNum <= 3; pageNum++) {
    const url = `https://www.sportybet.com/api/ng/factsCenter/pcUpcomingEvents?sportId=sr%3Asport%3A202120001&marketId=1,10,18,19,20,29&pageSize=100&pageNum=${pageNum}&_t=${Date.now()}`;
    const res = await fetch(url, {
      headers: SPORTYBET_HEADERS,
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) break;
    const json = await res.json();
    const tournaments = json?.data?.tournaments || [];
    if (!tournaments.length) break;

    for (const t of tournaments) {
      const league =
        TOURNAMENT_ID_TO_LEAGUE[String(t.id || '').trim()] ||
        String(t.categoryName || '').trim();
      if (!league) continue;

      for (const ev of t.events || []) {
        const kickoffMs = Number(ev.estimateStartTime || 0);
        // STRICT PRE-MATCH GUARD: never capture odds at or after kickoff!
        if (!kickoffMs || capturedAtMs >= kickoffMs) continue;

        const matchStatus = String(ev.matchStatus || '').toLowerCase();
        if (matchStatus && matchStatus !== 'not start') continue;

        const gameId = String(ev.gameId || '').trim();
        const eventId = String(ev.eventId || '').trim();
        const home = String(ev.homeTeamName || '').trim();
        const away = String(ev.awayTeamName || '').trim();
        if (!gameId || !home || !away) continue;

        const { match_date, match_time, kickoff_at } = toLagosDateAndTime(kickoffMs);
        const fixture_key = buildFixtureKey(league, match_date, match_time, home, away);

        const extracted = extractAllMarkets(ev.markets || []);
        const hasAnyOdd = Object.values(extracted).some((v) => v !== null);
        if (!hasAnyOdd) continue;

        fixtureRows.push({
          fixture_key,
          game_id: gameId,
          event_id: eventId || null,
          league,
          match_date,
          match_time,
          kickoff_at,
          home_team: home,
          away_team: away,
          status: 'UPCOMING',
          has_prematch_odds: true,
          odds_gap_reason: null,
          data_source: 'supabase_prematch_collector',
          updated_at: capturedAtISO,
        });

        // Deduplicate snapshot per fixture_key within this process run (re-snapshot only if unseen)
        if (!capturedPreMatchKeys.has(fixture_key)) {
          capturedPreMatchKeys.add(fixture_key);
          oddsRows.push({
            fixture_key,
            captured_at: capturedAtISO,
            kickoff_at,
            odds_timing: 'PREMATCH',
            ...extracted,
            markets: extracted,
            source: 'supabase_prematch_collector',
          });
        }
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  assignRoundSlots(fixtureRows);

  if (fixtureRows.length > 0) {
    await supabaseUpsert('vf_matches', fixtureRows, 'fixture_key');
  }
  if (oddsRows.length > 0) {
    await supabaseUpsert('vf_prematch_odds', oddsRows, 'fixture_key,captured_at,source');
  }

  // Keep memory bounded
  if (capturedPreMatchKeys.size > 4000) {
    capturedPreMatchKeys.clear();
  }

  return { fixtures: fixtureRows.length, prematchOddsSaved: oddsRows.length };
}

async function collectCompletedResultsForDate(dateISO, maxPages = 5) {
  const [y, m, d] = dateISO.split('-').map(Number);
  // Africa/Lagos (UTC+1) day window
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - 3600 * 1000;
  const endMs = Date.UTC(y, m - 1, d, 23, 59, 59, 999) - 3600 * 1000;
  const byKey = new Map();

  for (const { tournamentId, league } of VIRTUAL_LEAGUES) {
    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const url = `https://www.sportybet.com/api/ng/factsCenter/eventResultList?pageNum=${pageNum}&pageSize=100&sportId=sr%3Asport%3A202120001&tournamentId=${encodeURIComponent(tournamentId)}&startTime=${startMs}&endTime=${endMs}&_t=${Date.now()}`;
      const res = await fetch(url, {
        headers: SPORTYBET_HEADERS,
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) break;
      const json = await res.json();
      const tournaments = json?.data?.tournaments || [];
      if (!tournaments.length) break;

      let pageCount = 0;
      for (const t of tournaments) {
        for (const ev of t.events || []) {
          pageCount++;
          const ft = parseScore(ev.setScore);
          if (!ft) continue;
          const gameId = String(ev.gameId || '').trim();
          const home = String(ev.homeTeamName || '').trim();
          const away = String(ev.awayTeamName || '').trim();
          if (!gameId || !home || !away) continue;

          const htRaw =
            (Array.isArray(ev.gameScore) && ev.gameScore[0]) ||
            (Array.isArray(ev.regularTimeScore) && ev.regularTimeScore[0]) ||
            '';
          const ht = parseScore(htRaw);
          const kickoffMs = Number(ev.estimateStartTime || startMs);
          const { match_date, match_time, kickoff_at } = toLagosDateAndTime(kickoffMs);
          if (match_date !== dateISO) continue;

          const fixture_key = buildFixtureKey(league, match_date, match_time, home, away);
          byKey.set(fixture_key, {
            fixture_key,
            game_id: gameId,
            event_id: ev.eventId ? String(ev.eventId).trim() : null,
            league,
            match_date,
            match_time,
            kickoff_at,
            home_team: home,
            away_team: away,
            status: 'COMPLETED',
            score: ft.score,
            ht_score: ht ? ht.score : null,
            home_goals: ft.home_goals,
            away_goals: ft.away_goals,
            ht_home_goals: ht ? ht.home_goals : null,
            ht_away_goals: ht ? ht.away_goals : null,
            odds_gap_reason: capturedPreMatchKeys.has(fixture_key)
              ? null
              : 'NO_PREMATCH_ODDS',
            data_source: 'supabase_results_collector',
            updated_at: new Date().toISOString(),
          });
        }
      }
      if (pageCount < 100) break;
      await new Promise((r) => setTimeout(r, 120));
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  const rows = Array.from(byKey.values());
  assignRoundSlots(rows);
  if (rows.length > 0) {
    await supabaseUpsert('vf_matches', rows, 'fixture_key');
  }
  return { dateISO, total: rows.length };
}

async function main() {
  if (!SUPABASE_KEY) {
    console.error('[Collector] Missing SUPABASE_SERVICE_ROLE_KEY or SUPABASE_KEY in .env.local');
    process.exit(1);
  }
  const once = process.argv.includes('--once');
  const todayISO = toLagosDateAndTime(Date.now()).match_date;

  console.log('[Collector] Running pre-match odds + results pass against', SUPABASE_URL);
  const pre = await collectPreMatchOddsOnce();
  console.log('[Collector] Pre-match pass:', pre);
  const res = await collectCompletedResultsForDate(todayISO, 6);
  console.log('[Collector] Completed results pass:', res);

  if (once) return;

  setInterval(() => {
    collectPreMatchOddsOnce()
      .then((r) => console.log('[Collector] Pre-match:', r))
      .catch((e) => console.warn('[Collector] Pre-match error:', e.message));
  }, PREMATCH_POLL_MS);

  setInterval(() => {
    const d = toLagosDateAndTime(Date.now()).match_date;
    collectCompletedResultsForDate(d, 4)
      .then((r) => console.log('[Collector] Results:', r))
      .catch((e) => console.warn('[Collector] Results error:', e.message));
  }, RESULTS_POLL_MS);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Collector] Fatal:', err.message);
    process.exit(1);
  });
}

module.exports = {
  collectPreMatchOddsOnce,
  collectCompletedResultsForDate,
  buildFixtureKey,
  toLagosDateAndTime,
  extractAllMarkets,
};
