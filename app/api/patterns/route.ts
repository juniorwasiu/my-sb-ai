import { NextResponse } from "next/server";
import { resolveOwnerFromRequest } from "@/lib/mcp-keys";
import {
  generateAutoCandidatePatterns,
  listOwnerPatterns,
  saveOwnerIdea,
  saveOwnerPatterns,
  type PatternCondition,
  type PatternRecord,
} from "@/lib/pattern-engine";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await resolveOwnerFromRequest(req);
  if (!auth.authorized || !auth.owner) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized: provide a valid API key." },
      { status: 401 },
    );
  }

  const rl = checkRateLimit(req, { key: "patterns-read", limit: 30, windowMs: 60_000 });
  if (!rl.ok) return rateLimitExceededResponse(rl);

  const url = new URL(req.url);
  const limit = Number(url.searchParams.get("limit") || "50");
  const { ok, patterns, error } = await listOwnerPatterns(auth.owner.ownerId, limit);

  if (!ok) {
    return NextResponse.json({ ok: false, error }, { status: 500 });
  }

  const proven = patterns.filter((p) => p.lifecycleState === "PROVEN");
  return NextResponse.json({
    ok: true,
    ownerId: auth.owner.ownerId,
    totalPatterns: patterns.length,
    provenCount: proven.length,
    verdict:
      proven.length > 0
        ? `${proven.length} proven pattern(s) available.`
        : "no edge found: 0 patterns currently meet the PROVEN bar (1,000+ unseen picks).",
    patterns,
  });
}

export async function POST(req: Request) {
  const auth = await resolveOwnerFromRequest(req);
  if (!auth.authorized || !auth.owner) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized: provide a valid API key." },
      { status: 401 },
    );
  }

  const rl = checkRateLimit(req, { key: "patterns-write", limit: 15, windowMs: 60_000 });
  if (!rl.ok) return rateLimitExceededResponse(rl);

  // IMPORTANT: ownerId ALWAYS comes strictly from the server-side API key!
  const ownerId = auth.owner.ownerId;

  const body = (await req.json().catch(() => ({}))) as {
    action?: "create_idea" | "propose_pattern" | "seed_auto_candidates";
    rawText?: string;
    name?: string;
    source?: "ai" | "user";
    conditions?: PatternCondition[];
    pick?: string;
    market?: string;
  };

  if (body.action === "create_idea") {
    const rawText = String(body.rawText || "").trim();
    if (!rawText) {
      return NextResponse.json(
        { ok: false, error: "rawText is required for create_idea." },
        { status: 400 },
      );
    }
    const res = await saveOwnerIdea(ownerId, rawText);
    return NextResponse.json(res, { status: res.ok ? 200 : 500 });
  }

  if (body.action === "propose_pattern") {
    const name = String(body.name || "").trim();
    const pick = String(body.pick || "").trim();
    const market = String(body.market || "O/U").trim();
    const conditions = Array.isArray(body.conditions) ? body.conditions.slice(0, 3) : [];
    if (!name || !pick) {
      return NextResponse.json(
        { ok: false, error: "name and pick are required for propose_pattern." },
        { status: 400 },
      );
    }
    const nowISO = new Date().toISOString();
    const emptyWindow = {
      picks: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      wilsonLowPct: 0,
      wilsonHighPct: 0,
      impliedProbPct: null,
      edgePct: null,
      returnUnits: null,
      roiPct: null,
      verifiedPrematchCount: 0,
      oddsGapLabel: "NO_PREMATCH_ODDS" as const,
    };
    const record: PatternRecord = {
      id: `pat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      name,
      source: body.source === "ai" ? "ai" : "user",
      conditions,
      pick,
      market,
      lifecycleState: "NEW",
      patternsTriedRank: null,
      scores: {
        today: emptyWindow,
        d7: emptyWindow,
        d30: emptyWindow,
        allTime: emptyWindow,
        unseenPicks: 0,
        zScore: 0,
        requiredZ: 1.96,
        patternsTriedCount: 1,
        verdict: "NEW pattern awaiting unseen out-of-sample evaluation.",
      },
      createdAt: nowISO,
      updatedAt: nowISO,
    };
    const saved = await saveOwnerPatterns(ownerId, [record]);
    return NextResponse.json(
      { ok: saved.ok, pattern: record, error: saved.error },
      { status: saved.ok ? 200 : 500 },
    );
  }

  if (body.action === "seed_auto_candidates") {
    const candidates = generateAutoCandidatePatterns();
    return NextResponse.json({
      ok: true,
      count: candidates.length,
      sample: candidates.slice(0, 5),
    });
  }

  return NextResponse.json(
    {
      ok: false,
      error: "Unsupported action. Use create_idea, propose_pattern, or seed_auto_candidates.",
    },
    { status: 400 },
  );
}
