'use strict';

/**
 * Phase 1 Year-of-Results Importer into Supabase (public.vf_matches).
 *
 * 1. Calls PostgreSQL RPC public.import_legacy_virtual_matches() to normalize and
 *    import all 190,922+ rows from public.virtual_matches without modifying virtual_matches.
 * 2. Imports any additional local daily JSON files from:
 *    - active_scrapers/shared_database/data/history_by_date
 *    - C:\Users\HP\.my-sb-ai-data\results
 * 3. Backfills missing recent dates from SportyBet eventResultList (e.g. 2026-12-12 to today)
 *    with explicit odds_gap_reason = 'NO_PREMATCH_ODDS_BACKFILL'.
 *
 * Usage:
 *   node scraper/import-year-to-supabase.js
 *   node scraper/import-year-to-supabase.js --skip-backfill
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  collectCompletedResultsForDate,
  buildFixtureKey,
  toLagosDateAndTime,
} = require('./supabase-collector');

const SUPABASE_URL = (
  process.env.SUPABASE_URL || 'https://tesmnrvuaqgpjcnqohsc.supabase.co'
).replace(/\/+$/, '');
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  '';

function parseScore(raw) {
  const m = String(raw || '').trim().match(/^(\d+)\s*[:\-]\s*(\d+)$/);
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

async function callRpc(fnName) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`RPC ${fnName} HTTP ${res.status}: ${text.slice(0, 240)}`);
  }
  return JSON.parse(text);
}

async function upsertMatches(rows) {
  if (!rows.length) return 0;
  let total = 0;
  const BATCH = 300;
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/vf_matches?on_conflict=fixture_key`,
      {
        method: 'POST',
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(chunk),
        signal: AbortSignal.timeout(20000),
      },
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Upsert vf_matches HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    total += chunk.length;
  }
  return total;
}

function loadJsonDirectoryRows(dirPath, sourceTag) {
  if (!fs.existsSync(dirPath)) return [];
  const files = fs.readdirSync(dirPath).filter((f) => f.endsWith('.json')).sort();
  const byKey = new Map();

  for (const f of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dirPath, f), 'utf8'));
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.matches) ? parsed.matches : [];
      for (const m of list) {
        const league = String(m.league || '').trim();
        const home = String(m.home_team || '').trim();
        const away = String(m.away_team || '').trim();
        const matchDate = normalizeDate(m.match_date || m.date);
        const matchTime = String(m.match_time || m.time || '').trim().slice(0, 5);
        const ft = parseScore(m.score);
        if (!league || !home || !away || !matchDate || !/^\d{2}:\d{2}$/.test(matchTime) || !ft) {
          continue;
        }
        const ht = parseScore(m.ht_score);
        const [y, mo, d] = matchDate.split('-').map(Number);
        const [hh, mm] = matchTime.split(':').map(Number);
        const kickoffMs = Date.UTC(y, mo - 1, d, hh, mm, 0) - 3600 * 1000;
        const fixture_key = buildFixtureKey(league, matchDate, matchTime, home, away);

        byKey.set(fixture_key, {
          fixture_key,
          game_id: String(m.game_id || 'LOCAL').trim(),
          league,
          match_date: matchDate,
          match_time: matchTime,
          kickoff_at: new Date(kickoffMs).toISOString(),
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
        });
      }
    } catch {
      // Skip malformed file
    }
  }
  return Array.from(byKey.values());
}

async function main() {
  if (!SUPABASE_KEY) {
    console.error('[Import] Missing SUPABASE_SERVICE_ROLE_KEY in .env.local');
    process.exit(1);
  }

  console.log('1. Running PostgreSQL RPC import_legacy_virtual_matches()...');
  const rpcRes = await callRpc('import_legacy_virtual_matches');
  console.log('   Legacy import result:', rpcRes);

  const localDirs = [
    {
      dir: path.resolve(__dirname, '..', '..', 'active_scrapers', 'shared_database', 'data', 'history_by_date'),
      tag: 'local_history_by_date',
    },
    {
      dir: path.join(os.homedir(), '.my-sb-ai-data', 'results'),
      tag: 'local_7d_rolling',
    },
  ];

  for (const { dir, tag } of localDirs) {
    const rows = loadJsonDirectoryRows(dir, tag);
    console.log(`2. Importing ${rows.length} rows from ${dir}...`);
    const n = await upsertMatches(rows);
    console.log(`   Upserted ${n} rows (${tag}).`);
  }

  if (!process.argv.includes('--skip-backfill')) {
    console.log('3. Backfilling recent SportyBet gap dates (2026-12-12 to today)...');
    const todayISO = toLagosDateAndTime(Date.now()).match_date;
    let cur = new Date('2026-12-12T12:00:00Z');
    const end = new Date(`${todayISO}T12:00:00Z`);
    while (cur <= end) {
      const iso = cur.toISOString().slice(0, 10);
      try {
        const r = await collectCompletedResultsForDate(iso, 15);
        console.log(`   Backfilled ${iso}: ${r.total} matches`);
      } catch (err) {
        console.warn(`   Skipped ${iso}:`, err.message);
      }
      cur = new Date(cur.getTime() + 86400 * 1000);
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  console.log('Phase 1 year-of-results import complete.');
}

main().catch((err) => {
  console.error('[Import] Fatal:', err.message);
  process.exit(1);
});
