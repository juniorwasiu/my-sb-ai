'use strict';

/**
 * SportyBet vFootball File-Based Real-Time & 7-Day Rolling Scraper
 * Located inside: C:\Users\HP\Documents\sb\my ai\scraper\index.js
 *
 * - Polls LIVE playing matches & upcoming odds in real time (every 5s) -> scraper/data/live_matches.json
 * - Polls completed FT & HT results (every 15s) -> scraper/data/results/YYYY-MM-DD.json
 * - Backfills the last 7 days (today + 6 previous days) on startup
 * - Automatically deletes any daily file or cached entry older than 7 days
 * - Zero database required, zero Chromium RAM overhead (pure factsCenter JSON API)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_DATA_DIR = path.join(os.homedir(), '.my-sb-ai-data');
const DATA_DIR = process.env.SCRAPER_DATA_DIR
  ? path.resolve(process.env.SCRAPER_DATA_DIR)
  : DEFAULT_DATA_DIR;
const RESULTS_DIR = path.join(DATA_DIR, 'results');
const LIVE_FILE = path.join(DATA_DIR, 'live_matches.json');
const ODDS_CACHE_FILE = path.join(DATA_DIR, 'odds_cache.json');
const STATUS_FILE = path.join(DATA_DIR, 'status.json');

const RETENTION_DAYS = 7;
const LIVE_POLL_INTERVAL_MS = 10000;
const RESULTS_POLL_INTERVAL_MS = 20000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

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

const TOURNAMENT_ID_TO_LEAGUE = {
  'sv:league:1': 'England - Virtual',
  'sv:league:2': 'Spain - Virtual',
  'sv:league:3': 'Italy - Virtual',
  'sv:league:4': 'Germany - Virtual',
  'sv:league:5': 'France - Virtual',
};

// Team codes that appear in two leagues (mon: Monza/Monaco, lev: Levante/Leverkusen)
const AMBIGUOUS_TEAM_CODES = new Set(['mon', 'lev']);

const LEAGUE_TEAMS = {
  'England - Virtual': [
    'ars', 'ast', 'bha', 'bla', 'bou', 'bre', 'bur', 'car', 'che', 'cov',
    'cry', 'der', 'eve', 'for', 'ful', 'hul', 'ips', 'lee', 'lei', 'liv',
    'lut', 'man', 'mci', 'mid', 'mil', 'mun', 'new', 'nfo', 'nor', 'pre',
    'qpr', 'she', 'sou', 'sto', 'sun', 'swa', 'tot', 'wat', 'wba', 'whu',
    'wol',
  ],
  'Spain - Virtual': [
    'ala', 'alb', 'alm', 'atm', 'bil', 'cad', 'cel', 'eib', 'elc', 'eld',
    'esp', 'fcb', 'fer', 'get', 'gir', 'gra', 'hue', 'leg', 'lev', 'lpa',
    'mal', 'mcf', 'mir', 'osa', 'ovi', 'rac', 'ray', 'rbb', 'rcd', 'rma',
    'rso', 'sev', 'spo', 'ten', 'vcf', 'vil', 'vll', 'zar',
  ],
  'Italy - Virtual': [
    'acm', 'ata', 'bar', 'bfc', 'cag', 'cat', 'cit', 'com', 'cos', 'cre',
    'emp', 'fio', 'fro', 'gen', 'int', 'juv', 'laz', 'lec', 'mod', 'mon',
    'nap', 'pal', 'par', 'pis', 'reg', 'rom', 'sal', 'sam', 'sas', 'spe',
    'sud', 'tor', 'udi', 'usc', 'ven', 'ver',
  ],
  'France - Virtual': [
    'aja', 'amo', 'ang', 'ass', 'aux', 'b29', 'bas', 'bor', 'cae', 'clt',
    'dij', 'dun', 'gre', 'gui', 'hac', 'lav', 'leh', 'len', 'lil', 'lor',
    'lyo', 'mar', 'met', 'mon', 'mtp', 'nan', 'nce', 'nim', 'olm', 'pau',
    'pfc', 'psg', 'que', 'rei', 'ren', 'rod', 'ste', 'str', 'tou', 'tro',
    'val',
  ],
  'Germany - Virtual': [
    'aug', 'bie', 'bmg', 'bmu', 'boc', 'bra', 'bvb', 'dar', 'dsc', 'elv',
    'fca', 'fch', 'fur', 'han', 'hdh', 'her', 'hol', 'hsv', 'kai', 'kar',
    'koe', 'lev', 'mag', 'mai', 'nur', 'osn', 'pad', 'rbl', 'ros', 'scf',
    'sch', 'sge', 'stp', 'sve', 'svw', 'tsg', 'ulm', 'uni', 'vfb', 'wei',
    'wob',
  ],
};

function ensureDirs() {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
}

function writeJsonAtomic(filePath, data) {
  const payload = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.renameSync(tmpPath, filePath);
        return;
      } catch (err) {
        if (attempt === 2) throw err;
      }
    }
  } catch {
    // Fallback on Windows when another process briefly holds a read handle (EPERM/EBUSY)
    try {
      fs.writeFileSync(filePath, payload, 'utf8');
    } catch (writeErr) {
      console.warn(`[FileWrite] Transient write warning for ${path.basename(filePath)}:`, writeErr.message);
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatTime(date) {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function getAllowedSevenDaySet(now = new Date()) {
  const dates = [];
  for (let i = 0; i < RETENTION_DAYS; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    dates.push(toISODate(d));
  }
  return dates;
}

function detectLeague(fallbackLeague = '', homeTeam = '', awayTeam = '', tournamentId = '') {
  // 1. Trust SportyBet tournamentId (sv:league:1..5) FIRST
  const tid = String(tournamentId || '').trim().toLowerCase();
  if (tid && TOURNAMENT_ID_TO_LEAGUE[tid]) {
    return TOURNAMENT_ID_TO_LEAGUE[tid];
  }

  // 2. Trust explicit category / fallbackLeague name next
  const lower = String(fallbackLeague || '').trim().toLowerCase();
  if (lower && TOURNAMENT_ID_TO_LEAGUE[lower]) return TOURNAMENT_ID_TO_LEAGUE[lower];
  if (lower.includes('england')) return 'England - Virtual';
  if (lower.includes('spain')) return 'Spain - Virtual';
  if (lower.includes('italy')) return 'Italy - Virtual';
  if (lower.includes('germany')) return 'Germany - Virtual';
  if (lower.includes('france')) return 'France - Virtual';

  // 3. Fall back to LEAGUE_TEAMS lookup, avoiding ambiguous single-team collisions
  const h = String(homeTeam).trim().toLowerCase();
  const a = String(awayTeam).trim().toLowerCase();

  for (const [league, teams] of Object.entries(LEAGUE_TEAMS)) {
    if (teams.includes(h) && teams.includes(a)) return league;
  }
  for (const [league, teams] of Object.entries(LEAGUE_TEAMS)) {
    const hMatch = h && !AMBIGUOUS_TEAM_CODES.has(h) && teams.includes(h);
    const aMatch = a && !AMBIGUOUS_TEAM_CODES.has(a) && teams.includes(a);
    if (hMatch || aMatch) return league;
  }
  for (const [league, teams] of Object.entries(LEAGUE_TEAMS)) {
    if ((h && teams.includes(h)) || (a && teams.includes(a))) return league;
  }

  return fallbackLeague || 'England - Virtual';
}

function extractOdds(markets) {
  if (!Array.isArray(markets) || markets.length === 0) return null;
  const odds = {};

  const m1x2 = markets.find((m) => String(m.id) === '1' || m.name === '1X2');
  if (m1x2 && Array.isArray(m1x2.outcomes) && m1x2.outcomes.length >= 3) {
    const out1 = m1x2.outcomes.find((o) => String(o.id) === '1' || o.desc === 'Home') || m1x2.outcomes[0];
    const outX = m1x2.outcomes.find((o) => String(o.id) === '2' || o.desc === 'Draw') || m1x2.outcomes[1];
    const out2 = m1x2.outcomes.find((o) => String(o.id) === '3' || o.desc === 'Away') || m1x2.outcomes[2];
    const o1 = parseFloat(out1?.odds);
    const oX = parseFloat(outX?.odds);
    const o2 = parseFloat(out2?.odds);
    if (!Number.isNaN(o1)) odds.home_win = o1;
    if (!Number.isNaN(oX)) odds.draw = oX;
    if (!Number.isNaN(o2)) odds.away_win = o2;
  }

  const mOU =
    markets.find((m) => String(m.id) === '18' && m.specifier === 'total=2.5') ||
    markets.find((m) => String(m.id) === '18' && m.favourite === 1) ||
    markets.find((m) => String(m.id) === '18');

  if (mOU && Array.isArray(mOU.outcomes) && mOU.outcomes.length >= 2) {
    const lineMatch = String(mOU.specifier || '2.5').match(/(\d+(?:\.\d+)?)/);
    if (lineMatch) odds.goals_line = parseFloat(lineMatch[1]);
    const overOut = mOU.outcomes.find((o) => String(o.desc || '').startsWith('Over')) || mOU.outcomes[0];
    const underOut = mOU.outcomes.find((o) => String(o.desc || '').startsWith('Under')) || mOU.outcomes[1];
    const ov = parseFloat(overOut?.odds);
    const un = parseFloat(underOut?.odds);
    if (!Number.isNaN(ov)) odds.over = ov;
    if (!Number.isNaN(un)) odds.under = un;
  }

  // Over/Under 1.5 (marketId 18, specifier total=1.5)
  const mOU15 = markets.find(
    (m) => String(m.id) === '18' && String(m.specifier || '').toLowerCase() === 'total=1.5',
  );
  if (mOU15 && Array.isArray(mOU15.outcomes) && mOU15.outcomes.length >= 2) {
    const over15 = mOU15.outcomes.find((o) => /over/i.test(String(o.desc || ''))) || mOU15.outcomes[0];
    const under15 = mOU15.outcomes.find((o) => /under/i.test(String(o.desc || ''))) || mOU15.outcomes[1];
    const ov15 = parseFloat(over15?.odds);
    const un15 = parseFloat(under15?.odds);
    if (!Number.isNaN(ov15)) odds.over_1_5 = ov15;
    if (!Number.isNaN(un15)) odds.under_1_5 = un15;
  }

  // Home Team Over/Under 1.5 (marketId 19, specifier total=1.5)
  const mHome15 = markets.find(
    (m) => String(m.id) === '19' && String(m.specifier || '').toLowerCase() === 'total=1.5',
  );
  if (mHome15 && Array.isArray(mHome15.outcomes) && mHome15.outcomes.length >= 2) {
    const ho = mHome15.outcomes.find((o) => /over/i.test(String(o.desc || ''))) || mHome15.outcomes[0];
    const hu = mHome15.outcomes.find((o) => /under/i.test(String(o.desc || ''))) || mHome15.outcomes[1];
    const hov = parseFloat(ho?.odds);
    const hun = parseFloat(hu?.odds);
    if (!Number.isNaN(hov)) odds.home_over_1_5 = hov;
    if (!Number.isNaN(hun)) odds.home_under_1_5 = hun;
  }

  // Away Team Over/Under 1.5 (marketId 20, specifier total=1.5)
  const mAway15 = markets.find(
    (m) => String(m.id) === '20' && String(m.specifier || '').toLowerCase() === 'total=1.5',
  );
  if (mAway15 && Array.isArray(mAway15.outcomes) && mAway15.outcomes.length >= 2) {
    const ao = mAway15.outcomes.find((o) => /over/i.test(String(o.desc || ''))) || mAway15.outcomes[0];
    const au = mAway15.outcomes.find((o) => /under/i.test(String(o.desc || ''))) || mAway15.outcomes[1];
    const aov = parseFloat(ao?.odds);
    const aun = parseFloat(au?.odds);
    if (!Number.isNaN(aov)) odds.away_over_1_5 = aov;
    if (!Number.isNaN(aun)) odds.away_under_1_5 = aun;
  }

  // Double Chance (marketId 10): 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away)
  const mDC = markets.find((m) => String(m.id) === '10' || String(m.name || '').toLowerCase() === 'double chance');
  if (mDC && Array.isArray(mDC.outcomes) && mDC.outcomes.length >= 2) {
    const out1X = mDC.outcomes.find((o) => String(o.id) === '9' || /1x|home or draw/i.test(String(o.desc || '')));
    const out12 = mDC.outcomes.find((o) => String(o.id) === '10' || /12|home or away/i.test(String(o.desc || '')));
    const outX2 = mDC.outcomes.find((o) => String(o.id) === '11' || /x2|draw or away/i.test(String(o.desc || '')));
    const o1X = parseFloat(out1X?.odds);
    const o12 = parseFloat(out12?.odds);
    const oX2 = parseFloat(outX2?.odds);
    if (!Number.isNaN(o1X)) odds.dc_1x = o1X;
    if (!Number.isNaN(o12)) odds.dc_12 = o12;
    if (!Number.isNaN(oX2)) odds.dc_x2 = oX2;
  }

  // GG/NG (marketId 29)
  const mGG = markets.find((m) => String(m.id) === '29' || /gg\/ng|both teams/i.test(String(m.name || '')));
  if (mGG && Array.isArray(mGG.outcomes) && mGG.outcomes.length >= 2) {
    const outGG = mGG.outcomes.find((o) => String(o.id) === '74' || /^(yes|gg)$/i.test(String(o.desc || '').trim()));
    const outNG = mGG.outcomes.find((o) => String(o.id) === '76' || /^(no|ng)$/i.test(String(o.desc || '').trim()));
    const oGG = parseFloat(outGG?.odds);
    const oNG = parseFloat(outNG?.odds);
    if (!Number.isNaN(oGG)) odds.gg = oGG;
    if (!Number.isNaN(oNG)) odds.ng = oNG;
  }

  return Object.keys(odds).length > 0 ? odds : null;
}

// Rolling in-memory + disk odds cache so finished results keep their pre-match odds
let oddsCache = {};

function loadOddsCache() {
  oddsCache = readJsonSafe(ODDS_CACHE_FILE, {});
}

function saveOddsCache(allowedDates) {
  const allowedSet = new Set(allowedDates);
  const pruned = {};
  for (const [k, v] of Object.entries(oddsCache)) {
    if (v && v.match_date && allowedSet.has(v.match_date)) {
      pruned[k] = v;
    }
  }
  oddsCache = pruned;
  writeJsonAtomic(ODDS_CACHE_FILE, oddsCache);
}

function rememberOdds(match) {
  if (!match.odds) return;
  const entry = {
    odds: match.odds,
    match_date: match.match_date,
  };
  if (match.game_id) oddsCache[match.game_id] = entry;
  if (match.home_team && match.away_team && match.match_time) {
    oddsCache[`${match.match_date}|${match.home_team}|${match.away_team}|${match.match_time}`] = entry;
  }
}

function lookupOdds(gameId, dateISO, home, away, time) {
  return (
    oddsCache[gameId]?.odds ||
    oddsCache[`${dateISO}|${home}|${away}|${time}`]?.odds ||
    null
  );
}

function assignRoundPositions(records) {
  const groups = new Map();
  for (const r of records) {
    const key = `${r.league}|${r.match_date}|${r.match_time}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.home_team.localeCompare(b.home_team) || a.game_id.localeCompare(b.game_id));
    list.forEach((item, idx) => {
      item.position = idx + 1;
      item.round_size = list.length;
    });
  }
  return records;
}

/**
 * Deletes any daily result files older than the 7-day rolling window (today + 6 previous days).
 */
