import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SCRAPER_DATA_DIR } from "./scraper-store";
import { getSupabaseConfig, supabaseRest } from "./supabase-server";

export interface StoredMcpKey {
  id: string;
  ownerId: string;
  name: string;
  prefix: string;
  tokenHash: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface PublicMcpKey {
  id: string;
  ownerId: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  active: boolean;
}

export interface ResolvedOwner {
  ownerId: string;
  keyId: string | null;
  keyName: string | null;
  matchedBy: "supabase_api_key" | "generated_key" | "env_mcp_token" | "env_app_key" | "dev_open";
}

interface McpKeysStore {
  version: number;
  updatedAt: string;
  defaultOwnerId: string;
  keys: StoredMcpKey[];
}

interface SupabaseApiKeyRow {
  id: string;
  owner_id: string;
  name: string;
  prefix: string;
  token_hash: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

const KEYS_FILE = path.join(SCRAPER_DATA_DIR, "mcp_keys.json");
const MAX_KEYS = 100;
const FALLBACK_DEFAULT_OWNER_ID = "00000000-0000-4000-8000-000000000001";
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let storeLock: Promise<void> = Promise.resolve();

function withKeysLock<T>(fn: () => T | Promise<T>): Promise<T> {
  const prev = storeLock;
  let release!: () => void;
  storeLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev.then(async () => {
    try {
      return await fn();
    } finally {
      release();
    }
  });
}

export function hashApiKeyToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function constantTimeHexMatch(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex, "hex");
    const b = Buffer.from(bHex, "hex");
    if (a.length !== b.length || a.length === 0) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

function ensureDataDir(): void {
  if (!fs.existsSync(SCRAPER_DATA_DIR)) {
    fs.mkdirSync(SCRAPER_DATA_DIR, { recursive: true });
  }
}

function normalizeOwnerId(raw?: string | null): string {
  const trimmed = String(raw || "").trim();
  if (UUID_REGEX.test(trimmed)) return trimmed.toLowerCase();
  return randomUUID();
}

function readKeysStore(): McpKeysStore {
  try {
    if (!fs.existsSync(KEYS_FILE)) {
      return {
        version: 2,
        updatedAt: new Date().toISOString(),
        defaultOwnerId: FALLBACK_DEFAULT_OWNER_ID,
        keys: [],
      };
    }
    const parsed = JSON.parse(fs.readFileSync(KEYS_FILE, "utf8")) as Partial<McpKeysStore>;
    const defaultOwnerId =
      parsed.defaultOwnerId && UUID_REGEX.test(parsed.defaultOwnerId)
        ? parsed.defaultOwnerId
        : FALLBACK_DEFAULT_OWNER_ID;
    const rawKeys = Array.isArray(parsed.keys) ? parsed.keys : [];
    const keys: StoredMcpKey[] = rawKeys.map((k) => ({
      ...k,
      ownerId:
        k.ownerId && UUID_REGEX.test(k.ownerId)
          ? k.ownerId
          : defaultOwnerId,
    }));
    return {
      version: typeof parsed.version === "number" ? parsed.version : 2,
      updatedAt:
        typeof parsed.updatedAt === "string"
          ? parsed.updatedAt
          : new Date().toISOString(),
      defaultOwnerId,
      keys,
    };
  } catch {
    return {
      version: 2,
      updatedAt: new Date().toISOString(),
      defaultOwnerId: FALLBACK_DEFAULT_OWNER_ID,
      keys: [],
    };
  }
}

function writeKeysStore(store: McpKeysStore): void {
  ensureDataDir();
  const payload = JSON.stringify(store, null, 2);
  const tmpFile = `${KEYS_FILE}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpFile, payload, "utf8");
    fs.renameSync(tmpFile, KEYS_FILE);
  } catch {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup failure
    }
    fs.writeFileSync(KEYS_FILE, payload, "utf8");
  }
}

function toPublicKey(k: StoredMcpKey): PublicMcpKey {
  return {
    id: k.id,
    ownerId: k.ownerId,
    name: k.name,
    prefix: k.prefix,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    revokedAt: k.revokedAt,
    active: !k.revokedAt,
  };
}

function rowToPublicKey(row: SupabaseApiKeyRow): PublicMcpKey {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    prefix: row.prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    active: !row.revoked_at,
  };
}

function canUseSupabaseKeys(): boolean {
  const cfg = getSupabaseConfig();
  return Boolean(cfg && cfg.isServiceRole);
}

export function listMcpKeys(): PublicMcpKey[] {
  const store = readKeysStore();
  return store.keys.map(toPublicKey);
}

export async function listMcpKeysAsync(): Promise<PublicMcpKey[]> {
  if (canUseSupabaseKeys()) {
    const res = await supabaseRest<SupabaseApiKeyRow[]>("api_keys", {
      query: "select=*&order=created_at.desc&limit=100",
    });
    if (res.ok && Array.isArray(res.data)) {
      return res.data.map(rowToPublicKey);
    }
  }
  return listMcpKeys();
}

export function getMcpAuthStatus(): {
  hasEnvMcpToken: boolean;
  hasEnvAppAccessKey: boolean;
  activeGeneratedKeysCount: number;
  isAuthRequired: boolean;
  isProduction: boolean;
  storageBackend: "supabase" | "local_file";
} {
  const isProduction = process.env.NODE_ENV === "production";
  const hasEnvMcpToken = Boolean(process.env.MCP_API_TOKEN?.trim());
  const hasEnvAppAccessKey = Boolean(process.env.APP_ACCESS_KEY?.trim());
  const activeGeneratedKeysCount = readKeysStore().keys.filter((k) => !k.revokedAt).length;
  const isAuthRequired =
    hasEnvMcpToken || hasEnvAppAccessKey || activeGeneratedKeysCount > 0 || isProduction;

  return {
    hasEnvMcpToken,
    hasEnvAppAccessKey,
    activeGeneratedKeysCount,
    isAuthRequired,
    isProduction,
    storageBackend: canUseSupabaseKeys() ? "supabase" : "local_file",
  };
}

export async function createMcpKey(
  rawName?: string,
  options?: { ownerId?: string },
): Promise<{
  key: PublicMcpKey;
  plaintextToken: string;
}> {
  const cleanName =
    String(rawName || "").trim().slice(0, 60) ||
    `API Key ${new Date().toISOString().slice(0, 10)}`;

  return withKeysLock(async () => {
    const plaintextToken = `sb_mcp_${randomBytes(24).toString("hex")}`;
    const nowISO = new Date().toISOString();
    const ownerId = normalizeOwnerId(options?.ownerId);
    const record: StoredMcpKey = {
      id: `mcpk_${Date.now()}_${randomBytes(3).toString("hex")}`,
      ownerId,
      name: cleanName,
      prefix: `${plaintextToken.slice(0, 14)}...`,
      tokenHash: hashApiKeyToken(plaintextToken),
      createdAt: nowISO,
      lastUsedAt: null,
      revokedAt: null,
    };

    // Persist to Supabase api_keys when service-role key is configured
    if (canUseSupabaseKeys()) {
      await supabaseRest("api_keys", {
        method: "POST",
        body: {
          id: record.id,
          owner_id: record.ownerId,
          name: record.name,
          prefix: record.prefix,
          token_hash: record.tokenHash,
          created_at: record.createdAt,
        },
      });
    }

    // Also mirror in local file store for zero-latency local verification & fallback
    const store = readKeysStore();
    store.keys = [record, ...store.keys].slice(0, MAX_KEYS);
    store.updatedAt = nowISO;
    writeKeysStore(store);

    return {
      key: toPublicKey(record),
      plaintextToken,
    };
  });
}

export async function deleteMcpKey(id: string): Promise<{
  deleted: boolean;
  keys: PublicMcpKey[];
}> {
  const targetId = String(id || "").trim();
  return withKeysLock(async () => {
    let deleted = false;
    const nowISO = new Date().toISOString();

    if (canUseSupabaseKeys()) {
      const res = await supabaseRest("api_keys", {
        method: "PATCH",
        query: `id=eq.${encodeURIComponent(targetId)}`,
        body: { revoked_at: nowISO },
      });
      if (res.ok) deleted = true;
    }

    const store = readKeysStore();
    const before = store.keys.length;
    store.keys = store.keys.filter((k) => k.id !== targetId);
    if (store.keys.length !== before) {
      deleted = true;
      store.updatedAt = nowISO;
      writeKeysStore(store);
    }

    const keys = await listMcpKeysAsync();
    return { deleted, keys };
  });
}

/**
 * Extracts an API token strictly from HTTP headers (Authorization: Bearer, x-mcp-token, x-api-key).
 * Never reads tokens or owner_id from request body or AI arguments.
 */
export function extractApiTokenFromRequest(req: Request): string {
  const authHeader = req.headers.get("authorization")?.trim();
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    if (match?.[1]) return match[1].trim();
  }
  const mcpHeader = req.headers.get("x-mcp-token")?.trim();
  if (mcpHeader) return mcpHeader;
  const apiKeyHeader = req.headers.get("x-api-key")?.trim();
  if (apiKeyHeader) return apiKeyHeader;
  return "";
}

/**
 * Synchronous token check (local file + env vars) for backwards compatibility.
 */
export function verifyMcpToken(providedToken: string): {
  authorized: boolean;
  reason?: "unconfigured_prod" | "invalid_token";
  matchedBy?: "env_mcp_token" | "env_app_key" | "generated_key" | "dev_open";
  keyId?: string;
  ownerId?: string;
} {
  const isProd = process.env.NODE_ENV === "production";
  const envMcpToken = process.env.MCP_API_TOKEN?.trim() || "";
  const envAppKey = process.env.APP_ACCESS_KEY?.trim() || "";
  const store = readKeysStore();
  const activeKeys = store.keys.filter((k) => !k.revokedAt);

  const hasAnyConfiguredSecret =
    Boolean(envMcpToken) || Boolean(envAppKey) || activeKeys.length > 0;

  const token = String(providedToken || "").trim();

  if (!hasAnyConfiguredSecret) {
    if (isProd) {
      return { authorized: false, reason: "unconfigured_prod" };
    }
    // Never accept an explicitly provided revoked/invalid token even in local dev!
    if (token) {
      return { authorized: false, reason: "invalid_token" };
    }
    return {
      authorized: true,
      matchedBy: "dev_open",
      ownerId: store.defaultOwnerId,
    };
  }

  if (!token) {
    return { authorized: false, reason: "invalid_token" };
  }

  if (envMcpToken && constantTimeTokenMatch(token, envMcpToken)) {
    return {
      authorized: true,
      matchedBy: "env_mcp_token",
      ownerId: store.defaultOwnerId,
    };
  }
  if (envAppKey && constantTimeTokenMatch(token, envAppKey)) {
    return {
      authorized: true,
      matchedBy: "env_app_key",
      ownerId: store.defaultOwnerId,
    };
  }

  const providedHash = hashApiKeyToken(token);
  for (const key of activeKeys) {
    if (constantTimeHexMatch(providedHash, key.tokenHash)) {
      try {
        const nowISO = new Date().toISOString();
        key.lastUsedAt = nowISO;
        store.updatedAt = nowISO;
        writeKeysStore(store);
      } catch {
        // Non-fatal
      }
      return {
        authorized: true,
        matchedBy: "generated_key",
        keyId: key.id,
        ownerId: key.ownerId,
      };
    }
  }

  return { authorized: false, reason: "invalid_token" };
}

/**
 * Authoritative async server-side owner resolution:
 * Resolves fixed owner_id from hashed key in Supabase api_keys (if configured)
 * or local hashed key store / env tokens. Never accepts owner_id from client/AI.
 */
export async function resolveOwnerFromToken(
  providedToken: string,
): Promise<{
  authorized: boolean;
  reason?: "unconfigured_prod" | "invalid_token";
  owner: ResolvedOwner | null;
}> {
  const token = String(providedToken || "").trim();

  // 1. Check Supabase api_keys first when service-role is configured
  if (token && canUseSupabaseKeys()) {
    const tokenHash = hashApiKeyToken(token);
    const res = await supabaseRest<SupabaseApiKeyRow[]>("api_keys", {
      query: `select=id,owner_id,name,prefix,token_hash,created_at,last_used_at,revoked_at&token_hash=eq.${encodeURIComponent(tokenHash)}&revoked_at=is.null&limit=1`,
    });
    if (res.ok && Array.isArray(res.data) && res.data.length === 1) {
      const row = res.data[0];
      if (constantTimeHexMatch(tokenHash, row.token_hash)) {
        // Touch last_used_at asynchronously (non-blocking)
        void supabaseRest("api_keys", {
          method: "PATCH",
          query: `id=eq.${encodeURIComponent(row.id)}`,
          body: { last_used_at: new Date().toISOString() },
        });
        return {
          authorized: true,
          owner: {
            ownerId: row.owner_id,
            keyId: row.id,
            keyName: row.name,
            matchedBy: "supabase_api_key",
          },
        };
      }
    }
  }

  // 2. Fall back to local hashed key store & env tokens
  const local = verifyMcpToken(token);
  if (!local.authorized || !local.ownerId) {
    return {
      authorized: false,
      reason: local.reason || "invalid_token",
      owner: null,
    };
  }

  return {
    authorized: true,
    owner: {
      ownerId: local.ownerId,
      keyId: local.keyId ?? null,
      keyName: null,
      matchedBy: local.matchedBy || "generated_key",
    },
  };
}

export async function resolveOwnerFromRequest(req: Request): Promise<{
  authorized: boolean;
  reason?: "unconfigured_prod" | "invalid_token";
  owner: ResolvedOwner | null;
}> {
  const token = extractApiTokenFromRequest(req);
  return resolveOwnerFromToken(token);
}
