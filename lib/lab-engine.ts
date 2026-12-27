import fs from "node:fs";
import path from "node:path";
import {
  SCRAPER_DATA_DIR,
  getSevenDayWindow,
  parseScoreGoals,
  readAllSevenDayResults,
  readLiveFeed,
  toISODate,
  type LiveMatchRecord,
  type MatchOdds,
  type ResultMatchRecord,
} from "@/lib/scraper-store";
import {
  bookVFootballSelections,
  fetchVFootballEvents,
  normalizeMarketPick,
  normalizeRegion,
  type BookSelectionInput,
  type BookingResult,
  type VFootballEvent,
} from "@/lib/sporty-booker";

export const LAB_STORE_FILE = path.join(SCRAPER_DATA_DIR, "lab_store.json");

export const VIRTUAL_LEAGUES = [
  "England - Virtual",
  "Spain - Virtual",
  "Italy - Virtual",
  "Germany - Virtual",
  "France - Virtual",
] as const;

export type VirtualLeague = (typeof VIRTUAL_LEAGUES)[number];
export type LabLeagueScope = "ALL" | VirtualLeague;

export const LAB_MARKETS = [
  "1",
  "X",
  "2",
  "1X",
  "12",
  "X2",
  "Over 1.5",
  "Under 1.5",
  "Home Over 1.5",
  "Away Over 1.5",
  "Over 2.5",
  "Under 2.5",
  "GG",
  "NG",
] as const;

export type LabMarket = (typeof LAB_MARKETS)[number];
export type LabTimeframe = "daily" | "mid_week" | "all_7d";

export interface TimeframeHitStat {
  hits: number;
  total: number;
  hitRatePct: number;
  streak: number;
  drought: number;
  avgOdd?: number;
  netProfitUnits?: number;
  roiPct?: number;
  evPct?: number;
  wilsonLowerPct?: number;
}

export interface TimeframeStats {
  daily: TimeframeHitStat;
  mid_week: TimeframeHitStat;
  all_7d: TimeframeHitStat;
}

export interface StrategyRecord {
  id: string;
  name: string;
  league: string;
  position: number;
  market: LabMarket;
  timeframe: LabTimeframe;
  confidence: number;
  sampleSize: number;
  sequenceHda: string;
  rationale: string;
  timeframeStats?: TimeframeStats;
  allTimeWins: number;
  allTimeRuns: number;
  allTimeWinRate: number;
  todayDate: string;
  todayWins: number;
  todayRuns: number;
  todayWinRate: number;
  lastRunWorked100: boolean;
  reusedCount: number;
  lastBookedAt?: string | null;
  lastSettledAt?: string | null;
  settledLegs?: number;
  wonLegs?: number;
  avgOdd?: number;
  netProfitUnits?: number;
  roiPct?: number;
  evPct?: number;
  wilsonLowerPct?: number;
}

export interface BookedLegWithStatus {
  event_id?: string;
  game_id: string;
  league: string;
  position: number;
  match_date: string;
  match_time: string;
  home_team: string;
  away_team: string;
  market: LabMarket;
  pick: string;
  odd: number;
  status: "PENDING" | "WON" | "LOST";
  final_score: string | null;
  ht_score: string | null;
}

export interface LabBookingSnapshot {
  ok: boolean;
  booking_code: string | null;
  share_url: string | null;
  total_odds: number;
  legs: BookedLegWithStatus[];
  error?: string;
}

export interface SettlementSummary {
  settledLegs: number;
  wonLegs: number;
  lostLegs: number;
  pendingLegs: number;
  totalLegs: number;
  matchesWon?: number;
  matchesTotal?: number;
  codesWon?: number;
  codesLost?: number;
  codesPending?: number;
  totalCodes?: number;
  codeWinRatePct?: number;
  hitRatePct: number;
  status: "PENDING" | "WON" | "PARTIAL" | "LOST";
  avgOdd?: number;
  netProfitUnits?: number;
  roiPct?: number;
  evPct?: number;
}

export interface LabAnalysisItem {
  id: string;
  strategyId: string;
  name: string;
  league: string;
  position: number;
  market: LabMarket;
  timeframe: LabTimeframe;
  confidence: number;
  sampleSize: number;
  sequenceHda: string;
  rationale: string;
  reusedFromWinner: boolean;
  timeframeStats: TimeframeStats;
  booking: LabBookingSnapshot;
  settlement: SettlementSummary;
  countedInStrategyStats?: boolean;
  countedSettledLegs?: number;
  countedWonLegs?: number;
  avgOdd?: number;
  netProfitUnits?: number;
  roiPct?: number;
  evPct?: number;
  wilsonLowerPct?: number;
}

export interface LabRun {
  id: string;
  mode: "FULL_5" | "SCOPED";
  spec: string | null;
  minOdd?: number | null;
  createdAt: string;
  dayLabel: string;
  analyses: LabAnalysisItem[];
  settlement: SettlementSummary;
}

export interface EliteBookingRecord {
  runId: string;
  analysisId: string;
  strategyId: string;
  strategyName: string;
  bookingCode: string;
  shareUrl: string;
  hitRatePct: number;
  wonLegs: number;
  totalLegs: number;
  totalOdds: number;
  settledAt: string;
  league: string;
  position: number;
  market: LabMarket;
  timeframe: LabTimeframe;
}

export interface LabStore {
  active: boolean;
  activeSince: string | null;
  lastUpdatedAt: string | null;
  strategies: Record<string, StrategyRecord>;
  runs: LabRun[];
  elite80: EliteBookingRecord[];
}

export interface LabSummaryStats {
  totalRuns: number;
  fullRunsCount: number;
  scopedRunsCount: number;
  totalStrategies: number;
  activeWinners100Count: number;
  elite80Count: number;
  codesWon?: number;
  codesLost?: number;
  codesPending?: number;
  totalCodes?: number;
  codeWinRatePct?: number;
  matchesWon?: number;
  matchesTotal?: number;
  settledLegs: number;
  wonLegs: number;
  lostLegs: number;
  pendingLegs: number;
  overallHitRatePct: number;
  todayWins: number;
  todayRuns: number;
  todayWinRatePct: number;
  avgOdd?: number;
  netProfitUnits?: number;
  roiPct?: number;
  evPct?: number;
}

export interface TimeframeBreakdownEntry {
  strategies: number;
  avgConfidence: number;
  runs: number;
  wins: number;
  winRatePct: number;
}

export interface LabDashboardPayload {
  active: boolean;
  activeSince: string | null;
  lastUpdatedAt: string | null;
  summary: LabSummaryStats;
  runs: LabRun[];
  rankings: {
    byAllTime: StrategyRecord[];
    byToday: StrategyRecord[];
    working100: StrategyRecord[];
  };
  elite80: EliteBookingRecord[];
  timeframeBreakdown: Record<LabTimeframe, TimeframeBreakdownEntry>;
}

export interface VerifySettlementResult {
  newlySettledLegs: number;
  newlySettledAnalyses: number;
  newElite80Count: number;
  store: LabStore;
}

export interface RunFullLabResult {
  run: LabRun;
  reusedCount: number;
  freshCount: number;
  store: LabStore;
}

export interface RunScopedLabResult {
  run: LabRun;
  autoFullRun: LabRun | null;
  parsedSpec: ParsedLabSpec;
  store: LabStore;
}

export interface ReuseStrategyResult {
  ok: boolean;
  run?: LabRun;
  analysis?: LabAnalysisItem;
  strategy?: StrategyRecord;
  error?: string;
}

export interface LabRecallContext {
  active: boolean;
  activeSince: string | null;
  lastUpdatedAt: string | null;
  summaryText: string;
  workingStrategies: StrategyRecord[];
  topAllTime: StrategyRecord[];
  topToday: StrategyRecord[];
  elite80: EliteBookingRecord[];
  latestRuns: LabRun[];
}

export interface ParsedLabSpec {
  raw: string;
  league: LabLeagueScope | null;
  position: number | null;
  market: LabMarket | null;
  timeframe: LabTimeframe | null;
  minOdd: number | null;
}

interface PositionedResult extends ResultMatchRecord {
  position: number;
  round_size: number;
}

interface CandidateAnalysis {
  strategyId: string;
  name: string;
  league: string;
  position: number;
  market: LabMarket;
  timeframe: LabTimeframe;
  confidence: number;
  sampleSize: number;
  sequenceHda: string;
  rationale: string;
  timeframeStats: TimeframeStats;
  score: number;
  avgOdd: number;
  netProfitUnits: number;
  roiPct: number;
  evPct: number;
  wilsonLowerPct: number;
}

const MAX_RUNS = 50;
const MAX_ELITE80 = 100;

// In-process serialized write queue for lab_store.json mutations
let labStoreLockChain: Promise<void> = Promise.resolve();

export async function withLabStoreLock<T>(
  fn: () => Promise<T> | T,
): Promise<T> {
  let releaseLock!: () => void;
  const nextLock = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  const prevLock = labStoreLockChain;
  labStoreLockChain = prevLock.then(() => nextLock);
  await prevLock;
  try {
    return await fn();
  } finally {
    releaseLock();
  }
}

const DEFAULT_MARKET_ODD: Record<LabMarket, number> = {
  "1": 2.25,
  X: 3.3,
  "2": 3.1,
  "1X": 1.32,
  "12": 1.28,
  X2: 1.55,
  "Over 1.5": 1.24,
  "Under 1.5": 3.6,
  "Home Over 1.5": 2.1,
  "Away Over 1.5": 2.65,
  "Over 2.5": 1.85,
  "Under 2.5": 1.85,
  GG: 1.75,
  NG: 1.95,
};

function resolveHistoricalMarketOdd(
  odds: MatchOdds | null | undefined,
  market: LabMarket,
): number {
  if (odds) {
    if (market === "1" && odds.home_win && odds.home_win > 1) return odds.home_win;
    if (market === "X" && odds.draw && odds.draw > 1) return odds.draw;
    if (market === "2" && odds.away_win && odds.away_win > 1) return odds.away_win;
    if (market === "1X" && odds.dc_1x && odds.dc_1x > 1) return odds.dc_1x;
    if (market === "12" && odds.dc_12 && odds.dc_12 > 1) return odds.dc_12;
    if (market === "X2" && odds.dc_x2 && odds.dc_x2 > 1) return odds.dc_x2;
    if (market === "Over 1.5" && odds.over && odds.over > 1 && odds.goals_line === 1.5) return odds.over;
    if (market === "Under 1.5" && odds.under && odds.under > 1 && odds.goals_line === 1.5) return odds.under;
    if (market === "Over 2.5" && odds.over && odds.over > 1 && (!odds.goals_line || odds.goals_line === 2.5)) return odds.over;
    if (market === "Under 2.5" && odds.under && odds.under > 1 && (!odds.goals_line || odds.goals_line === 2.5)) return odds.under;
    if (market === "GG" && odds.gg && odds.gg > 1) return odds.gg;
    if (market === "NG" && odds.ng && odds.ng > 1) return odds.ng;
  }
  return DEFAULT_MARKET_ODD[market];
}

function wilsonLowerBound(wins: number, total: number, z = 1.645): number {
  if (total <= 0) return 0;
  const p = wins / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Math.max(0, (center - margin) / denom);
}

/**
 * Determines whether a strategy has earned auto-reuse in FULL_5 runs.
 * Prevents a single lucky 1-leg win from hijacking reuse slots.
 */
function isStrategyEligibleForReuse(s: StrategyRecord): boolean {
  if (!s.lastRunWorked100) return false;
  const settledLegs = s.settledLegs ?? 0;
  const hasMeaningfulSample =
    s.allTimeRuns >= 3 ||
    settledLegs >= 5 ||
    (s.allTimeRuns >= 2 && settledLegs >= 3 && s.allTimeWinRate >= 100);
  if (!hasMeaningfulSample) return false;

  const roi = s.roiPct ?? 0;
  const ev = s.evPct ?? 0;
  const hasPositiveValue = roi > 0 || ev > 0;
  return hasPositiveValue && s.allTimeWinRate >= 55;
}

