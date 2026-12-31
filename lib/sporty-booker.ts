import { readLiveFeed } from "@/lib/scraper-store";
import {
  recordTrackedBooking,
  type BookingSource,
} from "@/lib/booking-tracker";

export type SportyRegion = "ng" | "gh" | "ke" | "tz" | "ug" | "zm";

export const VFOOTBALL_SPORT_ID = "sr:sport:202120001";
export const VALID_REGIONS: readonly SportyRegion[] = [
  "ng",
  "gh",
  "ke",
  "tz",
  "ug",
  "zm",
];

const TOURNAMENT_ID_TO_LEAGUE: Record<string, string> = {
  "sv:league:1": "England - Virtual",
  "sv:league:2": "Spain - Virtual",
  "sv:league:3": "Italy - Virtual",
  "sv:league:4": "Germany - Virtual",
  "sv:league:5": "France - Virtual",
};

const AMBIGUOUS_TEAM_CODES = new Set(["mon", "lev"]);

const LEAGUE_TEAMS: Record<string, string[]> = {
  "England - Virtual": [
    "ars", "ast", "bha", "bla", "bou", "bre", "bur", "car", "che", "cov",
    "cry", "der", "eve", "for", "ful", "hul", "ips", "lee", "lei", "liv",
    "lut", "man", "mci", "mid", "mil", "mun", "new", "nfo", "nor", "pre",
    "qpr", "she", "sou", "sto", "sun", "swa", "tot", "wat", "wba", "whu",
    "wol",
  ],
  "Spain - Virtual": [
    "ala", "alb", "alm", "atm", "bil", "cad", "cel", "eib", "elc", "eld",
    "esp", "fcb", "fer", "get", "gir", "gra", "hue", "leg", "lev", "lpa",
    "mal", "mcf", "mir", "osa", "ovi", "rac", "ray", "rbb", "rcd", "rma",
    "rso", "sev", "spo", "ten", "vcf", "vil", "vll", "zar",
  ],
  "Italy - Virtual": [
    "acm", "ata", "bar", "bfc", "cag", "cat", "cit", "com", "cos", "cre",
    "emp", "fio", "fro", "gen", "int", "juv", "laz", "lec", "mod", "mon",
    "nap", "pal", "par", "pis", "reg", "rom", "sal", "sam", "sas", "spe",
    "sud", "tor", "udi", "usc", "ven", "ver",
  ],
  "France - Virtual": [
    "aja", "amo", "ang", "ass", "aux", "b29", "bas", "bor", "cae", "clt",
    "dij", "dun", "gre", "gui", "hac", "lav", "leh", "len", "lil", "lor",
    "lyo", "mar", "met", "mon", "mtp", "nan", "nce", "nim", "olm", "pau",
    "pfc", "psg", "que", "rei", "ren", "rod", "ste", "str", "tou", "tro",
    "val",
  ],
  "Germany - Virtual": [
    "aug", "bie", "bmg", "bmu", "boc", "bra", "bvb", "dar", "dsc", "elv",
    "fca", "fch", "fur", "han", "hdh", "her", "hol", "hsv", "kai", "kar",
    "koe", "lev", "mag", "mai", "nur", "osn", "pad", "rbl", "ros", "scf",
    "sch", "sge", "stp", "sve", "svw", "tsg", "ulm", "uni", "vfb", "wei",
    "wob",
  ],
};

interface RawSportyOutcome {
  id?: string;
  odds?: string | number;
  isActive?: number;
  desc?: string;
}

interface RawSportyMarket {
  id?: string;
  specifier?: string;
  status?: number;
  name?: string;
  desc?: string;
  outcomes?: RawSportyOutcome[];
}

interface RawSportyEvent {
  eventId?: string;
  gameId?: string;
  homeTeamName?: string;
  awayTeamName?: string;
  estimateStartTime?: number;
  matchStatus?: string;
  setScore?: string;
  playedSeconds?: string;
  status?: number;
  sport?: {
    category?: {
      name?: string;
      tournament?: {
        id?: string;
        name?: string;
      };
    };
  };
  markets?: RawSportyMarket[];
}

export interface VFootballEvent {
  eventId: string;
  gameId: string;
  league: string;
  matchDate: string;
  matchTime: string;
  dayDateTime: string;
  estimateStartTime: number;
  homeTeam: string;
  awayTeam: string;
  status: "LIVE" | "UPCOMING";
  matchStatus: string;
  score: string | null;
  playedSeconds: string | null;
  position: number;
  roundSize: number;
  markets: RawSportyMarket[];
}

export interface NormalizedMarketPick {
  marketId: string;
  outcomeId: string;
  specifier: string;
  marketLabel: string;
  pickLabel: string;
}

export interface BookSelectionInput {
  event_id?: string;
  game_id?: string;
  league?: string;
  position?: number;
  home_team?: string;
  away_team?: string;
  match?: string;
  status?: "UPCOMING" | "LIVE" | "ANY";
  match_time?: string;
  pick: string;
}

export interface BookedLeg {
  event_id: string;
  game_id: string;
  league: string;
  position: number | null;
  round_size: number | null;
  status: "LIVE" | "UPCOMING";
  match_status: string;
  score: string | null;
  match_date: string;
  match_time: string;
  day_date_time: string;
  home_team: string;
  away_team: string;
  matchup: string;
  market_id: string;
  outcome_id: string;
  specifier: string;
  market_label: string;
  pick: string;
  odd: number;
}

export interface BookingSuccessResult {
  ok: true;
  region: SportyRegion;
  booking_code: string;
  share_url: string;
  deadline: number | null;
  deadline_iso: string | null;
  legs_count: number;
  total_odds: number;
  legs: BookedLeg[];
  unavailable_outcomes: unknown[];
}

export interface BookingErrorResult {
  ok: false;
  error: string;
  details?: unknown;
}

export type BookingResult = BookingSuccessResult | BookingErrorResult;

export function normalizeRegion(region?: string): SportyRegion {
  const lower = String(region || "ng").trim().toLowerCase();
  return (VALID_REGIONS as readonly string[]).includes(lower)
    ? (lower as SportyRegion)
    : "ng";
}

function buildSportyHeaders(
  region: SportyRegion,
  isPost = false,
): Record<string, string> {
  return {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    ...(isPost ? { "Content-Type": "application/json" } : {}),
    Origin: "https://www.sportybet.com",
    Referer: `https://www.sportybet.com/${region}/`,
    ClientId: "web",
    OperId: "2",
    Platform: "web",
  };
}

// SportyBet vFootball schedule times are displayed in Africa/Lagos (WAT = UTC+01:00)
// regardless of whether the server runs in UTC (Coolify Docker) or local Windows time.
const LAGOS_OFFSET_MS = 3600 * 1000;

function toLagosShiftedDate(date: Date): Date {
  return new Date(date.getTime() + LAGOS_OFFSET_MS);
}

