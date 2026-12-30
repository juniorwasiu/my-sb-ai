/**
 * Lightweight server-side Supabase PostgREST client for Next.js API routes & Node scripts.
 * Uses SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (preferred on server) or SUPABASE_ANON_KEY.
 */

export interface SupabaseConfig {
  url: string;
  key: string;
  isServiceRole: boolean;
}

const DEFAULT_SUPABASE_URL = "https://tesmnrvuaqgpjcnqohsc.supabase.co";

export function getSupabaseConfig(): SupabaseConfig | null {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    DEFAULT_SUPABASE_URL
  )
    .trim()
    .replace(/\/+$/, "");

  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const anonKey = (
    process.env.SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ""
  ).trim();

  const key = serviceRoleKey || anonKey;
  if (!url || !key) return null;

  return {
    url,
    key,
    isServiceRole: Boolean(serviceRoleKey),
  };
}

export interface SupabaseQueryResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  count: number | null;
  error: string | null;
}

function parseContentRangeCount(header: string | null): number | null {
  if (!header) return null;
  const slashIdx = header.lastIndexOf("/");
  if (slashIdx < 0) return null;
  const raw = header.slice(slashIdx + 1).trim();
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export async function supabaseRest<T = unknown>(
  tablePath: string,
  options?: {
    method?: "GET" | "POST" | "PATCH" | "DELETE" | "HEAD";
    query?: string;
    body?: unknown;
    prefer?: string;
    timeoutMs?: number;
  },
): Promise<SupabaseQueryResult<T>> {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    return {
      ok: false,
      status: 0,
      data: null,
      count: null,
      error: "Supabase is not configured (missing SUPABASE_URL or key).",
    };
  }

  const method = options?.method || "GET";
  const cleanPath = tablePath.replace(/^\/+/, "");
  const querySuffix = options?.query ? `?${options.query.replace(/^\?/, "")}` : "";
  const endpoint = `${cfg.url}/rest/v1/${cleanPath}${querySuffix}`;

  const headers: Record<string, string> = {
    apikey: cfg.key,
    Authorization: `Bearer ${cfg.key}`,
    Accept: "application/json",
  };
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options?.prefer) {
    headers.Prefer = options.prefer;
  }

  try {
    const res = await fetch(endpoint, {
      method,
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options?.timeoutMs ?? 12_000),
      cache: "no-store",
    });

    const count = parseContentRangeCount(res.headers.get("content-range"));

    if (method === "HEAD" || res.status === 204) {
      return {
        ok: res.ok,
        status: res.status,
        data: null,
        count,
        error: res.ok ? null : `HTTP ${res.status}`,
      };
    }

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!res.ok) {
      const errMsg =
        parsed && typeof parsed === "object" && "message" in parsed
          ? String((parsed as { message?: unknown }).message)
          : typeof parsed === "string" && parsed.trim()
            ? parsed.slice(0, 240)
            : `HTTP ${res.status}`;
      return {
        ok: false,
        status: res.status,
        data: null,
        count,
        error: errMsg,
      };
    }

    return {
      ok: true,
      status: res.status,
      data: parsed as T,
      count,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      count: null,
      error: err instanceof Error ? err.message : "Supabase network error",
    };
  }
}

export async function supabaseRpc<T = unknown>(
  fnName: string,
  params: Record<string, unknown> = {},
  timeoutMs = 20_000,
): Promise<SupabaseQueryResult<T>> {
  return supabaseRest<T>(`rpc/${fnName}`, {
    method: "POST",
    body: params,
    timeoutMs,
  });
}