const MARKET_SLUG: Record<LabMarket, string> = {
  "1": "home1",
  X: "drawx",
  "2": "away2",
  "1X": "dc1x",
  "12": "dc12",
  X2: "dcx2",
  "Over 1.5": "ov15",
  "Under 1.5": "un15",
  "Home Over 1.5": "h15",
  "Away Over 1.5": "a15",
  "Over 2.5": "ov25",
  "Under 2.5": "un25",
  GG: "gg",
  NG: "ng",
};

const MARKET_BASELINE_PCT: Record<LabMarket, number> = {
  "1": 42,
  X: 27,
  "2": 31,
  "1X": 69,
  "12": 73,
  X2: 58,
  "Over 1.5": 75,
  "Under 1.5": 25,
  "Home Over 1.5": 44,
  "Away Over 1.5": 35,
  "Over 2.5": 50,
  "Under 2.5": 50,
  GG: 52,
  NG: 48,
};

function defaultLabStore(): LabStore {
  return {
    active: false,
    activeSince: null,
    lastUpdatedAt: null,
    strategies: {},
    runs: [],
    elite80: [],
  };
}

export function readLabStore(): LabStore {
  try {
    if (!fs.existsSync(LAB_STORE_FILE)) {
      return defaultLabStore();
    }
    const raw = fs.readFileSync(LAB_STORE_FILE, "utf8").trim();
    if (!raw) return defaultLabStore();
    const parsed = JSON.parse(raw) as Partial<LabStore>;
    return {
      active: Boolean(parsed.active),
      activeSince: typeof parsed.activeSince === "string" ? parsed.activeSince : null,
      lastUpdatedAt: typeof parsed.lastUpdatedAt === "string" ? parsed.lastUpdatedAt : null,
      strategies:
        parsed.strategies && typeof parsed.strategies === "object"
          ? parsed.strategies
          : {},
      runs: Array.isArray(parsed.runs) ? parsed.runs.slice(0, MAX_RUNS) : [],
      elite80: Array.isArray(parsed.elite80)
        ? parsed.elite80.slice(0, MAX_ELITE80)
        : [],
    };
  } catch {
    return defaultLabStore();
  }
}

