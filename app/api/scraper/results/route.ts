import { NextResponse } from "next/server";
import { queryMatchResults, readScraperStatus } from "@/lib/scraper-store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const date = searchParams.get("date") || "TODAY";
  const league = searchParams.get("league") || "ALL";
  const search = searchParams.get("search") || "";
  const limit = Number(searchParams.get("limit") || "500");

  const data = queryMatchResults({ date, league, search, limit });
  const status = readScraperStatus();

  return NextResponse.json({
    ...data,
    days: status.days,
    total_results_7d: status.total_results_7d,
    scraper_running: status.running,
    updated_at: status.updated_at,
  });
}
