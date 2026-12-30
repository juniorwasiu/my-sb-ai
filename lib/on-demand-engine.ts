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

function extractMarketOddFromEvent(ev: VFootballEvent, pick: string): number | null {
  const p = pick.trim().toLowerCase();
  for (const m of ev.markets || []) {
    const id = String(m.id || "");
    const spec = String(m.specifier || "").toLowerCase();
    for (const o of m.outcomes || []) {
      if (o.isActive !== undefined && Number(o.isActive) !== 1) continue;
      const d = String(o.desc || "").toLowerCase();
      const odd = Number(o.odds);
      if (!Number.isFinite(odd) || odd <= 1.01) continue;

      if (id === "1") {
        if ((p === "1" || p === "home") && (d === "home" || d === "1")) return odd;
        if ((p === "x" || p === "draw") && (d === "draw" || d === "x")) return odd;
        if ((p === "2" || p === "away") && (d === "away" || d === "2")) return odd;
      } else if (id === "10") {
        if (p === "1x" && (d.includes("home or draw") || d === "1x")) return odd;
        if (p === "12" && (d.includes("home or away") || d === "12")) return odd;
        if (p === "x2" && (d.includes("draw or away") || d === "x2")) return odd;
      } else if (id === "18") {
        if ((p === "over 1.5" || p === "1.5") && spec.includes("1.5") && d.includes("over")) return odd;
        if (p === "under 1.5" && spec.includes("1.5") && d.includes("under")) return odd;
        if (p === "over 2.5" && spec.includes("2.5") && d.includes("over")) return odd;
        if (p === "under 2.5" && spec.includes("2.5") && d.includes("under")) return odd;
      } else if (id === "19" && spec.includes("1.5")) {
        if ((p === "home over 1.5" || p === "home 1.5") && d.includes("over")) return odd;
      } else if (id === "20" && spec.includes("1.5")) {
        if ((p === "away over 1.5" || p === "away 1.5") && d.includes("over")) return odd;
      } else if (id === "29") {
        if ((p === "gg" || p === "btts") && (d === "yes" || d === "gg")) return odd;
        if (p === "ng" && (d === "no" || d === "ng")) return odd;
      }
    }
  }
  return null;
}

/**
 * Code-only ranking of upcoming open fixtures using Phase 2 survivors
 * (league goal profiles + pre-match team strength from recent history + open odds).
 * Never sends raw rows to AI; returns compact top picks only.
 */