function pruneOldFiles() {
  ensureDirs();
  const allowedDates = getAllowedSevenDaySet();
  const allowedSet = new Set(allowedDates);
  let removedFiles = 0;

  for (const file of fs.readdirSync(RESULTS_DIR)) {
    if (!file.endsWith('.json')) continue;
    const dateISO = file.replace(/\.json$/, '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO) || !allowedSet.has(dateISO)) {
      try {
        fs.unlinkSync(path.join(RESULTS_DIR, file));
        removedFiles++;
        console.log(`[7-Day Pruner] Removed expired result file: ${file}`);
      } catch (err) {
        console.warn(`[7-Day Pruner] Failed removing ${file}:`, err.message);
      }
    }
  }

  saveOddsCache(allowedDates);
  return { allowedDates, removedFiles };
}

/**
 * Polls LIVE playing matches (real-time score + clock) and upcoming fixtures + odds.
 */
async function pollLiveAndUpcoming() {
  ensureDirs();
  const now = new Date();
  const todayISO = toISODate(now);
  const livePlaying = [];
  const upcoming = [];
  const seenLiveIds = new Set();
  const seenUpcomingIds = new Set();

  let liveFetchOk = false;
  let upcomingFetchOk = false;

  // 1. Real-time LIVE playing matches (liveOrPrematchEvents) with 1X2 (1), O/U (18), DC (10), GG/NG (29)
  try {
    const liveUrl = `https://www.sportybet.com/api/ng/factsCenter/liveOrPrematchEvents?sportId=sr%3Asport%3A202120001&marketId=1%2C18%2C10%2C29&pageSize=100&pageNum=1&_t=${Date.now()}`;
    const res = await fetch(liveUrl, {
      headers: SPORTYBET_HEADERS,
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      liveFetchOk = true;
      const json = await res.json();
      const tournaments = Array.isArray(json?.data)
        ? json.data
        : json?.data?.tournaments || [];

      for (const t of tournaments) {
        const tId = String(t.id || '').trim();
        for (const ev of t.events || []) {
          const gameId = String(ev.gameId || '').trim();
          const home = String(ev.homeTeamName || '').trim();
          const away = String(ev.awayTeamName || '').trim();
          if (!gameId || !home || !away) continue;

          const startDt = ev.estimateStartTime ? new Date(ev.estimateStartTime) : now;
          const matchDate = toISODate(startDt);
          const matchTime = formatTime(startDt);
          const catName = t.categoryName || ev.sport?.category?.name || '';
          const evTournamentId = tId || String(ev.sport?.category?.tournament?.id || '').trim();
          const league = detectLeague(catName, home, away, evTournamentId);
          const rawScore = ev.setScore ? String(ev.setScore).trim().replace(/\s+/g, '').replace(':', '-') : null;
          const htRaw = Array.isArray(ev.gameScore) && ev.gameScore[0] ? String(ev.gameScore[0]).trim() : '';
          const htScore = /^\d+\s*[:\-]\s*\d+$/.test(htRaw) ? htRaw.replace(/\s+/g, '').replace(':', '-') : null;
          const matchStatus = String(ev.matchStatus || '').trim();
          const playedSeconds = ev.playedSeconds ? String(ev.playedSeconds).trim() : null;
          const odds = extractOdds(ev.markets) || lookupOdds(gameId, matchDate, home, away, matchTime);

          const isLive =
            matchStatus &&
            matchStatus.toLowerCase() !== 'not start' &&
            matchStatus.toLowerCase() !== 'ended';

          const record = {
            event_id: String(ev.eventId || '').trim() || undefined,
            game_id: gameId,
            league,
            match_date: matchDate,
            match_time: matchTime,
            home_team: home,
            away_team: away,
            score: rawScore,
            ht_score: htScore,
            match_status: matchStatus || (isLive ? 'LIVE' : 'UPCOMING'),
            played_seconds: playedSeconds,
            status: isLive ? 'LIVE' : 'UPCOMING',
            odds,
            updated_at: now.toISOString(),
          };

          rememberOdds(record);

          if (isLive) {
            if (!seenLiveIds.has(gameId)) {
              seenLiveIds.add(gameId);
              livePlaying.push(record);
            }
          } else if (!seenUpcomingIds.has(gameId)) {
            seenUpcomingIds.add(gameId);
            upcoming.push(record);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[LivePoll] liveOrPrematchEvents warning:', err.message);
  }

  // 2. Upcoming matches & pre-match 1X2 (1), O/U 1.5/2.5 (18), DC (10), Home/Away 1.5 (19,20), GG/NG (29) odds
  try {
    for (let pageNum = 1; pageNum <= 4; pageNum++) {
      const upUrl = `https://www.sportybet.com/api/ng/factsCenter/pcUpcomingEvents?sportId=sr%3Asport%3A202120001&marketId=1%2C18%2C10%2C19%2C20%2C29&pageSize=100&pageNum=${pageNum}&_t=${Date.now()}`;
      const res = await fetch(upUrl, {
        headers: SPORTYBET_HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) break;
      upcomingFetchOk = true;
      const json = await res.json();
      const tournaments = json?.data?.tournaments || [];
      let pageEvents = 0;

      for (const t of tournaments) {
        const tId = String(t.id || '').trim();
        for (const ev of t.events || []) {
          pageEvents++;
          const gameId = String(ev.gameId || '').trim();
          const home = String(ev.homeTeamName || '').trim();
          const away = String(ev.awayTeamName || '').trim();
          if (!gameId || !home || !away || seenLiveIds.has(gameId)) continue;

          const startDt = ev.estimateStartTime ? new Date(ev.estimateStartTime) : now;
          const matchDate = toISODate(startDt);
          const matchTime = formatTime(startDt);
          const catName = t.categoryName || ev.sport?.category?.name || '';
          const evTournamentId = tId || String(ev.sport?.category?.tournament?.id || '').trim();
          const league = detectLeague(catName, home, away, evTournamentId);
          const odds = extractOdds(ev.markets);

          const record = {
            event_id: String(ev.eventId || '').trim() || undefined,
            game_id: gameId,
            league,
            match_date: matchDate,
            match_time: matchTime,
            home_team: home,
            away_team: away,
            score: null,
            ht_score: null,
            match_status: 'Not start',
            played_seconds: null,
            status: 'UPCOMING',
            odds,
            updated_at: now.toISOString(),
          };

          rememberOdds(record);

          if (!seenUpcomingIds.has(gameId)) {
            seenUpcomingIds.add(gameId);
            upcoming.push(record);
          }
        }
      }
      if (pageEvents < 100) break;
    }
  } catch (err) {
    console.warn('[LivePoll] pcUpcomingEvents warning:', err.message);
  }

  livePlaying.sort((a, b) => a.league.localeCompare(b.league) || a.match_time.localeCompare(b.match_time) || a.home_team.localeCompare(b.home_team));
  upcoming.sort((a, b) => a.match_time.localeCompare(b.match_time) || a.league.localeCompare(b.league) || a.home_team.localeCompare(b.home_team));

  assignRoundPositions(livePlaying);
  assignRoundPositions(upcoming);

  // Preserve previous non-empty live/upcoming list on transient SportyBet blips,
  // but track last_fresh_at separately so prolonged outages are never masked.
  const prevFeed = readJsonSafe(LIVE_FILE, null);
  const prevFreshIso = prevFeed?.last_fresh_at || prevFeed?.updated_at || null;
  const prevAgeMs = prevFreshIso
    ? Date.now() - Date.parse(prevFreshIso)
    : Number.MAX_SAFE_INTEGER;
  const canReusePrev = prevAgeMs < 90_000;

  const hasFreshData = livePlaying.length > 0 || upcoming.length > 0;
  const lastFreshAt = hasFreshData ? now.toISOString() : prevFreshIso;

  const finalLive =
    livePlaying.length > 0
      ? livePlaying
      : canReusePrev && Array.isArray(prevFeed?.live_matches)
        ? prevFeed.live_matches
        : [];

  const finalUpcoming =
    upcoming.length > 0
      ? upcoming
      : canReusePrev && Array.isArray(prevFeed?.upcoming_matches)
        ? prevFeed.upcoming_matches
        : [];

  const payload = {
    updated_at: now.toISOString(),
    last_fresh_at: lastFreshAt,
    live_fetch_ok: liveFetchOk,
    upcoming_fetch_ok: upcomingFetchOk,
    stale: !hasFreshData,
    today: todayISO,
    live_count: finalLive.length,
    upcoming_count: finalUpcoming.length,
    live_matches: finalLive,
    upcoming_matches: finalUpcoming,
  };

  writeJsonAtomic(LIVE_FILE, payload);
  return payload;
}

function buildResultKey(item) {
  return `${String(item.league || '').toLowerCase()}|${item.match_date}|${item.match_time}|${String(item.home_team || '').toLowerCase()}|${String(item.away_team || '').toLowerCase()}`;
}

/**
 * Fetches completed results for a single YYYY-MM-DD date across all 5 virtual leagues
 * and merges them into scraper/data/results/YYYY-MM-DD.json.
 * Paces league/page fetches gently so cloud/VPS IPs are not rate-limited by SportyBet.
 */
async function syncResultsForDate(dateISO, maxPagesPerLeague = 10) {
  ensureDirs();
  const [y, m, d] = dateISO.split('-').map(Number);
  const startMs = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  const endMs = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();

  const filePath = path.join(RESULTS_DIR, `${dateISO}.json`);
  const existing = readJsonSafe(filePath, { date: dateISO, updated_at: null, count: 0, matches: [] });
  const byKey = new Map();
  for (const item of existing.matches || []) {
    if (item.game_id && item.home_team && item.away_team) {
      byKey.set(buildResultKey(item), item);
    }
  }

  const allFetched = [];

  for (const { tournamentId, league: defaultLeague } of VIRTUAL_LEAGUES) {
    let consecutiveFailures = 0;

    for (let pageNum = 1; pageNum <= maxPagesPerLeague; pageNum++) {
      let json = null;
      let lastErr = null;

      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const url = `https://www.sportybet.com/api/ng/factsCenter/eventResultList?pageNum=${pageNum}&pageSize=100&sportId=sr%3Asport%3A202120001&tournamentId=${encodeURIComponent(tournamentId)}&startTime=${startMs}&endTime=${endMs}&_t=${Date.now()}`;
          const res = await fetch(url, {
            headers: SPORTYBET_HEADERS,
            signal: AbortSignal.timeout(12000),
          });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          json = await res.json();
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          }
        }
      }

      if (lastErr || !json) {
        consecutiveFailures++;
        console.warn(
          `[ResultsPoll] ${defaultLeague} ${dateISO} page ${pageNum} failed after retries:`,
          lastErr ? lastErr.message : 'empty response',
        );
        if (consecutiveFailures >= 2) break;
        continue;
      }

      consecutiveFailures = 0;
      const tournaments = json?.data?.tournaments || [];
      if (!tournaments.length) break;

      let pageCount = 0;
      for (const t of tournaments) {
        const tId = String(t.id || tournamentId).trim();
        for (const ev of t.events || []) {
          pageCount++;
          const gameId = String(ev.gameId || '').trim();
          const rawScore = String(ev.setScore || '').trim();
          if (!gameId || !rawScore || !/^\d+\s*[:\-]\s*\d+$/.test(rawScore)) continue;

          const score = rawScore.replace(/\s+/g, '').replace(':', '-');
          const htRaw =
            (Array.isArray(ev.gameScore) && ev.gameScore[0] ? String(ev.gameScore[0]).trim() : '') ||
            (Array.isArray(ev.regularTimeScore) && ev.regularTimeScore[0]
              ? String(ev.regularTimeScore[0]).trim()
              : '');
          const htScore = /^\d+\s*[:\-]\s*\d+$/.test(htRaw)
            ? htRaw.replace(/\s+/g, '').replace(':', '-')
            : null;

          const home = String(ev.homeTeamName || '').trim();
          const away = String(ev.awayTeamName || '').trim();
          const catName = t.categoryName || ev.sport?.category?.name || defaultLeague;
          const league = detectLeague(catName, home, away, tId);

          const startDt = ev.estimateStartTime ? new Date(ev.estimateStartTime) : new Date(startMs);
          const matchDate = toISODate(startDt);
          const matchTime = formatTime(startDt);

          if (matchDate !== dateISO) continue;

          const key = `${league.toLowerCase()}|${matchDate}|${matchTime}|${home.toLowerCase()}|${away.toLowerCase()}`;
          const prev = byKey.get(key);
          const odds = prev?.odds || lookupOdds(gameId, matchDate, home, away, matchTime) || null;

          allFetched.push({
            game_id: gameId,
            league,
            match_date: matchDate,
            match_time: matchTime,
            home_team: home,
            away_team: away,
            score,
            ht_score: htScore,
            odds,
            status: 'COMPLETED',
          });
        }
      }
      if (pageCount < 100) break;
      await new Promise((r) => setTimeout(r, 120));
    }

    await new Promise((r) => setTimeout(r, 150));
  }

  let newlyAdded = 0;

  for (const m of allFetched) {
    const key = buildResultKey(m);
    if (!byKey.has(key)) newlyAdded++;
    byKey.set(key, m);
  }

  const merged = Array.from(byKey.values()).sort(
    (a, b) =>
      b.match_time.localeCompare(a.match_time) ||
      a.league.localeCompare(b.league) ||
      a.home_team.localeCompare(b.home_team),
  );
  assignRoundPositions(merged);

  writeJsonAtomic(filePath, {
    date: dateISO,
    updated_at: new Date().toISOString(),
    count: merged.length,
    matches: merged,
  });

  return { date: dateISO, total: merged.length, newlyAdded };
}

function updateStatusFile(extra = {}) {
  ensureDirs();
  const allowedDates = getAllowedSevenDaySet();
  const live = readJsonSafe(LIVE_FILE, { live_count: 0, upcoming_count: 0, updated_at: null });
  const days = allowedDates.map((date) => {
    const dayData = readJsonSafe(path.join(RESULTS_DIR, `${date}.json`), null);
    return {
      date,
      count: dayData?.count || 0,
      updated_at: dayData?.updated_at || null,
    };
  });
  const totalResults = days.reduce((acc, d) => acc + d.count, 0);

  const status = {
    running: true,
    retention_days: RETENTION_DAYS,
    window_start: allowedDates[allowedDates.length - 1],
    window_end: allowedDates[0],
    live_count: live.live_count || 0,
    upcoming_count: live.upcoming_count || 0,
    last_live_poll: live.updated_at,
    last_fresh_at: live.last_fresh_at || live.updated_at || null,
    stale: Boolean(live.stale),
    total_results_7d: totalResults,
    days,
    updated_at: new Date().toISOString(),
    ...extra,
  };
  writeJsonAtomic(STATUS_FILE, status);
  return status;
}

async function runBackfillSevenDays() {
  const { allowedDates } = pruneOldFiles();
  console.log(`[Scraper] Syncing 7-day rolling window: ${allowedDates[allowedDates.length - 1]} to ${allowedDates[0]}`);
  for (let i = 0; i < allowedDates.length; i++) {
    const dateISO = allowedDates[i];
    const res = await syncResultsForDate(dateISO, 15);
    console.log(`[Scraper] Results ${dateISO}: ${res.total} matches (+${res.newlyAdded} new)`);
    updateStatusFile();
    if (i < allowedDates.length - 1) {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
}

let isHealingHistory = false;

/**
 * Periodically heals any past day in the 7-day window that is missing or incomplete
 * (e.g. after a transient SportyBet rate limit during container boot).
 */
async function healIncompletePastDays() {
  if (isHealingHistory) return;
  isHealingHistory = true;
  try {
    const { allowedDates } = pruneOldFiles();
    // Skip index 0 (today, still in progress); check the 6 completed past days
    for (let i = 1; i < allowedDates.length; i++) {
      const dateISO = allowedDates[i];
      const existing = readJsonSafe(path.join(RESULTS_DIR, `${dateISO}.json`), null);
      const count = existing?.count || 0;
      if (count < 1600) {
        const res = await syncResultsForDate(dateISO, 15);
        console.log(`[HistoryHeal] ${dateISO}: ${count} -> ${res.total} matches (+${res.newlyAdded} new)`);
        updateStatusFile();
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  } catch (err) {
    console.warn('[HistoryHeal] Error:', err.message);
  } finally {
    isHealingHistory = false;
  }
}

let isLivePolling = false;
let isResultsPolling = false;

async function safeLiveTick() {
  if (isLivePolling) return;
  isLivePolling = true;
  try {
    const res = await pollLiveAndUpcoming();
    updateStatusFile();
    console.log(`[LivePoll] LIVE: ${res.live_count} | UPCOMING: ${res.upcoming_count} (${res.updated_at})`);
  } catch (err) {
    console.warn('[LivePoll] Tick error (will retry next cycle):', err.message);
  } finally {
    isLivePolling = false;
  }
}

async function safeResultsTick() {
  if (isResultsPolling) return;
  isResultsPolling = true;
  try {
    const now = new Date();
    const { allowedDates } = pruneOldFiles();
    const todayISO = allowedDates[0];
    const res = await syncResultsForDate(todayISO, 3);

    // During the first 15 minutes past midnight, also sync yesterday so 23:55-23:59 matches are never lost
    const minutesSinceMidnight = now.getHours() * 60 + now.getMinutes();
    if (minutesSinceMidnight < 15 && allowedDates.length >= 2) {
      const yesterdayISO = allowedDates[1];
      const yRes = await syncResultsForDate(yesterdayISO, 3);
      if (yRes.newlyAdded > 0) {
        console.log(`[ResultsPoll] Midnight rollover (${yesterdayISO}): ${yRes.total} total (+${yRes.newlyAdded} new)`);
      }
    }

    updateStatusFile();
    if (res.newlyAdded > 0) {
      console.log(`[ResultsPoll] Today (${todayISO}): ${res.total} total (+${res.newlyAdded} new)`);
    }
  } catch (err) {
    console.warn('[ResultsPoll] Tick error (will retry next cycle):', err.message);
  } finally {
    isResultsPolling = false;
  }
}

async function main() {
  ensureDirs();
  loadOddsCache();
  const onceMode = process.argv.includes('--once');

  console.log('===============================================================');
  console.log('SportyBet 7-Day Rolling File Scraper (my ai/scraper)');
  console.log('Data folder:', DATA_DIR);
  console.log('===============================================================');

  pruneOldFiles();
  await safeLiveTick();
  await runBackfillSevenDays();

  if (onceMode) {
    console.log('[Scraper] --once completed. Exiting.');
    return;
  }

  setInterval(safeLiveTick, LIVE_POLL_INTERVAL_MS);
  setInterval(safeResultsTick, RESULTS_POLL_INTERVAL_MS);
  setInterval(healIncompletePastDays, 5 * 60 * 1000);
  setInterval(() => {
    pruneOldFiles();
    updateStatusFile();
  }, PRUNE_INTERVAL_MS);

  console.log(`[Scraper] Running continuously: Live poll every ${LIVE_POLL_INTERVAL_MS / 1000}s, Results every ${RESULTS_POLL_INTERVAL_MS / 1000}s.`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Scraper] Fatal error:', err);
    process.exit(1);
  });
}

module.exports = {
  pollLiveAndUpcoming,
  syncResultsForDate,
  pruneOldFiles,
  updateStatusFile,
  getAllowedSevenDaySet,
};
