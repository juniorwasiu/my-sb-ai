import assert from "node:assert/strict";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Load .env.local
const envPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq <= 0) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const target = path.resolve(process.cwd(), `${specifier.slice(2)}.ts`);
      if (fs.existsSync(target)) {
        return { url: pathToFileURL(target).href, shortCircuit: true };
      }
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !path.extname(specifier)) {
      const parentDir = context.parentURL ? path.dirname(fileURLToPath(context.parentURL)) : process.cwd();
      const candidate = path.resolve(parentDir, `${specifier}.ts`);
      if (fs.existsSync(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  createMcpKey,
  deleteMcpKey,
  resolveOwnerFromToken,
} = await import("../lib/mcp-keys");
const {
  _getRefreshExecutionCountForTest,
  _resetRefreshLockForTest,
  estimateFairProbFromEvent,
  getOwnerBetsSummary,
  isStrictlyPreMatchOdds,
  parseTargetOddsRequest,
  rankUpcomingCandidates,
  refresh,
  runOnDemandAnalysis,
  runOnDemandBookOrPaper,
  selectLegsForTargetOdds,
} = await import("../lib/on-demand-engine");
const { runStatisticalAudit } = await import("../lib/supabase-analytics");
const { supabaseRest } = await import("../lib/supabase-server");

async function main() {
  // ------------------------------------------------------------------
  // TEST 1: USER ISOLATION (API Key -> fixed owner_id; User A vs User B)
  // ------------------------------------------------------------------
  const userA = await createMcpKey("Phase4 Test User A");
  const userB = await createMcpKey("Phase4 Test User B");
  try {
    assert.notEqual(userA.key.ownerId, userB.key.ownerId, "Two users must have distinct owner_ids");

    const resolvedA = await resolveOwnerFromToken(userA.plaintextToken);
    const resolvedB = await resolveOwnerFromToken(userB.plaintextToken);
    assert.equal(resolvedA.authorized, true);
    assert.equal(resolvedB.authorized, true);
    assert.equal(resolvedA.owner?.ownerId, userA.key.ownerId);
    assert.equal(resolvedB.owner?.ownerId, userB.key.ownerId);

    // Log a private paper slip for User A only
    const paperA = await runOnDemandBookOrPaper(userA.key.ownerId, {
      spec: "paper 3 odds",
      isPaper: true,
      source: "api",
    });
    assert.equal(paperA.ok, true, `Paper slip for User A failed: ${paperA.error}`);
    assert.equal(paperA.isPaper, true);
    assert.equal(paperA.bookingCode, null, "Paper slip must not require a booking code");
    assert.ok(paperA.legs.length >= 1, "Paper slip must include analyzed legs");

    // Verify User A sees their slip, User B sees ZERO of User A's slips
    const betsA = await getOwnerBetsSummary(userA.key.ownerId, 10);
    const betsB = await getOwnerBetsSummary(userB.key.ownerId, 10);
    assert.ok(
      betsA.recent.some((r) => r.id === paperA.bookingId),
      "User A must see their own private paper slip",
    );
    assert.equal(
      betsB.recent.some((r) => r.id === paperA.bookingId),
      false,
      "User B must NEVER see User A's private paper slip!",
    );

    // Clean up test slip from Supabase
    await supabaseRest("user_bookings", {
      method: "DELETE",
      query: `id=eq.${encodeURIComponent(paperA.bookingId)}`,
    });
  } finally {
    await deleteMcpKey(userA.key.id);
    await deleteMcpKey(userB.key.id);
  }

  // Verify revoked key is immediately rejected
  const afterRevoke = await resolveOwnerFromToken(userA.plaintextToken);
  assert.equal(afterRevoke.authorized, false, "Revoked key must be rejected");

  // ------------------------------------------------------------------
  // TEST 2: ODDS TIMING GUARD (PREMATCH vs INPLAY_EXCLUDED)
  // ------------------------------------------------------------------
  const pre = isStrictlyPreMatchOdds("2026-12-30T10:00:00Z", "2026-12-30T10:05:00Z");
  const atKickoff = isStrictlyPreMatchOdds("2026-12-30T10:05:00Z", "2026-12-30T10:05:00Z");
  const inPlay = isStrictlyPreMatchOdds("2026-12-30T10:06:00Z", "2026-12-30T10:05:00Z");
  assert.equal(pre.valid, true);
  assert.equal(pre.reason, "PREMATCH");
  assert.equal(atKickoff.valid, false);
  assert.equal(atKickoff.reason, "INPLAY_EXCLUDED");
  assert.equal(inPlay.valid, false);
  assert.equal(inPlay.reason, "INPLAY_EXCLUDED");

  // ------------------------------------------------------------------
  // TEST 3: refresh() CONCURRENCY LOCK (5 parallel calls -> 1 execution)
  // ------------------------------------------------------------------
  _resetRefreshLockForTest();
  let workCalls = 0;
  const mockWork = async () => {
    workCalls++;
    await new Promise((r) => setTimeout(r, 80));
  };
  const results = await Promise.all([
    refresh({ _mockWork: mockWork }),
    refresh({ _mockWork: mockWork }),
    refresh({ _mockWork: mockWork }),
    refresh({ _mockWork: mockWork }),
    refresh({ _mockWork: mockWork }),
  ]);
  assert.equal(workCalls, 1, `Expected 1 locked refresh execution, got ${workCalls}`);
  assert.equal(_getRefreshExecutionCountForTest(), 1);
  assert.equal(
    results.filter((r) => r.sharedLockHit).length,
    4,
    "4 concurrent callers must wait on the single locked refresh",
  );

  // ------------------------------------------------------------------
  // TEST 4: NO PROVEN PATTERN -> SLIP CHANCE NEVER EXCEEDS ODDS-IMPLIED CHANCE
  //         AND analyse_matches USES THE EXACT SAME VIG-REMOVED ESTIMATES
  // ------------------------------------------------------------------
  const testOwnerId = "00000000-0000-4000-8000-000000000001";
  const analysisRes = await runOnDemandAnalysis(testOwnerId, "", "ng");
  assert.ok(analysisRes.topPicks.length >= 1, "analyse_matches must return open picks");
  for (const p of analysisRes.topPicks) {
    assert.equal(p.provenAdjustmentPct, 0, "With no PROVEN pattern, provenAdjustmentPct must be 0");
    assert.equal(p.estimatedHitPct, p.fairProbPct, "estimatedHitPct must equal vig-removed fairProbPct");
    assert.ok(
      p.estimatedHitPct <= p.impliedProbPct,
      `analyse_matches leg ${p.pick} @ ${p.odd}: estimatedHitPct (${p.estimatedHitPct}%) exceeded odds-implied (${p.impliedProbPct}%)`,
    );
  }

  // Unit check: synthetic 3-leg slip with no PROVEN pattern must have slipChancePct < odds-implied
  const syntheticEvents = [1, 2, 3, 4, 5].map((idx) => ({
    eventId: `sr:match:synth_${idx}`,
    gameId: `9000${idx}`,
    league: "England - Virtual",
    homeTeam: `HOM${idx}`,
    awayTeam: `AWY${idx}`,
    matchDate: "2026-12-31",
    matchTime: "12:00",
    dayDateTime: "2026-12-31 12:00",
    status: "UPCOMING" as const,
    matchStatus: "Not started",
    score: "",
    playedSeconds: "",
    tournamentId: "sr:tournament:synth",
    estimateStartTime: Date.now() + 600_000,
    position: idx,
    roundSize: 10,
    markets: [
      {
        id: "1",
        specifier: "",
        outcomes: [
          { id: "1", desc: "Home", odds: 2.15, isActive: 1 },
          { id: "2", desc: "Draw", odds: 3.4, isActive: 1 },
          { id: "3", desc: "Away", odds: 3.3, isActive: 1 },
        ],
      },
      {
        id: "18",
        specifier: "total=2.5",
        outcomes: [
          { id: "12", desc: "Over 2.5", odds: 1.85, isActive: 1 },
          { id: "13", desc: "Under 2.5", odds: 1.95, isActive: 1 },
        ],
      },
    ],
  }));
  const synthEst = estimateFairProbFromEvent(syntheticEvents[0], "1");
  assert.ok(synthEst && synthEst.fairProb < synthEst.impliedProb, "Vig-removed fairProb must be strictly < 1/odd");
  const synthPool = rankUpcomingCandidates(syntheticEvents, { dedupeByEvent: false }, 50);
  const synthSelected10 = selectLegsForTargetOdds(synthPool, 10, 8);
  const synthTotalOdds = Number(synthSelected10.reduce((a, c) => a * c.odd, 1).toFixed(2));
  const synthImpliedPct = Number(((1 / synthTotalOdds) * 100).toFixed(2));
  const synthSlipChancePct = Number(
    (synthSelected10.reduce((a, c) => a * c.estimatedProb, 1) * 100).toFixed(2),
  );
  assert.ok(
    synthTotalOdds >= 9.5 && synthTotalOdds <= 11.0,
    `Synthetic "10 odds" must land in 9.5-11.0, got ${synthTotalOdds}`,
  );
  assert.ok(
    synthSlipChancePct <= synthImpliedPct,
    `With no PROVEN pattern, slipChancePct (${synthSlipChancePct}%) must NEVER exceed odds-implied (${synthImpliedPct}%)`,
  );

  // ------------------------------------------------------------------
  // TEST 5: BOOKING FAILURE EXPLANATION + "book 10 odds" LANDS NEAR 10 (9.5-11.0)
  // ------------------------------------------------------------------
  const parsed10 = parseTargetOddsRequest("book 10 odds");
  assert.equal(parsed10.targetOdds, 10);

  const failedBooking = await runOnDemandBookOrPaper(testOwnerId, {
    spec: "england under 1.5 9999 odds",
    isPaper: false,
    region: "ng",
  });
  assert.ok(
    failedBooking.failureReasons.length > 0 || failedBooking.ok,
    "Booking must either succeed or include explicit failureReasons",
  );

  const liveBook10 = await runOnDemandBookOrPaper(testOwnerId, {
    spec: "book 10 odds",
    isPaper: false,
    source: "api",
    region: "ng",
  });
  assert.equal(liveBook10.ok, true, `Live book 10 odds failed: ${liveBook10.error}`);
  assert.equal(liveBook10.evidence.provenPatternsUsed, 0);
  assert.ok(
    liveBook10.totalOdds >= 9.5 && liveBook10.totalOdds <= 11.5,
    `Live "book 10 odds" should land near 10 (9.5-11.5), got ${liveBook10.totalOdds}`,
  );
  assert.ok(
    liveBook10.slipChancePct <= liveBook10.evidence.impliedSlipProbPct,
    `Live slipChancePct (${liveBook10.slipChancePct}%) must NEVER exceed impliedSlipProbPct (${liveBook10.evidence.impliedSlipProbPct}%) when no PROVEN pattern is used`,
  );
  for (const leg of liveBook10.legs) {
    assert.equal(leg.provenAdjustmentPct, 0);
    assert.equal(leg.estimatedHitPct, leg.fairProbPct);
    assert.ok(leg.estimatedHitPct <= leg.impliedProbPct);
  }

  // Clean up test booking row from Supabase user_bookings
  if (liveBook10.bookingId) {
    await supabaseRest("user_bookings", {
      method: "DELETE",
      query: `id=eq.${encodeURIComponent(liveBook10.bookingId)}`,
    });
  }

  // ------------------------------------------------------------------
  // TEST 6: WINDOW TEST REPORTS REAL DATE SPAN
  // ------------------------------------------------------------------
  const winAudit = await runStatisticalAudit({ test: "window", sampleLimit: 15_000 });
  const wt = winAudit.windowTest as Record<string, unknown>;
  assert.equal(winAudit.ok, true);
  assert.ok(typeof wt?.dbDateSpan === "string" && wt.dbDateSpan.includes(" to "), "windowTest.dbDateSpan required");
  assert.ok(typeof wt?.sampleDateSpan === "string" && wt.sampleDateSpan.includes(" to "), "windowTest.sampleDateSpan required");
  assert.ok(typeof wt?.evaluatedTestDateSpan === "string", "windowTest.evaluatedTestDateSpan required");

  console.log(
    JSON.stringify(
      {
        ok: true,
        tests: {
          twoApiKeyIsolation: "PASS (User A & B distinct owner_ids, User A paper slip invisible to User B, revoked key rejected)",
          oddsTimingGuard: "PASS (PREMATCH accepted, kickoff/in-play rejected as INPLAY_EXCLUDED)",
          refreshConcurrencyLock: `PASS (5 parallel calls -> ${workCalls} execution, 4 sharedLockHits)`,
          noProvenSlipChanceBound: {
            status: "PASS",
            synthetic10Odds: {
              totalOdds: synthTotalOdds,
              oddsImpliedPct: synthImpliedPct,
              slipChancePct: synthSlipChancePct,
            },
          },
          analyseMatchesSample: analysisRes.topPicks.slice(0, 2).map((p) => ({
            match: `${p.homeTeam} vs ${p.awayTeam}`,
            pick: p.pick,
            odd: p.odd,
            impliedProbPct: p.impliedProbPct,
            fairProbPct: p.fairProbPct,
            marketMarginPct: p.marketMarginPct,
            provenAdjustmentPct: p.provenAdjustmentPct,
            estimatedHitPct: p.estimatedHitPct,
          })),
          book10OddsLive: {
            ok: liveBook10.ok,
            bookingCode: liveBook10.bookingCode,
            totalOdds: liveBook10.totalOdds,
            oddsImpliedSlipChancePct: liveBook10.evidence.impliedSlipProbPct,
            slipChancePct: liveBook10.slipChancePct,
            provenPatternsUsed: liveBook10.evidence.provenPatternsUsed,
            legsCount: liveBook10.legs.length,
            legs: liveBook10.legs.map((l) => ({
              match: l.match,
              pick: l.pick,
              odd: l.odd,
              impliedProbPct: l.impliedProbPct,
              fairProbPct: l.fairProbPct,
              marketMarginPct: l.marketMarginPct,
              estimatedHitPct: l.estimatedHitPct,
            })),
            kickoffTimes: liveBook10.kickoffTimes.slice(0, 4),
            verdict: liveBook10.verdict,
          },
          windowTestDateSpan: {
            dbDateSpan: wt.dbDateSpan,
            sampleDateSpan: wt.sampleDateSpan,
            sampleDistinctDays: wt.sampleDistinctDays,
            evaluatedTestDateSpan: wt.evaluatedTestDateSpan,
            effectiveMaxLookbackDays: wt.effectiveMaxLookbackDays,
            windows: wt.windows,
          },
        },
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error("[Phase4Tests] FAILED:", err);
  process.exit(1);
});
