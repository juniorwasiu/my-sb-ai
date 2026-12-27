import { randomUUID } from "node:crypto";
import { verifyMcpToken } from "@/lib/mcp-keys";
import {
  JSON_RPC_ERRORS,
  getMcpServerMetadata,
  handleMcpJsonRpc,
} from "@/lib/mcp-server";
import {
  checkRateLimit,
  rateLimitExceededResponse,
} from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Mcp-Session-Id, x-mcp-token, Accept",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

function withCors(headers: Record<string, string> = {}): Record<string, string> {
  return { ...CORS_HEADERS, ...headers };
}

function extractRequestToken(req: Request): string {
  const authHeader = req.headers.get("authorization")?.trim();
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  const mcpHeader = req.headers.get("x-mcp-token")?.trim();
  if (mcpHeader) {
    return mcpHeader;
  }
  return "";
}

function authorizeMcpRequest(req: Request): Response | null {
  const providedToken = extractRequestToken(req);
  const check = verifyMcpToken(providedToken);

  if (check.authorized) {
    return null;
  }

  if (check.reason === "unconfigured_prod") {
    return Response.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32000,
          message:
            "MCP server authentication is not configured. Generate a key on /mcp or set MCP_API_TOKEN in your environment.",
        },
      },
      {
        status: 503,
        headers: withCors({ "Cache-Control": "no-store" }),
      },
    );
  }

  return Response.json(
    {
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32001,
        message:
          "Unauthorized: provide a valid key via Authorization: Bearer <token> or x-mcp-token header.",
      },
    },
    {
      status: 401,
      headers: withCors({
        "WWW-Authenticate": 'Bearer realm="my-sb-ai-mcp"',
        "Cache-Control": "no-store",
      }),
    },
  );
}

function enforceRateLimit(req: Request): Response | null {
  const rl = checkRateLimit(req, {
    key: "mcp",
    limit: 60,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    const res = rateLimitExceededResponse(rl);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS_HEADERS)) {
      headers.set(k, v);
    }
    return new Response(res.body, {
      status: res.status,
      headers,
    });
  }
  return null;
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function GET(req: Request): Promise<Response> {
  const authError = authorizeMcpRequest(req);
  if (authError) return authError;

  const rateLimitError = enforceRateLimit(req);
  if (rateLimitError) return rateLimitError;

  const accept = (req.headers.get("accept") || "").toLowerCase();
  if (
    accept.includes("text/event-stream") &&
    !accept.includes("application/json")
  ) {
    return Response.json(
      {
        ok: false,
        error:
          "Method Not Allowed: this stateless Streamable HTTP MCP server does not open GET SSE streams. Use POST /api/mcp.",
      },
      {
        status: 405,
        headers: withCors({
          Allow: "POST, DELETE, OPTIONS",
          "Cache-Control": "no-store",
        }),
      },
    );
  }

  const metadata = getMcpServerMetadata();
  return Response.json(
    {
      ok: true,
      transport: "streamable-http",
      endpoint: "/api/mcp",
      ...metadata,
    },
    {
      status: 200,
      headers: withCors({ "Cache-Control": "no-store" }),
    },
  );
}

export async function POST(req: Request): Promise<Response> {
  const authError = authorizeMcpRequest(req);
  if (authError) return authError;

  const rateLimitError = enforceRateLimit(req);
  if (rateLimitError) return rateLimitError;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: JSON_RPC_ERRORS.PARSE_ERROR,
          message: "Parse error: request body must be valid JSON.",
        },
      },
      {
        status: 400,
        headers: withCors({ "Cache-Control": "no-store" }),
      },
    );
  }

  const sessionId =
    req.headers.get("mcp-session-id")?.trim() || randomUUID();

  try {
    const result = await handleMcpJsonRpc(body);

    if (result === null) {
      return new Response(null, {
        status: 202,
        headers: withCors({
          "Mcp-Session-Id": sessionId,
          "Cache-Control": "no-store",
        }),
      });
    }

    return Response.json(result, {
      status: 200,
      headers: withCors({
        "Mcp-Session-Id": sessionId,
        "Cache-Control": "no-store",
      }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: JSON_RPC_ERRORS.INTERNAL_ERROR,
          message,
        },
      },
      {
        status: 500,
        headers: withCors({
          "Mcp-Session-Id": sessionId,
          "Cache-Control": "no-store",
        }),
      },
    );
  }
}

export async function DELETE(req: Request): Promise<Response> {
  const authError = authorizeMcpRequest(req);
  if (authError) return authError;

  const rateLimitError = enforceRateLimit(req);
  if (rateLimitError) return rateLimitError;

  return Response.json(
    { ok: true },
    {
      status: 200,
      headers: withCors({ "Cache-Control": "no-store" }),
    },
  );
}
