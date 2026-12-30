import assert from "node:assert/strict";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

module.registerHooks({
  resolve(specifier, context, nextResolve) {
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
  buildPreKickoffSnapshots,
  evaluatePatternsOutOfSample,
  generateAutoCandidatePatterns,
  parseUserIdeaToPattern,
  requiredZForMultipleTesting,
  resolvePatternLifecycle,
} = await import("../lib/pattern-engine");
import type { CanonicalMatchForPattern } from "../lib/pattern-engine";

// 1. Multiple-testing bar MUST rise as patternsTried increases
const z1 = requiredZForMultipleTesting(1);
const z10 = requiredZForMultipleTesting(10);
const z100 = requiredZForMultipleTesting(100);
assert.ok(z1 >= 1.96 && z1 < 2.0, `z1 expected ~1.96, got ${z1}`);
assert.ok(z10 > z1 && z10 >= 2.7, `z10 expected >2.7, got ${z10}`);
assert.ok(z100 > z10 && z100 >= 3.4, `z100 expected >3.4, got ${z100}`);

// 2. Auto candidate combinations MUST never exceed 3 conditions
const autoCands = generateAutoCandidatePatterns();
assert.ok(autoCands.length >= 40, "Expected auto candidates from Phase 2 survivors");
for (const c of autoCands) {
  assert.ok(c.conditions.length <= 3, `Auto pattern exceeded 3 conditions: ${c.name}`);
}

// 3. Plain-English user idea parser
const idea1 = parseUserIdeaToPattern("England strong home vs weak away home 1.5");
assert.equal(idea1.pick, "Home Over 1.5");
assert.equal(idea1.conditions.length, 2);
const idea2 = parseUserIdeaToPattern("Spain balanced odds 2.2 to 3.4 draw");
assert.equal(idea2.pick, "X");
assert.equal(idea2.conditions.length, 3);

// 4. "Hot today" (10/10 today) MUST NEVER be promoted to PROVEN
const hotToday = resolvePatternLifecycle({
  unseenPicks: 10,
  edgePct: 45,
  roiPct: 90,
  zScore: 5.0,
  requiredZ: 1.96,
});
assert.equal(hotToday.state, "NEW", "Hot today must stay NEW, never PROVEN");

// 5. Watching vs Proven bar (1,000+ unseen picks required)
const watching = resolvePatternLifecycle({
  unseenPicks: 500,
  edgePct: 4.5,
  roiPct: 8.2,
  zScore: 3.8,
  requiredZ: 3.5,
});
assert.equal(watching.state, "WATCHING");

const proven = resolvePatternLifecycle({
  unseenPicks: 1050,
  edgePct: 4.5,
  roiPct: 8.2,
  zScore: 3.8,
  requiredZ: 3.5,
});
assert.equal(proven.state, "PROVEN");

const retired = resolvePatternLifecycle({
  unseenPicks: 300,
  edgePct: -2.5,
  roiPct: -5.1,
  zScore: -2.1,
  requiredZ: 3.5,
});
assert.equal(retired.state, "RETIRED");

// 6. Strict pre-kickoff leakage check: first match MUST have null ppgDiff & insufficient tier
const syntheticMatches: CanonicalMatchForPattern[] = [];
for (let i = 0; i < 60; i++) {
  const day = i < 30 ? "2026-12-01" : "2026-12-10";
  syntheticMatches.push({
    fixture_key: `eng|${day}|00:${String(i % 60).padStart(2, "0")}|ars|wol`,
    league: "England - Virtual",
    match_date: day,
    match_time: `00:${String(i % 60).padStart(2, "0")}`,
    kickoff_at: `${day}T00:${String(i % 60).padStart(2, "0")}:00Z`,
    round_slot: (i % 10) + 1,
    home_team: "ARS",
    away_team: "WOL",
    home_goals: i % 2 === 0 ? 2 : 0,
    away_goals: i % 2 === 0 ? 0 : 1,
    ht_home_goals: 1,
    ht_away_goals: 0,
    prematch_odds: { odd_1: 2.0, odd_over_1_5: 1.3 },
  });
}
const snaps = buildPreKickoffSnapshots(syntheticMatches);
assert.equal(snaps[0].ctx.ppgDiff, null, "First match must have zero look-ahead history");
assert.equal(snaps[0].ctx.strengthTier, "insufficient");
assert.equal(snaps[0].ctx.h2hMatches, 0);

// 7. Out-of-sample evaluation returns honest "no edge found" when < 1,000 unseen picks
const evalRes = evaluatePatternsOutOfSample({
  ownerId: "00000000-0000-4000-8000-000000000001",
  patterns: [
    {
      name: "England ARS Home Win",
      source: "user",
      conditions: [
        { field: "league", op: "eq", value: "England - Virtual" },
        { field: "team", op: "eq", value: "ARS" },
      ],
      pick: "1",
      market: "1X2",
    },
  ],
  chronologicalMatches: syntheticMatches,
  unseenAfterDate: "2026-12-01",
  patternsTriedTotal: 50,
  referenceDateISO: "2026-12-10",
});
assert.equal(evalRes.provenCount, 0);
assert.ok(evalRes.verdict.toLowerCase().includes("no edge found"));
assert.equal(evalRes.evaluated[0].scores.unseenPicks, 30);

console.log(
  JSON.stringify(
    {
      ok: true,
      multipleTestingZ: { z1, z10, z100 },
      autoCandidateCount: autoCands.length,
      idea1,
      idea2,
      lifecycleChecks: { hotToday: hotToday.state, watching: watching.state, proven: proven.state, retired: retired.state },
      unseenVerdict: evalRes.verdict,
    },
    null,
    2,
  ),
);
