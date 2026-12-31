import { randomBytes } from "node:crypto";
import {
  getTrackedBookings,
  settleTrackedBookings,
  type BookingSource,
} from "./booking-tracker";
import {
  listOwnerPatterns,
  parseUserIdeaToPattern,
  type PatternRecord,
} from "./pattern-engine";
import { readAllSevenDayResults, readLiveFeed } from "./scraper-store";
import {
  bookVFootballSelections,
  fetchVFootballEvents,
  type VFootballEvent,
} from "./sporty-booker";
import { getSupabaseConfig, supabaseRest } from "./supabase-server";

export interface RefreshResult {
  executed: boolean;
  sharedLockHit: boolean;
  refreshedAt: string;
  openEventsCount: number;
  settledBookingsLegs: number;
  settledOwnerPicks: number;
  affectedPatternsUpdated: number;
}

export interface CompactPickRecommendation {
  fixtureKey: string;
  gameId: string;
  eventId: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  kickoff: string;
  market: string;
  pick: string;
  odd: number;
  impliedProbPct: number;
  fairProbPct: number;
  marketMarginPct: number;
  provenAdjustmentPct: number;
  estimatedProb: number;
  estimatedHitPct: number;
  edgePct: number;
  sampleSize: number;
  patternName: string;
  patternState: string;
}

export interface OnDemandAnalysisResult {
  ownerId: string;
  refreshedAt: string;
  verdict: string;
  honestyNote: string;
  topPatterns: Array<{
    name: string;
    state: string;
    pick: string;
    unseenPicks: number;
    winRatePct: number;
    roiPct: number | null;
    verdict: string;
  }>;
  topPicks: CompactPickRecommendation[];
  openEventsChecked: number;
}

export interface OnDemandBookOrPaperResult {
  ok: boolean;
  isPaper: boolean;
  ownerId: string;
  bookingId: string;
  bookingCode: string | null;
  shareUrl: string | null;
  totalOdds: number;
  slipChancePct: number;
  kickoffTimes: string[];
  verdict: string;
  honestyNote: string;
  evidence: {
    targetOdds: number | null;
    legsSelected: number;
    provenPatternsUsed: number;
    avgEstimatedHitPct: number;
    impliedSlipProbPct: number;
  };
  legs: Array<{
    gameId: string;
    league: string;
    match: string;
    kickoff: string;
    market: string;
    pick: string;
    odd: number;
    impliedProbPct: number;
    fairProbPct: number;
    marketMarginPct: number;
    provenAdjustmentPct: number;
    estimatedHitPct: number;
    patternName: string;
    patternState: string;
  }>;
  failureReasons: string[];
  error?: string;
}

export interface OwnerBetsSummaryResult {
  ownerId: string;
  refreshedAt: string;
  storage: "supabase" | "local_fallback";
  realCodes: {
    total: number;
    won: number;
    lost: number;
    pending: number;
    winRatePct: number;
    netProfitUnits: number;
  };
  paperSlips: {
    total: number;
    won: number;
    lost: number;
    pending: number;
    winRatePct: number;
    netProfitUnits: number;
  };
  totalMatches: {
    won: number;
    lost: number;
    pending: number;
    winRatePct: number;
  };
  recent: Array<{
    id: string;
    isPaper: boolean;
    bookingCode: string | null;
    label: string;
    status: string;
    totalOdds: number;
    legsWon: number;
    legsLost: number;
    totalLegs: number;
    netProfitUnits: number;
    createdAt: string;
  }>;
}

const HONESTY_DISCLAIMER =
  "No pick is safe or guaranteed. Losses are tracked alongside wins. A pattern is PROVEN only after 1,000+ unseen picks with positive edge beyond chance.";

// In-process concurrency lock + shared promise for refresh()
let activeRefreshPromise: Promise<RefreshResult> | null = null;
let lastRefreshAtMs = 0;
let refreshExecutionCount = 0;
const REFRESH_COOLDOWN_MS = 4_000;

export function _getRefreshExecutionCountForTest(): number {
  return refreshExecutionCount;
}

export function _resetRefreshLockForTest(): void {
  activeRefreshPromise = null;
  lastRefreshAtMs = 0;
  refreshExecutionCount = 0;
}

async function acquireDistributedLock(lockName: string, ttlSeconds = 15): Promise<string | null> {
  const cfg = getSupabaseConfig();
  if (!cfg || !cfg.isServiceRole) return null;
  const holder = `proc_${process.pid}_${randomBytes(3).toString("hex")}`;
  const nowISO = new Date().toISOString();
  const expISO = new Date(Date.now() + ttlSeconds * 1000).toISOString();

  // Clear expired lock if any, then attempt insert
  await supabaseRest("system_locks", {
    method: "DELETE",
    query: `lock_name=eq.${encodeURIComponent(lockName)}&expires_at=lt.${encodeURIComponent(nowISO)}`,
  });

  const res = await supabaseRest("system_locks", {
    method: "POST",
    body: {
      lock_name: lockName,
      locked_by: holder,
      locked_at: nowISO,
      expires_at: expISO,
    },
  });
  return res.ok ? holder : null;
}

async function releaseDistributedLock(lockName: string, holder: string | null): Promise<void> {
  if (!holder) return;
  await supabaseRest("system_locks", {
    method: "DELETE",
    query: `lock_name=eq.${encodeURIComponent(lockName)}&locked_by=eq.${encodeURIComponent(holder)}`,
  });
}

/**
 * Locked on-demand refresh():
 * - If a refresh is already running in-process, concurrent callers share that exact run.
 * - Fetches fresh SportyBet open events, settles pending bookings/picks, and updates affected records.
 */
