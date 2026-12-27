import fs from "node:fs";
import path from "node:path";
import {
  SCRAPER_DATA_DIR,
  parseScoreGoals,
  queryMatchResults,
  type ResultMatchRecord,
} from "@/lib/scraper-store";

export const BOOKED_CODES_FILE = path.join(SCRAPER_DATA_DIR, "booked_codes.json");
const MAX_TRACKED_BOOKINGS = 500;

export type BookingSource = "chat" | "lab" | "live" | "match" | "api" | "mcp";

export interface TrackedBookingLeg {
  gameId: string;
  eventId: string;
  league: string;
  home: string;
  away: string;
  market: string;
  pick: string;
  odd: number;
  kickoff: string;
  status: "PENDING" | "WON" | "LOST";
  finalScore?: string;
  htScore?: string;
}

export interface TrackedBooking {
  id: string;
  bookingCode: string;
  shareUrl: string;
  source: BookingSource;
  label: string;
  createdAt: string;
  settledAt?: string;
  totalOdds: number;
  status: "PENDING" | "WON" | "LOST";
  legsWon: number;
  legsLost: number;
  legsPending: number;
  totalLegs: number;
  netProfitUnits: number;
  legs: TrackedBookingLeg[];
}

export interface TrackedBookingSummary {
  totalCodes: number;
  codesWon: number;
  codesLost: number;
  codesPending: number;
  codeWinRatePct: number;
  totalMatchesWon: number;
  totalMatchesLost: number;
  totalMatchesPending: number;
  totalMatchesSettled: number;
  matchWinRatePct: number;
  netProfitUnits: number;
  roiPct: number;
}

export interface TrackedBookingLegInput {
  gameId?: string;
  eventId?: string;
  league?: string;
  home: string;
  away: string;
  market: string;
  pick: string;
  odd: number;
  kickoff?: string;
}

export interface RecordTrackedBookingInput {
  bookingCode: string;
  shareUrl: string;
  source?: BookingSource;
  label?: string;
  totalOdds: number;
  createdAt?: string;
  legs: TrackedBookingLegInput[];
}

export interface TrackedBookingsFilter {
  source?: string;
  status?: string;
  limit?: number;
}

export interface TrackedBookingsResponse {
  summary: TrackedBookingSummary;
  bookings: TrackedBooking[];
}

export interface SettleTrackedBookingsResult {
  newlySettledLegs: number;
  newlySettledCodes: number;
  totalTracked: number;
}

interface BookedCodesStoreFile {
  updatedAt: string | null;
  bookings: TrackedBooking[];
}

const VALID_SOURCES: readonly BookingSource[] = [
  "chat",
  "lab",
  "live",
  "match",
  "api",
  "mcp",
];

// In-process serialized write queue for booked_codes.json mutations
let bookingStoreLockChain: Promise<void> = Promise.resolve();

async function withBookingStoreLock<T>(fn: () => Promise<T> | T): Promise<T> {
  let releaseLock!: () => void;
  const nextLock = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  const prevLock = bookingStoreLockChain;
  bookingStoreLockChain = prevLock.then(() => nextLock);
  await prevLock;
  try {
    return await fn();
  } finally {
    releaseLock();
  }
}

export function normalizeBookingSource(source?: string): BookingSource {
  const lower = String(source || "api").trim().toLowerCase();
  return (VALID_SOURCES as readonly string[]).includes(lower)
    ? (lower as BookingSource)
    : "api";
}

function readStoreFile(): BookedCodesStoreFile {
  try {
    if (!fs.existsSync(BOOKED_CODES_FILE)) {
      return { updatedAt: null, bookings: [] };
    }
    const raw = fs.readFileSync(BOOKED_CODES_FILE, "utf8").trim();
    if (!raw) return { updatedAt: null, bookings: [] };
    const parsed = JSON.parse(raw) as Partial<BookedCodesStoreFile>;
    const bookings = Array.isArray(parsed.bookings) ? parsed.bookings : [];
    return {
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      bookings: bookings.slice(0, MAX_TRACKED_BOOKINGS),
    };
  } catch {
    return { updatedAt: null, bookings: [] };
  }
}

