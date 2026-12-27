import { NextResponse } from "next/server";
import { getLabRunById } from "@/lib/lab-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ runId: string }> },
) {
  try {
    const { runId } = await context.params;
    const cleanId = String(runId || "").trim();
    if (!cleanId) {
      return NextResponse.json(
        { ok: false, error: "runId is required." },
        { status: 400 },
      );
    }

    const run = getLabRunById(cleanId);
    if (!run) {
      return NextResponse.json(
        { ok: false, error: `Lab run "${cleanId}" not found.` },
        { status: 404 },
      );
    }

    return NextResponse.json(run);
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to load Lab run.",
      },
      { status: 500 },
    );
  }
}
