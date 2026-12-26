import { NextResponse } from "next/server";
import { readScraperStatus } from "@/lib/scraper-store";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(readScraperStatus());
}