function writeStoreFile(store: BookedCodesStoreFile): void {
  fs.mkdirSync(SCRAPER_DATA_DIR, { recursive: true });
  const trimmed: BookedCodesStoreFile = {
    updatedAt: store.updatedAt ?? new Date().toISOString(),
    bookings: store.bookings.slice(0, MAX_TRACKED_BOOKINGS),
  };
  const payload = JSON.stringify(trimmed, null, 2);
  const tmpPath = `${BOOKED_CODES_FILE}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;

  try {
    fs.writeFileSync(tmpPath, payload, "utf8");
    try {
      fs.renameSync(tmpPath, BOOKED_CODES_FILE);
    } catch {
      // Windows fallback when destination is briefly locked
      fs.writeFileSync(BOOKED_CODES_FILE, payload, "utf8");
    }
  } finally {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore temp cleanup failure
    }
  }
}

/**
 * Computes strict full-code win status and flat 1-unit payout for a booking code.
 * - WON only when totalLegs > 0 && legsWon === totalLegs && legsLost === 0 && legsPending === 0
 * - LOST immediately when legsLost > 0
 * - PENDING otherwise
 */
function recomputeBookingStats(
  booking: TrackedBooking,
  nowISO?: string,
): { changed: boolean; becameSettled: boolean } {
  const prevStatus = booking.status;
  const prevWon = booking.legsWon;
  const prevLost = booking.legsLost;
  const prevPending = booking.legsPending;
  const prevProfit = booking.netProfitUnits;

  let legsWon = 0;
  let legsLost = 0;
  let legsPending = 0;
  for (const leg of booking.legs) {
    if (leg.status === "WON") legsWon++;
    else if (leg.status === "LOST") legsLost++;
    else legsPending++;
  }

  const totalLegs = booking.legs.length;
  let status: "PENDING" | "WON" | "LOST" = "PENDING";
  if (totalLegs > 0 && legsWon === totalLegs && legsLost === 0 && legsPending === 0) {
    status = "WON";
  } else if (legsLost > 0) {
    status = "LOST";
  }

  const safeOdds =
    Number.isFinite(booking.totalOdds) && booking.totalOdds > 1
      ? booking.totalOdds
      : 1;
  const netProfitUnits =
    status === "WON"
      ? Number((safeOdds - 1).toFixed(2))
      : status === "LOST"
        ? -1
        : 0;

  booking.legsWon = legsWon;
  booking.legsLost = legsLost;
  booking.legsPending = legsPending;
  booking.totalLegs = totalLegs;
  booking.status = status;
  booking.netProfitUnits = netProfitUnits;

  const becameSettled = prevStatus === "PENDING" && status !== "PENDING";
  if (status !== "PENDING" && !booking.settledAt && nowISO) {
    booking.settledAt = nowISO;
  }

  const changed =
    prevStatus !== status ||
    prevWon !== legsWon ||
    prevLost !== legsLost ||
    prevPending !== legsPending ||
    prevProfit !== netProfitUnits;

  return { changed, becameSettled };
}

function normalizeOutcomeText(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function evaluateFromGoals(
  cleaned: string,
  hg: number,
  ag: number,
): "WON" | "LOST" | null {
  const total = hg + ag;

  // Double Chance (check before 1X2 so "1X (Home or Draw)" does not collide with "1")
  if (
    cleaned === "1x" ||
    cleaned.includes("1x (home or draw)") ||
    cleaned.includes("dc 1x") ||
    cleaned.includes("double chance: 1x") ||
    cleaned.includes("double chance 1x") ||
    cleaned.includes("home or draw") ||
    cleaned.includes("draw or home")
  ) {
    return hg >= ag ? "WON" : "LOST";
  }
  if (
    cleaned === "12" ||
    cleaned.includes("12 (home or away)") ||
    cleaned.includes("dc 12") ||
    cleaned.includes("double chance: 12") ||
    cleaned.includes("double chance 12") ||
    cleaned.includes("home or away") ||
    cleaned.includes("away or home") ||
    cleaned.includes("no draw")
  ) {
    return hg !== ag ? "WON" : "LOST";
  }
  if (
    cleaned === "x2" ||
    cleaned.includes("x2 (draw or away)") ||
    cleaned.includes("dc x2") ||
    cleaned.includes("double chance: x2") ||
    cleaned.includes("double chance x2") ||
    cleaned.includes("draw or away") ||
    cleaned.includes("away or draw")
  ) {
    return ag >= hg ? "WON" : "LOST";
  }

  // Strip "over/under X.5:" headers so "Home Team Over/Under 1.5: Under 1.5" does not match "over"
  const text = cleaned
    .replace(/\bover\s*\/\s*under(?:\s*\d+(?:\.\d+)?)?\s*:?\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Home Team Over / Under (MUST check before generic match total Over / Under)
  const homeUnderMatch = text.match(
    /(?:^|\s)(?:home(?:\s+team)?(?:\s+(?:total|goals?))?|h)\s*(?:under|un|u)\s*(\d+(?:\.\d+)?)(?:\s*goals?)?(?:$|\s)/,
  );
  if (homeUnderMatch) {
    const line = Number.parseFloat(homeUnderMatch[1]);
    if (Number.isFinite(line)) {
      return hg < line ? "WON" : "LOST";
    }
  }
  const homeOverMatch = text.match(
    /(?:^|\s)(?:home(?:\s+team)?(?:\s+(?:total|goals?))?|h)\s*(?:over|ov|o)\s*(\d+(?:\.\d+)?)(?:\s*goals?)?(?:$|\s)/,
  );
  if (homeOverMatch) {
    const line = Number.parseFloat(homeOverMatch[1]);
    if (Number.isFinite(line)) {
      return hg > line ? "WON" : "LOST";
    }
  }
  const homeBareMatch = text.match(
    /(?:^|\s)(?:home(?:\s+team)?(?:\s+(?:total|goals?))?|h)\s*(\d+\.\d+)(?:\s*goals?)?(?:$|\s)/,
  );
  if (homeBareMatch) {
    const line = Number.parseFloat(homeBareMatch[1]);
    if (Number.isFinite(line)) {
      return hg > line ? "WON" : "LOST";
    }
  }
  if (/(?:^|\s)(?:home(?:\s+team)?|h)\s*(?:2\+|two)(?:\s*goals?)?(?:$|\s)/.test(text)) {
    return hg >= 2 ? "WON" : "LOST";
  }

  // Away Team Over / Under (MUST check before generic match total Over / Under)
  const awayUnderMatch = text.match(
    /(?:^|\s)(?:away(?:\s+team)?(?:\s+(?:total|goals?))?|a)\s*(?:under|un|u)\s*(\d+(?:\.\d+)?)(?:\s*goals?)?(?:$|\s)/,
  );
  if (awayUnderMatch) {
    const line = Number.parseFloat(awayUnderMatch[1]);
    if (Number.isFinite(line)) {
      return ag < line ? "WON" : "LOST";
    }
  }
  const awayOverMatch = text.match(
    /(?:^|\s)(?:away(?:\s+team)?(?:\s+(?:total|goals?))?|a)\s*(?:over|ov|o)\s*(\d+(?:\.\d+)?)(?:\s*goals?)?(?:$|\s)/,
  );
  if (awayOverMatch) {
    const line = Number.parseFloat(awayOverMatch[1]);
    if (Number.isFinite(line)) {
      return ag > line ? "WON" : "LOST";
    }
  }
  const awayBareMatch = text.match(
    /(?:^|\s)(?:away(?:\s+team)?(?:\s+(?:total|goals?))?|a)\s*(\d+\.\d+)(?:\s*goals?)?(?:$|\s)/,
  );
  if (awayBareMatch) {
    const line = Number.parseFloat(awayBareMatch[1]);
    if (Number.isFinite(line)) {
      return ag > line ? "WON" : "LOST";
    }
  }
  if (/(?:^|\s)(?:away(?:\s+team)?|a)\s*(?:2\+|two)(?:\s*goals?)?(?:$|\s)/.test(text)) {
    return ag >= 2 ? "WON" : "LOST";
  }

  // Match Total Over / Under (supports 0.5, 1.5, 2.5, 3.5, 4.5, etc.)
  const overMatch = text.match(/\b(?:over|ov|o)\s*(\d+(?:\.\d+)?)\b/);
  if (overMatch) {
    const line = Number.parseFloat(overMatch[1]);
    if (Number.isFinite(line)) {
      return total > line ? "WON" : "LOST";
    }
  }
  const underMatch = text.match(/\b(?:under|un|u)\s*(\d+(?:\.\d+)?)\b/);
  if (underMatch) {
    const line = Number.parseFloat(underMatch[1]);
    if (Number.isFinite(line)) {
      return total < line ? "WON" : "LOST";
    }
  }
  if (
    /^1\.5(?:\s*goals?)?$/.test(text) ||
    /^(?:2\+|two)(?:\s+(?:match|total))?(?:\s*goals?)?$/.test(text)
  ) {
    return total >= 2 ? "WON" : "LOST";
  }

  // GG / BTTS Yes & NG / BTTS No
  if (
    cleaned === "gg" ||
    cleaned === "btts" ||
    cleaned.includes("btts yes") ||
    cleaned.includes("gg (btts yes)") ||
    cleaned.includes("gg yes") ||
    cleaned.includes("both teams to score yes") ||
    cleaned === "both teams to score"
  ) {
    return hg > 0 && ag > 0 ? "WON" : "LOST";
  }
  if (
    cleaned === "ng" ||
    cleaned.includes("btts no") ||
    cleaned.includes("ng (btts no)") ||
    cleaned.includes("ng no") ||
    cleaned.includes("no goal") ||
    cleaned.includes("both teams to score no")
  ) {
    return hg === 0 || ag === 0 ? "WON" : "LOST";
  }

  // 1X2
  if (
    cleaned === "1" ||
    cleaned === "h" ||
    cleaned === "home" ||
    cleaned === "home win" ||
    cleaned === "home (1)" ||
    cleaned.includes("1x2: home") ||
    cleaned.includes("1x2 home") ||
    cleaned.includes("1x2 1")
  ) {
    return hg > ag ? "WON" : "LOST";
  }
  if (
    cleaned === "x" ||
    cleaned === "d" ||
    cleaned === "draw" ||
    cleaned === "draw (x)" ||
    cleaned.includes("1x2: draw") ||
    cleaned.includes("1x2 draw") ||
    cleaned.includes("1x2 x")
  ) {
    return hg === ag ? "WON" : "LOST";
  }
  if (
    cleaned === "2" ||
    cleaned === "a" ||
    cleaned === "away" ||
    cleaned === "away win" ||
    cleaned === "away (2)" ||
    cleaned.includes("1x2: away") ||
    cleaned.includes("1x2 away") ||
    cleaned.includes("1x2 2")
  ) {
    return ag > hg ? "WON" : "LOST";
  }

  return null;
}

/**
 * Evaluates a tracked leg's pick/market against final score (and halftime score for HT markets).
 */
export function evaluatePickOutcome(
  pick: string,
  market: string,
  score: string | null | undefined,
  htScore?: string | null | undefined,
): "WON" | "LOST" | null {
  const combined = normalizeOutcomeText(`${pick} ${market}`);
  const isHalfTime = /\b(ht|1h|1st half|first half|half time|halftime)\b/.test(
    combined,
  );

  if (isHalfTime) {
    const htGoals = parseScoreGoals(htScore);
    if (!htGoals) return null;
    const stripHt = (raw: string) =>
      normalizeOutcomeText(raw)
        .replace(/\b(1st half|first half|half time|halftime|ht|1h)\b/g, " ")
        .replace(/1x2\s*:/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const fromPick = evaluateFromGoals(stripHt(pick), htGoals[0], htGoals[1]);
    if (fromPick) return fromPick;
    return evaluateFromGoals(stripHt(market), htGoals[0], htGoals[1]);
  }

  const ftGoals = parseScoreGoals(score);
  if (!ftGoals) return null;

  const normPick = normalizeOutcomeText(pick);
  const normMarket = normalizeOutcomeText(market);
  const marketHasTeamScope = /\b(?:home|away)\s+team\b/.test(normMarket);
  const pickHasTeamScope = /\b(?:home|away)\b/.test(normPick) || /^[ha]\s*(?:over|ov|o|under|un|u|\d+\.\d+|2\+)/.test(normPick);

  if (marketHasTeamScope && !pickHasTeamScope) {
    const fromCombined = evaluateFromGoals(
      normalizeOutcomeText(`${market} ${pick}`),
      ftGoals[0],
      ftGoals[1],
    );
    if (fromCombined) return fromCombined;
  }

  const fromPick = evaluateFromGoals(normPick, ftGoals[0], ftGoals[1]);
  if (fromPick) return fromPick;
  return evaluateFromGoals(normMarket, ftGoals[0], ftGoals[1]);
}

function extractDateAndTime(kickoff: string): { date: string | null; time: string | null } {
  const raw = String(kickoff || "").trim();
  const dateMatch = raw.match(/(\d{4}-\d{2}-\d{2})/);
  const timeMatch = raw.match(/(\d{2}:\d{2})/);
  return {
    date: dateMatch ? dateMatch[1] : null,
    time: timeMatch ? timeMatch[1] : null,
  };
}

function parseMinutesOfDay(hhmm: string | null | undefined): number | null {
  const m = String(hhmm || "").trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

/**
 * SportyBet recycles 5-digit game_ids across different leagues and kickoff times.
 * Never settle a tracked leg by game_id alone: always verify teams, date, and kickoff time.
 */
function isSameFixtureForTrackedLeg(
  leg: TrackedBookingLeg,
  res: ResultMatchRecord,
): boolean {
  if (!res.score) return false;
  const legHome = leg.home.trim().toLowerCase();
  const legAway = leg.away.trim().toLowerCase();
  const resHome = res.home_team.trim().toLowerCase();
  const resAway = res.away_team.trim().toLowerCase();
  if (!legHome || !legAway || legHome !== resHome || legAway !== resAway) {
    return false;
  }

  const legLeague = leg.league.trim().toLowerCase();
  const resLeague = res.league.trim().toLowerCase();
  if (legLeague && resLeague && legLeague !== "all" && legLeague !== resLeague) {
    return false;
  }

  const { date: legDate, time: legTime } = extractDateAndTime(leg.kickoff);
  if (legDate && res.match_date && legDate !== res.match_date) {
    return false;
  }

  const legMin = parseMinutesOfDay(legTime);
  const resMin = parseMinutesOfDay(res.match_time);
  if (legMin !== null && resMin !== null) {
    if (Math.abs(legMin - resMin) > 2) return false;
  } else if (legTime && res.match_time && legTime !== res.match_time) {
    return false;
  }

  return true;
}

function findMatchingResult(
  leg: TrackedBookingLeg,
  byGameId: Map<string, ResultMatchRecord[]>,
  byFullKey: Map<string, ResultMatchRecord>,
  byTeamTimeKey: Map<string, ResultMatchRecord>,
): ResultMatchRecord | undefined {
  const home = leg.home.trim().toLowerCase();
  const away = leg.away.trim().toLowerCase();
  if (!home || !away) return undefined;

  const league = leg.league.trim().toLowerCase();
  const { date, time } = extractDateAndTime(leg.kickoff);

  if (league && date && time) {
    const hit = byFullKey.get(`${league}|${date}|${time}|${home}|${away}`);
    if (hit && isSameFixtureForTrackedLeg(leg, hit)) return hit;
  }
  if (date && time) {
    const hit = byTeamTimeKey.get(`${date}|${time}|${home}|${away}`);
    if (hit && isSameFixtureForTrackedLeg(leg, hit)) return hit;
  }

  const gid = String(leg.gameId || "").trim();
  if (gid) {
    const candidates = byGameId.get(gid) ?? [];
    for (const candidate of candidates) {
      if (isSameFixtureForTrackedLeg(leg, candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

/**
 * Records a real SportyBet booking code to booked_codes.json (deduplicating by bookingCode).
 */
export async function recordTrackedBooking(
  input: RecordTrackedBookingInput,
): Promise<TrackedBooking> {
  const code = String(input.bookingCode || "").trim().toUpperCase();
  if (!code) {
    throw new Error("bookingCode is required to record a tracked booking.");
  }

  return withBookingStoreLock(() => {
    const store = readStoreFile();
    const existing = store.bookings.find(
      (b) => b.bookingCode.trim().toUpperCase() === code,
    );
    if (existing) {
      return existing;
    }

    const nowISO = input.createdAt || new Date().toISOString();
    const source = normalizeBookingSource(input.source);
    const legs: TrackedBookingLeg[] = (Array.isArray(input.legs) ? input.legs : []).map(
      (leg) => ({
        gameId: String(leg.gameId || "").trim(),
        eventId: String(leg.eventId || "").trim(),
        league: String(leg.league || "").trim(),
        home: String(leg.home || "").trim(),
        away: String(leg.away || "").trim(),
        market: String(leg.market || "").trim(),
        pick: String(leg.pick || "").trim(),
        odd: Number.isFinite(leg.odd) && leg.odd > 0 ? Number(leg.odd.toFixed(2)) : 1,
        kickoff: String(leg.kickoff || "").trim(),
        status: "PENDING",
      }),
    );

    const computedOdds =
      Number.isFinite(input.totalOdds) && input.totalOdds > 0
        ? Number(input.totalOdds.toFixed(2))
        : Number(
            legs.reduce((acc, leg) => acc * (leg.odd || 1), 1).toFixed(2),
          );

    const defaultLabel =
      legs.length === 1
        ? `${legs[0].home} vs ${legs[0].away} (${legs[0].pick})`
        : `${legs.length}-Leg vFootball Slip`;

    const booking: TrackedBooking = {
      id: `bk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bookingCode: code,
      shareUrl: String(input.shareUrl || "").trim(),
      source,
      label: String(input.label || "").trim() || defaultLabel,
      createdAt: nowISO,
      totalOdds: computedOdds,
      status: "PENDING",
      legsWon: 0,
      legsLost: 0,
      legsPending: legs.length,
      totalLegs: legs.length,
      netProfitUnits: 0,
      legs,
    };

    recomputeBookingStats(booking, nowISO);

    store.bookings = [booking, ...store.bookings].slice(0, MAX_TRACKED_BOOKINGS);
    store.updatedAt = nowISO;
    writeStoreFile(store);

    return booking;
  });
}

