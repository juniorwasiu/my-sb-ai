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
  getOwnerBetsSummary,
  isStrictlyPreMatchOdds,
  parseTargetOddsRequest,
  refresh,
  runOnDemandBookOrPaper,
} = await import("../lib/on-demand-engine");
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
  // TEST 4: BOOKING FAILURE EXPLANATION + "book 10 odds" PARSING & LIVE BOOK
  // ------------------------------------------------------------------
  const parsed10 = parseTargetOddsRequest("book 10 odds");
  assert.equal(parsed10.targetOdds, 10);

  const failedBooking = await runOnDemandBookOrPaper("00000000-0000-4000-8000-000000000001", {
    spec: "england under 1.5 9999 odds",
    isPaper: false,
    region: "ng",
  });
  // Even if it books or fails, failureReasons must clearly explain any shortfall/failure
  assert.ok(
    failedBooking.failureReasons.length > 0 || failedBooking.ok,
    "Booking must either succeed or include explicit failureReasons",
  );

  const liveBook10 = await runOnDemandBookOrPaper("00000000-0000-4000-8000-000000000001", {
    spec: "book 10 odds",
    isPaper: false,
    source: "api",
    region: "ng",
  });

  // Clean up test booking row from Supabase user_bookings
  if (liveBook10.bookingId) {
    await supabaseRest("user_bookings", {
      method: "DELETE",
      query: `id=eq.${encodeURIComponent(liveBook10.bookingId)}`,
    });
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        tests: {
          userIsolation: "PASS (User A & B distinct owner_ids, zero cross-visibility, revoked key rejected)",
          oddsTimingGuard: "PASS (PREMATCH accepted, kickoff/in-play rejected as INPLAY_EXCLUDED)",
          refreshConcurrencyLock: `PASS (5 parallel calls -> ${workCalls} execution, 4 sharedLockHits)`,
          paperTracking: "PASS (logged & isolated without booking code)",
          book10OddsLive: {
            ok: liveBook10.ok,
            bookingCode: liveBook10.bookingCode,
            totalOdds: liveBook10.totalOdds,
            slipChancePct: liveBook10.slipChancePct,
            legsCount: liveBook10.legs.length,
            kickoffTimes: liveBook10.kickoffTimes.slice(0, 3),
            verdict: liveBook10.verdict,
            failureReasons: liveBook10.failureReasons,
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