export function writeLabStore(store: LabStore): void {
  fs.mkdirSync(SCRAPER_DATA_DIR, { recursive: true });
  const trimmed: LabStore = {
    ...store,
    runs: store.runs.slice(0, MAX_RUNS),
    elite80: store.elite80.slice(0, MAX_ELITE80),
  };
  const payload = JSON.stringify(trimmed, null, 2);
  const tmpPath = `${LAB_STORE_FILE}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;

  try {
    fs.writeFileSync(tmpPath, payload, "utf8");
    try {
      fs.renameSync(tmpPath, LAB_STORE_FILE);
    } catch {
      // Windows EPERM/EACCES/EBUSY fallback when target file is briefly locked
      fs.writeFileSync(LAB_STORE_FILE, payload, "utf8");
    }
  } finally {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

function leagueSlug(league: string): string {
  const lower = league.toLowerCase();
  if (lower === "all") return "all";
  if (lower.includes("england")) return "england";
  if (lower.includes("spain")) return "spain";
  if (lower.includes("italy")) return "italy";
  if (lower.includes("germany")) return "germany";
  if (lower.includes("france")) return "france";
  return lower.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "all";
}

function leagueShortLabel(league: string): string {
  const lower = league.toLowerCase();
  if (lower === "all") return "All Leagues";
  if (lower.includes("england")) return "England";
  if (lower.includes("spain")) return "Spain";
  if (lower.includes("italy")) return "Italy";
  if (lower.includes("germany")) return "Germany";
  if (lower.includes("france")) return "France";
  return league;
}

function timeframeLabel(tf: LabTimeframe): string {
  if (tf === "daily") return "Today";
  if (tf === "mid_week") return "Mid-Week (3d)";
  return "7-Day";
}

export function buildStrategyId(
  league: string,
  position: number,
  market: LabMarket,
  timeframe: LabTimeframe,
): string {
  return `${leagueSlug(league)}|pos:${position}|${MARKET_SLUG[market]}|${timeframe}`;
}

function buildStrategyName(
  league: string,
  position: number,
  market: LabMarket,
  timeframe: LabTimeframe,
): string {
  return `${leagueShortLabel(league)} Pos ${position} ${market} (${timeframeLabel(timeframe)})`;
}

function assignPositions<
  T extends {
    league: string;
    match_date: string;
    match_time: string;
    home_team: string;
    game_id: string;
    position?: number;
    round_size?: number;
  },
>(records: T[]): (T & { position: number; round_size: number })[] {
  const groups = new Map<string, T[]>();
  for (const r of records) {
    const key = `${r.league}|${r.match_date}|${r.match_time}`;
    const arr = groups.get(key);
    if (arr) arr.push(r);
    else groups.set(key, [r]);
  }
  const result: (T & { position: number; round_size: number })[] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort(
      (a, b) =>
        a.home_team.localeCompare(b.home_team) ||
        a.game_id.localeCompare(b.game_id),
    );
    sorted.forEach((item, idx) => {
      result.push({
        ...item,
        position: item.position ?? idx + 1,
        round_size: item.round_size ?? sorted.length,
      });
    });
  }
  return result;
}

export function evaluateMarketOutcome(
  market: LabMarket,
  score: string | null | undefined,
): "WON" | "LOST" | null {
  const goals = parseScoreGoals(score);
  if (!goals) return null;
  const [hg, ag] = goals;
  const total = hg + ag;

  switch (market) {
    case "1":
      return hg > ag ? "WON" : "LOST";
    case "X":
      return hg === ag ? "WON" : "LOST";
    case "2":
      return ag > hg ? "WON" : "LOST";
    case "1X":
      return hg >= ag ? "WON" : "LOST";
    case "12":
      return hg !== ag ? "WON" : "LOST";
    case "X2":
      return ag >= hg ? "WON" : "LOST";
    case "Over 1.5":
      return total >= 2 ? "WON" : "LOST";
    case "Under 1.5":
      return total <= 1 ? "WON" : "LOST";
    case "Home Over 1.5":
      return hg >= 2 ? "WON" : "LOST";
    case "Away Over 1.5":
      return ag >= 2 ? "WON" : "LOST";
    case "Over 2.5":
      return total > 2.5 ? "WON" : "LOST";
    case "Under 2.5":
      return total < 2.5 ? "WON" : "LOST";
    case "GG":
      return hg > 0 && ag > 0 ? "WON" : "LOST";
    case "NG":
      return hg === 0 || ag === 0 ? "WON" : "LOST";
    default:
      return null;
  }
}

function computeHitStat(
  matchesNewestFirst: PositionedResult[],
  market: LabMarket,
): TimeframeHitStat {
  let hits = 0;
  let total = 0;
  let oddSum = 0;
  let netProfit = 0;
  const flags: boolean[] = [];

  for (const m of matchesNewestFirst) {
    const outcome = evaluateMarketOutcome(market, m.score);
    if (!outcome) continue;
    total++;
    const odd = resolveHistoricalMarketOdd(m.odds, market);
    oddSum += odd;
    const won = outcome === "WON";
    if (won) {
      hits++;
      netProfit += odd - 1;
    } else {
      netProfit -= 1;
    }
    flags.push(won);
  }

  let streak = 0;
  for (const f of flags) {
    if (f) streak++;
    else break;
  }

  let drought = 0;
  for (const f of flags) {
    if (!f) drought++;
    else break;
  }

  const avgOdd = total > 0 ? Number((oddSum / total).toFixed(2)) : DEFAULT_MARKET_ODD[market];
  const wilsonLower = wilsonLowerBound(hits, total, 1.645);
  const wilsonLowerPct = Number((wilsonLower * 100).toFixed(1));
  const netProfitUnits = Number(netProfit.toFixed(2));
  const roiPct = total > 0 ? Number(((netProfit / total) * 100).toFixed(1)) : 0;
  const evPct = total > 0 ? Number(((wilsonLower * avgOdd - 1) * 100).toFixed(1)) : 0;

  return {
    hits,
    total,
    hitRatePct: total > 0 ? Number(((hits / total) * 100).toFixed(1)) : 0,
    streak,
    drought,
    avgOdd,
    netProfitUnits,
    roiPct,
    evPct,
    wilsonLowerPct,
  };
}

function buildHdaSequence(matchesNewestFirst: PositionedResult[]): string {
  const codes: string[] = [];
  for (const m of matchesNewestFirst.slice(0, 15)) {
    const g = parseScoreGoals(m.score);
    if (!g) continue;
    codes.push(g[0] > g[1] ? "H" : g[1] > g[0] ? "A" : "D");
  }
  return codes.join(" ");
}

/**
 * Strict full-code settlement for a single Lab booking code.
 * - WON only when totalLegs > 0 && wonLegs === totalLegs && lostLegs === 0 && pendingLegs === 0
 * - LOST immediately when lostLegs > 0 (even if other legs won or are pending)
 * - PENDING otherwise
 * Payout is flat 1-unit per code: (totalOdds - 1) on full-code WON, -1 on LOST, 0 on PENDING.
 */
function computeSettlementForLegs(
  legs: BookedLegWithStatus[],
  totalOdds?: number,
): SettlementSummary {
  const totalLegs = legs.length;
  let wonLegs = 0;
  let lostLegs = 0;
  let pendingLegs = 0;
  let combinedOdd = 1;

  for (const leg of legs) {
    const legOdd = leg.odd && leg.odd > 1 ? leg.odd : 1;
    combinedOdd *= legOdd;
    if (leg.status === "WON") {
      wonLegs++;
    } else if (leg.status === "LOST") {
      lostLegs++;
    } else {
      pendingLegs++;
    }
  }

  const settledLegs = wonLegs + lostLegs;
  const hitRatePct =
    settledLegs > 0 ? Number(((wonLegs / settledLegs) * 100).toFixed(1)) : 0;

  const effectiveCodeOdd =
    typeof totalOdds === "number" && Number.isFinite(totalOdds) && totalOdds > 1
      ? Number(totalOdds.toFixed(2))
      : totalLegs > 0
        ? Number(combinedOdd.toFixed(2))
        : 0;

  let status: SettlementSummary["status"] = "PENDING";
  if (totalLegs > 0 && wonLegs === totalLegs && lostLegs === 0 && pendingLegs === 0) {
    status = "WON";
  } else if (lostLegs > 0) {
    status = "LOST";
  }

  const netProfitUnits =
    status === "WON"
      ? Number((Math.max(1, effectiveCodeOdd) - 1).toFixed(2))
      : status === "LOST"
        ? -1
        : 0;

  const roiPct =
    status === "WON"
      ? Number(((Math.max(1, effectiveCodeOdd) - 1) * 100).toFixed(1))
      : status === "LOST"
        ? -100
        : 0;

  const wilsonLower = wilsonLowerBound(wonLegs, settledLegs, 1.645);
  const evPct =
    settledLegs > 0 && effectiveCodeOdd > 0
      ? Number(((wilsonLower * effectiveCodeOdd - 1) * 100).toFixed(1))
      : 0;

  const totalCodes = totalLegs > 0 ? 1 : 0;
  const codesWon = status === "WON" ? 1 : 0;
  const codesLost = status === "LOST" ? 1 : 0;
  const codesPending = totalCodes > 0 && status === "PENDING" ? 1 : 0;
  const settledCodes = codesWon + codesLost;
  const codeWinRatePct =
    settledCodes > 0 ? Number(((codesWon / settledCodes) * 100).toFixed(1)) : 0;

  return {
    settledLegs,
    wonLegs,
    lostLegs,
    pendingLegs,
    totalLegs,
    matchesWon: wonLegs,
    matchesTotal: totalLegs,
    codesWon,
    codesLost,
    codesPending,
    totalCodes,
    codeWinRatePct,
    hitRatePct,
    status,
    avgOdd: effectiveCodeOdd,
    netProfitUnits,
    roiPct,
    evPct,
  };
}

/**
 * Aggregates strict full-code settlement and match-level leg counts across all analyses in a LabRun.
 */
function computeRunSettlement(analyses: LabAnalysisItem[]): SettlementSummary {
  let wonLegs = 0;
  let lostLegs = 0;
  let pendingLegs = 0;
  let totalLegs = 0;
  let codesWon = 0;
  let codesLost = 0;
  let codesPending = 0;
  let totalCodes = 0;
  let netProfit = 0;
  let settledCodeOddSum = 0;

  for (const analysis of analyses) {
    const s = computeSettlementForLegs(
      analysis.booking?.legs ?? [],
      analysis.booking?.total_odds,
    );
    wonLegs += s.wonLegs;
    lostLegs += s.lostLegs;
    pendingLegs += s.pendingLegs;
    totalLegs += s.totalLegs;
    codesWon += s.codesWon ?? 0;
    codesLost += s.codesLost ?? 0;
    codesPending += s.codesPending ?? 0;
    totalCodes += s.totalCodes ?? 0;
    netProfit += s.netProfitUnits ?? 0;
    if (s.status === "WON" || s.status === "LOST") {
      settledCodeOddSum += s.avgOdd ?? 0;
    }
  }

  const settledLegs = wonLegs + lostLegs;
  const settledCodes = codesWon + codesLost;
  const hitRatePct =
    settledLegs > 0 ? Number(((wonLegs / settledLegs) * 100).toFixed(1)) : 0;
  const codeWinRatePct =
    settledCodes > 0 ? Number(((codesWon / settledCodes) * 100).toFixed(1)) : 0;
  const avgOdd =
    settledCodes > 0 ? Number((settledCodeOddSum / settledCodes).toFixed(2)) : 0;
  const netProfitUnits = Number(netProfit.toFixed(2));
  const roiPct =
    settledCodes > 0 ? Number(((netProfit / settledCodes) * 100).toFixed(1)) : 0;
  const wilsonLower = wilsonLowerBound(codesWon, settledCodes, 1.645);
  const evPct =
    settledCodes > 0 && avgOdd > 0
      ? Number(((wilsonLower * avgOdd - 1) * 100).toFixed(1))
      : 0;

  let status: SettlementSummary["status"] = "PENDING";
  if (totalCodes > 0 && codesWon === totalCodes && codesLost === 0 && codesPending === 0) {
    status = "WON";
  } else if (totalCodes === 1 && codesLost === 1) {
    status = "LOST";
  } else if (totalCodes > 0 && codesPending === 0) {
    if (codesWon === 0) status = "LOST";
    else status = "PARTIAL";
  }

  return {
    settledLegs,
    wonLegs,
    lostLegs,
    pendingLegs,
    totalLegs,
    matchesWon: wonLegs,
    matchesTotal: totalLegs,
    codesWon,
    codesLost,
    codesPending,
    totalCodes,
    codeWinRatePct,
    hitRatePct,
    status,
    avgOdd,
    netProfitUnits,
    roiPct,
    evPct,
  };
}

interface PartitionedResults {
  daily: PositionedResult[];
  mid_week: PositionedResult[];
  all_7d: PositionedResult[];
  todayISO: string;
}

function loadPartitionedResults(): PartitionedResults {
  const windowDates = getSevenDayWindow();
  const todayISO = windowDates[0] ?? toISODate(new Date());
  const midWeekSet = new Set(windowDates.slice(0, 3));

  const raw = readAllSevenDayResults();
  const positioned = assignPositions(raw).sort(
    (a, b) =>
      b.match_date.localeCompare(a.match_date) ||
      b.match_time.localeCompare(a.match_time) ||
      a.league.localeCompare(b.league),
  );

  const daily: PositionedResult[] = [];
  const mid_week: PositionedResult[] = [];

  for (const m of positioned) {
    if (m.match_date === todayISO) {
      daily.push(m);
    }
    if (midWeekSet.has(m.match_date)) {
      mid_week.push(m);
    }
  }

  return {
    daily,
    mid_week,
    all_7d: positioned,
    todayISO,
  };
}

function filterByScopeAndPos(
  rows: PositionedResult[],
  leagueScope: string,
  position: number,
): PositionedResult[] {
  const isAll = leagueScope.toUpperCase() === "ALL";
  const lq = leagueScope.toLowerCase();
  return rows.filter(
    (r) =>
      r.position === position &&
      (isAll || r.league.toLowerCase().includes(lq)),
  );
}

function evaluateStrategyFromData(
  partitioned: PartitionedResults,
  leagueScope: string,
  position: number,
  market: LabMarket,
  preferredTimeframe?: LabTimeframe | null,
): CandidateAnalysis {
  const dailyRows = filterByScopeAndPos(partitioned.daily, leagueScope, position);
  const midRows = filterByScopeAndPos(partitioned.mid_week, leagueScope, position);
  const allRows = filterByScopeAndPos(partitioned.all_7d, leagueScope, position);

  const dailyStat = computeHitStat(dailyRows, market);
  const midStat = computeHitStat(midRows, market);
  const allStat = computeHitStat(allRows, market);

  const timeframeStats: TimeframeStats = {
    daily: dailyStat,
    mid_week: midStat,
    all_7d: allStat,
  };

  const baseline = MARKET_BASELINE_PCT[market];

  // Risk-adjusted EV% + flat 1-unit ROI% + Wilson lower bound per timeframe
  const scoreTimeframe = (tf: LabTimeframe, stat: TimeframeHitStat) => {
    const avgOdd = stat.avgOdd ?? DEFAULT_MARKET_ODD[market];
    const wilsonLowerPct = stat.wilsonLowerPct ?? 0;
    const evPct = stat.evPct ?? Number((((wilsonLowerPct / 100) * avgOdd - 1) * 100).toFixed(1));
    const roiPct = stat.roiPct ?? 0;
    const netProfitUnits = stat.netProfitUnits ?? 0;
    return { tf, stat, avgOdd, wilsonLowerPct, evPct, roiPct, netProfitUnits };
  };

  const tfScores = [
    scoreTimeframe("daily", dailyStat),
    scoreTimeframe("mid_week", midStat),
    scoreTimeframe("all_7d", allStat),
  ];

  let chosen = tfScores[2]; // default all_7d
  if (preferredTimeframe) {
    chosen = tfScores.find((t) => t.tf === preferredTimeframe) ?? chosen;
  } else {
    const viable = tfScores.filter((t) => t.stat.total >= 5);
    const pool = viable.length > 0 ? viable : tfScores.filter((t) => t.stat.total >= 3);
    if (pool.length > 0) {
      pool.sort(
        (a, b) =>
          b.evPct - a.evPct ||
          b.roiPct - a.roiPct ||
          b.wilsonLowerPct - a.wilsonLowerPct,
      );
      chosen = pool[0];
    }
  }

  const chosenStat = chosen.stat;
  const activeRows =
    chosen.tf === "daily" ? dailyRows : chosen.tf === "mid_week" ? midRows : allRows;
  const sequenceHda = buildHdaSequence(activeRows.length > 0 ? activeRows : allRows);

  // Multi-timeframe positive-ROI / positive-EV alignment bonus
  const alignedCount = [dailyStat, midStat, allStat].filter(
    (s) => s.total >= 3 && ((s.roiPct ?? 0) > 0 || s.hitRatePct >= baseline),
  ).length;
  const alignmentBonus = alignedCount >= 3 ? 6 : alignedCount === 2 ? 3 : 0;
  const streakBonus = Math.min(chosenStat.streak, 4) * 1.1;

  // Confidence (20-99) driven by Wilson lower bound + Odds-Adjusted EV% + alignment
  const rawConfidence =
    chosenStat.total > 0
      ? Math.round(
          Math.max(
            20,
            Math.min(
              99,
              52 +
                chosen.evPct * 1.35 +
                Math.max(-15, Math.min(25, chosen.roiPct)) * 0.45 +
                alignmentBonus +
                streakBonus,
            ),
          ),
        )
      : 50;

  // Composite ranking score prioritizes risk-adjusted EV% + realized flat 1-unit ROI%
  const cappedRoi = Math.max(-30, Math.min(40, chosen.roiPct));
  const compositeScore =
    chosen.evPct * 1.9 +
    cappedRoi * 0.65 +
    alignmentBonus +
    streakBonus +
    Math.min(chosenStat.total, 40) * 0.15;

  const strategyId = buildStrategyId(leagueScope, position, market, chosen.tf);
  const name = buildStrategyName(leagueScope, position, market, chosen.tf);

  const rationaleParts: string[] = [];
  if (chosenStat.total > 0) {
    rationaleParts.push(
      `${timeframeLabel(chosen.tf)}: ${chosenStat.hits}/${chosenStat.total} (${chosenStat.hitRatePct}%, Wilson ${chosen.wilsonLowerPct}%)`,
    );
    rationaleParts.push(
      `EV ${chosen.evPct >= 0 ? "+" : ""}${chosen.evPct}% | ROI ${chosen.roiPct >= 0 ? "+" : ""}${chosen.roiPct}% (${chosen.netProfitUnits >= 0 ? "+" : ""}${chosen.netProfitUnits}u @ ${chosen.avgOdd})`,
    );
  }
  if (allStat.total > 0 && chosen.tf !== "all_7d") {
    rationaleParts.push(`7d: ${allStat.hits}/${allStat.total} (${allStat.hitRatePct}%)`);
  }
  if (midStat.total > 0 && chosen.tf !== "mid_week") {
    rationaleParts.push(`3d: ${midStat.hits}/${midStat.total} (${midStat.hitRatePct}%)`);
  }
  if (dailyStat.total > 0 && chosen.tf !== "daily") {
    rationaleParts.push(`Today: ${dailyStat.hits}/${dailyStat.total} (${dailyStat.hitRatePct}%)`);
  }
  if (chosenStat.streak >= 2) {
    rationaleParts.push(`Active streak: ${chosenStat.streak}`);
  }
  if (rationaleParts.length === 0) {
    rationaleParts.push("Baseline positional scan awaiting fresh completed rounds.");
  }

  return {
    strategyId,
    name,
    league: leagueScope,
    position,
    market,
    timeframe: chosen.tf,
    confidence: rawConfidence,
    sampleSize: chosenStat.total,
    sequenceHda,
    rationale: rationaleParts.join(" | "),
    timeframeStats,
    score: compositeScore,
    avgOdd: chosen.avgOdd,
    netProfitUnits: chosen.netProfitUnits,
    roiPct: chosen.roiPct,
    evPct: chosen.evPct,
    wilsonLowerPct: chosen.wilsonLowerPct,
  };
}

function scanCandidates(
  partitioned: PartitionedResults,
  options?: {
    league?: LabLeagueScope | null;
    position?: number | null;
    market?: LabMarket | null;
    timeframe?: LabTimeframe | null;
  },
): CandidateAnalysis[] {
  const leagues: string[] = options?.league
    ? [options.league]
    : ["ALL", ...VIRTUAL_LEAGUES];
  const positions: number[] =
    typeof options?.position === "number"
      ? [options.position]
      : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const markets: LabMarket[] = options?.market
    ? [options.market]
    : [...LAB_MARKETS];

  const candidates: CandidateAnalysis[] = [];

  for (const lg of leagues) {
    for (const pos of positions) {
      for (const mk of markets) {
        const cand = evaluateStrategyFromData(
          partitioned,
          lg,
          pos,
          mk,
          options?.timeframe ?? null,
        );
        candidates.push(cand);
      }
    }
  }

  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      b.confidence - a.confidence ||
      b.sampleSize - a.sampleSize ||
      a.strategyId.localeCompare(b.strategyId),
  );

  return candidates;
}

function selectDiverseCandidates(
  candidates: CandidateAnalysis[],
  count: number,
  excludeStrategyIds: Set<string>,
  allowSameMarketCap = 2,
): CandidateAnalysis[] {
  const selected: CandidateAnalysis[] = [];
  const usedIds = new Set(excludeStrategyIds);
  const usedLeaguePos = new Set<string>();
  const marketCounts = new Map<LabMarket, number>();

  // Pass 1: strict diversity (unique league+position, market cap)
  for (const c of candidates) {
    if (selected.length >= count) break;
    if (usedIds.has(c.strategyId)) continue;
    const lpKey = `${c.league}|${c.position}`;
    if (usedLeaguePos.has(lpKey)) continue;
    if ((marketCounts.get(c.market) ?? 0) >= allowSameMarketCap) continue;
    if (c.sampleSize === 0 && candidates.some((x) => x.sampleSize > 0)) continue;

    selected.push(c);
    usedIds.add(c.strategyId);
    usedLeaguePos.add(lpKey);
    marketCounts.set(c.market, (marketCounts.get(c.market) ?? 0) + 1);
  }

  // Pass 2: relax market cap and league+pos if needed to guarantee target count
  if (selected.length < count) {
    for (const c of candidates) {
      if (selected.length >= count) break;
      if (usedIds.has(c.strategyId)) continue;
      selected.push(c);
      usedIds.add(c.strategyId);
    }
  }

  return selected;
}

function buildBookingSelectionsForStrategy(
  league: string,
  position: number,
  market: LabMarket,
  upcomingPositioned: (LiveMatchRecord & { position: number; round_size: number })[],
): { primary: BookSelectionInput[]; fallback: BookSelectionInput[] } {
  const isAll = league.toUpperCase() === "ALL";

  if (!isAll) {
    const lq = league.toLowerCase();
    const match = upcomingPositioned.find(
      (m) => m.position === position && m.league.toLowerCase().includes(lq),
    );
    const sel: BookSelectionInput = match
      ? {
          event_id: match.event_id,
          game_id: match.game_id,
          league: match.league,
          position,
          home_team: match.home_team,
          away_team: match.away_team,
          status: "UPCOMING",
          pick: market,
        }
      : {
          league,
          position,
          status: "UPCOMING",
          pick: market,
        };
    return { primary: [sel], fallback: [{ league, position, status: "UPCOMING", pick: market }] };
  }

  // For ALL-league strategy: collect next upcoming match at this position across distinct leagues (up to 5)
  const seenLeagues = new Set<string>();
  const multi: BookSelectionInput[] = [];
  for (const m of upcomingPositioned) {
    if (m.position !== position) continue;
    if (seenLeagues.has(m.league)) continue;
    seenLeagues.add(m.league);
    multi.push({
      event_id: m.event_id,
      game_id: m.game_id,
      league: m.league,
      position,
      home_team: m.home_team,
      away_team: m.away_team,
      status: "UPCOMING",
      pick: market,
    });
    if (multi.length >= 5) break;
  }

  const singleFallback: BookSelectionInput[] = [
    {
      league: multi[0]?.league || "ALL",
      position,
      status: "UPCOMING",
      pick: market,
    },
  ];

  return {
    primary: multi.length > 0 ? multi : singleFallback,
    fallback: singleFallback,
  };
}

function toLabBookingSnapshot(
  result: BookingResult,
  market: LabMarket,
  fallbackPosition: number,
): LabBookingSnapshot {
  if (!result.ok) {
    return {
      ok: false,
      booking_code: null,
      share_url: null,
      total_odds: 0,
      legs: [],
      error: result.error,
    };
  }

  const legs: BookedLegWithStatus[] = result.legs.map((leg) => ({
    event_id: leg.event_id,
    game_id: leg.game_id,
    league: leg.league,
    position: leg.position ?? fallbackPosition,
    match_date: leg.match_date,
    match_time: leg.match_time,
    home_team: leg.home_team,
    away_team: leg.away_team,
    market,
    pick: leg.pick,
    odd: leg.odd,
    status: "PENDING",
    final_score: null,
    ht_score: null,
  }));

  return {
    ok: true,
    booking_code: result.booking_code,
    share_url: result.share_url,
    total_odds: result.total_odds,
    legs,
  };
}

function extractRealOddFromEvent(
  ev: VFootballEvent | undefined,
  market: LabMarket,
): number | null {
  if (!ev || !Array.isArray(ev.markets) || ev.markets.length === 0) return null;
  const pick = normalizeMarketPick(market);
  if (!pick) return null;
  const matchedMarket = ev.markets.find((m) => {
    if (String(m.id || "") !== pick.marketId) return false;
    if (!pick.specifier) return true;
    return String(m.specifier || "") === pick.specifier;
  });
  if (!matchedMarket) return null;
  if (typeof matchedMarket.status === "number" && matchedMarket.status !== 0) return null;
  const outcome = (matchedMarket.outcomes || []).find(
    (o) => String(o.id || "") === pick.outcomeId,
  );
  if (!outcome) return null;
  if (typeof outcome.isActive === "number" && outcome.isActive !== 1) return null;
  const oddNum = Number.parseFloat(String(outcome.odds ?? ""));
  return Number.isFinite(oddNum) && oddNum > 1 ? oddNum : null;
}

function resolveLiveLegOdd(
  match: LiveMatchRecord,
  market: LabMarket,
  liveEventsByKey: Map<string, VFootballEvent>,
): { odd: number; isReal: boolean } {
  const liveEv =
    (match.event_id ? liveEventsByKey.get(match.event_id) : undefined) ??
    (match.game_id ? liveEventsByKey.get(`gid:${match.game_id}`) : undefined);
  const directOdd = extractRealOddFromEvent(liveEv, market);
  if (directOdd && directOdd > 1) {
    return { odd: directOdd, isReal: true };
  }

  const o = match.odds;
  if (o) {
    if (market === "1" && o.home_win && o.home_win > 1) return { odd: o.home_win, isReal: true };
    if (market === "X" && o.draw && o.draw > 1) return { odd: o.draw, isReal: true };
    if (market === "2" && o.away_win && o.away_win > 1) return { odd: o.away_win, isReal: true };
    if (market === "1X" && o.dc_1x && o.dc_1x > 1) return { odd: o.dc_1x, isReal: true };
    if (market === "12" && o.dc_12 && o.dc_12 > 1) return { odd: o.dc_12, isReal: true };
    if (market === "X2" && o.dc_x2 && o.dc_x2 > 1) return { odd: o.dc_x2, isReal: true };
    if (market === "Over 1.5" && o.over && o.over > 1 && o.goals_line === 1.5) return { odd: o.over, isReal: true };
    if (market === "Under 1.5" && o.under && o.under > 1 && o.goals_line === 1.5) return { odd: o.under, isReal: true };
    if (market === "Over 2.5" && o.over && o.over > 1 && (!o.goals_line || o.goals_line === 2.5)) return { odd: o.over, isReal: true };
    if (market === "Under 2.5" && o.under && o.under > 1 && (!o.goals_line || o.goals_line === 2.5)) return { odd: o.under, isReal: true };
    if (market === "GG" && o.gg && o.gg > 1) return { odd: o.gg, isReal: true };
    if (market === "NG" && o.ng && o.ng > 1) return { odd: o.ng, isReal: true };
  }

  return { odd: DEFAULT_MARKET_ODD[market], isReal: false };
}

interface MinOddCandidate {
  sel: BookSelectionInput;
  estOdd: number;
  isRealOdd: boolean;
  ev: number;
  exactLeague: boolean;
}

function buildMinOddCandidatePool(
  league: string,
  position: number,
  market: LabMarket,
  upcomingPositioned: (LiveMatchRecord & { position: number; round_size: number })[],
  liveEventsByKey: Map<string, VFootballEvent>,
  strategyWinProb: number,
): MinOddCandidate[] {
  const isAll = league.toUpperCase() === "ALL";
  const lq = league.toLowerCase();
  const seenKeys = new Set<string>();
  const rawPool: MinOddCandidate[] = [];

  const pushMatch = (m: LiveMatchRecord & { position: number }, exactLeague: boolean) => {
    const key = m.event_id || m.game_id;
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    const { odd, isReal } = resolveLiveLegOdd(m, market, liveEventsByKey);
    const ev = strategyWinProb * odd - 1;
    rawPool.push({
      sel: {
        event_id: m.event_id,
        game_id: m.game_id,
        league: m.league,
        position: m.position,
        home_team: m.home_team,
        away_team: m.away_team,
        status: "UPCOMING",
        pick: market,
      },
      estOdd: odd,
      isRealOdd: isReal,
      ev,
      exactLeague,
    });
  };

  // Priority 1: Exact league + exact slot position across upcoming rounds
  for (const m of upcomingPositioned) {
    if (m.position !== position) continue;
    if (!isAll && !m.league.toLowerCase().includes(lq)) continue;
    pushMatch(m, true);
    if (rawPool.length >= 16) break;
  }

  // Priority 2: Other leagues at the exact same slot position if pool is still small
  if (!isAll && rawPool.length < 8) {
    for (const m of upcomingPositioned) {
      if (m.position !== position) continue;
      pushMatch(m, false);
      if (rawPool.length >= 16) break;
    }
  }

  // Filter out severe negative-value outlier legs when enough healthy candidates exist
  const healthy = rawPool.filter((c) => c.ev >= -0.15);
  const working = healthy.length >= 3 ? healthy : rawPool;

  // Sort by exactLeague match, real live odds availability, and highest EV instead of blind chronological stacking
  working.sort((a, b) => {
    if (a.exactLeague !== b.exactLeague) return a.exactLeague ? -1 : 1;
    if (a.isRealOdd !== b.isRealOdd) return a.isRealOdd ? -1 : 1;
    return b.ev - a.ev || b.estOdd - a.estOdd;
  });

  return working.slice(0, 12);
}

async function bookForStrategy(
  league: string,
  position: number,
  market: LabMarket,
  upcomingPositioned: (LiveMatchRecord & { position: number; round_size: number })[],
  region?: string,
  minOdd?: number | null,
  strategyWinProb?: number,
  label?: string,
): Promise<LabBookingSnapshot> {
  const bookingOptions = {
    source: "lab" as const,
    label: label || `${leagueShortLabel(league)} Pos ${position} ${market}`,
  };
  const targetMinOdd =
    typeof minOdd === "number" && Number.isFinite(minOdd) && minOdd > 1.01
      ? Math.min(minOdd, 500)
      : null;

  if (targetMinOdd) {
    // Use 4-second cached SportyBet events to obtain real live odds for all markets (including DC & GG/NG)
    const liveEventsByKey = new Map<string, VFootballEvent>();
    try {
      const { upcoming } = await fetchVFootballEvents(normalizeRegion(region));
      for (const ev of upcoming) {
        if (ev.eventId) liveEventsByKey.set(ev.eventId, ev);
        if (ev.gameId) liveEventsByKey.set(`gid:${ev.gameId}`, ev);
      }
    } catch {
      // Fall back cleanly to local live_matches.json odds / estimates
    }

    const winProb =
      typeof strategyWinProb === "number" && strategyWinProb > 0.05 && strategyWinProb < 1
        ? strategyWinProb
        : MARKET_BASELINE_PCT[market] / 100;

    const pool = buildMinOddCandidatePool(
      league,
      position,
      market,
      upcomingPositioned,
      liveEventsByKey,
      winProb,
    );
    if (pool.length > 0) {
      // Pick highest-EV / best-fit legs whose combined real odds reach targetMinOdd
      let count = 0;
      let estProduct = 1;
      const maxLegs = Math.min(pool.length, 10);
      while (count < maxLegs && estProduct < targetMinOdd) {
        estProduct *= Math.max(1.05, pool[count].estOdd);
        count++;
      }
      if (count === 0) count = 1;

      let res = await bookVFootballSelections(
        pool.slice(0, count).map((p) => p.sel),
        region,
        bookingOptions,
      );

      // If real SportyBet odds came back slightly below targetMinOdd, add more highest-EV legs (up to 2 quick retries)
      for (
        let retry = 0;
        retry < 2 && res.ok && res.total_odds < targetMinOdd && count < maxLegs;
        retry++
      ) {
        const ratio = targetMinOdd / Math.max(1.01, res.total_odds);
        const avgOdd = Math.max(1.15, pool[count]?.estOdd ?? 1.35);
        const extra = Math.max(1, Math.ceil(Math.log(ratio) / Math.log(avgOdd)));
        count = Math.min(maxLegs, count + extra);
        const nextRes = await bookVFootballSelections(
          pool.slice(0, count).map((p) => p.sel),
          region,
          bookingOptions,
        );
        if (nextRes.ok) {
          res = nextRes;
        } else {
          break;
        }
      }

      if (res.ok) {
        return toLabBookingSnapshot(res, market, position);
      }
    }
  }

  const { primary, fallback } = buildBookingSelectionsForStrategy(
    league,
    position,
    market,
    upcomingPositioned,
  );

  let res = await bookVFootballSelections(primary, region, bookingOptions);
  if (!res.ok && primary.length > 1) {
    // Retry single-leg fallback if multi-leg slip had one unavailable match
    res = await bookVFootballSelections(fallback, region, bookingOptions);
  }
  return toLabBookingSnapshot(res, market, position);
}

function getUpcomingPositioned(): (LiveMatchRecord & {
  position: number;
  round_size: number;
})[] {
  const feed = readLiveFeed();
  return assignPositions(feed.upcoming_matches).sort(
    (a, b) =>
      a.match_date.localeCompare(b.match_date) ||
      a.match_time.localeCompare(b.match_time) ||
      a.league.localeCompare(b.league),
  );
}

function upsertStrategyRecord(
  store: LabStore,
  candidate: CandidateAnalysis,
  todayISO: string,
  options?: { incrementReused?: boolean; bookedAt?: string },
): StrategyRecord {
  const existing = store.strategies[candidate.strategyId];
  if (existing) {
    const resetToday = existing.todayDate !== todayISO;
    const hasSettledRealized = (existing.settledLegs ?? 0) > 0;
    const updated: StrategyRecord = {
      ...existing,
      name: candidate.name,
      league: candidate.league,
      position: candidate.position,
      market: candidate.market,
      timeframe: candidate.timeframe,
      confidence: candidate.confidence,
      sampleSize: candidate.sampleSize,
      sequenceHda: candidate.sequenceHda,
      rationale: candidate.rationale,
      timeframeStats: candidate.timeframeStats,
      todayDate: todayISO,
      todayWins: resetToday ? 0 : existing.todayWins,
      todayRuns: resetToday ? 0 : existing.todayRuns,
      todayWinRate: resetToday ? 0 : existing.todayWinRate,
      reusedCount: options?.incrementReused
        ? existing.reusedCount + 1
        : existing.reusedCount,
      lastBookedAt: options?.bookedAt ?? existing.lastBookedAt ?? null,
      avgOdd: hasSettledRealized ? existing.avgOdd : candidate.avgOdd,
      netProfitUnits: hasSettledRealized ? existing.netProfitUnits : candidate.netProfitUnits,
      roiPct: hasSettledRealized ? existing.roiPct : candidate.roiPct,
      evPct: hasSettledRealized ? existing.evPct : candidate.evPct,
      wilsonLowerPct: candidate.wilsonLowerPct,
    };
    store.strategies[candidate.strategyId] = updated;
    return updated;
  }

  const created: StrategyRecord = {
    id: candidate.strategyId,
    name: candidate.name,
    league: candidate.league,
    position: candidate.position,
    market: candidate.market,
    timeframe: candidate.timeframe,
    confidence: candidate.confidence,
    sampleSize: candidate.sampleSize,
    sequenceHda: candidate.sequenceHda,
    rationale: candidate.rationale,
    timeframeStats: candidate.timeframeStats,
    allTimeWins: 0,
    allTimeRuns: 0,
    allTimeWinRate: 0,
    todayDate: todayISO,
    todayWins: 0,
    todayRuns: 0,
    todayWinRate: 0,
    lastRunWorked100: false,
    reusedCount: options?.incrementReused ? 1 : 0,
    lastBookedAt: options?.bookedAt ?? null,
    lastSettledAt: null,
    settledLegs: 0,
    wonLegs: 0,
    avgOdd: candidate.avgOdd,
    netProfitUnits: candidate.netProfitUnits,
    roiPct: candidate.roiPct,
    evPct: candidate.evPct,
    wilsonLowerPct: candidate.wilsonLowerPct,
  };
  store.strategies[candidate.strategyId] = created;
  return created;
}

export function parseLabSpec(spec: string): ParsedLabSpec {
  const raw = String(spec || "").trim();
  const lower = raw.toLowerCase();

  let league: LabLeagueScope | null = null;
  if (/\b(england|eng|epl)\b/.test(lower)) league = "England - Virtual";
  else if (/\b(spain|esp|laliga|la liga)\b/.test(lower)) league = "Spain - Virtual";
  else if (/\b(italy|ita|serie)\b/.test(lower)) league = "Italy - Virtual";
  else if (/\b(germany|ger|bundesliga)\b/.test(lower)) league = "Germany - Virtual";
  else if (/\b(france|fra|ligue)\b/.test(lower)) league = "France - Virtual";
  else if (/\ball\s*leagues?\b/.test(lower)) league = "ALL";

  let position: number | null = null;
  const posMatch = lower.match(/\b(?:pos(?:ition)?|slot)\s*#?\s*(10|[1-9])\b/);
  if (posMatch) {
    position = Number(posMatch[1]);
  } else {
    const hashPos = lower.match(/#(10|[1-9])\b/);
    if (hashPos) position = Number(hashPos[1]);
  }

  let market: LabMarket | null = null;
  let matchedBare15Market = false;
  if (/\b(1x|dc\s*1x|home\s*or\s*draw)\b/.test(lower)) market = "1X";
  else if (/\b(12|dc\s*12|home\s*or\s*away|no\s*draw)\b/.test(lower)) market = "12";
  else if (/\b(x2|dc\s*x2|draw\s*or\s*away)\b/.test(lower)) market = "X2";
  else if (/\b(home\s*(?:team\s*)?(?:over|ov|o)?\s*1\.5|h\s*1\.5|home\s*2\+)\b/.test(lower)) {
    market = "Home Over 1.5";
  } else if (/\b(away\s*(?:team\s*)?(?:over|ov|o)?\s*1\.5|a\s*1\.5|away\s*2\+)\b/.test(lower)) {
    market = "Away Over 1.5";
  } else if (/\b(under\s*1\.5|un\s*1\.5|u\s*1\.5)\b/.test(lower)) {
    market = "Under 1.5";
  } else if (/\b(over\s*1\.5|ov\s*1\.5|o\s*1\.5)\b/.test(lower)) {
    market = "Over 1.5";
  } else if (
    /(?:^|[\s,;])1\.5(?=$|[\s,;])/.test(lower) &&
    !/\b(?:min[\s_-]*odd(?:s)?|minodd|min|odd(?:s)?)\s*(?:>=|=|:)?\s*1\.5\b/.test(lower) &&
    !/(?:@|>=?)\s*1\.5\b/.test(lower) &&
    !/\b1\.5\s*odd(?:s)?\b/.test(lower)
  ) {
    market = "Over 1.5";
    matchedBare15Market = true;
  } else if (/\b(over\s*2\.?5|ov\s*2\.?5|o2\.?5|over)\b/.test(lower)) market = "Over 2.5";
  else if (/\b(under\s*2\.?5|un\s*2\.?5|u2\.?5|under)\b/.test(lower)) market = "Under 2.5";
  else if (/\b(gg|btts\s*yes|btts)\b/.test(lower)) market = "GG";
  else if (/\b(ng|btts\s*no|no\s*goal)\b/.test(lower)) market = "NG";
  else if (/\b(home\s*win|home)\b/.test(lower)) market = "1";
  else if (/\b(draw)\b/.test(lower)) market = "X";
  else if (/\b(away\s*win|away)\b/.test(lower)) market = "2";

  let timeframe: LabTimeframe | null = null;
  if (/\b(daily|today|1d)\b/.test(lower)) timeframe = "daily";
  else if (/\b(mid[\s_-]*week|3d|3\s*days?)\b/.test(lower)) timeframe = "mid_week";
  else if (/\b(all[\s_-]*7d|7d|7\s*days?|weekly|week)\b/.test(lower)) timeframe = "all_7d";

  // Extract optional minimum odd target without colliding with "over 1.5", "home 1.5", "over 2.5", "pos 2", "12", "3d", "7d"
  let minOdd: number | null = null;
  const explicitOddMatch =
    lower.match(
      /(?:\b(?:min[\s_-]*odd(?:s)?|minodd|min|odd(?:s)?)\s*(?:>=|=|:)?\s*|@\s*|>=?\s*)(\d+(?:\.\d+)?)\b/,
    ) ?? lower.match(/\b(\d+(?:\.\d+)?)\s*odd(?:s)?\b/);
  if (explicitOddMatch) {
    const val = Number(explicitOddMatch[1]);
    if (Number.isFinite(val) && val >= 1.05 && val <= 500) {
      minOdd = val;
    }
  } else {
    // Strip known non-odd tokens before checking for a standalone number like "/lab 2.5" or "/lab 3.5"
    let cleanedForOdd = lower
      .replace(/\b(?:home|away)\s*(?:team\s*)?(?:over|under|ov|un|o|u)?\s*1\.5\b/g, " ")
      .replace(/\b[ha]\s*1\.5\b/g, " ")
      .replace(/\b(?:home|away)\s*2\+/g, " ")
      .replace(/\b(?:over|under|ov|un|o|u)\s*1\.5\b/g, " ")
      .replace(/\b(?:over|under|ov|un|o|u)\s*2\.?5\b/g, " ")
      .replace(/\b(?:pos(?:ition)?|slot)\s*#?\s*(?:10|[1-9])\b/g, " ")
      .replace(/#(?:10|[1-9])\b/g, " ")
      .replace(/\b(?:1x|x2|dc\s*12|dc\s*1x|dc\s*x2)\b/g, " ")
      .replace(/\b(?:1d|3d|7d|3\s*days?|7\s*days?)\b/g, " ")
      .replace(/\b12\b/g, " ");
    if (matchedBare15Market) {
      cleanedForOdd = cleanedForOdd.replace(/(?:^|[\s,;])1\.5(?=$|[\s,;])/g, " ");
    }
    const bareNum = cleanedForOdd.match(/\b(\d+(?:\.\d+)?)\b/);
    if (bareNum) {
      const val = Number(bareNum[1]);
      if (Number.isFinite(val) && val >= 1.05 && val <= 500) {
        minOdd = val;
      }
    }
  }

  return { raw, league, position, market, timeframe, minOdd };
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
 * Never settle a leg by game_id alone: always verify teams, date, and kickoff time.
 */
function isMatchingResultForLeg(
  leg: BookedLegWithStatus,
  res: ResultMatchRecord,
): boolean {
  if (!res.score) return false;
  const legHome = String(leg.home_team || "").trim().toLowerCase();
  const legAway = String(leg.away_team || "").trim().toLowerCase();
  const resHome = String(res.home_team || "").trim().toLowerCase();
  const resAway = String(res.away_team || "").trim().toLowerCase();
  if (!legHome || !legAway || legHome !== resHome || legAway !== resAway) {
    return false;
  }

  const legLeague = String(leg.league || "").trim().toLowerCase();
  const resLeague = String(res.league || "").trim().toLowerCase();
  if (legLeague && resLeague && legLeague !== "all" && legLeague !== resLeague) {
    return false;
  }

  const legDate = String(leg.match_date || "").trim();
  const resDate = String(res.match_date || "").trim();
  if (legDate && resDate && legDate !== resDate) {
    return false;
  }

  const legMin = parseMinutesOfDay(leg.match_time);
  const resMin = parseMinutesOfDay(res.match_time);
  if (legMin !== null && resMin !== null) {
    if (Math.abs(legMin - resMin) > 2) return false;
  } else if (leg.match_time && res.match_time && leg.match_time !== res.match_time) {
    return false;
  }

  return true;
}

function findMatchingResultForLeg(
  leg: BookedLegWithStatus,
  byGameId: Map<string, ResultMatchRecord[]>,
  byMatchKey: Map<string, ResultMatchRecord>,
): ResultMatchRecord | undefined {
  const exactKey = `${String(leg.league || "").toLowerCase()}|${leg.match_date}|${leg.match_time}|${String(leg.home_team || "").toLowerCase()}|${String(leg.away_team || "").toLowerCase()}`;
  const exactHit = byMatchKey.get(exactKey);
  if (exactHit && isMatchingResultForLeg(leg, exactHit)) {
    return exactHit;
  }

  const gid = String(leg.game_id || "").trim();
  if (gid) {
    const candidates = byGameId.get(gid) ?? [];
    for (const candidate of candidates) {
      if (isMatchingResultForLeg(leg, candidate)) {
        return candidate;
      }
    }
  }

  return undefined;
}

/**
 * Verifies all PENDING legs across all stored runs against 7-day completed results,
 * updates strategy win/run counters and lastRunWorked100, and promotes >=80% settled
 * bookings into elite80. Safe and idempotent on repeated calls.
 */
export function verifyAndSettleLabRuns(): VerifySettlementResult {
  const store = readLabStore();
  const todayISO = toISODate(new Date());
  const nowISO = new Date().toISOString();
  let dirty = false;

  // Reset stale today counters on strategies when day rolls over
  for (const strat of Object.values(store.strategies)) {
    if (strat.todayDate !== todayISO) {
      strat.todayDate = todayISO;
      strat.todayWins = 0;
      strat.todayRuns = 0;
      strat.todayWinRate = 0;
      dirty = true;
    }
  }

  const results = readAllSevenDayResults();
  const byGameId = new Map<string, ResultMatchRecord[]>();
  const byMatchKey = new Map<string, ResultMatchRecord>();

  for (const r of results) {
    if (r.game_id) {
      const gid = String(r.game_id).trim();
      const bucket = byGameId.get(gid);
      if (bucket) bucket.push(r);
      else byGameId.set(gid, [r]);
    }
    const key = `${r.league.toLowerCase()}|${r.match_date}|${r.match_time}|${r.home_team.toLowerCase()}|${r.away_team.toLowerCase()}`;
    byMatchKey.set(key, r);
  }

  let newlySettledLegs = 0;
  let newlySettledAnalyses = 0;
  let newElite80Count = 0;

  const eliteIndex = new Map<string, EliteBookingRecord>();
  for (const e of store.elite80) {
    eliteIndex.set(`${e.runId}|${e.analysisId}`, e);
  }

  for (const run of store.runs) {
    for (const analysis of run.analyses) {
      const legs = analysis.booking?.legs ?? [];
      let healedLeg = false;
      for (const leg of legs) {
        const hit = findMatchingResultForLeg(leg, byGameId, byMatchKey);
        if (leg.status === "PENDING") {
          if (hit && hit.score) {
            const outcome = evaluateMarketOutcome(leg.market, hit.score);
            if (outcome) {
              leg.status = outcome;
              leg.final_score = hit.score;
              leg.ht_score = hit.ht_score ?? null;
              newlySettledLegs++;
              dirty = true;
            }
          }
        } else if (!hit) {
          // Self-heal legs falsely settled earlier by a recycled SportyBet game_id
          leg.status = "PENDING";
          leg.final_score = null;
          leg.ht_score = null;
          healedLeg = true;
          dirty = true;
        }
      }

      const nextAnalysisSettlement = computeSettlementForLegs(
        legs,
        analysis.booking?.total_odds,
      );
      if (healedLeg && nextAnalysisSettlement.status === "PENDING") {
        if (analysis.countedInStrategyStats) {
          analysis.countedInStrategyStats = false;
        }
        analysis.countedSettledLegs = nextAnalysisSettlement.settledLegs;
        analysis.countedWonLegs = nextAnalysisSettlement.wonLegs;
        eliteIndex.delete(`${run.id}|${analysis.id}`);
      }
      if (
        !analysis.settlement ||
        analysis.settlement.settledLegs !== nextAnalysisSettlement.settledLegs ||
        analysis.settlement.wonLegs !== nextAnalysisSettlement.wonLegs ||
        analysis.settlement.lostLegs !== nextAnalysisSettlement.lostLegs ||
        analysis.settlement.status !== nextAnalysisSettlement.status ||
        analysis.settlement.netProfitUnits !== nextAnalysisSettlement.netProfitUnits
      ) {
        analysis.settlement = nextAnalysisSettlement;
        dirty = true;
      }

      const ensureStrategyRecord = (): StrategyRecord => {
        let strat = store.strategies[analysis.strategyId];
        if (!strat) {
          strat = {
            id: analysis.strategyId,
            name: analysis.name,
            league: analysis.league,
            position: analysis.position,
            market: analysis.market,
            timeframe: analysis.timeframe,
            confidence: analysis.confidence,
            sampleSize: analysis.sampleSize,
            sequenceHda: analysis.sequenceHda,
            rationale: analysis.rationale,
            timeframeStats: analysis.timeframeStats,
            allTimeWins: 0,
            allTimeRuns: 0,
            allTimeWinRate: 0,
            todayDate: todayISO,
            todayWins: 0,
            todayRuns: 0,
            todayWinRate: 0,
            lastRunWorked100: false,
            reusedCount: 0,
            lastBookedAt: run.createdAt,
            lastSettledAt: nowISO,
            settledLegs: 0,
            wonLegs: 0,
          };
          store.strategies[analysis.strategyId] = strat;
        }
        if (strat.todayDate !== todayISO) {
          strat.todayDate = todayISO;
          strat.todayWins = 0;
          strat.todayRuns = 0;
          strat.todayWinRate = 0;
        }
        return strat;
      };

      // Count settled booking code (strict full-code win: WON iff all legs win, LOST immediately if any leg loses)
      if (
        nextAnalysisSettlement.totalLegs > 0 &&
        (nextAnalysisSettlement.status === "WON" ||
          nextAnalysisSettlement.status === "LOST") &&
        !analysis.countedInStrategyStats
      ) {
        analysis.countedInStrategyStats = true;
        newlySettledAnalyses++;
        dirty = true;

        const wonFullCode = nextAnalysisSettlement.status === "WON";
        const strat = ensureStrategyRecord();

        const prevRuns = strat.allTimeRuns;
        const prevNetProfit = prevRuns > 0 ? (strat.netProfitUnits ?? 0) : 0;
        const prevOddSum = prevRuns > 0 ? (strat.avgOdd ?? 0) * prevRuns : 0;

        const codeOdd =
          analysis.booking.total_odds > 1
            ? analysis.booking.total_odds
            : (nextAnalysisSettlement.avgOdd ?? DEFAULT_MARKET_ODD[strat.market]);
        const codeNet =
          nextAnalysisSettlement.netProfitUnits ??
          (wonFullCode ? Number((codeOdd - 1).toFixed(2)) : -1);

        strat.allTimeRuns += 1;
        if (wonFullCode) strat.allTimeWins += 1;
        strat.allTimeWinRate =
          strat.allTimeRuns > 0
            ? Number(((strat.allTimeWins / strat.allTimeRuns) * 100).toFixed(1))
            : 0;

        const totalStratNet = prevNetProfit + codeNet;
        const totalStratAvgOdd =
          strat.allTimeRuns > 0
            ? Number(((prevOddSum + codeOdd) / strat.allTimeRuns).toFixed(2))
            : strat.avgOdd ?? DEFAULT_MARKET_ODD[strat.market];
        const stratWilson = wilsonLowerBound(
          strat.allTimeWins,
          strat.allTimeRuns,
          1.645,
        );

        strat.avgOdd = totalStratAvgOdd;
        strat.netProfitUnits = Number(totalStratNet.toFixed(2));
        strat.roiPct =
          strat.allTimeRuns > 0
            ? Number(((totalStratNet / strat.allTimeRuns) * 100).toFixed(1))
            : 0;
        strat.evPct =
          strat.allTimeRuns > 0
            ? Number(((stratWilson * totalStratAvgOdd - 1) * 100).toFixed(1))
            : 0;
        strat.wilsonLowerPct = Number((stratWilson * 100).toFixed(1));

        if (run.dayLabel === todayISO) {
          strat.todayRuns += 1;
          if (wonFullCode) strat.todayWins += 1;
          strat.todayWinRate =
            strat.todayRuns > 0
              ? Number(((strat.todayWins / strat.todayRuns) * 100).toFixed(1))
              : 0;
        }

        strat.lastRunWorked100 = wonFullCode;
        strat.lastSettledAt = nowISO;
      }

      // Always keep individual match/leg win counts accurate on strategy (even after code is marked LOST)
      const prevCountedLegs = analysis.countedSettledLegs ?? 0;
      const prevCountedWon = analysis.countedWonLegs ?? 0;
      if (
        nextAnalysisSettlement.settledLegs > prevCountedLegs ||
        nextAnalysisSettlement.wonLegs > prevCountedWon
      ) {
        const deltaSettled = Math.max(
          0,
          nextAnalysisSettlement.settledLegs - prevCountedLegs,
        );
        const deltaWon = Math.max(
          0,
          nextAnalysisSettlement.wonLegs - prevCountedWon,
        );
        if (deltaSettled > 0 || deltaWon > 0) {
          const strat = ensureStrategyRecord();
          strat.settledLegs = (strat.settledLegs ?? 0) + deltaSettled;
          strat.wonLegs = (strat.wonLegs ?? 0) + deltaWon;
          analysis.countedSettledLegs = nextAnalysisSettlement.settledLegs;
          analysis.countedWonLegs = nextAnalysisSettlement.wonLegs;
          dirty = true;
        }
      }

      // Promote strict full-code winners (100% of legs WON) into elite80
      if (
        nextAnalysisSettlement.totalLegs > 0 &&
        nextAnalysisSettlement.status === "WON" &&
        analysis.booking.ok &&
        analysis.booking.booking_code
      ) {
        const eliteKey = `${run.id}|${analysis.id}`;
        if (!eliteIndex.has(eliteKey)) {
          const rec: EliteBookingRecord = {
            runId: run.id,
            analysisId: analysis.id,
            strategyId: analysis.strategyId,
            strategyName: analysis.name,
            bookingCode: analysis.booking.booking_code,
            shareUrl: analysis.booking.share_url || "",
            hitRatePct: 100,
            wonLegs: nextAnalysisSettlement.wonLegs,
            totalLegs: nextAnalysisSettlement.totalLegs,
            totalOdds: analysis.booking.total_odds,
            settledAt: nowISO,
            league: analysis.league,
            position: analysis.position,
            market: analysis.market,
            timeframe: analysis.timeframe,
          };
          eliteIndex.set(eliteKey, rec);
          newElite80Count++;
          dirty = true;
        }
      }
    }

    const nextRunSettlement = computeRunSettlement(run.analyses);
    if (
      !run.settlement ||
      run.settlement.settledLegs !== nextRunSettlement.settledLegs ||
      run.settlement.wonLegs !== nextRunSettlement.wonLegs ||
      run.settlement.lostLegs !== nextRunSettlement.lostLegs ||
      run.settlement.codesWon !== nextRunSettlement.codesWon ||
      run.settlement.codesLost !== nextRunSettlement.codesLost ||
      run.settlement.status !== nextRunSettlement.status ||
      run.settlement.netProfitUnits !== nextRunSettlement.netProfitUnits
    ) {
      run.settlement = nextRunSettlement;
      dirty = true;
    }
  }

  if (dirty) {
    store.elite80 = Array.from(eliteIndex.values())
      .sort(
        (a, b) =>
          b.settledAt.localeCompare(a.settledAt) ||
          b.hitRatePct - a.hitRatePct ||
          b.totalOdds - a.totalOdds,
      )
      .slice(0, MAX_ELITE80);
    store.lastUpdatedAt = nowISO;
    writeLabStore(store);
  }

  return {
    newlySettledLegs,
    newlySettledAnalyses,
    newElite80Count,
    store,
  };
}

/**
 * Executes a FULL_5 Pattern Lab run:
 * 1. Verifies & settles pending runs first (serialized under in-process store lock).
 * 2. Reuses up to 5 proven strategies that pass sample + positive EV/ROI reuse gates.
 * 3. Fills remaining slots up to total = 5 with fresh top EV/ROI-ranked position analyses.
 * 4. Books real SportyBet booking codes for every analysis.
 */
export async function runFullLab(
  region?: string,
  minOdd?: number | null,
): Promise<RunFullLabResult> {
  const { store: initialStore } = await withLabStoreLock(() => verifyAndSettleLabRuns());
  const partitioned = loadPartitionedResults();
  const upcomingPositioned = getUpcomingPositioned();
  const nowISO = new Date().toISOString();
  const todayISO = partitioned.todayISO;
  const cleanMinOdd =
    typeof minOdd === "number" && Number.isFinite(minOdd) && minOdd > 1.01
      ? Number(minOdd.toFixed(2))
      : null;

  // 1. Collect proven winning strategies eligible for reuse (up to 5)
  const workingWinners = Object.values(initialStore.strategies)
    .filter((s) => isStrategyEligibleForReuse(s))
    .sort(
      (a, b) =>
        (b.evPct ?? 0) - (a.evPct ?? 0) ||
        (b.roiPct ?? 0) - (a.roiPct ?? 0) ||
        b.allTimeWinRate - a.allTimeWinRate ||
        b.allTimeWins - a.allTimeWins ||
        b.confidence - a.confidence,
    )
    .slice(0, 5);

  const reusedCandidates: CandidateAnalysis[] = workingWinners.map((w) =>
    evaluateStrategyFromData(partitioned, w.league, w.position, w.market, w.timeframe),
  );
  const excludeIds = new Set(reusedCandidates.map((c) => c.strategyId));

  // 2. Fill remaining slots up to 5 with fresh top EV/ROI-ranked candidates
  const neededFresh = Math.max(0, 5 - reusedCandidates.length);
  const freshCandidates =
    neededFresh > 0
      ? selectDiverseCandidates(scanCandidates(partitioned), neededFresh, excludeIds, 2)
      : [];

  const combined: Array<{ candidate: CandidateAnalysis; reused: boolean }> = [
    ...reusedCandidates.map((c) => ({ candidate: c, reused: true })),
    ...freshCandidates.map((c) => ({ candidate: c, reused: false })),
  ].slice(0, 5);

  // 3. Book all 5 analyses in parallel (shares 4s TTL fetchVFootballEvents cache)
  const bookings = await Promise.all(
    combined.map(({ candidate }) =>
      bookForStrategy(
        candidate.league,
        candidate.position,
        candidate.market,
        upcomingPositioned,
        region,
        cleanMinOdd,
        candidate.wilsonLowerPct > 0 ? candidate.wilsonLowerPct / 100 : undefined,
        candidate.name,
      ),
    ),
  );

  // Do not save a broken 0-booking-code run if SportyBet could not book any leg
  const successfulBookings = bookings.filter((b) => b.ok && b.booking_code);
  if (successfulBookings.length === 0) {
    const firstErr =
      bookings.find((b) => b.error)?.error ||
      "Could not fetch active vFootball matches from SportyBet right now.";
    throw new Error(
      `${firstErr} No empty Lab run was saved. Please try again in a few seconds.`,
    );
  }

  // 4. Commit run & strategy updates atomically under the in-process store lock
  return withLabStoreLock(() => {
    const store = readLabStore();
    const analyses: LabAnalysisItem[] = combined.map(({ candidate, reused }, idx) => {
      upsertStrategyRecord(store, candidate, todayISO, {
        incrementReused: reused,
        bookedAt: nowISO,
      });
      const booking = bookings[idx];
      const settlement = computeSettlementForLegs(
        booking.legs,
        booking.total_odds,
      );
      return {
        id: `an_${idx + 1}`,
        strategyId: candidate.strategyId,
        name: candidate.name,
        league: candidate.league,
        position: candidate.position,
        market: candidate.market,
        timeframe: candidate.timeframe,
        confidence: candidate.confidence,
        sampleSize: candidate.sampleSize,
        sequenceHda: candidate.sequenceHda,
        rationale: candidate.rationale,
        reusedFromWinner: reused,
        timeframeStats: candidate.timeframeStats,
        booking,
        settlement,
        countedInStrategyStats: false,
        countedSettledLegs: 0,
        countedWonLegs: 0,
        avgOdd: candidate.avgOdd,
        netProfitUnits: candidate.netProfitUnits,
        roiPct: candidate.roiPct,
        evPct: candidate.evPct,
        wilsonLowerPct: candidate.wilsonLowerPct,
      };
    });

    const run: LabRun = {
      id: `lab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      mode: "FULL_5",
      spec: cleanMinOdd ? `Min Odd >= ${cleanMinOdd}` : null,
      minOdd: cleanMinOdd,
      createdAt: nowISO,
      dayLabel: todayISO,
      analyses,
      settlement: computeRunSettlement(analyses),
    };

    store.active = true;
    store.activeSince = store.activeSince || nowISO;
    store.lastUpdatedAt = nowISO;
    store.runs = [run, ...store.runs].slice(0, MAX_RUNS);
    writeLabStore(store);

    return {
      run,
      reusedCount: reusedCandidates.length,
      freshCount: freshCandidates.length,
      store,
    };
  });
}