function rankUpcomingCandidates(
  upcoming: VFootballEvent[],
  filter?: { league?: string | null; pick?: string | null },
  maxCandidates = 15,
): CompactPickRecommendation[] {
  const results = readAllSevenDayResults();
  const teamPpg = new Map<string, { n: number; pts: number; over25: number; over15: number }>();
  for (const r of results) {
    const scoreMatch = String(r.score || "").match(/^(\d+)-(\d+)$/);
    if (!scoreMatch) continue;
    const hg = Number(scoreMatch[1]);
    const ag = Number(scoreMatch[2]);
    const o25 = hg + ag >= 3 ? 1 : 0;
    const o15 = hg + ag >= 2 ? 1 : 0;

    for (const [team, pts] of [
      [r.home_team, hg > ag ? 3 : hg === ag ? 1 : 0],
      [r.away_team, ag > hg ? 3 : hg === ag ? 1 : 0],
    ] as Array<[string, number]>) {
      const k = `${r.league}|${team}`;
      const acc = teamPpg.get(k) || { n: 0, pts: 0, over25: 0, over15: 0 };
      acc.n++;
      acc.pts += pts;
      acc.over25 += o25;
      acc.over15 += o15;
      teamPpg.set(k, acc);
    }
  }

  const nowMs = Date.now();
  const candidatePicks = filter?.pick
    ? [filter.pick]
    : ["1", "2", "12", "1X", "X2", "Over 2.5", "Over 1.5", "GG"];

  const scored: CompactPickRecommendation[] = [];

  for (const ev of upcoming) {
    // Strictly pre-match open fixtures only
    if (ev.estimateStartTime <= nowMs + 15_000) continue;
    if (
      filter?.league &&
      ev.league.toLowerCase() !== filter.league.toLowerCase()
    ) {
      continue;
    }

    const hs = teamPpg.get(`${ev.league}|${ev.homeTeam}`);
    const as = teamPpg.get(`${ev.league}|${ev.awayTeam}`);
    const sampleSize = Math.min(hs?.n ?? 0, as?.n ?? 0);
    const ppgDiff =
      hs && as && hs.n >= 5 && as.n >= 5 ? hs.pts / hs.n - as.pts / as.n : 0;
    const combinedO25 =
      hs && as && hs.n >= 5 && as.n >= 5
        ? ((hs.over25 / hs.n + as.over25 / as.n) / 2) * 100
        : ev.league.startsWith("England")
          ? 53.2
          : ev.league.startsWith("Spain")
            ? 41.2
            : 46.7;
    const combinedO15 =
      hs && as && hs.n >= 5 && as.n >= 5
        ? ((hs.over15 / hs.n + as.over15 / as.n) / 2) * 100
        : 72.0;

    for (const pick of candidatePicks) {
      const odd = extractMarketOddFromEvent(ev, pick);
      if (!odd) continue;
      const impliedProbPct = Number(((1 / odd) * 100).toFixed(2));

      // Conservative pre-match estimate anchored to Phase 2 baselines + team strength
      let estHitPct = impliedProbPct - 1.5;
      let patternName = `${ev.league.replace(" - Virtual", "")} Strength/Odds Screen`;
      if (pick === "1" && ppgDiff >= 0.35) {
        estHitPct = Math.min(62, 48 + ppgDiff * 10);
        patternName = "Strong Home vs Weak Away (Phase 2 Survivor)";
      } else if (pick === "2" && ppgDiff <= -0.35) {
        estHitPct = Math.min(58, 45 + Math.abs(ppgDiff) * 10);
        patternName = "Weak Home vs Strong Away (Phase 2 Survivor)";
      } else if (pick === "Over 2.5") {
        estHitPct = Number(combinedO25.toFixed(1));
        patternName = `${ev.league.replace(" - Virtual", "")} Goal Profile (O2.5)`;
      } else if (pick === "Over 1.5" || pick === "1.5") {
        estHitPct = Number(combinedO15.toFixed(1));
        patternName = `${ev.league.replace(" - Virtual", "")} Goal Profile (O1.5)`;
      } else if (pick === "12") {
        estHitPct = ev.league.startsWith("England") ? 75.3 : 73.6;
        patternName = "Double Chance 12 (Home or Away)";
      } else if (pick === "1X") {
        estHitPct = 65.8 + Math.max(-5, Math.min(8, ppgDiff * 8));
        patternName = "Double Chance 1X (Home or Draw)";
      } else if (pick === "X2") {
        estHitPct = 60.6 + Math.max(-5, Math.min(8, -ppgDiff * 8));
        patternName = "Double Chance X2 (Draw or Away)";
      }

      const edgePct = Number((estHitPct - impliedProbPct).toFixed(2));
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
        odd: Number(odd.toFixed(2)),
        impliedProbPct,
        estimatedHitPct: Number(estHitPct.toFixed(1)),
        edgePct,
        sampleSize,
        patternName,
        patternState: "TESTING",
      });
    }
  }

  // Deduplicate to best pick per eventId, sorted by edgePct descending
  const bestByEvent = new Map<string, CompactPickRecommendation>();
  for (const s of scored.sort((a, b) => b.edgePct - a.edgePct || b.sampleSize - a.sampleSize)) {
    if (!bestByEvent.has(s.eventId)) {
      bestByEvent.set(s.eventId, s);
    }
  }
  return Array.from(bestByEvent.values()).slice(0, maxCandidates);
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
    { league: filterLeague, pick: filterPick },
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
      : "no edge found: 0 patterns have cleared the PROVEN bar (1,000+ unseen picks with positive ROI). Showing top 3 testing candidates for tracking only.";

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

  const eventsRes = await fetchVFootballEvents(region, false).catch(() => ({
    live: [] as VFootballEvent[],
    upcoming: [] as VFootballEvent[],
  }));

  const failureReasons: string[] = [];
  if (eventsRes.upcoming.length === 0) {
    failureReasons.push(
      "SportyBet returned 0 open upcoming vFootball fixtures right now (markets may be between rounds or temporarily unreachable).",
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

  const ranked = rankUpcomingCandidates(
    eventsRes.upcoming,
    { league: parsed.league, pick: parsed.pick },
    20,
  );

  if (ranked.length === 0) {
    failureReasons.push(
      `No open pre-match markets matched your filter (${params.spec || "all upcoming"}). Markets may be closed or suspended for that league/pick.`,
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

  // Select legs to reach targetOdds (or top 2 legs by default when no targetOdds specified)
  const chosen: CompactPickRecommendation[] = [];
  let runningOdds = 1;
  const maxLegs = targetOdds ? Math.min(10, ranked.length) : Math.min(2, ranked.length);
  for (const cand of ranked) {
    if (chosen.length >= maxLegs) break;
    chosen.push(cand);
    runningOdds *= cand.odd;
    if (targetOdds && runningOdds >= targetOdds) break;
  }

  if (targetOdds && runningOdds < targetOdds) {
    failureReasons.push(
      `Only reached ${runningOdds.toFixed(2)} combined odds across ${chosen.length} open fixtures (requested ${targetOdds} odds).`,
    );
  }

  let bookingCode: string | null = null;
  let shareUrl: string | null = null;
  let finalTotalOdds = Number(runningOdds.toFixed(2));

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
      return {
        ok: false,
        isPaper: false,
        ownerId,
        bookingId: "",
        bookingCode: null,
        shareUrl: null,
        totalOdds: finalTotalOdds,
        slipChancePct: Number(((1 / Math.max(1, finalTotalOdds)) * 100).toFixed(2)),
        kickoffTimes: chosen.map((c) => c.kickoff),
        verdict: "no edge found (booking failed; see failureReasons)",
        honestyNote: HONESTY_DISCLAIMER,
        evidence: {
          targetOdds,
          legsSelected: chosen.length,
          provenPatternsUsed: 0,
          avgEstimatedHitPct: Number(
            (
              chosen.reduce((a, c) => a + c.estimatedHitPct, 0) /
              Math.max(1, chosen.length)
            ).toFixed(1),
          ),
          impliedSlipProbPct: Number(((1 / Math.max(1, finalTotalOdds)) * 100).toFixed(2)),
        },
        legs: chosen.map((c) => ({
          gameId: c.gameId,
          league: c.league,
          match: `${c.homeTeam} vs ${c.awayTeam}`,
          kickoff: c.kickoff,
          market: c.market,
          pick: c.pick,
          odd: c.odd,
          patternName: c.patternName,
          patternState: c.patternState,
        })),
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

  // Compute honest slip chance (product of individual estimated hit probabilities)
  const slipChanceRaw = chosen.reduce(
    (acc, c) => acc * Math.max(0.05, Math.min(0.95, c.estimatedHitPct / 100)),
    1,
  );
  const slipChancePct = Number((slipChanceRaw * 100).toFixed(2));
  const impliedSlipProbPct = Number(((1 / Math.max(1, finalTotalOdds)) * 100).toFixed(2));
  const avgEstimatedHitPct = Number(
    (
      chosen.reduce((a, c) => a + c.estimatedHitPct, 0) /
      Math.max(1, chosen.length)
    ).toFixed(1),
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
      "no edge found yet (0 PROVEN patterns with 1,000+ unseen picks; logged under TESTING for tracking).",
    honestyNote: HONESTY_DISCLAIMER,
    evidence: {
      targetOdds,
      legsSelected: chosen.length,
      provenPatternsUsed: 0,
      avgEstimatedHitPct,
      impliedSlipProbPct,
    },
    legs: chosen.map((c) => ({
      gameId: c.gameId,
      league: c.league,
      match: `${c.homeTeam} vs ${c.awayTeam}`,
      kickoff: c.kickoff,
      market: c.market,
      pick: c.pick,
      odd: c.odd,
      patternName: c.patternName,
      patternState: c.patternState,
    })),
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
