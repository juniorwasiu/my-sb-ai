"use client";

import * as React from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface PublicMcpKey {
  id: string;
  ownerId?: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  active: boolean;
}

interface McpAuthStatus {
  hasEnvMcpToken: boolean;
  hasEnvAppAccessKey: boolean;
  activeGeneratedKeysCount: number;
  isAuthRequired: boolean;
  isProduction: boolean;
}

interface McpToolMeta {
  name: string;
  description: string;
}

interface McpResourceMeta {
  uri: string;
  name: string;
  description: string;
  mimeType?: string;
}

interface McpPromptMeta {
  name: string;
  description: string;
}

interface McpKeysApiResponse {
  ok: boolean;
  error?: string;
  auth?: McpAuthStatus;
  keys?: PublicMcpKey[];
  server?: {
    name: string;
    version: string;
    protocolVersions: string[];
    toolCount: number;
    resourceCount: number;
    promptCount: number;
    tools: McpToolMeta[];
    resources: McpResourceMeta[];
    prompts: McpPromptMeta[];
  };
}

interface LiveTestResult {
  ok: boolean;
  httpStatus: number;
  protocolVersion?: string;
  toolCount?: number;
  scraperSummary?: string;
  error?: string;
  latencyMs: number;
}

type ClientTab = "remote" | "claude" | "cursor" | "curl" | "coolify";

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const PRODUCTION_BASE_URL = "https://ai.socialxchange.xyz";
const LOCAL_BASE_URL = "http://localhost:3000";