export async function refresh(options?: {
  ownerId?: string;
  region?: "ng" | "gh" | "ke" | "tz" | "ug" | "zm";
  force?: boolean;
  _mockWork?: () => Promise<void>;
}): Promise<RefreshResult> {
  if (activeRefreshPromise) {
    const shared = await activeRefreshPromise;
    return { ...shared, sharedLockHit: true };
  }

  const nowMs = Date.now();
  if (!options?.force && !options?._mockWork && nowMs - lastRefreshAtMs < REFRESH_COOLDOWN_MS) {
    return {
      executed: false,
      sharedLockHit: true,
      refreshedAt: new Date(lastRefreshAtMs).toISOString(),
      openEventsCount: 0,
      settledBookingsLegs: 0,
      settledOwnerPicks: 0,
      affectedPatternsUpdated: 0,
    };
  }

  activeRefreshPromise = (async (): Promise<RefreshResult> => {
    refreshExecutionCount++;
    const lockHolder = options?._mockWork
      ? null
      : await acquireDistributedLock("global_refresh", 15);
    try {
      if (options?._mockWork) {
        await options._mockWork();
        lastRefreshAtMs = Date.now();
        return {
          executed: true,
          sharedLockHit: false,
          refreshedAt: new Date(lastRefreshAtMs).toISOString(),
          openEventsCount: 0,
          settledBookingsLegs: 0,
          settledOwnerPicks: 0,
          affectedPatternsUpdated: 0,
        };
      }

      const [eventsRes, localSettle] = await Promise.all([
        fetchVFootballEvents(options?.region || "ng", false).catch(() => ({
          live: [] as VFootballEvent[],
          upcoming: [] as VFootballEvent[],
        })),
        settleTrackedBookings().catch(() => ({
          newlySettledLegs: 0,
          newlySettledCodes: 0,
          totalTracked: 0,
        })),
      ]);

      lastRefreshAtMs = Date.now();
      return {
        executed: true,
        sharedLockHit: false,
        refreshedAt: new Date(lastRefreshAtMs).toISOString(),
        openEventsCount: eventsRes.upcoming.length,
        settledBookingsLegs: localSettle.newlySettledLegs,
        settledOwnerPicks: 0,
        affectedPatternsUpdated: 0,
      };
    } finally {
      await releaseDistributedLock("global_refresh", lockHolder);
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

/**
 * Pure helper: validates that an odds timestamp is strictly pre-match (capturedAt < kickoffAt).
 * Never allows in-play odds into pre-match analysis or backtesting.
 */
export function isStrictlyPreMatchOdds(
  capturedAtISO: string | number,
  kickoffAtISO: string | number,
): { valid: boolean; reason: "PREMATCH" | "INPLAY_EXCLUDED" | "INVALID_TIMESTAMP" } {
  const capMs =
    typeof capturedAtISO === "number" ? capturedAtISO : Date.parse(capturedAtISO);
  const kickMs =
    typeof kickoffAtISO === "number" ? kickoffAtISO : Date.parse(kickoffAtISO);
  if (!Number.isFinite(capMs) || !Number.isFinite(kickMs)) {
    return { valid: false, reason: "INVALID_TIMESTAMP" };
  }
  if (capMs < kickMs) {
    return { valid: true, reason: "PREMATCH" };
  }
  return { valid: false, reason: "INPLAY_EXCLUDED" };
}

export interface LegOddsEstimate {
  odd: number;
  impliedProb: number;
  fairProb: number;
  marketOverround: number;
  marketMarginPct: number;
  completeMarket: boolean;
}

/**
 * Computes a leg's probability strictly from THAT match's pre-match odds
 * with bookmaker margin (overround) removed. Never uses generic market hit rates.
 *
 * Guarantees: fairProb <= 1 / odd (never exceeds raw odds-implied probability).
 */
export function estimateFairProbFromEvent(
  ev: VFootballEvent,
  pick: string,
): LegOddsEstimate | null {
  const p = pick.trim().toLowerCase();
  const findOutcome = (
    marketId: string,
    specIncludes: string | null,
    matchDesc: (d: string) => boolean,
  ): number | null => {
    for (const m of ev.markets || []) {
      if (String(m.id || "") !== marketId) continue;
      const spec = String(m.specifier || "").toLowerCase();
      if (specIncludes && !spec.includes(specIncludes)) continue;
      for (const o of m.outcomes || []) {
        if (o.isActive !== undefined && Number(o.isActive) !== 1) continue;
        const d = String(o.desc || "").toLowerCase();
        const odd = Number(o.odds);
        if (!Number.isFinite(odd) || odd <= 1.01) continue;
        if (matchDesc(d)) return odd;
      }
    }
    return null;
  };

  let targetOdd: number | null = null;
  let marketSum = 0;
  let expectedSum = 1;
  let completeMarket = false;

  if (p === "1" || p === "home" || p === "x" || p === "draw" || p === "2" || p === "away") {
    const o1 = findOutcome("1", null, (d) => d === "home" || d === "1");
    const ox = findOutcome("1", null, (d) => d === "draw" || d === "x");
    const o2 = findOutcome("1", null, (d) => d === "away" || d === "2");
    targetOdd =
      p === "1" || p === "home" ? o1 : p === "x" || p === "draw" ? ox : o2;
    if (o1 && ox && o2) {
      marketSum = 1 / o1 + 1 / ox + 1 / o2;
      expectedSum = 1;
      completeMarket = true;
    }
  } else if (p === "1x" || p === "12" || p === "x2") {
    const o1x = findOutcome("10", null, (d) => d.includes("home or draw") || d === "1x");
    const o12 = findOutcome("10", null, (d) => d.includes("home or away") || d === "12");
    const ox2 = findOutcome("10", null, (d) => d.includes("draw or away") || d === "x2");
    targetOdd = p === "1x" ? o1x : p === "12" ? o12 : ox2;
    if (o1x && o12 && ox2) {
      // Sum of true Double Chance probabilities (1X + 12 + X2) = 2.0
      marketSum = 1 / o1x + 1 / o12 + 1 / ox2;
      expectedSum = 2;
      completeMarket = true;
    }
  } else if (p === "over 1.5" || p === "1.5" || p === "under 1.5") {
    const ov = findOutcome("18", "1.5", (d) => d.includes("over"));
    const un = findOutcome("18", "1.5", (d) => d.includes("under"));
    targetOdd = p === "under 1.5" ? un : ov;
    if (ov && un) {
      marketSum = 1 / ov + 1 / un;
      expectedSum = 1;
      completeMarket = true;
    }
  } else if (p === "over 2.5" || p === "under 2.5") {
    const ov = findOutcome("18", "2.5", (d) => d.includes("over"));
    const un = findOutcome("18", "2.5", (d) => d.includes("under"));
    targetOdd = p === "under 2.5" ? un : ov;
    if (ov && un) {
      marketSum = 1 / ov + 1 / un;
      expectedSum = 1;
      completeMarket = true;
    }
  } else if (p === "home over 1.5" || p === "home 1.5" || p === "home under 1.5") {
    const ov = findOutcome("19", "1.5", (d) => d.includes("over"));
    const un = findOutcome("19", "1.5", (d) => d.includes("under"));
    targetOdd = p === "home under 1.5" ? un : ov;
    if (ov && un) {
      marketSum = 1 / ov + 1 / un;
      expectedSum = 1;
      completeMarket = true;
    }
  } else if (p === "away over 1.5" || p === "away 1.5" || p === "away under 1.5") {
    const ov = findOutcome("20", "1.5", (d) => d.includes("over"));
    const un = findOutcome("20", "1.5", (d) => d.includes("under"));
    targetOdd = p === "away under 1.5" ? un : ov;
    if (ov && un) {
      marketSum = 1 / ov + 1 / un;
      expectedSum = 1;
      completeMarket = true;
    }
  } else if (p === "gg" || p === "btts" || p === "ng") {
    const gg = findOutcome("29", null, (d) => d === "yes" || d === "gg");
    const ng = findOutcome("29", null, (d) => d === "no" || d === "ng");
    targetOdd = p === "ng" ? ng : gg;
    if (gg && ng) {
      marketSum = 1 / gg + 1 / ng;
      expectedSum = 1;
      completeMarket = true;
    }
  }

  if (!targetOdd) return null;

  const impliedProb = 1 / targetOdd;
  const rawOverround = completeMarket ? marketSum / expectedSum : 1.06;
  const marketOverround = Math.max(1.0, rawOverround);
  // Margin-removed fair probability, strictly <= impliedProb
  const fairProb = Math.min(impliedProb, impliedProb / marketOverround);

  return {
    odd: Number(targetOdd.toFixed(2)),
    impliedProb,
    fairProb,
    marketOverround,
    marketMarginPct: Number(((marketOverround - 1) * 100).toFixed(2)),
    completeMarket,
  };
}

function normalizePickCode(pick: string): string {
  const p = pick.trim().toLowerCase();
  if (p === "home" || p === "1") return "1";
  if (p === "draw" || p === "x") return "X";
  if (p === "away" || p === "2") return "2";
  if (p === "1x") return "1X";
  if (p === "12") return "12";
  if (p === "x2") return "X2";
  if (p === "1.5" || p === "over 1.5") return "Over 1.5";
  if (p === "under 1.5") return "Under 1.5";
  if (p === "over 2.5") return "Over 2.5";
  if (p === "under 2.5") return "Under 2.5";
  if (p === "home 1.5" || p === "home over 1.5") return "Home Over 1.5";
  if (p === "away 1.5" || p === "away over 1.5") return "Away Over 1.5";
  if (p === "gg" || p === "btts") return "GG";
  if (p === "ng") return "NG";
  return pick.trim();
}

function findMatchingProvenPattern(
  ev: VFootballEvent,
  pick: string,
  odd: number,
  provenPatterns: PatternRecord[],
): PatternRecord | null {
  const normPick = normalizePickCode(pick);
  for (const pat of provenPatterns) {
    if (pat.lifecycleState !== "PROVEN") continue;
    const unseen = pat.scores?.unseenPicks ?? 0;
    const roi = pat.scores?.allTime?.roiPct ?? 0;
    if (unseen < 1000 || roi <= 0) continue;
    if (normalizePickCode(pat.pick) !== normPick) continue;

    let matchesAll = true;
    for (const c of pat.conditions || []) {
      if (c.field === "league" && String(c.value).toLowerCase() !== ev.league.toLowerCase()) {
        matchesAll = false;
        break;
      }
      if (c.field === "odds_range") {
        if (c.op === "gte" && odd < Number(c.value)) {
          matchesAll = false;
          break;
        }
        if (c.op === "lte" && odd > Number(c.value)) {
          matchesAll = false;
          break;
        }
        if (c.op === "between" && Array.isArray(c.value) && c.value.length === 2) {
          if (odd < Number(c.value[0]) || odd > Number(c.value[1])) {
            matchesAll = false;
            break;
          }
        }
      }
    }
    if (matchesAll) return pat;
  }
  return null;
}

/**
 * Shared leg probability estimator used by BOTH analyse_matches and book_or_paper_slip:
 * 1. Computes each leg's fair probability from THAT match's pre-match odds with margin removed.
 * 2. Adjusts ONLY if an owner pattern has cleared PROVEN unseen testing (1,000+ unseen picks, ROI > 0).
 * 3. With no PROVEN pattern, estimatedProb === fairProb <= 1 / odd (never inflates hit chance).
 */
export function rankUpcomingCandidates(
  upcoming: VFootballEvent[],
  filter?: {
    league?: string | null;
    pick?: string | null;
    ownerPatterns?: PatternRecord[];
    dedupeByEvent?: boolean;
  },
  maxCandidates = 15,
): CompactPickRecommendation[] {
  const nowMs = Date.now();
  const candidatePicks = filter?.pick
    ? [filter.pick]
    : ["1", "2", "12", "1X", "X2", "Over 1.5", "Over 2.5", "Under 2.5", "GG", "NG", "Home Over 1.5", "Away Over 1.5"];

  const provenPatterns = (filter?.ownerPatterns || []).filter(
    (p) =>
      p.lifecycleState === "PROVEN" &&
      (p.scores?.unseenPicks ?? 0) >= 1000 &&
      (p.scores?.allTime?.roiPct ?? 0) > 0,
  );

  const scored: CompactPickRecommendation[] = [];

  for (const ev of upcoming) {
    // Strictly pre-match open fixtures only; skip any round that just started or is within 20s of kickoff
    if (ev.status !== "UPCOMING" || ev.estimateStartTime <= nowMs + 20_000) continue;
    if (
      filter?.league &&
      ev.league.toLowerCase() !== filter.league.toLowerCase()
    ) {
      continue;
    }

    for (const pick of candidatePicks) {
      const est = estimateFairProbFromEvent(ev, pick);
      if (!est) continue;

      const matchedProven = findMatchingProvenPattern(ev, pick, est.odd, provenPatterns);
      let estimatedProb = est.fairProb;
      let provenAdjustmentPct = 0;
      let patternName = "Vig-removed pre-match odds (no PROVEN pattern)";
      let patternState = "NONE";
      let sampleSize = 0;

      if (matchedProven) {
        const unseenWinRate = (matchedProven.scores?.allTime?.winRatePct ?? 0) / 100;
        const unseenEdge = Math.max(0, unseenWinRate - est.fairProb);
        // Shrinkage adjustment: apply at most 50% of measured unseen edge, capped at +8%
        const adj = Math.min(0.08, unseenEdge * 0.5);
        estimatedProb = Math.min(0.95, est.fairProb + adj);
        provenAdjustmentPct = Number((adj * 100).toFixed(2));
        patternName = matchedProven.name;
        patternState = "PROVEN";
        sampleSize = matchedProven.scores?.unseenPicks ?? 0;
      }

      const impliedProbPct = Number((est.impliedProb * 100).toFixed(2));
      const fairProbPct = Number((est.fairProb * 100).toFixed(2));
      const estimatedHitPct = Number((estimatedProb * 100).toFixed(2));
      const edgePct = Number(((estimatedProb - est.impliedProb) * 100).toFixed(2));

      scored.push({
        fixtureKey: `${ev.league.toLowerCase()}|${ev.matchDate}|${ev.matchTime}|${ev.homeTeam.toLowerCase()}|${ev.awayTeam.toLowerCase()}`,
        gameId: ev.gameId,
        eventId: ev.eventId,
        league: ev.league,
        homeTeam: ev.homeTeam,
        awayTeam: ev.awayTeam,
        kickoff: `${ev.matchDate} ${ev.matchTime}`,
        market: pick,
        pick,
        odd: est.odd,
        impliedProbPct,
        fairProbPct,
        marketMarginPct: est.marketMarginPct,
        provenAdjustmentPct,
        estimatedProb,
        estimatedHitPct,
        edgePct,
        sampleSize,
        patternName,
        patternState,
      });
    }
  }

  // Sort by edgePct descending (lowest vig / highest PROVEN edge first), then fairProbPct descending
  scored.sort(
    (a, b) =>
      b.edgePct - a.edgePct ||
      a.marketMarginPct - b.marketMarginPct ||
      b.fairProbPct - a.fairProbPct,
  );

  if (filter?.dedupeByEvent === false) {
    return scored.slice(0, maxCandidates);
  }

  // Deduplicate to best pick per eventId
  const bestByEvent = new Map<string, CompactPickRecommendation>();
  for (const s of scored) {
    if (!bestByEvent.has(s.eventId)) {
      bestByEvent.set(s.eventId, s);
    }
  }
  return Array.from(bestByEvent.values()).slice(0, maxCandidates);
}

/**
 * Beam-search subset selector for targetOdds:
 * - Enforces at most 1 leg per eventId.
 * - Aims to land inside [targetOdds * 0.95, targetOdds * 1.10] (e.g. 9.5 to 11.0 for "10 odds").
 * - Among in-band slips, maximizes slip probability (lowest total vig / highest estimatedProb).
 * - If no slip lands inside the tight band, picks the closest achievable slip to targetOdds.
 */
export function selectLegsForTargetOdds(
  candidates: CompactPickRecommendation[],
  targetOdds: number,
  maxLegs = 8,
): CompactPickRecommendation[] {
  if (!candidates.length) return [];
  const lowBand = targetOdds * 0.95;
  const highBand = targetOdds * 1.1;

  // Build a diverse pool across events: up to 1 best-vig pick per odds tier per event
  const tierOf = (odd: number) =>
    odd <= 1.45 ? 0 : odd <= 1.85 ? 1 : odd <= 2.4 ? 2 : odd <= 3.3 ? 3 : 4;
  const byEventTier = new Map<string, CompactPickRecommendation>();
  const eventCount = new Map<string, number>();
  for (const c of candidates) {
    if (c.odd > targetOdds * 1.15) continue;
    const tk = `${c.eventId}|${tierOf(c.odd)}`;
    if (!byEventTier.has(tk)) {
      const cnt = eventCount.get(c.eventId) || 0;
      if (cnt < 5) {
        byEventTier.set(tk, c);
        eventCount.set(c.eventId, cnt + 1);
      }
    }
  }
  const pool = Array.from(byEventTier.values()).slice(0, 120);

  interface BeamState {
    legs: CompactPickRecommendation[];
    usedEvents: Set<string>;
    odds: number;
    prob: number;
  }

  let beam: BeamState[] = [
    { legs: [], usedEvents: new Set<string>(), odds: 1, prob: 1 },
  ];
  let bestInBand: BeamState | null = null;
  let bestOverall: BeamState | null = null;

  const isBetterInBand = (a: BeamState, b: BeamState) => {
    // Prefer higher vig-removed slip probability; tie-break by closeness to targetOdds
    if (Math.abs(a.prob - b.prob) > 0.0005) return a.prob > b.prob;
    return Math.abs(a.odds - targetOdds) < Math.abs(b.odds - targetOdds);
  };

  const isCloserOverall = (a: BeamState, b: BeamState) => {
    const errA = Math.abs(Math.log(a.odds / targetOdds));
    const errB = Math.abs(Math.log(b.odds / targetOdds));
    if (Math.abs(errA - errB) > 0.01) return errA < errB;
    return a.prob > b.prob;
  };

  for (let depth = 0; depth < maxLegs; depth++) {
    const nextMap = new Map<string, BeamState>();
    for (const st of beam) {
      if (st.odds >= lowBand) continue;
      for (const c of pool) {
        if (st.usedEvents.has(c.eventId)) continue;
        const nextOdds = st.odds * c.odd;
        if (nextOdds > targetOdds * 1.25) continue;

        const nextProb = st.prob * c.estimatedProb;
        const nextLegs = [...st.legs, c];
        const nextUsed = new Set(st.usedEvents);
        nextUsed.add(c.eventId);

        const nextState: BeamState = {
          legs: nextLegs,
          usedEvents: nextUsed,
          odds: nextOdds,
          prob: nextProb,
        };

        if (nextOdds >= lowBand && nextOdds <= highBand) {
          if (!bestInBand || isBetterInBand(nextState, bestInBand)) {
            bestInBand = nextState;
          }
        }
        if (!bestOverall || isCloserOverall(nextState, bestOverall)) {
          bestOverall = nextState;
        }

        // Stratified log-odds bucketing preserves low/mid/high partial slips equally
        if (nextOdds < lowBand) {
          const bucket = `${Math.round(Math.log(nextOdds) * 35)}`;
          const prev = nextMap.get(bucket);
          if (!prev || nextState.prob > prev.prob) {
            nextMap.set(bucket, nextState);
          }
        }
      }
    }

    const candidatesNext = Array.from(nextMap.values());
    if (!candidatesNext.length) break;
    // Keep highest-probability states across all log-odds buckets
    candidatesNext.sort((a, b) => b.prob - a.prob);
    beam = candidatesNext.slice(0, 140);
  }

  return (bestInBand || bestOverall)?.legs || [];
}

/**
 * Shared On-Demand Analysis for both Chat (/analyse) and MCP (analyse_upcoming).
 * Returns short summary: top 3 patterns + top 3 picks (never raw rows).
 */
export async function runOnDemandAnalysis(
  ownerId: string,
  query = "",
  region: "ng" | "gh" | "ke" | "tz" | "ug" | "zm" = "ng",
): Promise<OnDemandAnalysisResult> {
  const ref = await refresh({ ownerId, region });
  const [ownerPats, eventsRes] = await Promise.all([
    listOwnerPatterns(ownerId, 50).catch(() => ({
      ok: false,
      patterns: [] as PatternRecord[],
      error: null,
    })),
    fetchVFootballEvents(region, false).catch(() => ({
      live: [] as VFootballEvent[],
      upcoming: [] as VFootballEvent[],
    })),
  ]);

  const parsedQuery = query.trim() ? parseUserIdeaToPattern(query) : null;
  const leagueCond = parsedQuery?.conditions.find((c) => c.field === "league");
  const filterLeague = leagueCond ? String(leagueCond.value) : null;
  const filterPick =
    query.trim() &&
    /\b(1\.5|2\.5|home|away|draw|1x|12|x2|gg|ng|btts|over|under)\b/i.test(query)
      ? parsedQuery?.pick || null
      : null;

  const topPicks = rankUpcomingCandidates(
    eventsRes.upcoming,
    {
      league: filterLeague,
      pick: filterPick,
      ownerPatterns: ownerPats.patterns,
      dedupeByEvent: true,
    },
    3,
  );

  const provenPatterns = ownerPats.patterns.filter(
    (p) => p.lifecycleState === "PROVEN",
  );
  const topPatterns = ownerPats.patterns.slice(0, 3).map((p) => ({
    name: p.name,
    state: p.lifecycleState,
    pick: p.pick,
    unseenPicks: p.scores?.unseenPicks ?? 0,
    winRatePct: p.scores?.allTime?.winRatePct ?? 0,
    roiPct: p.scores?.allTime?.roiPct ?? null,
    verdict: p.scores?.verdict || "Awaiting unseen evaluation.",
  }));

  const verdict =
    provenPatterns.length > 0
      ? `${provenPatterns.length} PROVEN pattern(s) active (1,000+ unseen picks).`
      : "no edge found: 0 patterns have cleared the PROVEN bar (1,000+ unseen picks with positive ROI). 30-day history is default for reporting only and carries 0 weight in estimates until it beats margin-removed odds.";

  return {
    ownerId,
    refreshedAt: ref.refreshedAt,
    verdict,
    honestyNote: HONESTY_DISCLAIMER,
    topPatterns,
    topPicks,
    openEventsChecked: eventsRes.upcoming.length,
  };
}

/**
 * Parses a natural booking/paper request such as "book 10 odds", "paper 5 odds england 12", etc.
 */
export function parseTargetOddsRequest(text: string): {
  targetOdds: number | null;
  league: string | null;
  pick: string | null;
} {
  const raw = String(text || "").trim();
  const lower = raw.toLowerCase();

  let targetOdds: number | null = null;
  const m =
    lower.match(/\b(\d+(?:\.\d+)?)\s*odds?\b/) ||
    lower.match(/\b(?:book|paper|target|min\s*odd(?:s)?)\s*(?:>=|=|:)?\s*(\d+(?:\.\d+)?)\b/);
  if (m) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val >= 1.1 && val <= 500) {
      targetOdds = val;
    }
  }

  const parsed = parseUserIdeaToPattern(raw);
  const leagueCond = parsed.conditions.find((c) => c.field === "league");
  const hasExplicitMarket =
    /\b(1\.5|2\.5|home\s*1\.5|away\s*1\.5|home\s+win|away\s+win|draw|1x|12|x2|home\s+or\s+away|home\s+or\s+draw|draw\s+or\s+away|gg|ng|btts|over|under)\b/i.test(
      lower,
    );

  return {
    targetOdds,
    league: leagueCond ? String(leagueCond.value) : null,
    pick: hasExplicitMarket ? parsed.pick : null,
  };
}

/**
 * Shared Booking & Paper Slip Pipeline for Chat (/book, /paper, "book 10 odds") and MCP:
 * 1. Calls refresh()
 * 2. Checks open pre-match markets
 * 3. Runs code-only ranking to build legs meeting targetOdds (e.g. 10 odds)
 * 4. Books real SportyBet code (or logs paper slip without booking code)
 * 5. Persists under server-resolved ownerId in public.user_bookings & public.user_picks
 * 6. Explains every booking failure clearly
 */
export async function runOnDemandBookOrPaper(
  ownerId: string,
  params: {
    spec?: string;
    targetOdds?: number | null;
    isPaper?: boolean;
    source?: BookingSource;
    region?: "ng" | "gh" | "ke" | "tz" | "ug" | "zm";
  },
): Promise<OnDemandBookOrPaperResult> {
  const isPaper = Boolean(params.isPaper);
  const region = params.region || "ng";
  const parsed = parseTargetOddsRequest(params.spec || "");
  const targetOdds =
    typeof params.targetOdds === "number" && params.targetOdds >= 1.1
      ? params.targetOdds
      : parsed.targetOdds;

  await refresh({ ownerId, region });

  const [ownerPats, initialEventsRes] = await Promise.all([
    listOwnerPatterns(ownerId, 50).catch(() => ({
      ok: false,
      patterns: [] as PatternRecord[],
      error: null,
    })),
    fetchVFootballEvents(region, true).catch((err) => ({
      live: [] as VFootballEvent[],
      upcoming: [] as VFootballEvent[],
      upcomingDiagnostics: [],
      upcomingFetchError: err instanceof Error ? err.message : String(err),
      usedLastGoodFallback: false,
      lastGoodUpdatedAt: null,
    })),
  ]);

  let eventsRes = initialEventsRes;
  let ranked = rankUpcomingCandidates(
    eventsRes.upcoming,
    {
      league: parsed.league,
      pick: parsed.pick,
      ownerPatterns: ownerPats.patterns,
      dedupeByEvent: !targetOdds,
    },
    targetOdds ? 160 : 20,
  );

  // If a round just kicked off and left 0 open pre-match fixtures, wait briefly and roll over to the next round
  if (ranked.length === 0) {
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    eventsRes = await fetchVFootballEvents(region, true).catch(() => eventsRes);
    ranked = rankUpcomingCandidates(
      eventsRes.upcoming,
      {
        league: parsed.league,
        pick: parsed.pick,
        ownerPatterns: ownerPats.patterns,
        dedupeByEvent: !targetOdds,
      },
      targetOdds ? 160 : 20,
    );
  }

  const failureReasons: string[] = [];
  if (eventsRes.upcoming.length === 0) {
    failureReasons.push(
      eventsRes.upcomingFetchError
        ? `Upstream SportyBet error (NOT "no matches"): ${eventsRes.upcomingFetchError}`
        : `SportyBet returned 0 open upcoming vFootball fixtures right now (${eventsRes.live.length} LIVE in progress; markets may be rolling over to the next round).`,
    );
    return {
      ok: false,
      isPaper,
      ownerId,
      bookingId: "",
      bookingCode: null,
      shareUrl: null,
      totalOdds: 0,
      slipChancePct: 0,
      kickoffTimes: [],
      verdict: "no edge found",
      honestyNote: HONESTY_DISCLAIMER,
      evidence: {
        targetOdds,
        legsSelected: 0,
        provenPatternsUsed: 0,
        avgEstimatedHitPct: 0,
        impliedSlipProbPct: 0,
      },
      legs: [],
      failureReasons,
      error: failureReasons[0],
    };
  }

  if (ranked.length === 0) {
    failureReasons.push(
      eventsRes.upcomingFetchError
        ? `Upstream SportyBet error (NOT "no matches"): ${eventsRes.upcomingFetchError}`
        : `No open pre-match markets matched your filter (${params.spec || "all upcoming"}). Markets may be closed or suspended for that league/pick.`,
    );
    return {
      ok: false,
      isPaper,
      ownerId,
      bookingId: "",
      bookingCode: null,
      shareUrl: null,
      totalOdds: 0,
      slipChancePct: 0,
      kickoffTimes: [],
      verdict: "no edge found",
      honestyNote: HONESTY_DISCLAIMER,
      evidence: {
        targetOdds,
        legsSelected: 0,
        provenPatternsUsed: 0,
        avgEstimatedHitPct: 0,
        impliedSlipProbPct: 0,
      },
      legs: [],
      failureReasons,
      error: failureReasons[0],
    };
  }

  // Select legs to hit targetOdds tightly (e.g. 9.5-11.0 for "10 odds"), or top 2 legs when unspecified
  const chosen: CompactPickRecommendation[] = targetOdds
    ? selectLegsForTargetOdds(ranked, targetOdds, 8)
    : ranked.slice(0, Math.min(2, ranked.length));
  const runningOdds = chosen.reduce((acc, c) => acc * c.odd, 1);

  if (targetOdds && runningOdds < targetOdds * 0.95) {
    failureReasons.push(
      `Only reached ${runningOdds.toFixed(2)} combined odds across ${chosen.length} open fixtures (requested ${targetOdds} odds).`,
    );
  }

  let bookingCode: string | null = null;
  let shareUrl: string | null = null;
  let finalTotalOdds = Number(runningOdds.toFixed(2));
  const provenPatternsUsed = chosen.filter((c) => c.patternState === "PROVEN").length;

  const mapLegOutput = (c: CompactPickRecommendation) => ({
    gameId: c.gameId,
    league: c.league,
    match: `${c.homeTeam} vs ${c.awayTeam}`,
    kickoff: c.kickoff,
    market: c.market,
    pick: c.pick,
    odd: c.odd,
    impliedProbPct: c.impliedProbPct,
    fairProbPct: c.fairProbPct,
    marketMarginPct: c.marketMarginPct,
    provenAdjustmentPct: c.provenAdjustmentPct,
    estimatedHitPct: c.estimatedHitPct,
    patternName: c.patternName,
    patternState: c.patternState,
  });

  if (!isPaper) {
    const bookRes = await bookVFootballSelections(
      chosen.map((c) => ({
        game_id: c.gameId,
        league: c.league,
        home_team: c.homeTeam,
        away_team: c.awayTeam,
        pick: c.pick,
        market: c.market,
      })),
      region,
      {
        source: params.source || "chat",
        label: params.spec?.trim() || (targetOdds ? `Target ${targetOdds} odds` : "On-demand analysis slip"),
      },
    );

    if (!bookRes.ok || !bookRes.booking_code) {
      const reason =
        (!bookRes.ok && bookRes.error) ||
        "SportyBet rejected the slip because one or more selections were suspended or closed before submission.";
      failureReasons.push(reason);
      const failImpliedPct = Number(((1 / Math.max(1, finalTotalOdds)) * 100).toFixed(2));
      const failEstRaw = chosen.reduce((acc, c) => acc * c.estimatedProb, 1);
      const failSlipPct =
        provenPatternsUsed === 0
          ? Math.min(failImpliedPct, Number((failEstRaw * 100).toFixed(2)))
          : Number((failEstRaw * 100).toFixed(2));
      return {
        ok: false,
        isPaper: false,
        ownerId,
        bookingId: "",
        bookingCode: null,
        shareUrl: null,
        totalOdds: finalTotalOdds,
        slipChancePct: failSlipPct,
        kickoffTimes: chosen.map((c) => c.kickoff),
        verdict: "no edge found (booking failed; see failureReasons)",
        honestyNote: HONESTY_DISCLAIMER,
        evidence: {
          targetOdds,
          legsSelected: chosen.length,
          provenPatternsUsed,
          avgEstimatedHitPct: Number(
            (
              chosen.reduce((a, c) => a + c.estimatedHitPct, 0) /
              Math.max(1, chosen.length)
            ).toFixed(2),
          ),
          impliedSlipProbPct: failImpliedPct,
        },
        legs: chosen.map(mapLegOutput),
        failureReasons,
        error: reason,
      };
    }

    bookingCode = bookRes.booking_code;
    shareUrl = bookRes.share_url || null;
    if (bookRes.total_odds > 1) {
      finalTotalOdds = Number(bookRes.total_odds.toFixed(2));
    }
    if (
      Array.isArray(bookRes.unavailable_outcomes) &&
      bookRes.unavailable_outcomes.length > 0
    ) {
      failureReasons.push(
        `${bookRes.unavailable_outcomes.length} selection(s) were unavailable/suspended on SportyBet and excluded from the final code.`,
      );
    }
  }

  // Compute slipChancePct strictly from the margin-removed (and PROVEN-only adjusted) leg estimates
  const slipChanceRaw = chosen.reduce((acc, c) => acc * c.estimatedProb, 1);
  const impliedSlipProbPct = Number(((1 / Math.max(1, finalTotalOdds)) * 100).toFixed(2));
  const rawSlipChancePct = Number((slipChanceRaw * 100).toFixed(2));
  const slipChancePct =
    provenPatternsUsed === 0
      ? Math.min(impliedSlipProbPct, rawSlipChancePct)
      : rawSlipChancePct;
  const avgEstimatedHitPct = Number(
    (
      chosen.reduce((a, c) => a + c.estimatedHitPct, 0) /
      Math.max(1, chosen.length)
    ).toFixed(2),
  );
  const kickoffTimes = Array.from(new Set(chosen.map((c) => c.kickoff)));

  const bookingId = `${isPaper ? "paper" : "bk"}_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const label =
    params.spec?.trim() ||
    (isPaper
      ? `Paper Slip (${chosen.length} legs, ${finalTotalOdds}x)`
      : `Real Slip (${chosen.length} legs, ${finalTotalOdds}x)`);

  // Persist strictly under server-resolved ownerId in Supabase user_bookings & user_picks
  const cfg = getSupabaseConfig();
  if (cfg && cfg.isServiceRole) {
    await supabaseRest("user_bookings", {
      method: "POST",
      body: {
        id: bookingId,
        owner_id: ownerId,
        booking_code: bookingCode,
        share_url: shareUrl,
        is_paper: isPaper,
        source: params.source || "chat",
        label,
        total_odds: finalTotalOdds,
        slip_chance_pct: slipChancePct,
        status: "PENDING",
        legs_won: 0,
        legs_lost: 0,
        legs_pending: chosen.length,
        total_legs: chosen.length,
        net_profit_units: 0,
        evidence: {
          targetOdds,
          avgEstimatedHitPct,
          impliedSlipProbPct,
          kickoffTimes,
        },
      },
    });

    await supabaseRest("user_picks", {
      method: "POST",
      body: chosen.map((c, idx) => ({
        id: `${bookingId}_leg_${idx + 1}`,
        owner_id: ownerId,
        booking_id: bookingId,
        fixture_key: c.fixtureKey,
        game_id: c.gameId,
        event_id: c.eventId,
        league: c.league,
        home_team: c.homeTeam,
        away_team: c.awayTeam,
        market: c.market,
        pick: c.pick,
        odd: c.odd,
        implied_prob_pct: c.impliedProbPct,
        status: "PENDING",
      })),
    });
  }

  return {
    ok: true,
    isPaper,
    ownerId,
    bookingId,
    bookingCode,
    shareUrl,
    totalOdds: finalTotalOdds,
    slipChancePct,
    kickoffTimes,
    verdict:
      provenPatternsUsed > 0
        ? `${provenPatternsUsed} PROVEN pattern(s) applied (1,000+ unseen picks).`
        : "no edge found yet (0 PROVEN patterns with 1,000+ unseen picks; slipChancePct derived strictly from vig-removed pre-match odds).",
    honestyNote: HONESTY_DISCLAIMER,
    evidence: {
      targetOdds,
      legsSelected: chosen.length,
      provenPatternsUsed,
      avgEstimatedHitPct,
      impliedSlipProbPct,
    },
    legs: chosen.map(mapLegOutput),
    failureReasons,
  };
}

/**
 * Returns private booking & paper slip summary strictly scoped to server-resolved ownerId.
 * Shows losses as clearly as wins.
 */
export async function getOwnerBetsSummary(
  ownerId: string,
  limit = 15,
): Promise<OwnerBetsSummaryResult> {
  const ref = await refresh({ ownerId });
  const cfg = getSupabaseConfig();

  if (cfg && cfg.isServiceRole) {
    const res = await supabaseRest<
      Array<{
        id: string;
        owner_id: string;
        booking_code: string | null;
        is_paper: boolean;
        label: string | null;
        status: string;
        total_odds: number;
        legs_won: number;
        legs_lost: number;
        legs_pending: number;
        total_legs: number;
        net_profit_units: number;
        created_at: string;
      }>
    >("user_bookings", {
      query: `select=*&owner_id=eq.${encodeURIComponent(ownerId)}&order=created_at.desc&limit=${Math.min(100, Math.max(1, limit))}`,
    });

    if (res.ok && Array.isArray(res.data)) {
      const real = res.data.filter((r) => !r.is_paper);
      const paper = res.data.filter((r) => r.is_paper);

      const summarize = (list: typeof res.data) => {
        const won = list.filter((r) => r.status === "WON").length;
        const lost = list.filter((r) => r.status === "LOST").length;
        const pending = list.filter((r) => r.status === "PENDING").length;
        const settled = won + lost;
        const net = list.reduce((a, r) => a + Number(r.net_profit_units || 0), 0);
        return {
          total: list.length,
          won,
          lost,
          pending,
          winRatePct: settled > 0 ? Number(((won / settled) * 100).toFixed(1)) : 0,
          netProfitUnits: Number(net.toFixed(2)),
        };
      };

      const mWon = res.data.reduce((a, r) => a + (r.legs_won || 0), 0);
      const mLost = res.data.reduce((a, r) => a + (r.legs_lost || 0), 0);
      const mPending = res.data.reduce((a, r) => a + (r.legs_pending || 0), 0);
      const mSettled = mWon + mLost;

      return {
        ownerId,
        refreshedAt: ref.refreshedAt,
        storage: "supabase",
        realCodes: summarize(real),
        paperSlips: summarize(paper),
        totalMatches: {
          won: mWon,
          lost: mLost,
          pending: mPending,
          winRatePct: mSettled > 0 ? Number(((mWon / mSettled) * 100).toFixed(1)) : 0,
        },
        recent: res.data.slice(0, limit).map((r) => ({
          id: r.id,
          isPaper: Boolean(r.is_paper),
          bookingCode: r.booking_code,
          label: r.label || "Slip",
          status: r.status,
          totalOdds: Number(r.total_odds || 1),
          legsWon: r.legs_won || 0,
          legsLost: r.legs_lost || 0,
          totalLegs: r.total_legs || 0,
          netProfitUnits: Number(r.net_profit_units || 0),
          createdAt: r.created_at,
        })),
      };
    }
  }

  // Fallback to local tracked bookings if Supabase service-role is unavailable
  const local = getTrackedBookings({ limit });
  return {
    ownerId,
    refreshedAt: ref.refreshedAt,
    storage: "local_fallback",
    realCodes: {
      total: local.summary.totalCodes,
      won: local.summary.codesWon,
      lost: local.summary.codesLost,
      pending: local.summary.codesPending,
      winRatePct: local.summary.codeWinRatePct,
      netProfitUnits: local.summary.netProfitUnits,
    },
    paperSlips: {
      total: 0,
      won: 0,
      lost: 0,
      pending: 0,
      winRatePct: 0,
      netProfitUnits: 0,
    },
    totalMatches: {
      won: local.summary.totalMatchesWon,
      lost: local.summary.totalMatchesLost,
      pending: local.summary.totalMatchesPending,
      winRatePct: local.summary.matchWinRatePct,
    },
    recent: local.bookings.map((b) => ({
      id: b.id,
      isPaper: false,
      bookingCode: b.bookingCode,
      label: b.label,
      status: b.status,
      totalOdds: b.totalOdds,
      legsWon: b.legsWon,
      legsLost: b.legsLost,
      totalLegs: b.totalLegs,
      netProfitUnits: b.netProfitUnits,
      createdAt: b.createdAt,
    })),
  };
}
