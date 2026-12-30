import { NextResponse } from "next/server";
import { isAllowedRequestContext } from "@/app/api/request-context";
import {
  createMcpKey,
  deleteMcpKey,
  getMcpAuthStatus,
  listMcpKeysAsync,
} from "@/lib/mcp-keys";
import { getMcpServerMetadata } from "@/lib/mcp-server";
import { MCP_PROMPTS, MCP_RESOURCES, MCP_TOOLS } from "@/lib/mcp-tools";
import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAllowedRequestContext(req)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden request context." },
      { status: 403 },
    );
  }

  const rl = checkRateLimit(req, { key: "mcp-keys-read", limit: 30, windowMs: 60_000 });
  if (!rl.ok) return rateLimitExceededResponse(rl);

  const meta = getMcpServerMetadata();
  const keys = await listMcpKeysAsync();
  return NextResponse.json({
    ok: true,
    auth: getMcpAuthStatus(),
    keys,
    server: {
      ...meta,
      tools: MCP_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
      })),
      resources: MCP_RESOURCES.map((r) => ({
        uri: r.uri,
        name: r.name,
        description: r.description,
        mimeType: r.mimeType,
      })),
      prompts: MCP_PROMPTS.map((p) => ({
        name: p.name,
        description: p.description,
      })),
    },
  });
}

export async function POST(req: Request) {
  if (!isAllowedRequestContext(req)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden request context." },
      { status: 403 },
    );
  }

  const rl = checkRateLimit(req, { key: "mcp-keys-write", limit: 15, windowMs: 60_000 });
  if (!rl.ok) return rateLimitExceededResponse(rl);

  try {
    const body = (await req.json().catch(() => ({}))) as {
      name?: string;
      ownerId?: string;
    };
    const created = await createMcpKey(body.name, { ownerId: body.ownerId });
    const keys = await listMcpKeysAsync();
    return NextResponse.json({
      ok: true,
      key: created.key,
      plaintextToken: created.plaintextToken,
      auth: getMcpAuthStatus(),
      keys,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate MCP key.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  if (!isAllowedRequestContext(req)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden request context." },
      { status: 403 },
    );
  }

  const rl = checkRateLimit(req, { key: "mcp-keys-write", limit: 15, windowMs: 60_000 });
  if (!rl.ok) return rateLimitExceededResponse(rl);

  const url = new URL(req.url);
  const id = url.searchParams.get("id")?.trim() || "";
  if (!id) {
    return NextResponse.json(
      { ok: false, error: "Missing key id parameter." },
      { status: 400 },
    );
  }

  const result = await deleteMcpKey(id);
  return NextResponse.json({
    ok: true,
    deleted: result.deleted,
    auth: getMcpAuthStatus(),
    keys: result.keys,
  });
}