/**
 * Matches all PENDING legs in booked_codes.json against 7-day completed results
 * from queryMatchResults and updates each leg and full-code booking status.
 */
export async function settleTrackedBookings(): Promise<SettleTrackedBookingsResult> {
  return withBookingStoreLock(() => {
    const store = readStoreFile();
    if (store.bookings.length === 0) {
      return { newlySettledLegs: 0, newlySettledCodes: 0, totalTracked: 0 };
    }

    const results = queryMatchResults({ date: "ALL", limit: 50000 }).matches;
    const byGameId = new Map<string, ResultMatchRecord[]>();
    const byFullKey = new Map<string, ResultMatchRecord>();
    const byTeamTimeKey = new Map<string, ResultMatchRecord>();

    for (const r of results) {
      if (r.game_id) {
        const gid = String(r.game_id).trim();
        const bucket = byGameId.get(gid);
        if (bucket) bucket.push(r);
        else byGameId.set(gid, [r]);
      }
      const home = r.home_team.trim().toLowerCase();
      const away = r.away_team.trim().toLowerCase();
      const league = r.league.trim().toLowerCase();
      byFullKey.set(`${league}|${r.match_date}|${r.match_time}|${home}|${away}`, r);
      byTeamTimeKey.set(`${r.match_date}|${r.match_time}|${home}|${away}`, r);
    }

    const nowISO = new Date().toISOString();
    let newlySettledLegs = 0;
    let newlySettledCodes = 0;
    let dirty = false;

    for (const booking of store.bookings) {
      for (const leg of booking.legs) {
        const hit = findMatchingResult(leg, byGameId, byFullKey, byTeamTimeKey);
        if (leg.status === "PENDING") {
          if (!hit || !hit.score) continue;

          const outcome = evaluatePickOutcome(
            leg.pick,
            leg.market,
            hit.score,
            hit.ht_score,
          );
          if (outcome) {
            leg.status = outcome;
            leg.finalScore = hit.score;
            if (hit.ht_score) {
              leg.htScore = hit.ht_score;
            }
            newlySettledLegs++;
            dirty = true;
          }
        } else if (!hit) {
          // Self-heal legs falsely settled earlier by a recycled game_id
          leg.status = "PENDING";
          delete leg.finalScore;
          delete leg.htScore;
          dirty = true;
        }
      }

      const { changed, becameSettled } = recomputeBookingStats(booking, nowISO);
      if (changed) dirty = true;
      if (becameSettled) newlySettledCodes++;
    }

    if (dirty) {
      store.updatedAt = nowISO;
      writeStoreFile(store);
    }

    return {
      newlySettledLegs,
      newlySettledCodes,
      totalTracked: store.bookings.length,
    };
  });
}

