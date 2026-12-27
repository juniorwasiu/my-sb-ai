import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import {
  bookVFootballSelections,
  verifyBookingCode,
} from "@/lib/sporty-booker";
import { isAllowedRequestContext } from "../../request-context";

export const dynamic = "force-dynamic";

const SelectionSchema = z.object({
  event_id: z.string().optional(),
  game_id: z.string().optional(),
  league: z.string().optional(),
  position: z.coerce.number().int().min(1).max(10).optional(),
  home_team: z.string().optional(),
  away_team: z.string().optional(),
  match: z.string().optional(),
  status: z.enum(["UPCOMING", "LIVE", "ANY"]).optional(),
  match_time: z.string().optional(),
  pick: z.string().min(1, "pick is required"),
});

const BookingSourceSchema = z.enum(["chat", "lab", "live", "match", "api"]);

const BookRequestSchema = z.union([
  z.object({
    selections: z.array(SelectionSchema).min(1),
    region: z.string().optional(),
    source: BookingSourceSchema.optional(),
    label: z.string().max(120).optional(),
  }),
  z.object({
    selection: SelectionSchema,
    region: z.string().optional(),
    source: BookingSourceSchema.optional(),
    label: z.string().max(120).optional(),
  }),
  SelectionSchema.extend({
    region: z.string().optional(),
    source: BookingSourceSchema.optional(),
    label: z.string().max(120).optional(),
  }),
]);

export async function POST(req: Request) {
  if (!isAllowedRequestContext(req)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden request context." },
      { status: 403 },
    );
  }

  const rl = checkRateLimit(req, {
    key: "api:scraper:book:post",
    limit: 15,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return rateLimitExceededResponse(rl);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const parsed = BookRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid booking payload. Provide a 'selections' array with at least one selection and a 'pick'.",
        details: parsed.error.flatten(),
      },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const region = data.region;
  const source = data.source ?? "api";
  const label = data.label;
  const selections =
    "selections" in data
      ? data.selections
      : "selection" in data
        ? [data.selection]
        : [data];

  const result = await bookVFootballSelections(selections, region, {
    source,
    label,
  });
  if (!result.ok) {
    return NextResponse.json(result, { status: 400 });
  }

  return NextResponse.json(result, { status: 200 });
}

export async function GET(req: Request) {
  if (!isAllowedRequestContext(req)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden request context." },
      { status: 403 },
    );
  }

  const rl = checkRateLimit(req, {
    key: "api:scraper:book:get",
    limit: 15,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return rateLimitExceededResponse(rl);
  }

  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code") || searchParams.get("shareCode") || "";
  const region = searchParams.get("region") || "ng";

  if (!code.trim()) {
    return NextResponse.json(
      {
        ok: false,
        error: "Provide ?code=<bookingCode> to verify a SportyBet booking code, or POST selections to create one.",
      },
      { status: 400 },
    );
  }

  const result = await verifyBookingCode(code, region);
  return NextResponse.json(result, { status: result.ok ? 200 : 404 });
}
