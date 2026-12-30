'use strict';

/**
 * Supabase Data Balancer
 *
 * Balances all vFootball match results and odds across:
 *   1. Local archive: active_scrapers/shared_database/data/history_by_date (153 days)
 *   2. Local 7-day rolling files: ~/.my-sb-ai-data/results
 *   3. SportyBet eventResultList backfill for missing December 2026 gap dates
 *   4. Secondary Cloud Supabase (pyvyvhbrnqzyjxiglohf.supabase.co) upcoming_matches (10,709 rows)
 *   5. Primary Cloud Supabase (tesmnrvuaqgpjcnqohsc.supabase.co) vf_matches + vf_prematch_odds
 *
 * Preserves strict data integrity:
 *   - Never overwrites existing COMPLETED scores with UPCOMING placeholders.
 *   - Never labels IN_PLAY or post-kickoff odds as PREMATCH.
 *   - Deduplicates by composite fixture_key (league|match_date|match_time|home|away).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

// Load my ai/.env.local
function loadEnvFile(p) {
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
    }
  }
}
loadEnvFile(path.resolve(__dirname, '..', '.env.local'));

const {
  collectCompletedResultsForDate,
  buildFixtureKey,
} = require('./supabase-collector');

const PRIMARY_URL = (
  process.env.SUPABASE_URL || 'https://tesmnrvuaqgpjcnqohsc.supabase.co'
).replace(/\/+$/, '');
const PRIMARY_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';

const SECONDARY_URL = 'https://pyvyvhbrnqzyjxiglohf.supabase.co';
const SECONDARY_KEY =
  process.env.SECONDARY_SUPABASE_SERVICE_ROLE_KEY ||
  'sb_publishable_r5mJ-FouhoVNJi4-o4l3fQ_BJjimn_d';

function parseScore(raw) {
  const m = String(raw || '')
    .trim()
    .match(/^(\d+)\s*[:\-]\s*(\d+)$/);
  if (!m) return null;
  return {
    score: `${m[1]}-${m[2]}`,
    home_goals: Number(m[1]),
    away_goals: Number(m[2]),
  };
}

function normalizeDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return null;
}

function computeKickoffISO(matchDate, matchTime) {
  const [y, mo, d] = matchDate.split('-').map(Number);
  const [hh, mm] = matchTime.split(':').map(Number);
  // SportyBet match_time is Africa/Lagos (WAT = UTC+1)
  const kickoffMs = Date.UTC(y, mo - 1, d, hh, mm, 0) - 3600 * 1000;
  return { kickoffMs, kickoffISO: new Date(kickoffMs).toISOString() };
}

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 1.0 ? Math.round(n * 1000) / 1000 : null;
}

async function upsertBatch(url, key, table, rows, onConflict, resolution = 'merge-duplicates') {
  if (!rows.length) return 0;
  let total = 0;
  const BATCH = 500;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const res = await fetch(`${url}/rest/v1/${table}?on_conflict=${onConflict}`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: `resolution=${resolution},return=minimal`,
      },
      body: JSON.stringify(chunk),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Upsert ${table} HTTP ${res.status}: ${txt.slice(0, 240)}`);
    }
    total += chunk.length;
  }
  return total;
}

function extractRecordsFromFile(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.matches)) return parsed.matches;
    if (parsed && typeof parsed === 'object') return Object.values(parsed);
    return [];
  } catch {
    return [];
  }
}

function buildMatchRow(m, sourceTag) {
  const league = String(m.league || '').trim();
  const home = String(m.home_team || '').trim();
  const away = String(m.away_team || '').trim();
  const matchDate = normalizeDate(m.match_date || m.date);
  const matchTime = String(m.match_time || m.time || '').trim().slice(0, 5);
  const ft = parseScore(m.score);
  if (!league || !home || !away || !matchDate || !/^\d{2}:\d{2}$/.test(matchTime) || !ft) {
    return null;
  }
  const ht = parseScore(m.ht_score);
  const { kickoffISO } = computeKickoffISO(matchDate, matchTime);
  const fixture_key = buildFixtureKey(league, matchDate, matchTime, home, away);

  return {
    fixture_key,
    game_id: String(m.game_id || 'LOCAL').trim(),
    league,
    match_date: matchDate,
    match_time: matchTime,
    kickoff_at: kickoffISO,
    round_slot: typeof m.position === 'number' ? m.position : null,
    round_size: typeof m.round_size === 'number' ? m.round_size : null,
    home_team: home,
    away_team: away,
    status: 'COMPLETED',
    score: ft.score,
    ht_score: ht ? ht.score : null,
    home_goals: ft.home_goals,
    away_goals: ft.away_goals,
    ht_home_goals: ht ? ht.home_goals : null,
    ht_away_goals: ht ? ht.away_goals : null,
    has_prematch_odds: false,
    odds_gap_reason: 'NO_PREMATCH_ODDS_LOCAL_IMPORT',
    data_source: sourceTag,
    updated_at: new Date().toISOString(),
  };
}

async function importLocalDir(dirPath, sourceTag, resolution) {
  if (!fs.existsSync(dirPath)) {
    console.log(`[Local] Directory missing: ${dirPath}`);
    return 0;
  }
  const files = fs
    .readdirSync(dirPath)
    .filter((f) => f.endsWith('.json'))
    .sort();
  let totalUpserted = 0;
  const CHUNK_FILES = 10;

  for (let i = 0; i < files.length; i += CHUNK_FILES) {
    const slice = files.slice(i, i + CHUNK_FILES);
    const byKey = new Map();
    for (const f of slice) {
      const list = extractRecordsFromFile(path.join(dirPath, f));
      for (const m of list) {
        const row = buildMatchRow(m, sourceTag);
        if (row) byKey.set(row.fixture_key, row);
      }
    }
    const rows = Array.from(byKey.values());
    if (rows.length) {
      const n = await upsertBatch(
        PRIMARY_URL,
        PRIMARY_KEY,
        'vf_matches',
        rows,
        'fixture_key',
        resolution,
      );
      totalUpserted += n;
    }
    if ((i + CHUNK_FILES) % 30 === 0 || i + CHUNK_FILES >= files.length) {
      console.log(
        `[Local:${sourceTag}] Processed ${Math.min(i + CHUNK_FILES, files.length)}/${files.length} files (${totalUpserted} rows sent)`,
      );
    }
  }
  return totalUpserted;
}

async function backfillDecemberGap() {
  console.log('\n[Backfill] Checking SportyBet results for 2026-12-12 .. 2026-12-23...');
  let total = 0;
  for (let d = 12; d <= 23; d++) {
    const iso = `2026-12-${String(d).padStart(2, '0')}`;
    try {
      const r = await collectCompletedResultsForDate(iso, 15);
      console.log(`  - ${iso}: ${r.total} matches`);
      total += r.total;
    } catch (err) {
      console.warn(`  - ${iso}: skipped (${err.message})`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  console.log(`[Backfill] Total gap matches fetched: ${total}`);
  return total;
}

async function syncSecondaryUpcomingToPrimary() {
  console.log('\n[Secondary -> Primary] Fetching all upcoming_matches from pyvyvhbrnqzyjxiglohf...');
  const allRows = [];
  const PAGE = 1000;
  for (let offset = 0; offset < 50000; offset += PAGE) {
    const r = await fetch(
      `${SECONDARY_URL}/rest/v1/upcoming_matches?select=id,game_id,league,match_date,match_time,home_team,away_team,odds,status,is_in_play,scraped_at,created_at&order=match_date.asc,id.asc&limit=${PAGE}&offset=${offset}`,
      {
        headers: {
          apikey: SECONDARY_KEY,
          Authorization: `Bearer ${SECONDARY_KEY}`,
        },
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!r.ok) {
      throw new Error(`Fetch secondary upcoming_matches HTTP ${r.status}`);
    }
    const batch = await r.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    allRows.push(...batch);
    if (batch.length < PAGE) break;
  }
  console.log(`[Secondary -> Primary] Fetched ${allRows.length} rows from pyvyvhbrnqzyjxiglohf.`);

  const stubMatches = new Map();
  const oddsMap = new Map();
  let countPrematch = 0;
  let countInplay = 0;
  let countUntimed = 0;

  for (const r of allRows) {
    const league = String(r.league || '').trim();
    const home = String(r.home_team || '').trim();
    const away = String(r.away_team || '').trim();
    const matchDate = normalizeDate(r.match_date);
    const matchTime = String(r.match_time || '').trim().slice(0, 5);
    if (!league || !home || !away || !matchDate || !/^\d{2}:\d{2}$/.test(matchTime)) continue;

    const { kickoffMs, kickoffISO } = computeKickoffISO(matchDate, matchTime);
    const fixture_key = buildFixtureKey(league, matchDate, matchTime, home, away);

    // Ensure fixture_key exists in vf_matches without EVER overwriting existing COMPLETED matches
    if (!stubMatches.has(fixture_key)) {
      stubMatches.set(fixture_key, {
        fixture_key,
        game_id: String(r.game_id || 'PYVY').trim(),
        league,
        match_date: matchDate,
        match_time: matchTime,
        kickoff_at: kickoffISO,
        home_team: home,
        away_team: away,
        status: 'UPCOMING',
        has_prematch_odds: false,
        odds_gap_reason: 'IMPORTED_FROM_PYVY_UPCOMING',
        data_source: 'pyvyvhbrnqzyjxiglohf_sync',
        updated_at: new Date().toISOString(),
      });
    }

    const odds = r.odds && typeof r.odds === 'object' ? r.odds : null;
    if (!odds) continue;

    const o1 = toNum(odds.home_win ?? odds['1']);
    const ox = toNum(odds.draw ?? odds.X ?? odds.x);
    const o2 = toNum(odds.away_win ?? odds['2']);
    if (!o1 && !ox && !o2) continue;

    // Pick earliest capture timestamp available
    const createdMs = r.created_at ? Date.parse(r.created_at) : NaN;
    const scrapedMs = r.scraped_at ? Date.parse(r.scraped_at) : NaN;
    let capturedMs = Number.isFinite(createdMs)
      ? Number.isFinite(scrapedMs)
        ? Math.min(createdMs, scrapedMs)
        : createdMs
      : Number.isFinite(scrapedMs)
      ? scrapedMs
      : kickoffMs;

    let odds_timing = 'UNTIMED_LEGACY';
    if (r.is_in_play === true) {
      odds_timing = 'INPLAY_EXCLUDED';
      countInplay++;
    } else if (capturedMs < kickoffMs) {
      odds_timing = 'PREMATCH';
      countPrematch++;
    } else {
      odds_timing = 'UNTIMED_LEGACY';
      countUntimed++;
    }

    const capturedISO = new Date(capturedMs).toISOString();
    const dedupKey = `${fixture_key}|${capturedISO}|pyvyvhbrnqzyjxiglohf_sync`;
    oddsMap.set(dedupKey, {
      fixture_key,
      captured_at: capturedISO,
      kickoff_at: kickoffISO,
      odds_timing,
      odd_1: o1,
      odd_x: ox,
      odd_2: o2,
      markets: { ...odds, original_status: r.status, is_in_play: r.is_in_play },
      source: 'pyvyvhbrnqzyjxiglohf_sync',
    });
  }

  // 1. Insert missing fixture stubs (ignore-duplicates so COMPLETED matches stay untouched)
  const stubs = Array.from(stubMatches.values());
  await upsertBatch(
    PRIMARY_URL,
    PRIMARY_KEY,
    'vf_matches',
    stubs,
    'fixture_key',
    'ignore-duplicates',
  );
  console.log(`[Secondary -> Primary] Ensured ${stubs.length} fixture_keys exist in vf_matches (ignore-duplicates).`);

  // 2. Upsert odds rows
  const oddsRows = Array.from(oddsMap.values());
  await upsertBatch(
    PRIMARY_URL,
    PRIMARY_KEY,
    'vf_prematch_odds',
    oddsRows,
    'fixture_key,captured_at,source',
    'ignore-duplicates',
  );
  console.log(
    `[Secondary -> Primary] Upserted ${oddsRows.length} odds rows (PREMATCH: ${countPrematch}, INPLAY_EXCLUDED: ${countInplay}, UNTIMED_LEGACY: ${countUntimed}).`,
  );

  return {
    fetched: allRows.length,
    oddsUpserted: oddsRows.length,
    countPrematch,
    countInplay,
    countUntimed,
  };
}

async function testSecondaryWriteAccess() {
  const sample = {
    fixture_key: '__rls_write_probe__',
    game_id: '0',
    league: 'PROBE',
    match_date: '2026-01-01',
    match_time: '00:00',
    home_team: 'A',
    away_team: 'B',
    status: 'UPCOMING',
  };
  const r = await fetch(`${SECONDARY_URL}/rest/v1/vf_matches`, {
    method: 'POST',
    headers: {
      apikey: SECONDARY_KEY,
      Authorization: `Bearer ${SECONDARY_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(sample),
  });
  if (r.ok) {
    // Clean up probe row
    await fetch(`${SECONDARY_URL}/rest/v1/vf_matches?fixture_key=eq.__rls_write_probe__`, {
      method: 'DELETE',
      headers: { apikey: SECONDARY_KEY, Authorization: `Bearer ${SECONDARY_KEY}` },
    });
    return { writable: true, status: r.status };
  }
  const txt = await r.text().catch(() => '');
  return { writable: false, status: r.status, detail: txt.slice(0, 180) };
}

async function main() {
  if (!PRIMARY_KEY) {
    throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY in .env.local');
  }

  // 1. Local 7-day rolling files (Dec 24 .. Dec 30) - merge-duplicates (has HT scores)
  const local7d = path.join(os.homedir(), '.my-sb-ai-data', 'results');
  await importLocalDir(local7d, 'local_7d_rolling', 'merge-duplicates');

  // 2. Local history_by_date (153 days: May 31 .. Oct 30) - ignore-duplicates (never clobber HT/odds)
  const localHist = path.resolve(
    __dirname,
    '..',
    '..',
    'active_scrapers',
    'shared_database',
    'data',
    'history_by_date',
  );
  await importLocalDir(localHist, 'local_history_by_date', 'ignore-duplicates');

  // 3. Backfill Dec 12 .. Dec 23 from SportyBet
  await backfillDecemberGap();

  // 4. Sync pyvyvhbrnqzyjxiglohf upcoming_matches -> tesmnrvuaqgpjcnqohsc
  await syncSecondaryUpcomingToPrimary();

  // 5. Check whether pyvyvhbrnqzyjxiglohf accepts writes with the provided key
  const probe = await testSecondaryWriteAccess();
  console.log('\n[Secondary Write Check]', JSON.stringify(probe));

  // 6. Final count check on Primary
  for (const tbl of ['vf_matches', 'vf_prematch_odds']) {
    const r = await fetch(`${PRIMARY_URL}/rest/v1/${tbl}?select=*&limit=1`, {
      headers: {
        apikey: PRIMARY_KEY,
        Authorization: `Bearer ${PRIMARY_KEY}`,
        Prefer: 'count=exact',
      },
    });
    console.log(`[Primary Final] ${tbl}:`, r.headers.get('content-range'));
  }
}

main().catch((err) => {
  console.error('[Balance] Fatal:', err);
  process.exit(1);
});
