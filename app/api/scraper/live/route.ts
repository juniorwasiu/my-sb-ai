import { NextResponse } from "next/server";
import { queryLiveMatches, readScraperStatus } from "@/lib/scraper-store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const statusParam = (searchParams.get("status") || "ALL").toUpperCase();
  const status =
    statusParam === "LIVE" || statusParam === "UPCOMING" ? statusParam : "ALL";
  const league = searchParams.get("league") || "ALL";
  const team = searchParams.get("team") || "";
  const limit = Number(searchParams.get("limit") || "500");

  const data = queryLiveMatches({ status, league, team, limit });
  const scraperStatus = readScraperStatus();

  return NextResponse.json({
    ...data,
    scraper_running: scraperStatus.running,
  });
}