function toISODate(date: Date): string {
  const lagos = toLagosShiftedDate(date);
  const y = lagos.getUTCFullYear();
  const m = String(lagos.getUTCMonth() + 1).padStart(2, "0");
  const d = String(lagos.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatTime(date: Date): string {
  const lagos = toLagosShiftedDate(date);
  const h = String(lagos.getUTCHours()).padStart(2, "0");
  const m = String(lagos.getUTCMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function formatDayDateTime(date: Date): string {
  const lagos = toLagosShiftedDate(date);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const day = days[lagos.getUTCDay()] ?? "";
  return `${day}, ${toISODate(date)} ${formatTime(date)}`;
}

function detectLeague(
  fallbackLeague = "",
  homeTeam = "",
  awayTeam = "",
  tournamentId = "",
): string {
  // 1. Trust SportyBet tournamentId (sv:league:1..5) FIRST
  const tid = tournamentId.trim().toLowerCase();
  if (tid && TOURNAMENT_ID_TO_LEAGUE[tid]) {
    return TOURNAMENT_ID_TO_LEAGUE[tid];
  }

  // 2. Trust explicit category / fallbackLeague name next
  const lower = fallbackLeague.trim().toLowerCase();
  if (lower && TOURNAMENT_ID_TO_LEAGUE[lower]) return TOURNAMENT_ID_TO_LEAGUE[lower];
  if (lower.includes("england")) return "England - Virtual";
  if (lower.includes("spain")) return "Spain - Virtual";
  if (lower.includes("italy")) return "Italy - Virtual";
  if (lower.includes("germany")) return "Germany - Virtual";
  if (lower.includes("france")) return "France - Virtual";

  // 3. Fall back to LEAGUE_TEAMS lookup, avoiding ambiguous single-team collisions
  const h = homeTeam.trim().toLowerCase();
  const a = awayTeam.trim().toLowerCase();

  for (const [league, teams] of Object.entries(LEAGUE_TEAMS)) {
    if (teams.includes(h) && teams.includes(a)) return league;
  }
  for (const [league, teams] of Object.entries(LEAGUE_TEAMS)) {
    const hMatch = Boolean(h) && !AMBIGUOUS_TEAM_CODES.has(h) && teams.includes(h);
    const aMatch = Boolean(a) && !AMBIGUOUS_TEAM_CODES.has(a) && teams.includes(a);
    if (hMatch || aMatch) return league;
  }
  for (const [league, teams] of Object.entries(LEAGUE_TEAMS)) {
    if ((h && teams.includes(h)) || (a && teams.includes(a))) return league;
  }

  return fallbackLeague || "England - Virtual";
}

function assignRoundPositions(events: VFootballEvent[]): VFootballEvent[] {
  const groups = new Map<string, VFootballEvent[]>();
  for (const ev of events) {
    const key = `${ev.league}|${ev.matchDate}|${ev.matchTime}`;
    const arr = groups.get(key);
    if (arr) arr.push(ev);
    else groups.set(key, [ev]);
  }
  for (const list of groups.values()) {
    list.sort(
      (a, b) =>
        a.homeTeam.localeCompare(b.homeTeam) ||
        a.gameId.localeCompare(b.gameId),
    );
    list.forEach((item, idx) => {
      item.position = idx + 1;
      item.roundSize = list.length;
    });
  }
  return events;
}

/**
 * Parses a human-friendly market/pick string into verified SportyBet vFootball IDs.
 */
export function normalizeMarketPick(rawPick: string): NormalizedMarketPick | null {
  const cleaned = String(rawPick || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");

  if (!cleaned) return null;

  // 1st Half 1X2 (marketId: 60)
  if (/^(ht|1h|1st half|first half)\s+(1|home|h|home win)$/.test(cleaned)) {
    return {
      marketId: "60",
      outcomeId: "1",
      specifier: "",
      marketLabel: "1st Half 1X2: Home (1)",
      pickLabel: "1st Half Home",
    };
  }
  if (/^(ht|1h|1st half|first half)\s+(x|draw|d)$/.test(cleaned)) {
    return {
      marketId: "60",
      outcomeId: "2",
      specifier: "",
      marketLabel: "1st Half 1X2: Draw (X)",
      pickLabel: "1st Half Draw",
    };
  }
  if (/^(ht|1h|1st half|first half)\s+(2|away|a|away win)$/.test(cleaned)) {
    return {
      marketId: "60",
      outcomeId: "3",
      specifier: "",
      marketLabel: "1st Half 1X2: Away (2)",
      pickLabel: "1st Half Away",
    };
  }

  // Double Chance (marketId: 10)
  if (
    cleaned === "1x" ||
    cleaned === "dc 1x" ||
    cleaned === "double chance 1x" ||
    cleaned === "home or draw" ||
    cleaned === "draw or home" ||
    cleaned === "1x (home or draw)"
  ) {
    return {
      marketId: "10",
      outcomeId: "9",
      specifier: "",
      marketLabel: "Double Chance: 1X (Home or Draw)",
      pickLabel: "1X (Home or Draw)",
    };
  }
  if (
    cleaned === "12" ||
    cleaned === "dc 12" ||
    cleaned === "double chance 12" ||
    cleaned === "home or away" ||
    cleaned === "away or home" ||
    cleaned === "12 (home or away)" ||
    cleaned === "no draw" ||
    cleaned === "either team"
  ) {
    return {
      marketId: "10",
      outcomeId: "10",
      specifier: "",
      marketLabel: "Double Chance: 12 (Home or Away)",
      pickLabel: "12 (Home or Away)",
    };
  }
  if (
    cleaned === "x2" ||
    cleaned === "dc x2" ||
    cleaned === "double chance x2" ||
    cleaned === "draw or away" ||
    cleaned === "away or draw" ||
    cleaned === "x2 (draw or away)"
  ) {
    return {
      marketId: "10",
      outcomeId: "11",
      specifier: "",
      marketLabel: "Double Chance: X2 (Draw or Away)",
      pickLabel: "X2 (Draw or Away)",
    };
  }

  // Home Team Over/Under (marketId: 19) - check before generic Over/Under and 1X2
  const homeOverMatch = cleaned.match(
    /^(?:home(?:\s+team)?(?:\s+(?:total|goals?))?|h)\s*(?:o\/u\s*)?(?:over|ov|o)\s*(\d+(?:\.\d+)?)(?:\s*goals?)?$/,
  );
  if (homeOverMatch) {
    const line = homeOverMatch[1];
    return {
      marketId: "19",
      outcomeId: "12",
      specifier: `total=${line}`,
      marketLabel: `Home Team Over/Under ${line}: Over ${line}`,
      pickLabel: `Home Over ${line}`,
    };
  }
  const homeBareLineMatch = cleaned.match(
    /^(?:home(?:\s+team)?(?:\s+(?:total|goals?))?|h)\s*(\d+\.\d+)(?:\s*goals?)?$/,
  );
  if (homeBareLineMatch) {
    const line = homeBareLineMatch[1];
    return {
      marketId: "19",
      outcomeId: "12",
      specifier: `total=${line}`,
      marketLabel: `Home Team Over/Under ${line}: Over ${line}`,
      pickLabel: `Home Over ${line}`,
    };
  }
  if (/^(?:home(?:\s+team)?|h)\s*(?:2\+|two)(?:\s*goals?)?$/.test(cleaned)) {
    return {
      marketId: "19",
      outcomeId: "12",
      specifier: "total=1.5",
      marketLabel: "Home Team Over/Under 1.5: Over 1.5",
      pickLabel: "Home Over 1.5",
    };
  }
  const homeUnderMatch = cleaned.match(
    /^(?:home(?:\s+team)?(?:\s+(?:total|goals?))?|h)\s*(?:o\/u\s*)?(?:under|un|u)\s*(\d+(?:\.\d+)?)(?:\s*goals?)?$/,
  );
  if (homeUnderMatch) {
    const line = homeUnderMatch[1];
    return {
      marketId: "19",
      outcomeId: "13",
      specifier: `total=${line}`,
      marketLabel: `Home Team Over/Under ${line}: Under ${line}`,
      pickLabel: `Home Under ${line}`,
    };
  }

  // Away Team Over/Under (marketId: 20) - check before generic Over/Under and 1X2
  const awayOverMatch = cleaned.match(
    /^(?:away(?:\s+team)?(?:\s+(?:total|goals?))?|a)\s*(?:o\/u\s*)?(?:over|ov|o)\s*(\d+(?:\.\d+)?)(?:\s*goals?)?$/,
  );
  if (awayOverMatch) {
    const line = awayOverMatch[1];
    return {
      marketId: "20",
      outcomeId: "12",
      specifier: `total=${line}`,
      marketLabel: `Away Team Over/Under ${line}: Over ${line}`,
      pickLabel: `Away Over ${line}`,
    };
  }
  const awayBareLineMatch = cleaned.match(
    /^(?:away(?:\s+team)?(?:\s+(?:total|goals?))?|a)\s*(\d+\.\d+)(?:\s*goals?)?$/,
  );
  if (awayBareLineMatch) {
    const line = awayBareLineMatch[1];
    return {
      marketId: "20",
      outcomeId: "12",
      specifier: `total=${line}`,
      marketLabel: `Away Team Over/Under ${line}: Over ${line}`,
      pickLabel: `Away Over ${line}`,
    };
  }
  if (/^(?:away(?:\s+team)?|a)\s*(?:2\+|two)(?:\s*goals?)?$/.test(cleaned)) {
    return {
      marketId: "20",
      outcomeId: "12",
      specifier: "total=1.5",
      marketLabel: "Away Team Over/Under 1.5: Over 1.5",
      pickLabel: "Away Over 1.5",
    };
  }
  const awayUnderMatch = cleaned.match(
    /^(?:away(?:\s+team)?(?:\s+(?:total|goals?))?|a)\s*(?:o\/u\s*)?(?:under|un|u)\s*(\d+(?:\.\d+)?)(?:\s*goals?)?$/,
  );
  if (awayUnderMatch) {
    const line = awayUnderMatch[1];
    return {
      marketId: "20",
      outcomeId: "13",
      specifier: `total=${line}`,
      marketLabel: `Away Team Over/Under ${line}: Under ${line}`,
      pickLabel: `Away Under ${line}`,
    };
  }

  // Over/Under (marketId: 18)
  if (
    /^1\.5(?:\s*goals?)?$/.test(cleaned) ||
    /^(?:2\+|two)(?:\s+(?:match|total))?(?:\s*goals?)?$/.test(cleaned)
  ) {
    return {
      marketId: "18",
      outcomeId: "12",
      specifier: "total=1.5",
      marketLabel: "Over/Under 1.5: Over 1.5",
      pickLabel: "Over 1.5",
    };
  }

  const overMatch = cleaned.match(
    /^(?:(?:match|total|match total)\s+)?(?:o\/u\s*)?(?:over|ov|o)\s*(\d+(?:\.\d+)?)?(?:\s*goals?)?$/,
  );
  if (overMatch) {
    const line = overMatch[1] || "2.5";
    return {
      marketId: "18",
      outcomeId: "12",
      specifier: `total=${line}`,
      marketLabel: `Over/Under ${line}: Over ${line}`,
      pickLabel: `Over ${line}`,
    };
  }

  const underMatch = cleaned.match(
    /^(?:(?:match|total|match total)\s+)?(?:o\/u\s*)?(?:under|un|u)\s*(\d+(?:\.\d+)?)?(?:\s*goals?)?$/,
  );
  if (underMatch) {
    const line = underMatch[1] || "2.5";
    return {
      marketId: "18",
      outcomeId: "13",
      specifier: `total=${line}`,
      marketLabel: `Over/Under ${line}: Under ${line}`,
      pickLabel: `Under ${line}`,
    };
  }

  // GG/NG / BTTS (marketId: 29)
  if (
    cleaned === "gg" ||
    cleaned === "btts" ||
    cleaned === "btts yes" ||
    cleaned === "gg yes" ||
    cleaned === "both teams to score" ||
    cleaned === "both teams to score yes" ||
    cleaned === "yes"
  ) {
    return {
      marketId: "29",
      outcomeId: "74",
      specifier: "",
      marketLabel: "GG/NG: GG (BTTS Yes)",
      pickLabel: "GG (BTTS Yes)",
    };
  }
  if (
    cleaned === "ng" ||
    cleaned === "btts no" ||
    cleaned === "ng no" ||
    cleaned === "no goal" ||
    cleaned === "both teams to score no" ||
    cleaned === "no"
  ) {
    return {
      marketId: "29",
      outcomeId: "76",
      specifier: "",
      marketLabel: "GG/NG: NG (BTTS No)",
      pickLabel: "NG (BTTS No)",
    };
  }

  // 1X2 (marketId: 1)
  if (
    cleaned === "1" ||
    cleaned === "h" ||
    cleaned === "home" ||
    cleaned === "home win" ||
    cleaned === "1x2 home" ||
    cleaned === "1x2 1"
  ) {
    return {
      marketId: "1",
      outcomeId: "1",
      specifier: "",
      marketLabel: "1X2: Home (1)",
      pickLabel: "Home (1)",
    };
  }
  if (
    cleaned === "x" ||
    cleaned === "d" ||
    cleaned === "draw" ||
    cleaned === "1x2 draw" ||
    cleaned === "1x2 x"
  ) {
    return {
      marketId: "1",
      outcomeId: "2",
      specifier: "",
      marketLabel: "1X2: Draw (X)",
      pickLabel: "Draw (X)",
    };
  }
  if (
    cleaned === "2" ||
    cleaned === "a" ||
    cleaned === "away" ||
    cleaned === "away win" ||
    cleaned === "1x2 away" ||
    cleaned === "1x2 2"
  ) {
    return {
      marketId: "1",
      outcomeId: "3",
      specifier: "",
      marketLabel: "1X2: Away (2)",
      pickLabel: "Away (2)",
    };
  }

  return null;
}

function parseRawEvent(
  ev: RawSportyEvent,
  categoryName: string,
  now: Date,
  tournamentId = "",
): VFootballEvent | null {
  const eventId = String(ev.eventId || "").trim();
  const gameId = String(ev.gameId || "").trim();
  const homeTeam = String(ev.homeTeamName || "").trim();
  const awayTeam = String(ev.awayTeamName || "").trim();
  if (!eventId || !homeTeam || !awayTeam) return null;

  const startMs =
    typeof ev.estimateStartTime === "number" && ev.estimateStartTime > 0
      ? ev.estimateStartTime
      : now.getTime();
  const startDt = new Date(startMs);
  const matchStatus = String(ev.matchStatus || "").trim();
  const lowerStatus = matchStatus.toLowerCase();
  const statusIndicatesLive =
    Boolean(matchStatus) &&
    lowerStatus !== "not start" &&
    lowerStatus !== "ended";
  // Single canonical rule: if kickoff time has already passed, it is LIVE (never UPCOMING)
  const isLive = statusIndicatesLive || startMs <= now.getTime();

  const rawScore = ev.setScore
    ? String(ev.setScore).trim().replace(/\s+/g, "").replace(":", "-")
    : null;

  const resolvedTournamentId =
    tournamentId || String(ev.sport?.category?.tournament?.id || "").trim();

  return {
    eventId,
    gameId,
    league: detectLeague(
      categoryName || ev.sport?.category?.name || "",
      homeTeam,
      awayTeam,
      resolvedTournamentId,
    ),
    matchDate: toISODate(startDt),
    matchTime: formatTime(startDt),
    dayDateTime: formatDayDateTime(startDt),
    estimateStartTime: startMs,
    homeTeam,
    awayTeam,
    status: isLive ? "LIVE" : "UPCOMING",
    matchStatus: matchStatus || (isLive ? "LIVE" : "Not start"),
    score: rawScore,
    playedSeconds: ev.playedSeconds ? String(ev.playedSeconds).trim() : null,
    position: 0,
    roundSize: 0,
    markets: Array.isArray(ev.markets) ? ev.markets : [],
  };
}

export interface UpcomingPageDiagnostic {
  page: number;
  httpStatus: number | null;
  bizCode: number | null;
  totalNum: number | null;
  tournamentsCount: number;
  eventsCount: number;
  rawPreview: string;
  error: string | null;
}

export interface FetchVFootballEventsResult {
  live: VFootballEvent[];
  upcoming: VFootballEvent[];
  upcomingDiagnostics: UpcomingPageDiagnostic[];
  upcomingFetchError: string | null;
  usedLastGoodFallback: boolean;
  lastGoodUpdatedAt: string | null;
}

const EVENTS_CACHE_TTL_MS = 4_000;
const LAST_GOOD_MAX_AGE_MS = 30 * 60_000; // Future rounds span 4+ hours; prune kicked-off matches on every read

const eventsFetchCache = new Map<
  SportyRegion,
  {
    expiresAt: number;
    promise: Promise<FetchVFootballEventsResult>;
  }
>();

const lastGoodUpcomingByRegion = new Map<
  SportyRegion,
  {
    events: VFootballEvent[];
    updatedAt: string;
    updatedAtMs: number;
  }
>();

function pruneStartedFromLastGood(
  region: SportyRegion,
  nowMs: number,
  liveEventIds: Set<string>,
): { events: VFootballEvent[]; updatedAt: string | null } {
  const saved = lastGoodUpcomingByRegion.get(region);
  if (!saved || nowMs - saved.updatedAtMs > LAST_GOOD_MAX_AGE_MS) {
    return { events: [], updatedAt: null };
  }
  const stillUpcoming = saved.events.filter(
    (ev) => ev.estimateStartTime > nowMs && !liveEventIds.has(ev.eventId),
  );
  if (stillUpcoming.length !== saved.events.length) {
    saved.events = stillUpcoming;
  }
  return { events: stillUpcoming, updatedAt: saved.updatedAt };
}

async function fetchVFootballEventsUncached(
  region: SportyRegion,
): Promise<FetchVFootballEventsResult> {
  const headers = buildSportyHeaders(region, false);
  const now = new Date();
  const nowMs = now.getTime();
  const liveMap = new Map<string, VFootballEvent>();
  const upcomingMap = new Map<string, VFootballEvent>();
  const upcomingDiagnostics: UpcomingPageDiagnostic[] = [];
  let expectedTotalNum: number | null = null;
  let liveFetched = false;

  const fetchLiveOnce = async () => {
    if (liveFetched) return;
    const liveUrl = `https://www.sportybet.com/api/${region}/factsCenter/liveOrPrematchEvents?sportId=${encodeURIComponent(VFOOTBALL_SPORT_ID)}&marketId=1,18,10,19,20,29&_t=${Date.now()}`;
    try {
      const liveRes = await fetch(liveUrl, { headers, signal: AbortSignal.timeout(10000) });
      if (!liveRes.ok) return;
      liveFetched = true;
      const json = (await liveRes.json()) as {
        data?:
          | Array<{ id?: string; categoryName?: string; events?: RawSportyEvent[] }>
          | {
              tournaments?: Array<{
                id?: string;
                categoryName?: string;
                events?: RawSportyEvent[];
              }>;
            };
      };
      const tournaments = Array.isArray(json?.data)
        ? json.data
        : json?.data?.tournaments || [];
      for (const t of tournaments) {
        const tId = String(t.id || "").trim();
        for (const rawEv of t.events || []) {
          const parsed = parseRawEvent(rawEv, t.categoryName || "", now, tId);
          if (!parsed) continue;
          if (parsed.status === "LIVE" || parsed.estimateStartTime <= nowMs) {
            parsed.status = "LIVE";
            liveMap.set(parsed.eventId, parsed);
          } else {
            upcomingMap.set(parsed.eventId, parsed);
          }
        }
      }
    } catch {
      // Live fetch error does not block upcoming fetches
    }
  };

  const fetchUpcomingPages = async (pages: number[]): Promise<number[]> => {
    const failedPages: number[] = [];
    const results = await Promise.allSettled(
      pages.map(async (pageNum) => {
        const url = `https://www.sportybet.com/api/${region}/factsCenter/pcUpcomingEvents?sportId=${encodeURIComponent(VFOOTBALL_SPORT_ID)}&marketId=1,18,10,19,20,29&pageSize=100&pageNum=${pageNum}&_t=${Date.now()}`;
        try {
          const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
          const rawText = await res.text();
          const rawPreview = rawText.slice(0, 180).replace(/\s+/g, " ");
          let json: {
            bizCode?: number;
            message?: string;
            data?: {
              totalNum?: number;
              tournaments?: Array<{
                id?: string;
                categoryName?: string;
                events?: RawSportyEvent[];
              }>;
            };
          } | null = null;
          try {
            json = JSON.parse(rawText);
          } catch {
            json = null;
          }

          const bizCode = typeof json?.bizCode === "number" ? json.bizCode : null;
          const totalNum =
            typeof json?.data?.totalNum === "number" ? json.data.totalNum : null;
          if (totalNum !== null && (expectedTotalNum === null || totalNum > expectedTotalNum)) {
            expectedTotalNum = totalNum;
          }
          const tournaments = json?.data?.tournaments || [];
          let evCount = 0;
          for (const t of tournaments) {
            const tId = String(t.id || "").trim();
            for (const rawEv of t.events || []) {
              evCount++;
              const parsed = parseRawEvent(rawEv, t.categoryName || "", now, tId);
              if (!parsed) continue;
              if (parsed.status === "LIVE" || parsed.estimateStartTime <= nowMs) {
                parsed.status = "LIVE";
                liveMap.set(parsed.eventId, parsed);
                upcomingMap.delete(parsed.eventId);
                continue;
              }
              if (liveMap.has(parsed.eventId)) continue;
              upcomingMap.set(parsed.eventId, parsed);
            }
          }

          const isPage1Empty = pageNum === 1 && evCount === 0;
          const errMsg = !res.ok
            ? `HTTP ${res.status}`
            : bizCode !== 10000
              ? `bizCode ${bizCode ?? "null"} (${json?.message || "non-10000"})`
              : isPage1Empty
                ? "Empty page 1 (0 upcoming events returned)"
                : null;

          const diag: UpcomingPageDiagnostic = {
            page: pageNum,
            httpStatus: res.status,
            bizCode,
            totalNum,
            tournamentsCount: tournaments.length,
            eventsCount: evCount,
            rawPreview,
            error: errMsg,
          };
          upcomingDiagnostics.push(diag);
          if (errMsg) failedPages.push(pageNum);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          upcomingDiagnostics.push({
            page: pageNum,
            httpStatus: null,
            bizCode: null,
            totalNum: null,
            tournamentsCount: 0,
            eventsCount: 0,
            rawPreview: "",
            error: msg,
          });
          failedPages.push(pageNum);
        }
      }),
    );
    void results;
    return failedPages;
  };

  // Fetch live + pages 1..2 first (200 upcoming fixtures), then pages 3..4 gently to avoid SportyBet burst rate-limits
  const [, failed12] = await Promise.all([
    fetchLiveOnce(),
    fetchUpcomingPages([1, 2]),
  ]);
  const failed34 =
    expectedTotalNum === null || expectedTotalNum > 200
      ? await fetchUpcomingPages([3, 4])
      : [];
  const failedAttempt1 = [...failed12, ...failed34];

  // Retry failed pages OR retry page 1..3 if upcoming came back empty (even when live > 0!)
  const retryTargets =
    upcomingMap.size === 0
      ? [1, 2, 3]
      : failedAttempt1.length > 0
        ? failedAttempt1
        : [];
  if (retryTargets.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const failedAttempt2 = await fetchUpcomingPages(retryTargets);
    if (upcomingMap.size === 0 || failedAttempt2.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      await fetchUpcomingPages(upcomingMap.size === 0 ? [1, 2] : failedAttempt2);
    }
  }

  // Log concise raw diagnostic summary on every uncached call
  const diagSummary = upcomingDiagnostics
    .slice(-6)
    .map(
      (d) =>
        `p${d.page}:HTTP=${d.httpStatus ?? "ERR"},biz=${d.bizCode ?? "?"},evs=${d.eventsCount}${d.error ? `(${d.error})` : ""}`,
    )
    .join(" | ");
  console.log(
    `[SportyBet:upcoming] region=${region} live=${liveMap.size} upcoming=${upcomingMap.size} expectedTotal=${expectedTotalNum ?? "?"} | ${diagSummary}`,
  );

  // Determine if upstream upcoming fetch failed or returned suspiciously empty/partial data
  const pageErrors = upcomingDiagnostics
    .filter((d) => d.error !== null)
    .map((d) => `page ${d.page}: ${d.error}`);
  const suspiciouslyPartial =
    upcomingMap.size === 0 ||
    (expectedTotalNum !== null &&
      expectedTotalNum >= 100 &&
      upcomingMap.size < Math.floor(expectedTotalNum * 0.5));

  let upcomingFetchError: string | null = null;
  if (upcomingMap.size === 0) {
    upcomingFetchError =
      pageErrors.length > 0
        ? `SportyBet upcoming fetch failed after retries (${pageErrors.slice(-3).join("; ")})`
        : "SportyBet pcUpcomingEvents returned 0 upcoming events after retries (upstream empty response).";
  } else if (suspiciouslyPartial && pageErrors.length > 0) {
    upcomingFetchError = `SportyBet upcoming fetch partially degraded (${upcomingMap.size}/${expectedTotalNum} events; ${pageErrors.slice(-2).join("; ")})`;
  }

  // Keep last good upcoming fixture list and prune kicked-off / now-live fixtures
  let usedLastGoodFallback = false;
  let lastGoodUpdatedAt: string | null = null;
  const liveIds = new Set(liveMap.keys());

  if (upcomingMap.size > 0 && !suspiciouslyPartial) {
    // Healthy fresh fetch: update lastGoodUpcomingByRegion
    const freshUpcoming = Array.from(upcomingMap.values()).filter(
      (ev) => ev.estimateStartTime > nowMs && !liveIds.has(ev.eventId),
    );
    const updatedAt = new Date(nowMs).toISOString();
    lastGoodUpcomingByRegion.set(region, {
      events: freshUpcoming,
      updatedAt,
      updatedAtMs: nowMs,
    });
    lastGoodUpdatedAt = updatedAt;
  } else {
    // Failed, empty, or degraded fetch: merge still-open future fixtures from last good snapshot
    const recovered = pruneStartedFromLastGood(region, nowMs, liveIds);
    if (recovered.events.length > 0) {
      for (const ev of recovered.events) {
        if (!upcomingMap.has(ev.eventId) && !liveMap.has(ev.eventId)) {
          upcomingMap.set(ev.eventId, ev);
        }
      }
      usedLastGoodFallback = true;
      lastGoodUpdatedAt = recovered.updatedAt;
    }
  }

  // Final fallback to local live_matches.json ONLY if both live and upcoming are completely empty
  if (liveMap.size === 0 && upcomingMap.size === 0) {
    try {
      const localFeed = readLiveFeed();
      const mapLocalRecord = (
        m: (typeof localFeed.live_matches)[number],
        status: "LIVE" | "UPCOMING",
      ): VFootballEvent | null => {
        const eventId = String(m.event_id || "").trim();
        const gameId = String(m.game_id || "").trim();
        if (!eventId || !m.home_team || !m.away_team) return null;
        const parsedMs = Date.parse(`${m.match_date}T${m.match_time}:00+01:00`);
        const estimateStartTime = Number.isFinite(parsedMs)
          ? parsedMs
          : Date.now() + 60_000;
        const resolvedStatus: "LIVE" | "UPCOMING" =
          status === "LIVE" || estimateStartTime <= Date.now() ? "LIVE" : "UPCOMING";
        const startDt = new Date(estimateStartTime);
        return {
          eventId,
          gameId,
          league: m.league,
          matchDate: toISODate(startDt),
          matchTime: formatTime(startDt),
          dayDateTime: formatDayDateTime(startDt),
          estimateStartTime,
          homeTeam: m.home_team,
          awayTeam: m.away_team,
          status: resolvedStatus,
          matchStatus: m.match_status || (resolvedStatus === "LIVE" ? "LIVE" : "Not start"),
          score: m.score ?? null,
          playedSeconds: m.played_seconds ?? null,
          position: m.position ?? 0,
          roundSize: m.round_size ?? 10,
          markets: [],
        };
      };

      for (const m of localFeed.live_matches) {
        const ev = mapLocalRecord(m, "LIVE");
        if (ev) liveMap.set(ev.eventId, ev);
      }
      for (const m of localFeed.upcoming_matches) {
        const ev = mapLocalRecord(m, "UPCOMING");
        if (ev && ev.status === "UPCOMING" && !liveMap.has(ev.eventId)) {
          upcomingMap.set(ev.eventId, ev);
        }
      }
    } catch {
      // Local fallback optional
    }
  }

  const live = assignRoundPositions(
    Array.from(liveMap.values()).sort(
      (a, b) =>
        a.league.localeCompare(b.league) ||
        a.estimateStartTime - b.estimateStartTime ||
        a.homeTeam.localeCompare(b.homeTeam),
    ),
  );

  const upcoming = assignRoundPositions(
    Array.from(upcomingMap.values())
      .filter((ev) => ev.estimateStartTime > nowMs && !liveMap.has(ev.eventId))
      .sort(
        (a, b) =>
          a.estimateStartTime - b.estimateStartTime ||
          a.league.localeCompare(b.league) ||
          a.homeTeam.localeCompare(b.homeTeam),
      ),
  );

  // Cross-reference positions with local live_matches.json when game_id matches
  try {
    const localFeed = readLiveFeed();
    const localPosByGameId = new Map<
      string,
      { position: number; round_size: number }
    >();
    for (const m of [...localFeed.live_matches, ...localFeed.upcoming_matches]) {
      if (m.game_id && m.position) {
        localPosByGameId.set(String(m.game_id), {
          position: m.position,
          round_size: m.round_size ?? 10,
        });
      }
    }
    for (const ev of [...live, ...upcoming]) {
      const hit = localPosByGameId.get(ev.gameId);
      if (hit) {
        ev.position = hit.position;
        ev.roundSize = hit.round_size;
      }
    }
  } catch {
    // Local file is optional; computed round positions already exist
  }

  return {
    live,
    upcoming,
    upcomingDiagnostics,
    upcomingFetchError,
    usedLastGoodFallback,
    lastGoodUpdatedAt,
  };
}

/**
 * Fetches currently LIVE and UPCOMING vFootball events directly from SportyBet factsCenter
 * with 1X2 (1), Double Chance (10), Over/Under (18), and GG/NG (29) markets.
 * Uses a 4-second in-memory TTL cache (never caches empty/errored upcoming responses)
 * and preserves the last-good upcoming fixture list (pruning started matches on every read).
 */
export async function fetchVFootballEvents(
  region: SportyRegion = "ng",
  forceRefresh = false,
): Promise<FetchVFootballEventsResult> {
  const nowMs = Date.now();
  const cached = eventsFetchCache.get(region);
  if (!forceRefresh && cached && cached.expiresAt > nowMs) {
    const res = await cached.promise;
    // Always prune matches that kicked off since the cache entry was created
    const freshNow = Date.now();
    const stillUp = res.upcoming.filter((ev) => ev.estimateStartTime > freshNow);
    return stillUp.length === res.upcoming.length
      ? res
      : { ...res, upcoming: stillUp };
  }

  const promise = fetchVFootballEventsUncached(region)
    .then((result) => {
      // Never poison the TTL cache with an empty or errored upcoming response
      if (result.upcoming.length === 0 || result.upcomingFetchError) {
        const current = eventsFetchCache.get(region);
        if (current && current.promise === promise) {
          eventsFetchCache.delete(region);
        }
      }
      return result;
    })
    .catch((err) => {
      const current = eventsFetchCache.get(region);
      if (current && current.promise === promise) {
        eventsFetchCache.delete(region);
      }
      throw err;
    });

  eventsFetchCache.set(region, {
    expiresAt: nowMs + EVENTS_CACHE_TTL_MS,
    promise,
  });

  return promise;
}

async function fetchSingleEventMarkets(
  eventId: string,
  isLive: boolean,
  region: SportyRegion,
): Promise<RawSportyMarket[]> {
  const productIds = isLive ? [1, 3] : [3, 1];
  for (const productId of productIds) {
    const url = `https://www.sportybet.com/api/${region}/factsCenter/event?eventId=${encodeURIComponent(eventId)}&productId=${productId}&_t=${Date.now()}`;
    try {
      const res = await fetch(url, {
        headers: buildSportyHeaders(region, false),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        data?: { markets?: RawSportyMarket[] };
      };
      if (Array.isArray(json?.data?.markets) && json.data.markets.length > 0) {
        return json.data.markets;
      }
    } catch {
      // Try fallback productId if match transitioned between upcoming and live
    }
  }
  return [];
}

function findActiveOutcome(
  markets: RawSportyMarket[],
  pick: NormalizedMarketPick,
): { active: boolean; odd: number | null; reason?: string } {
  const matchedMarket = markets.find((m) => {
    const idMatch = String(m.id || "") === pick.marketId;
    if (!idMatch) return false;
    if (!pick.specifier) return true;
    return String(m.specifier || "") === pick.specifier;
  });

  if (!matchedMarket) {
    return { active: false, odd: null, reason: "Market not currently offered on this match" };
  }
  if (typeof matchedMarket.status === "number" && matchedMarket.status !== 0) {
    return { active: false, odd: null, reason: "Market is currently suspended" };
  }

  const outcome = (matchedMarket.outcomes || []).find(
    (o) => String(o.id || "") === pick.outcomeId,
  );
  if (!outcome) {
    return { active: false, odd: null, reason: "Outcome not available in market" };
  }
  if (typeof outcome.isActive === "number" && outcome.isActive !== 1) {
    return { active: false, odd: null, reason: "Selection is currently suspended" };
  }

  const oddNum = Number.parseFloat(String(outcome.odds ?? ""));
  return {
    active: true,
    odd: Number.isFinite(oddNum) && oddNum > 0 ? oddNum : null,
  };
}

function parseMatchTeams(matchStr?: string): { home?: string; away?: string } {
  if (!matchStr) return {};
  const cleaned = matchStr.trim();
  const parts = cleaned.split(/\s+(?:vs\.?|v|-)\s+/i);
  if (parts.length >= 2) {
    return { home: parts[0].trim(), away: parts[1].trim() };
  }
  return {};
}

function resolveEventForSelection(
  input: BookSelectionInput,
  live: VFootballEvent[],
  upcoming: VFootballEvent[],
): VFootballEvent | null {
  const all = [...upcoming, ...live];

  // 1. Exact event_id
  if (input.event_id?.trim()) {
    const target = input.event_id.trim();
    const hit = all.find((e) => e.eventId === target);
    if (hit) return hit;
  }

  // 2. Exact game_id
  if (input.game_id?.trim()) {
    const target = input.game_id.trim();
    const hit = all.find((e) => e.gameId === target);
    if (hit) return hit;
  }

  // Build candidate pool based on requested status
  const statusPref = (input.status || "UPCOMING").toUpperCase();
  const pool: VFootballEvent[] =
    statusPref === "LIVE"
      ? [...live]
      : statusPref === "ANY"
        ? [...upcoming, ...live]
        : [...upcoming, ...live];

  const preferOrder = (candidates: VFootballEvent[]): VFootballEvent | null => {
    if (candidates.length === 0) return null;
    if (input.match_time?.trim()) {
      const tq = input.match_time.trim();
      const timeHit = candidates.find((c) => c.matchTime === tq);
      if (timeHit) return timeHit;
    }
    if (statusPref === "LIVE") {
      return candidates[0];
    }
    // Prefer earliest upcoming match; fall back to live if no upcoming match exists
    const up = candidates.find((c) => c.status === "UPCOMING");
    return up ?? candidates[0];
  };

  let filtered = pool;
  if (input.league?.trim() && input.league.trim().toUpperCase() !== "ALL") {
    const lq = input.league.trim().toLowerCase();
    filtered = filtered.filter((e) => e.league.toLowerCase().includes(lq));
  }

  // 3. Match by team names (home_team / away_team / match string)
  const parsedTeams = parseMatchTeams(input.match);
  const homeQ = (input.home_team || parsedTeams.home || "").trim().toLowerCase();
  const awayQ = (input.away_team || parsedTeams.away || "").trim().toLowerCase();

  if (homeQ && awayQ) {
    const exactBoth = filtered.filter(
      (e) =>
        e.homeTeam.toLowerCase() === homeQ &&
        e.awayTeam.toLowerCase() === awayQ,
    );
    const hit = preferOrder(exactBoth);
    if (hit) return hit;

    const swappedOrPartial = filtered.filter(
      (e) =>
        (e.homeTeam.toLowerCase().includes(homeQ) &&
          e.awayTeam.toLowerCase().includes(awayQ)) ||
        (e.homeTeam.toLowerCase().includes(awayQ) &&
          e.awayTeam.toLowerCase().includes(homeQ)),
    );
    const hit2 = preferOrder(swappedOrPartial);
    if (hit2) return hit2;
  } else if (homeQ || awayQ) {
    const tq = homeQ || awayQ;
    const singleTeam = filtered.filter(
      (e) =>
        e.homeTeam.toLowerCase() === tq ||
        e.awayTeam.toLowerCase() === tq ||
        e.homeTeam.toLowerCase().includes(tq) ||
        e.awayTeam.toLowerCase().includes(tq),
    );
    const hit = preferOrder(singleTeam);
    if (hit) return hit;
  }

  // 4. Match by league + slot position (1 to 10)
  if (typeof input.position === "number" && input.position >= 1 && input.position <= 10) {
    const posMatches = filtered.filter((e) => e.position === input.position);
    const hit = preferOrder(posMatches);
    if (hit) return hit;
  }

  return null;
}

/**
 * Books 1 or more vFootball selections on SportyBet and returns a real booking code,
 * shareable URL, total combined odds, and detailed leg breakdown.
 */
export async function bookVFootballSelections(
  selections: BookSelectionInput[],
  rawRegion?: string,
  options?: { source?: BookingSource; label?: string },
): Promise<BookingResult> {
  if (!Array.isArray(selections) || selections.length === 0) {
    return {
      ok: false,
      error: "At least one vFootball selection is required to generate a booking code.",
    };
  }

  const region = normalizeRegion(rawRegion);
  const { live, upcoming } = await fetchVFootballEvents(region);

  if (live.length === 0 && upcoming.length === 0) {
    return {
      ok: false,
      error: "Could not fetch active vFootball matches from SportyBet right now. Please try again in a few seconds.",
    };
  }

  const pendingItems: Array<{
    index: number;
    event: VFootballEvent;
    pick: NormalizedMarketPick;
    initialCheck: { active: boolean; odd: number | null; reason?: string };
  }> = [];
  const seenEventIds = new Set<string>();

  for (let i = 0; i < selections.length; i++) {
    const sel = selections[i];
    const normalizedPick = normalizeMarketPick(sel.pick);
    if (!normalizedPick) {
      return {
        ok: false,
        error: `Unsupported market or pick "${sel.pick}" on selection #${i + 1}. Supported picks: Home (1), Draw (X), Away (2), 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away), Over/Under (e.g. Over 1.5, Under 1.5, Over 2.5, Under 2.5), Home Team Over/Under (e.g. Home Over 1.5, Home Under 1.5), Away Team Over/Under (e.g. Away Over 1.5, Away Under 1.5), GG (BTTS Yes), NG (BTTS No), and 1st Half 1X2.`,
      };
    }

    const event = resolveEventForSelection(sel, live, upcoming);
    if (!event) {
      const desc =
        sel.event_id ||
        sel.game_id ||
        sel.match ||
        [sel.home_team, sel.away_team].filter(Boolean).join(" vs ") ||
        `${sel.league || "Any League"} position ${sel.position ?? "?"}`;
      return {
        ok: false,
        error: `Could not find an active vFootball match for selection #${i + 1} (${desc}). The match may have already finished or not opened yet.`,
      };
    }

    if (seenEventIds.has(event.eventId)) {
      return {
        ok: false,
        error: `Duplicate match detected (${event.homeTeam} vs ${event.awayTeam}, game_id ${event.gameId}). SportyBet allows only one selection per match on a booking slip.`,
      };
    }
    seenEventIds.add(event.eventId);

    pendingItems.push({
      index: i,
      event,
      pick: normalizedPick,
      initialCheck: findActiveOutcome(event.markets, normalizedPick),
    });
  }

  // Parallelize single-event market lookups for any legs not active in bulk payload
  const checkedItems = await Promise.all(
    pendingItems.map(async (item) => {
      let check = item.initialCheck;
      if (!check.active) {
        const fullMarkets = await fetchSingleEventMarkets(
          item.event.eventId,
          item.event.status === "LIVE",
          region,
        );
        if (fullMarkets.length > 0) {
          check = findActiveOutcome(fullMarkets, item.pick);
        }
      }
      return { ...item, check };
    }),
  );

  const resolvedItems: Array<{
    event: VFootballEvent;
    pick: NormalizedMarketPick;
    odd: number;
  }> = [];

  for (const item of checkedItems) {
    if (!item.check.active) {
      return {
        ok: false,
        error: `Selection #${item.index + 1} (${item.event.homeTeam} vs ${item.event.awayTeam}, ${item.pick.marketLabel}) cannot be booked: ${item.check.reason || "Market unavailable"}.`,
      };
    }
    resolvedItems.push({
      event: item.event,
      pick: item.pick,
      odd: item.check.odd ?? 1,
    });
  }

  const payload = {
    selections: resolvedItems.map((item) => ({
      eventId: item.event.eventId,
      marketId: item.pick.marketId,
      specifier: item.pick.specifier,
      outcomeId: item.pick.outcomeId,
    })),
  };

  const shareUrlEndpoint = `https://www.sportybet.com/api/${region}/orders/share`;
  let responseJson: {
    bizCode?: number;
    message?: string;
    data?: {
      shareCode?: string;
      shareURL?: string;
      deadline?: number;
      outcomes?: Array<{
        eventId?: string;
        markets?: RawSportyMarket[];
      }>;
      unavailableOutcomes?: unknown[];
    };
  };

  try {
    const res = await fetch(shareUrlEndpoint, {
      method: "POST",
      headers: buildSportyHeaders(region, true),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      return {
        ok: false,
        error: `SportyBet booking API returned HTTP ${res.status}.`,
      };
    }
    responseJson = await res.json();
  } catch (err) {
    return {
      ok: false,
      error: `Failed to reach SportyBet booking API: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (responseJson.bizCode !== 10000 || !responseJson.data?.shareCode) {
    return {
      ok: false,
      error:
        responseJson.message ||
        `SportyBet rejected the booking request (bizCode: ${String(responseJson.bizCode ?? "unknown")}).`,
      details: responseJson,
    };
  }

  const data = responseJson.data;
  const shareCode = String(data.shareCode).trim();
  const unavailable = Array.isArray(data.unavailableOutcomes)
    ? data.unavailableOutcomes
    : [];

  // Build sets of unavailable event/outcome identifiers returned by SportyBet
  const unavailableEventIds = new Set<string>();
  const unavailableOutcomeKeys = new Set<string>();
  for (const item of unavailable) {
    if (typeof item === "string" && item.trim()) {
      unavailableEventIds.add(item.trim());
    } else if (item && typeof item === "object") {
      const obj = item as {
        eventId?: string;
        marketId?: string | number;
        outcomeId?: string | number;
      };
      const eid = String(obj.eventId || "").trim();
      const mid = obj.marketId !== undefined ? String(obj.marketId).trim() : "";
      const oid = obj.outcomeId !== undefined ? String(obj.outcomeId).trim() : "";
      if (eid && mid && oid) {
        unavailableOutcomeKeys.add(`${eid}|${mid}|${oid}`);
      } else if (eid) {
        unavailableEventIds.add(eid);
      }
    }
  }

  // Map confirmed odds from SportyBet response outcomes when available
  const confirmedByEventId = new Map<string, RawSportyMarket[]>();
  for (const outEv of data.outcomes || []) {
    if (outEv.eventId && Array.isArray(outEv.markets)) {
      confirmedByEventId.set(outEv.eventId, outEv.markets);
    }
  }

  // Filter out any legs that SportyBet reported in unavailableOutcomes
  const activeResolvedItems = resolvedItems.filter(({ event, pick }) => {
    if (unavailableEventIds.has(event.eventId)) return false;
    if (unavailableOutcomeKeys.has(`${event.eventId}|${pick.marketId}|${pick.outcomeId}`)) {
      return false;
    }
    return true;
  });

  if (activeResolvedItems.length === 0) {
    return {
      ok: false,
      error: "All selected legs were suspended or unavailable on SportyBet.",
      details: { unavailable_outcomes: unavailable },
    };
  }

  const legs: BookedLeg[] = activeResolvedItems.map(({ event, pick, odd }) => {
    const confirmedMarkets = confirmedByEventId.get(event.eventId);
    let finalOdd = odd;
    if (confirmedMarkets) {
      const checked = findActiveOutcome(confirmedMarkets, pick);
      if (checked.odd && checked.odd > 0) {
        finalOdd = checked.odd;
      }
    }

    return {
      event_id: event.eventId,
      game_id: event.gameId,
      league: event.league,
      position: event.position > 0 ? event.position : null,
      round_size: event.roundSize > 0 ? event.roundSize : null,
      status: event.status,
      match_status: event.matchStatus,
      score: event.score,
      match_date: event.matchDate,
      match_time: event.matchTime,
      day_date_time: event.dayDateTime,
      home_team: event.homeTeam,
      away_team: event.awayTeam,
      matchup: `${event.homeTeam} vs ${event.awayTeam}`,
      market_id: pick.marketId,
      outcome_id: pick.outcomeId,
      specifier: pick.specifier,
      market_label: pick.marketLabel,
      pick: pick.pickLabel,
      odd: Number(finalOdd.toFixed(2)),
    };
  });

  const totalOddsRaw = legs.reduce((acc, leg) => acc * (leg.odd || 1), 1);
  const totalOdds = Number(totalOddsRaw.toFixed(2));
  const deadline =
    typeof data.deadline === "number" && data.deadline > 0
      ? data.deadline
      : null;

  const shareURL =
    data.shareURL && data.shareURL.startsWith("http")
      ? data.shareURL.replace(/^http:\/\//i, "https://")
      : `https://www.sportybet.com/${region}/?shareCode=${encodeURIComponent(shareCode)}`;

  try {
    await recordTrackedBooking({
      bookingCode: shareCode,
      shareUrl: shareURL,
      source: options?.source ?? "api",
      label: options?.label,
      totalOdds,
      legs: legs.map((leg) => ({
        gameId: leg.game_id,
        eventId: leg.event_id,
        league: leg.league,
        home: leg.home_team,
        away: leg.away_team,
        market: leg.market_label,
        pick: leg.pick,
        odd: leg.odd,
        kickoff: `${leg.match_date} ${leg.match_time}`.trim(),
      })),
    });
  } catch {
    // Tracking failure must never block returning a valid SportyBet booking code
  }

  return {
    ok: true,
    region,
    booking_code: shareCode,
    share_url: shareURL,
    deadline,
    deadline_iso: deadline ? new Date(deadline).toISOString() : null,
    legs_count: legs.length,
    total_odds: totalOdds,
    legs,
    unavailable_outcomes: unavailable,
  };
}

/**
 * Verifies an existing SportyBet booking code by calling GET /api/{region}/orders/share/{code}.
 */
export async function verifyBookingCode(
  shareCode: string,
  rawRegion?: string,
) {
  const code = String(shareCode || "").trim().toUpperCase();
  if (!code) {
    return { ok: false as const, error: "Booking code is required." };
  }
  const region = normalizeRegion(rawRegion);
  const url = `https://www.sportybet.com/api/${region}/orders/share/${encodeURIComponent(code)}`;

  try {
    const res = await fetch(url, {
      headers: buildSportyHeaders(region, false),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return {
        ok: false as const,
        error: `SportyBet lookup returned HTTP ${res.status}.`,
      };
    }
    const json = (await res.json()) as {
      bizCode?: number;
      message?: string;
      data?: {
        shareCode?: string;
        shareURL?: string;
        deadline?: number;
        outcomes?: Array<{
          eventId?: string;
          gameId?: string;
          homeTeamName?: string;
          awayTeamName?: string;
          matchStatus?: string;
          setScore?: string;
          estimateStartTime?: number;
          markets?: RawSportyMarket[];
        }>;
      };
    };

    if (json.bizCode !== 10000 || !json.data) {
      return {
        ok: false as const,
        error:
          json.message ||
          `Booking code "${code}" could not be found or has expired.`,
      };
    }

    const outcomes = (json.data.outcomes || []).map((ev) => {
      const m = ev.markets?.[0];
      const o = m?.outcomes?.[0];
      const oddNum = Number.parseFloat(String(o?.odds ?? ""));
      return {
        event_id: ev.eventId || "",
        game_id: ev.gameId || "",
        matchup: `${ev.homeTeamName || "?"} vs ${ev.awayTeamName || "?"}`,
        match_status: ev.matchStatus || "",
        score: ev.setScore || null,
        market: m?.desc || m?.name || m?.id || "",
        pick: o?.desc || o?.id || "",
        odd: Number.isFinite(oddNum) ? Number(oddNum.toFixed(2)) : null,
      };
    });

    return {
      ok: true as const,
      region,
      booking_code: json.data.shareCode || code,
      share_url:
        json.data.shareURL?.replace(/^http:\/\//i, "https://") ||
        `https://www.sportybet.com/${region}/?shareCode=${encodeURIComponent(code)}`,
      deadline: json.data.deadline ?? null,
      outcomes_count: outcomes.length,
      outcomes,
    };
  } catch (err) {
    return {
      ok: false as const,
      error: `Failed to verify booking code: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
