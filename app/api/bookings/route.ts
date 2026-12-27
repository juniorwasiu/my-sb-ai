import { NextResponse } from "next/server";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import {
  getTrackedBookings,
  settleTrackedBookings,
} from "@/lib/booking-tracker";
import { isAllowedRequestContext } from "../request-context";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAllowedRequestContext(req)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden request context." },
      { status: 403 },
    );
  }

  const rl = checkRateLimit(req, {
    key: "api:bookings:get",
    limit: 60,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return rateLimitExceededResponse(rl);
  }

  const { searchParams } = new URL(req.url);
  const source = searchParams.get("source") || undefined;
  const status = searchParams.get("status") || undefined;
  const rawLimit = searchParams.get("limit");
  const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
  const limit =
    typeof parsedLimit === "number" && Number.isFinite(parsedLimit) && parsedLimit > 0
      ? parsedLimit
      : undefined;

  await settleTrackedBookings();
  const data = getTrackedBookings({ source, status, limit });

  return NextResponse.json(data, { status: 200 });
}