export default function McpSetupPage() {
  const [data, setData] = React.useState<McpKeysApiResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);

  const [keyName, setKeyName] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [newlyCreatedToken, setNewlyCreatedToken] = React.useState<string | null>(null);
  const [newlyCreatedName, setNewlyCreatedName] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const [baseUrl, setBaseUrl] = React.useState(PRODUCTION_BASE_URL);
  const [activeClientTab, setActiveClientTab] = React.useState<ClientTab>("remote");
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [toolSearch, setToolSearch] = React.useState("");

  const [testToken, setTestToken] = React.useState("");
  const [testing, setTesting] = React.useState(false);
  const [testResult, setTestResult] = React.useState<LiveTestResult | null>(null);

  React.useEffect(() => {
    try {
      const origin = window.location?.origin;
      if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
        setBaseUrl(origin);
      }
    } catch {
      // Ignore
    }
  }, []);

  const fetchKeysAndMeta = React.useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const res = await fetch("/api/mcp/keys", { cache: "no-store" });
      const json = (await res.json()) as McpKeysApiResponse;
      setData(json);
    } catch {
      setData({ ok: false, error: "Could not load MCP key status." });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    void fetchKeysAndMeta();
  }, [fetchKeysAndMeta]);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleGenerateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setNotice(null);
    try {
      const res = await fetch("/api/mcp/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: keyName.trim() || undefined }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        key?: PublicMcpKey;
        plaintextToken?: string;
        auth?: McpAuthStatus;
        keys?: PublicMcpKey[];
      };
      if (!res.ok || !json.ok || !json.plaintextToken) {
        setNotice({
          type: "error",
          message: json.error || "Failed to generate MCP key.",
        });
        return;
      }
      setNewlyCreatedToken(json.plaintextToken);
      setNewlyCreatedName(json.key?.name || "New MCP Key");
      setTestToken(json.plaintextToken);
      setKeyName("");
      setData((prev) =>
        prev
          ? {
              ...prev,
              auth: json.auth ?? prev.auth,
              keys: json.keys ?? prev.keys,
            }
          : prev,
      );
      setNotice({
        type: "success",
        message: `Generated key "${json.key?.name || "MCP Key"}". It is active right now and pre-filled into all configs below.`,
      });
    } catch {
      setNotice({
        type: "error",
        message: "Network error while generating MCP key.",
      });
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteKey = async (key: PublicMcpKey) => {
    setDeletingId(key.id);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/mcp/keys?id=${encodeURIComponent(key.id)}`,
        { method: "DELETE" },
      );
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        auth?: McpAuthStatus;
        keys?: PublicMcpKey[];
      };
      if (!res.ok || !json.ok) {
        setNotice({
          type: "error",
          message: json.error || "Could not revoke key.",
        });
        return;
      }
      setData((prev) =>
        prev
          ? {
              ...prev,
              auth: json.auth ?? prev.auth,
              keys: json.keys ?? prev.keys,
            }
          : prev,
      );
      setNotice({
        type: "success",
        message: `Revoked and deleted key "${key.name}".`,
      });
    } catch {
      setNotice({
        type: "error",
        message: "Network error while deleting key.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleRunLiveTest = async () => {
    setTesting(true);
    setTestResult(null);
    const started = performance.now();
    try {
      const tokenToUse = (testToken || newlyCreatedToken || "").trim();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (tokenToUse) {
        headers.Authorization = `Bearer ${tokenToUse}`;
      }

      const initRes = await fetch("/api/mcp", {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "mcp-web-tester", version: "1.0.0" },
          },
        }),
      });

      const initJson = (await initRes.json().catch(() => ({}))) as {
        result?: { protocolVersion?: string };
        error?: { message?: string };
      };

      if (!initRes.ok || initJson.error) {
        setTestResult({
          ok: false,
          httpStatus: initRes.status,
          error:
            initJson.error?.message ||
            `HTTP ${initRes.status} from /api/mcp. Generate or paste an active key above.`,
          latencyMs: Math.round(performance.now() - started),
        });
        return;
      }

      const [listRes, statusRes] = await Promise.all([
        fetch("/api/mcp", {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/list",
            params: {},
          }),
        }).then((r) => r.json()),
        fetch("/api/mcp", {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "get_scraper_status", arguments: {} },
          }),
        }).then((r) => r.json()),
      ]);

      const toolsList = (listRes as { result?: { tools?: unknown[] } })?.result?.tools;
      const statusText = (
        statusRes as { result?: { content?: Array<{ text?: string }> } }
      )?.result?.content?.[0]?.text;

      let scraperSummary = "Scraper reachable";
      if (statusText) {
        try {
          const parsed = JSON.parse(statusText) as {
            running?: boolean;
            live_count?: number;
            upcoming_count?: number;
            total_result_matches?: number;
          };
          scraperSummary = `Scraper ${parsed.running ? "running" : "idle"} | ${parsed.live_count ?? 0} live | ${parsed.upcoming_count ?? 0} upcoming | ${parsed.total_result_matches ?? 0} 7-day results`;
        } catch {
          scraperSummary = statusText.slice(0, 120);
        }
      }

      setTestResult({
        ok: true,
        httpStatus: 200,
        protocolVersion: initJson.result?.protocolVersion || "2025-03-26",
        toolCount: Array.isArray(toolsList) ? toolsList.length : 0,
        scraperSummary,
        latencyMs: Math.round(performance.now() - started),
      });

      // Refresh keys list so "Last Used" updates right away
      void fetchKeysAndMeta(false);
    } catch {
      setTestResult({
        ok: false,
        httpStatus: 0,
        error: "Network error while contacting /api/mcp.",
        latencyMs: Math.round(performance.now() - started),
      });
    } finally {
      setTesting(false);
    }
  };

  const cleanBaseUrl = baseUrl.trim().replace(/\/+$/, "") || PRODUCTION_BASE_URL;
  const mcpEndpointUrl = `${cleanBaseUrl}/api/mcp`;
  const activeTokenForSnippet =
    (newlyCreatedToken || testToken).trim() || "YOUR_GENERATED_MCP_KEY";

  const remoteHttpConfig = JSON.stringify(
    {
      mcpServers: {
        "my-sb-ai": {
          url: mcpEndpointUrl,
          headers: {
            Authorization: `Bearer ${activeTokenForSnippet}`,
          },
        },
      },
    },
    null,
    2,
  );

  const claudeStdioConfig = JSON.stringify(
    {
      mcpServers: {
        "my-sb-ai": {
          command: "node",
          args: [
            "--no-warnings",
            "C:\\Users\\HP\\Documents\\sb\\my ai\\mcp\\stdio-server.ts",
          ],
        },
      },
    },
    null,
    2,
  );

  const claudeRemoteConfig = JSON.stringify(
    {
      mcpServers: {
        "my-sb-ai-remote": {
          command: "npx",
          args: [
            "-y",
            "mcp-remote",
            mcpEndpointUrl,
            "--header",
            `Authorization: Bearer ${activeTokenForSnippet}`,
          ],
        },
      },
    },
    null,
    2,
  );

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        "my-sb-ai": {
          url: mcpEndpointUrl,
          headers: {
            Authorization: `Bearer ${activeTokenForSnippet}`,
          },
        },
      },
    },
    null,
    2,
  );

  const curlSnippet = `curl -s -X POST "${mcpEndpointUrl}" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${activeTokenForSnippet}" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;

  const keys = data?.keys ?? [];
  const auth = data?.auth;
  const server = data?.server;

  const filteredTools = React.useMemo(() => {
    const all = server?.tools ?? [];
    const q = toolSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q),
    );
  }, [server?.tools, toolSearch]);

  return (
    <div className="flex min-h-dvh flex-col overflow-x-hidden bg-background pb-20 text-foreground md:pb-6">
      {/* Sticky Header */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold sm:text-base">
            <KeyRound className="size-4 shrink-0 text-primary" />
            <span className="truncate">MCP Keys &amp; Setup</span>
          </div>
          <div className="hidden md:flex">
            <AppNav />
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void fetchKeysAndMeta(true)}
          disabled={refreshing}
          className="h-8 gap-1.5 px-2.5 text-xs"
        >
          <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </Button>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-3 py-4 sm:px-4">
        {/* Hero Overview */}
        <section className="rounded-2xl border border-zinc-200 bg-card p-4 shadow-sm sm:p-5 dark:border-zinc-800">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                  <Server className="size-3" />
                  {server?.name || "my-sb-ai-mcp"} v{server?.version || "1.0.0"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="size-3" />
                  {auth?.isAuthRequired ? "Token Auth Active" : "Local Dev Mode"}
                </span>
              </div>
              <h1 className="text-lg font-bold tracking-tight sm:text-xl">
                Connect Every Tool to Your Own MCP Client
              </h1>
              <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
                Generate a personal MCP API key below and connect Antigravity, Claude
                Desktop, Cursor, or any Streamable HTTP MCP client directly to your
                vFootball scraper, Pattern Lab, SportyBet booker, booking tracker, and
                HTML mailer using your own MCP subscription instead of paying for extra
                API keys in the web chat.
              </p>
            </div>

            <div className="grid shrink-0 grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-zinc-200 bg-muted/30 px-3 py-2 dark:border-zinc-800">
                <div className="font-mono text-lg font-bold text-primary">
                  {server?.toolCount ?? 15}
                </div>
                <div className="text-[10px] text-muted-foreground">Tools</div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-muted/30 px-3 py-2 dark:border-zinc-800">
                <div className="font-mono text-lg font-bold">
                  {server?.resourceCount ?? 4}
                </div>
                <div className="text-[10px] text-muted-foreground">Resources</div>
              </div>
              <div className="rounded-xl border border-zinc-200 bg-muted/30 px-3 py-2 dark:border-zinc-800">
                <div className="font-mono text-lg font-bold">
                  {server?.promptCount ?? 7}
                </div>
                <div className="text-[10px] text-muted-foreground">Prompts</div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 1: Key Generation & Management */}
        <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-card p-4 shadow-sm sm:p-5 dark:border-zinc-800">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-sm font-bold sm:text-base">
              <KeyRound className="size-4 text-primary" />
              <span>1. Generate &amp; Manage MCP API Keys</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Keys are hashed with SHA-256 on disk in your persistent scraper data
              folder and work immediately with zero server restart.
            </p>
          </div>

          <form
            onSubmit={(e) => void handleGenerateKey(e)}
            className="flex flex-col gap-2 sm:flex-row sm:items-center"
          >
            <Input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="Key label (e.g. Antigravity Laptop, Claude Desktop, Cursor)"
              className="h-10 flex-1 text-sm sm:h-9"
              disabled={creating}
            />
            <Button
              type="submit"
              size="sm"
              disabled={creating}
              className="h-10 w-full shrink-0 gap-1.5 px-4 text-xs font-semibold sm:h-9 sm:w-auto"
            >
              {creating ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Plus className="size-3.5" />
              )}
              <span>Generate New MCP Key</span>
            </Button>
          </form>

          {notice && (
            <div
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                notice.type === "success"
                  ? "border-emerald-400/70 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300"
              }`}
            >
              {notice.type === "success" ? (
                <CheckCircle2 className="size-4 shrink-0" />
              ) : (
                <XCircle className="size-4 shrink-0" />
              )}
              <span>{notice.message}</span>
            </div>
          )}

          {/* Newly Generated Plaintext Key Banner */}
          {newlyCreatedToken && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-emerald-400/80 bg-emerald-500/10 p-3.5 shadow-md shadow-emerald-500/15 dark:border-emerald-600/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                  <Sparkles className="size-4 shrink-0" />
                  <span>
                    Save Your New Key Now ({newlyCreatedName || "MCP Key"}): shown once
                    only
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText("new-key", newlyCreatedToken)}
                  className="h-8 gap-1.5 border-emerald-500/40 bg-background text-xs font-semibold"
                >
                  {copiedId === "new-key" ? (
                    <Check className="size-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  <span>{copiedId === "new-key" ? "Copied Key" : "Copy Key"}</span>
                </Button>
              </div>
              <div className="overflow-x-auto rounded-lg border border-emerald-500/30 bg-background/90 px-3 py-2 font-mono text-xs font-bold tracking-wide text-foreground select-all">
                {newlyCreatedToken}
              </div>
              <div className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90">
                This key is already pre-filled into the setup configs and live tester
                below.
              </div>
            </div>
          )}

          {/* Stored Keys List */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
              <span>Active Generated Keys ({keys.length})</span>
              {auth?.hasEnvMcpToken && (
                <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                  + MCP_API_TOKEN env var also active
                </span>
              )}
            </div>

            {loading ? (
              <div className="rounded-xl border border-zinc-200 bg-muted/20 p-4 text-center text-xs text-muted-foreground dark:border-zinc-800">
                Loading keys...
              </div>
            ) : keys.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300 bg-muted/20 p-5 text-center text-xs text-muted-foreground dark:border-zinc-700">
                No generated keys yet. Click &quot;Generate New MCP Key&quot; above to
                create your first instant key.
              </div>
            ) : (
              <div className="divide-y rounded-xl border border-zinc-200 bg-background/60 dark:border-zinc-800">
                {keys.map((k) => (
                  <div
                    key={k.id}
                    className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {k.name}
                        </span>
                        <span className="rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                          {k.prefix}
                        </span>
                        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                          Active
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                        {k.ownerId && (
                          <span className="font-mono">
                            Owner: {k.ownerId.slice(0, 8)}...
                          </span>
                        )}
                        <span>Created: {formatDateTime(k.createdAt)}</span>
                        <span>Last used: {formatDateTime(k.lastUsedAt)}</span>
                      </div>
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={deletingId === k.id}
                      onClick={() => void handleDeleteKey(k)}
                      className="h-8 w-full shrink-0 gap-1.5 text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 sm:w-auto dark:text-rose-400"
                    >
                      {deletingId === k.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="size-3.5" />
                      )}
                      <span>Revoke</span>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Section 2: Built-in Live Connection Tester */}
        <section className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-card p-4 shadow-sm sm:p-5 dark:border-zinc-800">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-sm font-bold sm:text-base">
              <Play className="size-4 text-emerald-500" />
              <span>2. Test Your Live MCP Connection</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Runs real JSON-RPC 2.0 calls (`initialize`, `tools/list`, and
              `get_scraper_status`) against `/api/mcp` using your key right now.
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="password"
              value={testToken}
              onChange={(e) => setTestToken(e.target.value)}
              placeholder="Paste MCP key to test (auto-filled after generating)"
              className="h-10 flex-1 font-mono text-xs sm:h-9"
              disabled={testing}
            />
            <Button
              type="button"
              size="sm"
              onClick={() => void handleRunLiveTest()}
              disabled={testing}
              className="h-10 w-full shrink-0 gap-1.5 px-4 text-xs font-semibold sm:h-9 sm:w-auto"
            >
              {testing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5" />
              )}
              <span>Run Live MCP Test</span>
            </Button>
          </div>

          {testResult && (
            <div
              className={`flex flex-col gap-1.5 rounded-xl border p-3 text-xs ${
                testResult.ok
                  ? "border-emerald-400/80 bg-emerald-500/10 text-emerald-900 shadow-sm shadow-emerald-500/15 dark:border-emerald-600/80 dark:text-emerald-200"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-300"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  {testResult.ok ? (
                    <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <XCircle className="size-4 text-rose-600 dark:text-rose-400" />
                  )}
                  {testResult.ok
                    ? "MCP Connection Verified (200 OK)"
                    : `MCP Connection Failed (HTTP ${testResult.httpStatus})`}
                </span>
                <span className="font-mono text-[11px] opacity-80">
                  {testResult.latencyMs}ms
                </span>
              </div>
              {testResult.ok ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
                  <span>Protocol: {testResult.protocolVersion}</span>
                  <span>Tools Ready: {testResult.toolCount}</span>
                  <span>{testResult.scraperSummary}</span>
                </div>
              ) : (
                <div className="text-xs">{testResult.error}</div>
              )}
            </div>
          )}
        </section>

        {/* Section 3: Full Client Setup Instructions */}
        <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-card p-4 shadow-sm sm:p-5 dark:border-zinc-800">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2 text-sm font-bold sm:text-base">
                <Terminal className="size-4 text-primary" />
                <span>3. Step-by-Step Client Setup Instructions</span>
              </div>
              <p className="text-xs text-muted-foreground">
                Change the Server Base URL below to your Coolify domain (for remote
                access) or keep localhost for this PC.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
              <label
                htmlFor="mcp-base-url"
                className="shrink-0 text-xs font-semibold text-muted-foreground"
              >
                Server Base URL:
              </label>
              <Input
                id="mcp-base-url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://ai.socialxchange.xyz"
                className="h-9 flex-1 font-mono text-xs"
              />
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={cleanBaseUrl === PRODUCTION_BASE_URL ? "default" : "outline"}
                  onClick={() => setBaseUrl(PRODUCTION_BASE_URL)}
                  className="h-8 px-2.5 text-[11px]"
                >
                  Production
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={cleanBaseUrl === LOCAL_BASE_URL ? "default" : "outline"}
                  onClick={() => setBaseUrl(LOCAL_BASE_URL)}
                  className="h-8 px-2.5 text-[11px]"
                >
                  Localhost
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground dark:border-zinc-800">
              <span>
                MCP Endpoint: <strong className="text-foreground">{mcpEndpointUrl}</strong>
              </span>
              <button
                type="button"
                onClick={() => void copyText("mcp-url", mcpEndpointUrl)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-muted"
              >
                {copiedId === "mcp-url" ? (
                  <Check className="size-3 text-emerald-500" />
                ) : (
                  <Copy className="size-3" />
                )}
                <span>{copiedId === "mcp-url" ? "Copied URL" : "Copy URL"}</span>
              </button>
            </div>
          </div>

          {/* Client Selector Tabs */}
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto rounded-xl border border-zinc-200 bg-muted/30 p-1.5 dark:border-zinc-800">
            {(
              [
                { id: "remote", label: "Antigravity / Remote HTTP" },
                { id: "claude", label: "Claude Desktop" },
                { id: "cursor", label: "Cursor / Windsurf" },
                { id: "curl", label: "cURL / Terminal" },
                { id: "coolify", label: "Coolify Guide" },
              ] as const
            ).map((tab) => (
              <Button
                key={tab.id}
                type="button"
                size="sm"
                variant={activeClientTab === tab.id ? "default" : "ghost"}
                onClick={() => setActiveClientTab(tab.id)}
                className="h-8 shrink-0 px-3 text-xs"
              >
                {tab.label}
              </Button>
            ))}
          </div>

          {activeClientTab === "remote" && (
            <div className="flex flex-col gap-3">
              <ol className="list-decimal space-y-1.5 pl-5 text-xs text-muted-foreground">
                <li>
                  Generate an MCP key in Step 1 above (or use your `MCP_API_TOKEN`
                  environment variable).
                </li>
                <li>
                  Open your MCP client settings (Antigravity MCP config or any
                  Streamable HTTP MCP client).
                </li>
                <li>
                  Paste the JSON below and restart or reload your MCP servers. All 15
                  tools, 4 resources, and 7 prompts will appear immediately.
                </li>
              </ol>

              <div className="relative rounded-xl border border-zinc-200 bg-zinc-950 p-3.5 text-zinc-100 dark:border-zinc-800">
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-zinc-800 pb-2 text-[11px] text-zinc-400">
                  <span className="font-mono">mcp_config.json (Streamable HTTP)</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void copyText("remote-cfg", remoteHttpConfig)}
                    className="h-7 gap-1 px-2.5 text-[11px]"
                  >
                    {copiedId === "remote-cfg" ? (
                      <Check className="size-3 text-emerald-500" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                    <span>{copiedId === "remote-cfg" ? "Copied" : "Copy JSON"}</span>
                  </Button>
                </div>
                <pre className="overflow-x-auto font-mono text-xs leading-relaxed">
                  {remoteHttpConfig}
                </pre>
              </div>
            </div>
          )}

          {activeClientTab === "claude" && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <div className="text-xs font-semibold">
                  Option A: Local Stdio (Best on this Windows PC, zero HTTP latency)
                </div>
                <p className="text-xs text-muted-foreground">
                  Open <code className="rounded bg-muted px-1.5 py-0.5">%APPDATA%\Claude\claude_desktop_config.json</code> and paste:
                </p>
                <div className="rounded-xl border border-zinc-200 bg-zinc-950 p-3.5 text-zinc-100 dark:border-zinc-800">
                  <div className="mb-2 flex items-center justify-between gap-2 border-b border-zinc-800 pb-2 text-[11px] text-zinc-400">
                    <span className="font-mono">claude_desktop_config.json (Local Stdio)</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void copyText("claude-stdio", claudeStdioConfig)}
                      className="h-7 gap-1 px-2.5 text-[11px]"
                    >
                      {copiedId === "claude-stdio" ? (
                        <Check className="size-3 text-emerald-500" />
                      ) : (
                        <Copy className="size-3" />
                      )}
                      <span>{copiedId === "claude-stdio" ? "Copied" : "Copy JSON"}</span>
                    </Button>
                  </div>
                  <pre className="overflow-x-auto font-mono text-xs leading-relaxed">
                    {claudeStdioConfig}
                  </pre>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="text-xs font-semibold">
                  Option B: Remote Coolify Server via `mcp-remote`
                </div>
                <div className="rounded-xl border border-zinc-200 bg-zinc-950 p-3.5 text-zinc-100 dark:border-zinc-800">
                  <div className="mb-2 flex items-center justify-between gap-2 border-b border-zinc-800 pb-2 text-[11px] text-zinc-400">
                    <span className="font-mono">claude_desktop_config.json (Remote HTTP)</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void copyText("claude-remote", claudeRemoteConfig)}
                      className="h-7 gap-1 px-2.5 text-[11px]"
                    >
                      {copiedId === "claude-remote" ? (
                        <Check className="size-3 text-emerald-500" />
                      ) : (
                        <Copy className="size-3" />
                      )}
                      <span>{copiedId === "claude-remote" ? "Copied" : "Copy JSON"}</span>
                    </Button>
                  </div>
                  <pre className="overflow-x-auto font-mono text-xs leading-relaxed">
                    {claudeRemoteConfig}
                  </pre>
                </div>
              </div>
            </div>
          )}

          {activeClientTab === "cursor" && (
            <div className="flex flex-col gap-3">
              <p className="text-xs text-muted-foreground">
                Open Cursor Settings -&gt; MCP Servers (or <code className="rounded bg-muted px-1.5 py-0.5">.cursor/mcp.json</code>) and paste:
              </p>
              <div className="rounded-xl border border-zinc-200 bg-zinc-950 p-3.5 text-zinc-100 dark:border-zinc-800">
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-zinc-800 pb-2 text-[11px] text-zinc-400">
                  <span className="font-mono">.cursor/mcp.json</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void copyText("cursor-cfg", cursorConfig)}
                    className="h-7 gap-1 px-2.5 text-[11px]"
                  >
                    {copiedId === "cursor-cfg" ? (
                      <Check className="size-3 text-emerald-500" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                    <span>{copiedId === "cursor-cfg" ? "Copied" : "Copy JSON"}</span>
                  </Button>
                </div>
                <pre className="overflow-x-auto font-mono text-xs leading-relaxed">
                  {cursorConfig}
                </pre>
              </div>
            </div>
          )}

          {activeClientTab === "curl" && (
            <div className="flex flex-col gap-3">
              <p className="text-xs text-muted-foreground">
                Verify your remote or local MCP endpoint directly from any terminal:
              </p>
              <div className="rounded-xl border border-zinc-200 bg-zinc-950 p-3.5 text-zinc-100 dark:border-zinc-800">
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-zinc-800 pb-2 text-[11px] text-zinc-400">
                  <span className="font-mono">cURL JSON-RPC 2.0 Test</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void copyText("curl-cmd", curlSnippet)}
                    className="h-7 gap-1 px-2.5 text-[11px]"
                  >
                    {copiedId === "curl-cmd" ? (
                      <Check className="size-3 text-emerald-500" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                    <span>{copiedId === "curl-cmd" ? "Copied" : "Copy Command"}</span>
                  </Button>
                </div>
                <pre className="overflow-x-auto font-mono text-xs leading-relaxed">
                  {curlSnippet}
                </pre>
              </div>
            </div>
          )}

          {activeClientTab === "coolify" && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-zinc-200 bg-muted/25 p-4 text-xs leading-relaxed dark:border-zinc-800">
              <div className="font-bold text-foreground">
                Deploying MCP on Coolify (Persistent &amp; Secure)
              </div>
              <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
                <li>
                  Ensure your Coolify Persistent Storage volume is mounted at{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                    /app/scraper/data
                  </code>{" "}
                  (with{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                    SCRAPER_DATA_DIR=/app/scraper/data
                  </code>
                  ). All keys generated on this page are stored in{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                    mcp_keys.json
                  </code>{" "}
                  inside that volume so they persist across redeploys.
                </li>
                <li>
                  Optionally, you can also set a static master token{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                    MCP_API_TOKEN
                  </code>{" "}
                  in Coolify Environment Variables. Both generated keys and{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                    MCP_API_TOKEN
                  </code>{" "}
                  are accepted via{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                    Authorization: Bearer &lt;key&gt;
                  </code>{" "}
                  or{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                    x-mcp-token
                  </code>
                  .
                </li>
                <li>
                  Point your MCP client to{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                    https://ai.socialxchange.xyz/api/mcp
                  </code>{" "}
                  and start calling any of the 15 tools using your own MCP client
                  subscription.
                </li>
              </ol>
            </div>
          )}
        </section>

        {/* Section 4: Exposed Tools, Resources & Prompts */}
        <section className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-card p-4 shadow-sm sm:p-5 dark:border-zinc-800">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-sm font-bold sm:text-base">
              <Wrench className="size-4 text-primary" />
              <span>
                4. All Exposed MCP Tools ({filteredTools.length} /{" "}
                {server?.toolCount ?? 15})
              </span>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={toolSearch}
                onChange={(e) => setToolSearch(e.target.value)}
                placeholder="Filter tools..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {filteredTools.map((t, idx) => (
              <div
                key={`${t.name || "tool"}_${idx}`}
                className="flex min-w-0 flex-col gap-1 rounded-xl border border-zinc-200 bg-muted/20 p-3 dark:border-zinc-800"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs font-bold text-primary">
                    {t.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText(`tool-${t.name}`, t.name)}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                    title={`Copy ${t.name}`}
                  >
                    {copiedId === `tool-${t.name}` ? (
                      <Check className="size-3 text-emerald-500" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t.description}
                </p>
              </div>
            ))}
          </div>

          {/* Resources & Prompts */}
          <div className="grid grid-cols-1 gap-3 border-t pt-4 md:grid-cols-2">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Layers className="size-3.5 text-primary" />
                <span>MCP Resources ({server?.resources?.length ?? 0})</span>
              </div>
              <div className="flex flex-col gap-1.5">
                {(server?.resources ?? []).map((r, idx) => (
                  <div
                    key={`${r.uri || "res"}_${idx}`}
                    className="rounded-lg border border-zinc-200 bg-muted/20 px-3 py-2 text-xs dark:border-zinc-800"
                  >
                    <div className="font-mono font-semibold text-foreground">
                      {r.uri}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {r.description}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Sparkles className="size-3.5 text-primary" />
                <span>MCP Prompts ({server?.prompts?.length ?? 0})</span>
              </div>
              <div className="flex flex-col gap-1.5">
                {(server?.prompts ?? []).map((p, idx) => (
                  <div
                    key={`${p.name || "prompt"}_${idx}`}
                    className="rounded-lg border border-zinc-200 bg-muted/20 px-3 py-2 text-xs dark:border-zinc-800"
                  >
                    <div className="font-mono font-semibold text-foreground">
                      /{p.name}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {p.description}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>

      <MobileBottomNav />
    </div>
  );
}
