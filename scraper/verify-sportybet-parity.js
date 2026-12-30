'use strict';

/**
 * Phase 1 Data Integrity Check:
 * Compares stored matches (in Supabase vf_matches or local 7-day results) directly
 * against live SportyBet eventResultList to verify 100% score, team, and slot parity.
 *
 * Usage:
 *   node scraper/verify-sportybet-parity.js [YYYY-MM-DD]
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildFixtureKey, toLagosDateAndTime } = require('./supabase-collector');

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

async function fetchSportyBetSample(dateISO) {
  const [y, m, d] = dateISO.split('-').map(Number);
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - 3600 * 1000;
  const endMs = Date.UTC(y, m - 1, d, 23, 59, 59, 999) - 3600 * 1000;
  const url = `https://www.sportybet.com/api/ng/factsCenter/eventResultList?pageNum=1&pageSize=100&sportId=sr%3Asport%3A202120001&tournamentId=sv%3Aleague%3A1&startTime=${startMs}&endTime=${endMs}&_t=${Date.now()}`;
  const res = await fetch(url, { headers: SPORTYBET_HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`SportyBet HTTP ${res.status}`);
  const json = await res.json();
  const sample = [];
  for (const t of json?.data?.tournaments || []) {
    for (const ev of t.events || []) {
      const score = String(ev.setScore || '').trim().replace(/\s+/g, '').replace(':', '-');
      if (!/^\d+-\d+$/.test(score)) continue;
      const { match_date, match_time } = toLagosDateAndTime(Number(ev.estimateStartTime || startMs));
      if (match_date !== dateISO) continue;
      const home = String(ev.homeTeamName || '').trim();
      const away = String(ev.awayTeamName || '').trim();
      sample.push({
        fixture_key: buildFixtureKey('England - Virtual', match_date, match_time, home, away),
        game_id: String(ev.gameId || '').trim(),
        home,
        away,
        match_date,
        match_time,
        score,
      });
    }
  }
  return sample;
}

async function loadStoredMap(dateISO) {
  // Try Supabase vf_matches first
  if (SUPABASE_KEY) {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/vf_matches?select=fixture_key,score,ht_score&match_date=eq.${dateISO}&league=eq.England%20-%20Virtual&limit=1000`,
      {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
        signal: AbortSignal.timeout(12000),
      },
    );
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows) && rows.length > 0) {
        return {
          source: 'supabase:vf_matches',
          map: new Map(rows.map((r) => [r.fixture_key, r.score])),
        };
      }
    }
  }

  // Fall back to local 7-day rolling JSON
  const localPath = path.join(os.homedir(), '.my-sb-ai-data', 'results', `${dateISO}.json`);
  if (fs.existsSync(localPath)) {
    const parsed = JSON.parse(fs.readFileSync(localPath, 'utf8'));
    const map = new Map();
    for (const r of parsed.matches || []) {
      const fk = buildFixtureKey(r.league, r.match_date, r.match_time, r.home_team, r.away_team);
      map.set(fk, r.score);
    }
    return { source: `local:${localPath}`, map };
  }

  return { source: 'none', map: new Map() };
}

async function main() {
  const targetDate = process.argv[2] || '2026-12-27';
  console.log(`[ParityCheck] Checking England - Virtual on ${targetDate} against live SportyBet...`);
  const liveSample = await fetchSportyBetSample(targetDate);
  const { source, map } = await loadStoredMap(targetDate);

  let matched = 0;
  let scoreMismatch = 0;
  let missing = 0;
  const mismatches = [];

  for (const ev of liveSample) {
    if (!map.has(ev.fixture_key)) {
      missing++;
      continue;
    }
    const storedScore = map.get(ev.fixture_key);
    if (storedScore === ev.score) {
      matched++;
    } else {
      scoreMismatch++;
      mismatches.push({ ...ev, storedScore });
    }
  }

  console.log(
    JSON.stringify(
      {
        date: targetDate,
        storedSource: source,
        sportyBetSampleCount: liveSample.length,
        exactMatches: matched,
        scoreMismatches: scoreMismatch,
        missingInStore: missing,
        parityPct:
          liveSample.length > 0
            ? Number(((matched / liveSample.length) * 100).toFixed(2))
            : 0,
        mismatches: mismatches.slice(0, 5),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error('[ParityCheck] Error:', err.message);
  process.exit(1);
});