/**
 * Executes a SCOPED Pattern Lab run for a targeted spec (e.g. "england pos 2", "spain over 2.5").
 * Auto-cascade rule: if no FULL_5 run is active today, runs runFullLab() first and returns both.
 */
export async function runScopedLab(
  spec: string,
  region?: string,
  explicitMinOdd?: number | null,
): Promise<RunScopedLabResult> {
  const { store: initialStore } = await withLabStoreLock(() => verifyAndSettleLabRuns());
  const todayISO = toISODate(new Date());
  const parsedSpec = parseLabSpec(spec);
  const resolvedMinOdd =
    typeof explicitMinOdd === "number" &&
    Number.isFinite(explicitMinOdd) &&
    explicitMinOdd > 1.01
      ? Number(explicitMinOdd.toFixed(2))
      : parsedSpec.minOdd;

  const hasActiveFullToday =
    initialStore.active &&
    initialStore.runs.some((r) => r.mode === "FULL_5" && r.dayLabel === todayISO);

  let autoFullRun: LabRun | null = null;
  if (!hasActiveFullToday) {
    const fullRes = await runFullLab(region, resolvedMinOdd);
    autoFullRun = fullRes.run;
  }

  const partitioned = loadPartitionedResults();
  const upcomingPositioned = getUpcomingPositioned();
  const nowISO = new Date().toISOString();

  const allMatching = scanCandidates(partitioned, {
    league: parsedSpec.league,
    position: parsedSpec.position,
    market: parsedSpec.market,
    timeframe: parsedSpec.timeframe,
  });

  const chosen = selectDiverseCandidates(
    allMatching,
    5,
    new Set(),
    parsedSpec.market ? 5 : 2,
  );

  const bookings = await Promise.all(
    chosen.map((c) =>
      bookForStrategy(
        c.league,
        c.position,
        c.market,
        upcomingPositioned,
        region,
        resolvedMinOdd,
        c.wilsonLowerPct > 0 ? c.wilsonLowerPct / 100 : undefined,
        c.name,
      ),
    ),
  );

  // Do not save a broken 0-booking-code run if SportyBet could not book any leg
  const successfulBookings = bookings.filter((b) => b.ok && b.booking_code);
  if (successfulBookings.length === 0) {
    const firstErr =
      bookings.find((b) => b.error)?.error ||
      "Could not fetch active vFootball matches from SportyBet right now.";
    throw new Error(
      `${firstErr} No empty Lab run was saved. Please try again in a few seconds.`,
    );
  }

  return withLabStoreLock(() => {
    const store = readLabStore();
    const analyses: LabAnalysisItem[] = chosen.map((candidate, idx) => {
      const existing = store.strategies[candidate.strategyId];
      const reused = Boolean(existing && isStrategyEligibleForReuse(existing));
      upsertStrategyRecord(store, candidate, todayISO, {
        incrementReused: reused,
        bookedAt: nowISO,
      });
      const booking = bookings[idx];
      const settlement = computeSettlementForLegs(
        booking.legs,
        booking.total_odds,
      );
      return {
        id: `an_${idx + 1}`,
        strategyId: candidate.strategyId,
        name: candidate.name,
        league: candidate.league,
        position: candidate.position,
        market: candidate.market,
        timeframe: candidate.timeframe,
        confidence: candidate.confidence,
        sampleSize: candidate.sampleSize,
        sequenceHda: candidate.sequenceHda,
        rationale: candidate.rationale,
        reusedFromWinner: reused,
        timeframeStats: candidate.timeframeStats,
        booking,
        settlement,
        countedInStrategyStats: false,
        countedSettledLegs: 0,
        countedWonLegs: 0,
        avgOdd: candidate.avgOdd,
        netProfitUnits: candidate.netProfitUnits,
        roiPct: candidate.roiPct,
        evPct: candidate.evPct,
        wilsonLowerPct: candidate.wilsonLowerPct,
      };
    });

    const run: LabRun = {
      id: `lab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      mode: "SCOPED",
      spec: parsedSpec.raw || (resolvedMinOdd ? `Min Odd >= ${resolvedMinOdd}` : null),
      minOdd: resolvedMinOdd,
      createdAt: nowISO,
      dayLabel: todayISO,
      analyses,
      settlement: computeRunSettlement(analyses),
    };

    store.active = true;
    store.activeSince = store.activeSince || nowISO;
    store.lastUpdatedAt = nowISO;
    store.runs = [run, ...store.runs].slice(0, MAX_RUNS);
    writeLabStore(store);

    return {
      run,
      autoFullRun,
      parsedSpec,
      store,
    };
  });
}

/**
 * Looks up a saved strategy (from strategies or elite80), books a fresh SportyBet code
 * for the next upcoming match(es) matching that exact strategy, and saves it as a new run.
 */
export async function reuseStrategyAndBook(
  strategyId: string,
  region?: string,
  minOdd?: number | null,
): Promise<ReuseStrategyResult> {
  const key = String(strategyId || "").trim();
  if (!key) {
    return { ok: false, error: "strategyId is required." };
  }

  const { store: initialStore } = await withLabStoreLock(() => verifyAndSettleLabRuns());
  const partitioned = loadPartitionedResults();
  const upcomingPositioned = getUpcomingPositioned();
  const todayISO = partitioned.todayISO;
  const nowISO = new Date().toISOString();

  let target = initialStore.strategies[key];
  if (!target) {
    const eliteMatch = initialStore.elite80.find(
      (e) => e.strategyId === key || e.bookingCode.toUpperCase() === key.toUpperCase(),
    );
    if (eliteMatch) {
      target = initialStore.strategies[eliteMatch.strategyId] ?? {
        id: eliteMatch.strategyId,
        name: eliteMatch.strategyName,
        league: eliteMatch.league,
        position: eliteMatch.position,
        market: eliteMatch.market,
        timeframe: eliteMatch.timeframe,
        confidence: eliteMatch.hitRatePct,
        sampleSize: eliteMatch.totalLegs,
        sequenceHda: "",
        rationale: `Elite 80%+ winner (${eliteMatch.wonLegs}/${eliteMatch.totalLegs}, ${eliteMatch.hitRatePct}%)`,
        allTimeWins: 1,
        allTimeRuns: 1,
        allTimeWinRate: 100,
        todayDate: todayISO,
        todayWins: 0,
        todayRuns: 0,
        todayWinRate: 0,
        lastRunWorked100: eliteMatch.hitRatePct >= 100,
        reusedCount: 0,
        lastBookedAt: null,
        lastSettledAt: eliteMatch.settledAt,
      };
    }
  }

  if (!target) {
    return { ok: false, error: `Strategy "${key}" was not found in Pattern Lab.` };
  }

  const refreshed = evaluateStrategyFromData(
    partitioned,
    target.league,
    target.position,
    target.market,
    target.timeframe,
  );

  const cleanMinOdd =
    typeof minOdd === "number" && Number.isFinite(minOdd) && minOdd > 1.01
      ? Number(minOdd.toFixed(2))
      : null;

  const booking = await bookForStrategy(
    refreshed.league,
    refreshed.position,
    refreshed.market,
    upcomingPositioned,
    region,
    cleanMinOdd,
    refreshed.wilsonLowerPct > 0 ? refreshed.wilsonLowerPct / 100 : undefined,
    refreshed.name,
  );

  return withLabStoreLock(() => {
    const store = readLabStore();
    const strategy = upsertStrategyRecord(store, refreshed, todayISO, {
      incrementReused: true,
      bookedAt: nowISO,
    });

    const settlement = computeSettlementForLegs(
      booking.legs,
      booking.total_odds,
    );
    const analysis: LabAnalysisItem = {
      id: "an_1",
      strategyId: strategy.id,
      name: strategy.name,
      league: strategy.league,
      position: strategy.position,
      market: strategy.market,
      timeframe: strategy.timeframe,
      confidence: strategy.confidence,
      sampleSize: strategy.sampleSize,
      sequenceHda: strategy.sequenceHda,
      rationale: strategy.rationale,
      reusedFromWinner: true,
      timeframeStats: refreshed.timeframeStats,
      booking,
      settlement,
      countedInStrategyStats: false,
      countedSettledLegs: 0,
      countedWonLegs: 0,
      avgOdd: refreshed.avgOdd,
      netProfitUnits: refreshed.netProfitUnits,
      roiPct: refreshed.roiPct,
      evPct: refreshed.evPct,
      wilsonLowerPct: refreshed.wilsonLowerPct,
    };

    const run: LabRun = {
      id: `lab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      mode: "SCOPED",
      spec: `reuse:${strategy.id}`,
      createdAt: nowISO,
      dayLabel: todayISO,
      analyses: [analysis],
      settlement: computeRunSettlement([analysis]),
    };

    store.lastUpdatedAt = nowISO;
    store.runs = [run, ...store.runs].slice(0, MAX_RUNS);
    writeLabStore(store);

    return {
      ok: true,
      run,
      analysis,
      strategy,
    };
  });
}

