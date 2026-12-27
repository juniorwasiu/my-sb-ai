import { NextResponse } from "next/server";
import { sendFormattedEmail } from "@/lib/mailer";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import { isAllowedRequestContext } from "../request-context";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!isAllowedRequestContext(req)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden request context." },
      { status: 403 },
    );
  }

  const limit = checkRateLimit(req, { key: "api:email", limit: 5, windowMs: 60_000 });
  if (!limit.ok) {
    return rateLimitExceededResponse(limit);
  }

  const body = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const result = await sendFormattedEmail({
    to: String(body.to ?? ""),
    subject: String(body.subject ?? "Report from My AI Assistant"),
    content: String(body.content ?? ""),
    subtitle: typeof body.subtitle === "string" ? body.subtitle : undefined,
    bookingCode:
      typeof body.bookingCode === "string" ? body.bookingCode : undefined,
    ctaLabel: typeof body.ctaLabel === "string" ? body.ctaLabel : undefined,
    ctaUrl: typeof body.ctaUrl === "string" ? body.ctaUrl : undefined,
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
