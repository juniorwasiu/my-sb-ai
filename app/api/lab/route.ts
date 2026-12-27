import { NextResponse } from "next/server";
import {
  deactivateLab,
  getLabDashboardData,
  reuseStrategyAndBook,
  runFullLab,
  runScopedLab,
  verifyAndSettleLabRuns,
} from "@/lib/lab-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const dashboard = getLabDashboardData();
    return NextResponse.json(dashboard);
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to load Pattern Lab data.",
      },
      { status: 500 },
    );
  }
}

interface LabPostBody {
  action?: "run_full" | "run_scoped" | "verify" | "reuse" | "deactivate";
  spec?: string;
  strategyId?: string;
  region?: string;
  minOdd?: number | null;
}

export async function POST(request: Request) {
  let body: LabPostBody;
  try {
    body = (await request.json()) as LabPostBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const action = body?.action;
  if (!action) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Missing action. Expected one of: run_full, run_scoped, verify, reuse, deactivate.",
      },
      { status: 400 },
    );
  }

  try {
    switch (action) {
      case "run_full": {
        const result = await runFullLab(body.region, body.minOdd);
        const dashboard = getLabDashboardData();
        return NextResponse.json({
          ok: true,
          action,
          run: result.run,
          reusedCount: result.reusedCount,
          freshCount: result.freshCount,
          dashboard,
        });
      }

      case "run_scoped": {
        const spec = String(body.spec || "").trim();
        if (!spec) {
          return NextResponse.json(
            { ok: false, error: "spec is required for run_scoped." },
            { status: 400 },
          );
        }
        const result = await runScopedLab(spec, body.region, body.minOdd);
        const dashboard = getLabDashboardData();
        return NextResponse.json({
          ok: true,
          action,
          run: result.run,
          autoFullRun: result.autoFullRun,
          parsedSpec: result.parsedSpec,
          dashboard,
        });
      }

      case "verify": {
        const result = verifyAndSettleLabRuns();
        const dashboard = getLabDashboardData();
        return NextResponse.json({
          ok: true,
          action,
          newlySettledLegs: result.newlySettledLegs,
          newlySettledAnalyses: result.newlySettledAnalyses,
          newElite80Count: result.newElite80Count,
          dashboard,
        });
      }

      case "reuse": {
        const strategyId = String(body.strategyId || "").trim();
        if (!strategyId) {
          return NextResponse.json(
            { ok: false, error: "strategyId is required for reuse." },
            { status: 400 },
          );
        }
        const result = await reuseStrategyAndBook(
          strategyId,
          body.region,
          body.minOdd,
        );
        if (!result.ok) {
          return NextResponse.json(
            { ok: false, action, error: result.error || "Could not reuse strategy." },
            { status: 404 },
          );
        }
        const dashboard = getLabDashboardData();
        return NextResponse.json({
          ok: true,
          action,
          run: result.run,
          analysis: result.analysis,
          strategy: result.strategy,
          dashboard,
        });
      }

      case "deactivate": {
        deactivateLab();
        const dashboard = getLabDashboardData();
        return NextResponse.json({
          ok: true,
          action,
          dashboard,
        });
      }

      default:
        return NextResponse.json(
          {
            ok: false,
            error: `Unsupported action "${String(action)}". Expected one of: run_full, run_scoped, verify, reuse, deactivate.`,
          },
          { status: 400 },
        );
    }
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        action,
        error: err instanceof Error ? err.message : "Pattern Lab action failed.",
      },
      { status: 500 },
    );
  }
}