function buildSummary(bookings: TrackedBooking[]): TrackedBookingSummary {
  let codesWon = 0;
  let codesLost = 0;
  let codesPending = 0;
  let totalMatchesWon = 0;
  let totalMatchesLost = 0;
  let totalMatchesPending = 0;
  let netProfit = 0;

  for (const b of bookings) {
    if (b.status === "WON") codesWon++;
    else if (b.status === "LOST") codesLost++;
    else codesPending++;

    totalMatchesWon += b.legsWon;
    totalMatchesLost += b.legsLost;
    totalMatchesPending += b.legsPending;
    netProfit += b.netProfitUnits;
  }

  const totalCodes = bookings.length;
  const settledCodes = codesWon + codesLost;
  const codeWinRatePct =
    settledCodes > 0
      ? Number(((codesWon / settledCodes) * 100).toFixed(1))
      : 0;

  const totalMatchesSettled = totalMatchesWon + totalMatchesLost;
  const matchWinRatePct =
    totalMatchesSettled > 0
      ? Number(((totalMatchesWon / totalMatchesSettled) * 100).toFixed(1))
      : 0;

  const netProfitUnits = Number(netProfit.toFixed(2));
  const roiPct =
    settledCodes > 0
      ? Number(((netProfit / settledCodes) * 100).toFixed(1))
      : 0;

  return {
    totalCodes,
    codesWon,
    codesLost,
    codesPending,
    codeWinRatePct,
    totalMatchesWon,
    totalMatchesLost,
    totalMatchesPending,
    totalMatchesSettled,
    matchWinRatePct,
    netProfitUnits,
    roiPct,
  };
}

/**
 * Returns tracked bookings and aggregated strict full-code & match-level stats.
 */
export function getTrackedBookings(
  filter?: TrackedBookingsFilter,
): TrackedBookingsResponse {
  const store = readStoreFile();
  let rows = [...store.bookings];

  if (filter?.source && filter.source.trim() && filter.source.trim().toUpperCase() !== "ALL") {
    const src = filter.source.trim().toLowerCase();
    rows = rows.filter((b) => b.source.toLowerCase() === src);
  }

  if (filter?.status && filter.status.trim() && filter.status.trim().toUpperCase() !== "ALL") {
    const st = filter.status.trim().toUpperCase();
    rows = rows.filter((b) => b.status === st);
  }

  // Ensure every booking reflects strict full-code stats before summarizing
  for (const b of rows) {
    recomputeBookingStats(b);
  }

  const summary = buildSummary(rows);
  const limit =
    typeof filter?.limit === "number" && Number.isFinite(filter.limit) && filter.limit > 0
      ? Math.min(Math.floor(filter.limit), MAX_TRACKED_BOOKINGS)
      : 100;

  return {
    summary,
    bookings: rows.slice(0, limit),
  };
}
