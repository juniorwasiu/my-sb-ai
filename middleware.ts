import { NextResponse, type NextRequest } from "next/server";

function applySecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  return res;
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const accessKey = process.env.APP_ACCESS_KEY?.trim();

  // In production, when APP_ACCESS_KEY is configured, enforce it on /api/* routes
  // (allowing GET /api/scraper/live through for container healthchecks, and
  // /api/mcp which enforces its own dedicated MCP_API_TOKEN / Bearer auth).
  if (
    process.env.NODE_ENV === "production" &&
    accessKey &&
    pathname.startsWith("/api/")
  ) {
    const isHealthcheck =
      req.method === "GET" && pathname === "/api/scraper/live";
    const isMcpEndpoint =
      pathname === "/api/mcp" || pathname.startsWith("/api/mcp/");

    if (!isHealthcheck && !isMcpEndpoint) {
      const headerKey = req.headers.get("x-app-access-key")?.trim();
      const cookieKey = req.cookies.get("app_access_key")?.value?.trim();
      if (headerKey !== accessKey && cookieKey !== accessKey) {
        return applySecurityHeaders(
          NextResponse.json(
            { ok: false, error: "Unauthorized: valid APP_ACCESS_KEY required." },
            { status: 401 },
          ),
        );
      }
    }
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
