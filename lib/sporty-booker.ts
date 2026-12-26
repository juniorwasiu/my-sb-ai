import { readLiveFeed } from "@/lib/scraper-store";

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

const LEAGUE_TEAMS: Record<string, string[]> = {
  "England - Virtual": [
    "ars", "ast", "bha", "bou", "bre", "bur", "che", "cov", "cry", "eve",
    "for", "ful", "hul", "ips", "lee", "lei", "liv", "mci", "mun", "new",
    "nfo", "sou", "sun", "tot", "whu", "wol",
  ],
  "Spain - Virtual": [
    "ala", "atm", "bil", "cel", "elc", "esp", "fcb", "get", "gir", "leg",
    "lev", "lpa", "mal", "mcf", "osa", "ovi", "rac", "ray", "rbb", "rcd",
    "rma", "rso", "sev", "vcf", "vil", "vll",
  ],
  "Italy - Virtual": [
    "acm", "ata", "bfc", "cag", "com", "emp", "fio", "fro", "gen", "int",
    "juv", "laz", "lec", "mon", "nap", "par", "pis", "rom", "sas", "tor",
    "udi", "usc", "ven", "ver",
  ],
  "France - Virtual": [
    "amo", "ang", "ass", "aux", "b29", "clt", "hac", "leh", "len", "lil",
    "lor", "lyo", "met", "mon", "mtp", "nan", "nce", "olm", "pfc", "psg",
    "rei", "ren", "ste", "str", "tou",
  ],
  "Germany - Virtual": [
    "bmg", "bmu", "boc", "bvb", "dsc", "fca", "fch", "hdh", "hol", "hsv",
    "koe", "lev", "mai", "pad", "rbl", "scf", "sch", "sge", "stp", "sve",
    "svw", "tsg", "uni", "vfb", "wob",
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

function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatTime(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function formatDayDateTime(date: Date): string {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const day = days[date.getDay()] ?? "";
  return `${day}, ${toISODate(date)} ${formatTime(date)}`;
}

function detectLeague(
  fallbackLeague = "",
  homeTeam = "",
  awayTeam = "",
): string {
  const h = homeTeam.trim().toLowerCase();
  const a = awayTeam.trim().toLowerCase();

  for (const [league, teams] of Object.entries(LEAGUE_TEAMS)) {
    if (teams.includes(h) && teams.includes(a)) return league;
  }
  for (const [league, teams] of Object.entries(LEAGUE_TEAMS)) {
    if (teams.includes(h) || teams.includes(a)) return league;
  }

  const lower = fallbackLeague.toLowerCase();
  if (lower.includes("england")) return "England - Virtual";
  if (lower.includes("spain")) return "Spain - Virtual";
  if (lower.includes("italy")) return "Italy - Virtual";
  if (lower.includes("germany")) return "Germany - Virtual";
  if (lower.includes("france")) return "France - Virtual";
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

  // Over/Under (marketId: 18)
  const overMatch = cleaned.match(
    /^(?:o\/u\s*)?(?:over|ov|o)\s*(\d+(?:\.\d+)?)?(?:\s*goals?)?$/,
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
    /^(?:o\/u\s*)?(?:under|un|u)\s*(\d+(?:\.\d+)?)?(?:\s*goals?)?$/,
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
  const isLive =
    Boolean(matchStatus) &&
    lowerStatus !== "not start" &&
    lowerStatus !== "ended";

  const rawScore = ev.setScore
    ? String(ev.setScore).trim().replace(/\s+/g, "").replace(":", "-")
    : null;

  return {
    eventId,
    gameId,
    league: detectLeague(
      categoryName || ev.sport?.category?.name || "",
      homeTeam,
      awayTeam,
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

/**
 * Fetches currently LIVE and UPCOMING vFootball events directly from SportyBet factsCenter
 * with 1X2 (1), Double Chance (10), Over/Under (18), and GG/NG (29) markets.
 */
export async function fetchVFootballEvents(
  region: SportyRegion = "ng",
): Promise<{ live: VFootballEvent[]; upcoming: VFootballEvent[] }> {
  const headers = buildSportyHeaders(region, false);
  const now = new Date();
  const liveMap = new Map<string, VFootballEvent>();
  const upcomingMap = new Map<string, VFootballEvent>();

  const liveUrl = `https://www.sportybet.com/api/${region}/factsCenter/liveOrPrematchEvents?sportId=${encodeURIComponent(VFOOTBALL_SPORT_ID)}&marketId=1,18,10,29&_t=${Date.now()}`;
  const upcomingUrls = [1, 2, 3, 4, 5].map(
    (pageNum) =>
      `https://www.sportybet.com/api/${region}/factsCenter/pcUpcomingEvents?sportId=${encodeURIComponent(VFOOTBALL_SPORT_ID)}&marketId=1,18,10,29&pageSize=100&pageNum=${pageNum}&_t=${Date.now()}`,
  );

  const [liveRes, ...upResponses] = await Promise.allSettled([
    fetch(liveUrl, { headers, signal: AbortSignal.timeout(10000) }),
    ...upcomingUrls.map((u) =>
      fetch(u, { headers, signal: AbortSignal.timeout(10000) }),
    ),
  ]);

  if (liveRes.status === "fulfilled" && liveRes.value.ok) {
    try {
      const json = (await liveRes.value.json()) as {
        data?:
          | Array<{ categoryName?: string; events?: RawSportyEvent[] }>
          | {
              tournaments?: Array<{
                categoryName?: string;
                events?: RawSportyEvent[];
              }>;
            };
      };
      const tournaments = Array.isArray(json?.data)
        ? json.data
        : json?.data?.tournaments || [];
      for (const t of tournaments) {
        for (const rawEv of t.events || []) {
          const parsed = parseRawEvent(rawEv, t.categoryName || "", now);
          if (!parsed) continue;
          if (parsed.status === "LIVE") {
            liveMap.set(parsed.eventId, parsed);
          } else {
            upcomingMap.set(parsed.eventId, parsed);
          }
        }
      }
    } catch {
      // Ignore malformed live payload; upcoming pages may still succeed
    }
  }

  for (const res of upResponses) {
    if (res.status !== "fulfilled" || !res.value.ok) continue;
    try {
      const json = (await res.value.json()) as {
        data?: {
          tournaments?: Array<{
            categoryName?: string;
            events?: RawSportyEvent[];
          }>;
        };
      };
      const tournaments = json?.data?.tournaments || [];
      for (const t of tournaments) {
        for (const rawEv of t.events || []) {
          const parsed = parseRawEvent(rawEv, t.categoryName || "", now);
          if (!parsed || liveMap.has(parsed.eventId)) continue;
          upcomingMap.set(parsed.eventId, parsed);
        }
      }
    } catch {
      // Ignore single page parse error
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
    Array.from(upcomingMap.values()).sort(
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

  return { live, upcoming };
}

async function fetchSingleEventMarkets(
  eventId: string,
  isLive: boolean,
  region: SportyRegion,
): Promise<RawSportyMarket[]> {
  const productId = isLive ? 1 : 3;
  const url = `https://www.sportybet.com/api/${region}/factsCenter/event?eventId=${encodeURIComponent(eventId)}&productId=${productId}&_t=${Date.now()}`;
  try {
    const res = await fetch(url, {
      headers: buildSportyHeaders(region, false),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: { markets?: RawSportyMarket[] };
    };
    return Array.isArray(json?.data?.markets) ? json.data.markets : [];
  } catch {
    return [];
  }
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

  const resolvedItems: Array<{
    event: VFootballEvent;
    pick: NormalizedMarketPick;
    odd: number;
  }> = [];
  const seenEventIds = new Set<string>();

  for (let i = 0; i < selections.length; i++) {
    const sel = selections[i];
    const normalizedPick = normalizeMarketPick(sel.pick);
    if (!normalizedPick) {
      return {
        ok: false,
        error: `Unsupported market or pick "${sel.pick}" on selection #${i + 1}. Supported picks: Home (1), Draw (X), Away (2), 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away), Over/Under (e.g. Over 2.5, Under 2.5), GG (BTTS Yes), NG (BTTS No), and 1st Half 1X2.`,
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

    // Verify market availability & live odds
    let check = findActiveOutcome(event.markets, normalizedPick);
    if (!check.active) {
      const fullMarkets = await fetchSingleEventMarkets(
        event.eventId,
        event.status === "LIVE",
        region,
      );
      if (fullMarkets.length > 0) {
        check = findActiveOutcome(fullMarkets, normalizedPick);
      }
    }

    if (!check.active) {
      return {
        ok: false,
        error: `Selection #${i + 1} (${event.homeTeam} vs ${event.awayTeam}, ${normalizedPick.marketLabel}) cannot be booked: ${check.reason || "Market unavailable"}.`,
      };
    }

    resolvedItems.push({
      event,
      pick: normalizedPick,
      odd: check.odd ?? 1,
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

  // Map confirmed odds from SportyBet response outcomes when available
  const confirmedByEventId = new Map<string, RawSportyMarket[]>();
  for (const outEv of data.outcomes || []) {
    if (outEv.eventId && Array.isArray(outEv.markets)) {
      confirmedByEventId.set(outEv.eventId, outEv.markets);
    }
  }

  const legs: BookedLeg[] = resolvedItems.map(({ event, pick, odd }) => {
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