export function deactivateLab(): LabStore {
  const store = readLabStore();
  store.active = false;
  store.lastUpdatedAt = new Date().toISOString();
  writeLabStore(store);
  return store;
}

export function getLabRunById(runId: string): LabRun | null {
  const { store } = verifyAndSettleLabRuns();
  return store.runs.find((r) => r.id === runId) ?? null;
}

export function getLabDashboardData(): LabDashboardPayload {
  const { store } = verifyAndSettleLabRuns();
  const allStrategies = Object.values(store.strategies);

  const byAllTime = [...allStrategies].sort(
    (a, b) =>
      (b.evPct ?? 0) - (a.evPct ?? 0) ||
      (b.roiPct ?? 0) - (a.roiPct ?? 0) ||
      b.allTimeWins - a.allTimeWins ||
      b.allTimeWinRate - a.allTimeWinRate ||
      b.confidence - a.confidence,
  );

  const byToday = [...allStrategies].sort(
    (a, b) =>
      b.todayWins - a.todayWins ||
      b.todayWinRate - a.todayWinRate ||
      (b.evPct ?? 0) - (a.evPct ?? 0) ||
      b.confidence - a.confidence,
  );

  const working100 = byAllTime.filter((s) => isStrategyEligibleForReuse(s));

  let settledLegs = 0;
  let wonLegs = 0;
  let lostLegs = 0;
  let pendingLegs = 0;
  let totalLegs = 0;
  let codesWon = 0;
  let codesLost = 0;
  let codesPending = 0;
  let totalCodes = 0;
  let totalNetProfit = 0;
  let totalWeightedOdd = 0;
  for (const run of store.runs) {
    const rs = run.settlement;
    if (!rs) continue;
    settledLegs += rs.settledLegs ?? 0;
    wonLegs += rs.wonLegs ?? 0;
    lostLegs += rs.lostLegs ?? 0;
    pendingLegs += rs.pendingLegs ?? 0;
    totalLegs += rs.totalLegs ?? 0;
    codesWon += rs.codesWon ?? 0;
    codesLost += rs.codesLost ?? 0;
    codesPending += rs.codesPending ?? 0;
    totalCodes += rs.totalCodes ?? 0;
    const runSettledCodes = (rs.codesWon ?? 0) + (rs.codesLost ?? 0);
    totalNetProfit += rs.netProfitUnits ?? 0;
    totalWeightedOdd += (rs.avgOdd ?? 0) * runSettledCodes;
  }
  const settledCodes = codesWon + codesLost;
  const codeWinRatePct =
    settledCodes > 0 ? Number(((codesWon / settledCodes) * 100).toFixed(1)) : 0;
  const overallAvgOdd =
    settledCodes > 0 ? Number((totalWeightedOdd / settledCodes).toFixed(2)) : 0;
  const overallNetProfitUnits = Number(totalNetProfit.toFixed(2));
  const overallRoiPct =
    settledCodes > 0 ? Number(((totalNetProfit / settledCodes) * 100).toFixed(1)) : 0;
  const overallWilson = wilsonLowerBound(codesWon, settledCodes, 1.645);
  const overallEvPct =
    settledCodes > 0 && overallAvgOdd > 0
      ? Number(((overallWilson * overallAvgOdd - 1) * 100).toFixed(1))
      : 0;

  const todayWins = allStrategies.reduce((acc, s) => acc + s.todayWins, 0);
  const todayRuns = allStrategies.reduce((acc, s) => acc + s.todayRuns, 0);

  const tfAcc: Record<
    LabTimeframe,
    { strategies: number; confSum: number; runs: number; wins: number }
  > = {
    daily: { strategies: 0, confSum: 0, runs: 0, wins: 0 },
    mid_week: { strategies: 0, confSum: 0, runs: 0, wins: 0 },
    all_7d: { strategies: 0, confSum: 0, runs: 0, wins: 0 },
  };

  for (const s of allStrategies) {
    const bucket = tfAcc[s.timeframe] ?? tfAcc.all_7d;
    bucket.strategies += 1;
    bucket.confSum += s.confidence;
    bucket.runs += s.allTimeRuns;
    bucket.wins += s.allTimeWins;
  }

  const makeTfEntry = (tf: LabTimeframe): TimeframeBreakdownEntry => {
    const b = tfAcc[tf];
    return {
      strategies: b.strategies,
      avgConfidence:
        b.strategies > 0 ? Number((b.confSum / b.strategies).toFixed(1)) : 0,
      runs: b.runs,
      wins: b.wins,
      winRatePct: b.runs > 0 ? Number(((b.wins / b.runs) * 100).toFixed(1)) : 0,
    };
  };

  return {
    active: store.active,
    activeSince: store.activeSince,
    lastUpdatedAt: store.lastUpdatedAt,
    summary: {
      totalRuns: store.runs.length,
      fullRunsCount: store.runs.filter((r) => r.mode === "FULL_5").length,
      scopedRunsCount: store.runs.filter((r) => r.mode === "SCOPED").length,
      totalStrategies: allStrategies.length,
      activeWinners100Count: working100.length,
      elite80Count: store.elite80.length,
      codesWon,
      codesLost,
      codesPending,
      totalCodes,
      codeWinRatePct,
      matchesWon: wonLegs,
      matchesTotal: totalLegs,
      settledLegs,
      wonLegs,
      lostLegs,
      pendingLegs,
      overallHitRatePct:
        settledLegs > 0 ? Number(((wonLegs / settledLegs) * 100).toFixed(1)) : 0,
      todayWins,
      todayRuns,
      todayWinRatePct:
        todayRuns > 0 ? Number(((todayWins / todayRuns) * 100).toFixed(1)) : 0,
      avgOdd: overallAvgOdd,
      netProfitUnits: overallNetProfitUnits,
      roiPct: overallRoiPct,
      evPct: overallEvPct,
    },
    runs: store.runs,
    rankings: {
      byAllTime,
      byToday,
      working100,
    },
    elite80: store.elite80,
    timeframeBreakdown: {
      daily: makeTfEntry("daily"),
      mid_week: makeTfEntry("mid_week"),
      all_7d: makeTfEntry("all_7d"),
    },
  };
}

