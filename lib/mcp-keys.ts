import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SCRAPER_DATA_DIR } from "./scraper-store";

export interface StoredMcpKey {
  id: string;
  name: string;
  prefix: string;
  tokenHash: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface PublicMcpKey {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  active: boolean;
}

interface McpKeysStore {
  version: number;
  updatedAt: string;
  keys: StoredMcpKey[];
}

const KEYS_FILE = path.join(SCRAPER_DATA_DIR, "mcp_keys.json");
const MAX_KEYS = 50;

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

function hashToken(token: string): string {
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

function readKeysStore(): McpKeysStore {
  try {
    if (!fs.existsSync(KEYS_FILE)) {
      return { version: 1, updatedAt: new Date().toISOString(), keys: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(KEYS_FILE, "utf8")) as Partial<McpKeysStore>;
    return {
      version: typeof parsed.version === "number" ? parsed.version : 1,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
      keys: Array.isArray(parsed.keys) ? parsed.keys : [],
    };
  } catch {
    return { version: 1, updatedAt: new Date().toISOString(), keys: [] };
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
    name: k.name,
    prefix: k.prefix,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    revokedAt: k.revokedAt,
    active: !k.revokedAt,
  };
}

export function listMcpKeys(): PublicMcpKey[] {
  const store = readKeysStore();
  return store.keys.map(toPublicKey);
}

export function getMcpAuthStatus(): {
  hasEnvMcpToken: boolean;
  hasEnvAppAccessKey: boolean;
  activeGeneratedKeysCount: number;
  isAuthRequired: boolean;
  isProduction: boolean;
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
  };
}

export async function createMcpKey(rawName?: string): Promise<{
  key: PublicMcpKey;
  plaintextToken: string;
}> {
  const cleanName =
    String(rawName || "").trim().slice(0, 60) ||
    `MCP Key ${new Date().toISOString().slice(0, 10)}`;

  return withKeysLock(() => {
    const store = readKeysStore();
    const plaintextToken = `sb_mcp_${randomBytes(24).toString("hex")}`;
    const nowISO = new Date().toISOString();

    const record: StoredMcpKey = {
      id: `mcpk_${Date.now()}_${randomBytes(3).toString("hex")}`,
      name: cleanName,
      prefix: `${plaintextToken.slice(0, 14)}...`,
      tokenHash: hashToken(plaintextToken),
      createdAt: nowISO,
      lastUsedAt: null,
      revokedAt: null,
    };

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
  return withKeysLock(() => {
    const store = readKeysStore();
    const before = store.keys.length;
    store.keys = store.keys.filter((k) => k.id !== targetId);
    const deleted = store.keys.length !== before;
    if (deleted) {
      store.updatedAt = new Date().toISOString();
      writeKeysStore(store);
    }
    return {
      deleted,
      keys: store.keys.map(toPublicKey),
    };
  });
}

/**
 * Verifies an incoming MCP token against:
 * 1. Environment MCP_API_TOKEN (or APP_ACCESS_KEY fallback)
 * 2. Active generated keys stored in mcp_keys.json (updates lastUsedAt on match)
 */
export function verifyMcpToken(providedToken: string): {
  authorized: boolean;
  reason?: "unconfigured_prod" | "invalid_token";
  matchedBy?: "env_mcp_token" | "env_app_key" | "generated_key" | "dev_open";
  keyId?: string;
} {
  const isProd = process.env.NODE_ENV === "production";
  const envMcpToken = process.env.MCP_API_TOKEN?.trim() || "";
  const envAppKey = process.env.APP_ACCESS_KEY?.trim() || "";
  const store = readKeysStore();
  const activeKeys = store.keys.filter((k) => !k.revokedAt);

  const hasAnyConfiguredSecret =
    Boolean(envMcpToken) || Boolean(envAppKey) || activeKeys.length > 0;

  if (!hasAnyConfiguredSecret) {
    if (isProd) {
      return { authorized: false, reason: "unconfigured_prod" };
    }
    return { authorized: true, matchedBy: "dev_open" };
  }

  const token = String(providedToken || "").trim();
  if (!token) {
    return { authorized: false, reason: "invalid_token" };
  }

  if (envMcpToken && constantTimeTokenMatch(token, envMcpToken)) {
    return { authorized: true, matchedBy: "env_mcp_token" };
  }
  if (envAppKey && constantTimeTokenMatch(token, envAppKey)) {
    return { authorized: true, matchedBy: "env_app_key" };
  }

  const providedHash = hashToken(token);
  for (const key of activeKeys) {
    if (constantTimeHexMatch(providedHash, key.tokenHash)) {
      // Touch lastUsedAt best-effort
      try {
        const nowISO = new Date().toISOString();
        key.lastUsedAt = nowISO;
        store.updatedAt = nowISO;
        writeKeysStore(store);
      } catch {
        // Non-fatal
      }
      return { authorized: true, matchedBy: "generated_key", keyId: key.id };
    }
  }

  return { authorized: false, reason: "invalid_token" };
}