/**
 * Returns a concise, high-signal summary of active/working Pattern Lab strategies,
 * elite 80%+ winners, and latest verified runs for /recall to attach to AI chat.
 */
export function getWorkingLabContextForAI(): LabRecallContext {
  const dashboard = getLabDashboardData();
  const workingStrategies = dashboard.rankings.working100.slice(0, 10);
  const topAllTime = dashboard.rankings.byAllTime.slice(0, 10);
  const topToday = dashboard.rankings.byToday.filter((s) => s.todayRuns > 0).slice(0, 10);
  const elite80 = dashboard.elite80.slice(0, 10);
  const latestRuns = dashboard.runs.slice(0, 5);

  const lines: string[] = [];
  lines.push(
    `Pattern Lab Status: ${dashboard.active ? "ACTIVE" : "INACTIVE"} | Runs: ${dashboard.summary.totalRuns} | Overall Hit Rate: ${dashboard.summary.overallHitRatePct}% (${dashboard.summary.wonLegs}/${dashboard.summary.settledLegs} settled, ${dashboard.summary.pendingLegs} pending) | Today: ${dashboard.summary.todayWins}/${dashboard.summary.todayRuns} (${dashboard.summary.todayWinRatePct}%)`,
  );

  if (workingStrategies.length > 0) {
    lines.push("Working 100% Strategies (auto-reused in /lab):");
    for (const s of workingStrategies) {
      lines.push(
        `- [${s.id}] ${s.name}: All-Time ${s.allTimeWins}/${s.allTimeRuns} (${s.allTimeWinRate}%), Today ${s.todayWins}/${s.todayRuns} (${s.todayWinRate}%), Confidence ${s.confidence}%, Reused ${s.reusedCount}x | ${s.rationale}`,
      );
    }
  } else if (topAllTime.length > 0) {
    lines.push("Top Tracked Strategies:");
    for (const s of topAllTime.slice(0, 5)) {
      lines.push(
        `- [${s.id}] ${s.name}: All-Time ${s.allTimeWins}/${s.allTimeRuns} (${s.allTimeWinRate}%), Confidence ${s.confidence}% | ${s.rationale}`,
      );
    }
  } else {
    lines.push("No strategies recorded yet. Run /lab to initialize 5 positional analyses.");
  }

  if (elite80.length > 0) {
    lines.push("Elite 80%+ Verified Bookings:");
    for (const e of elite80.slice(0, 5)) {
      lines.push(
        `- Code ${e.bookingCode} (${e.strategyName}): ${e.wonLegs}/${e.totalLegs} (${e.hitRatePct}%) at ${e.totalOdds} odds`,
      );
    }
  }

  if (latestRuns.length > 0) {
    lines.push("Latest Lab Runs:");
    for (const r of latestRuns.slice(0, 3)) {
      const codes = r.analyses
        .map((a) => a.booking.booking_code)
        .filter(Boolean)
        .join(", ");
      lines.push(
        `- ${r.id} (${r.mode}${r.spec ? `:${r.spec}` : ""}, ${r.dayLabel}): ${r.settlement.status} (${r.settlement.wonLegs}/${r.settlement.totalLegs} won, ${r.settlement.pendingLegs} pending)${codes ? ` | Codes: ${codes}` : ""}`,
      );
    }
  }

  return {
    active: dashboard.active,
    activeSince: dashboard.activeSince,
    lastUpdatedAt: dashboard.lastUpdatedAt,
    summaryText: lines.join("\n"),
    workingStrategies,
    topAllTime,
    topToday,
    elite80,
    latestRuns,
  };
}
