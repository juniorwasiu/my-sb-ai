import {
  MCP_PROMPTS,
  MCP_RESOURCES,
  MCP_TOOLS,
  MCP_TOOLS_BY_NAME,
  getMcpPrompt,
  readMcpResource,
  type McpExecutionContext,
} from "./mcp-tools";

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  error: JsonRpcErrorObject;
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;
export type McpJsonRpcResult = JsonRpcResponse | JsonRpcResponse[] | null;

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"] as const;
export const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

export const MCP_SERVER_INFO = {
  name: "my-sb-ai-mcp",
  version: "1.0.0",
} as const;

export const MCP_CAPABILITIES = {
  tools: { listChanged: false },
  resources: { subscribe: false, listChanged: false },
  prompts: { listChanged: false },
} as const;

export const JSON_RPC_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

function makeSuccess(id: JsonRpcId, result: unknown): JsonRpcSuccessResponse {
  return {
    jsonrpc: "2.0",
    id,
    result,
  };
}

function makeError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function negotiateProtocolVersion(clientVersion: unknown): string {
  if (
    typeof clientVersion === "string" &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(clientVersion)
  ) {
    return clientVersion;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

async function handleSingleRequest(
  raw: unknown,
  context?: McpExecutionContext,
): Promise<JsonRpcResponse | null> {
  if (!isPlainObject(raw)) {
    return makeError(
      null,
      JSON_RPC_ERRORS.INVALID_REQUEST,
      "Invalid Request: expected a JSON-RPC 2.0 object.",
    );
  }

  const hasId = Object.prototype.hasOwnProperty.call(raw, "id") && raw.id !== undefined;
  const rawId = raw.id;
  const id: JsonRpcId =
    typeof rawId === "string" || typeof rawId === "number" || rawId === null
      ? rawId
      : null;

  if (raw.jsonrpc !== "2.0" || typeof raw.method !== "string" || !raw.method.trim()) {
    return makeError(
      hasId ? id : null,
      JSON_RPC_ERRORS.INVALID_REQUEST,
      "Invalid Request: jsonrpc must be '2.0' and method must be a non-empty string.",
    );
  }

  const method = raw.method.trim();
  const params = isPlainObject(raw.params) ? raw.params : {};

  // JSON-RPC notifications: no response body
  if (
    method === "notifications/initialized" ||
    method === "notifications/cancelled" ||
    (!hasId && method.startsWith("notifications/"))
  ) {
    return null;
  }

  try {
    switch (method) {
      case "initialize": {
        const protocolVersion = negotiateProtocolVersion(params.protocolVersion);
        return makeSuccess(id, {
          protocolVersion,
          capabilities: MCP_CAPABILITIES,
          serverInfo: MCP_SERVER_INFO,
          instructions:
            "Real-time SportyBet vFootball analytics, 7-day position tracking, custom rule backtesting, Pattern Lab automation, booking code generation/tracking, and formatted email delivery. Use 1X (Home or Draw), 12 (Home or Away), and X2 (Draw or Away) for Double Chance.",
        });
      }

      case "ping": {
        return makeSuccess(id, {});
      }

      case "tools/list": {
        return makeSuccess(id, {
          tools: MCP_TOOLS.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        });
      }

      case "tools/call": {
        const toolName =
          typeof params.name === "string" ? params.name.trim() : "";
        if (!toolName) {
          return makeError(
            id,
            JSON_RPC_ERRORS.INVALID_PARAMS,
            "Invalid params: 'name' is required for tools/call.",
          );
        }

        const tool = MCP_TOOLS_BY_NAME.get(toolName);
        if (!tool) {
          return makeError(
            id,
            JSON_RPC_ERRORS.INVALID_PARAMS,
            `Unknown tool: ${toolName}`,
          );
        }

        const rawArgs = params.arguments;
        if (rawArgs !== undefined && !isPlainObject(rawArgs)) {
          return makeError(
            id,
            JSON_RPC_ERRORS.INVALID_PARAMS,
            "Invalid params: 'arguments' must be a JSON object.",
          );
        }

        try {
          const result = await tool.execute(rawArgs ?? {}, context);
          return makeSuccess(id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(result, null, 2),
              },
            ],
            isError: false,
          });
        } catch (toolErr) {
          const errMessage =
            toolErr instanceof Error ? toolErr.message : String(toolErr);
          return makeSuccess(id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(
                  { error: errMessage, tool: toolName },
                  null,
                  2,
                ),
              },
            ],
            isError: true,
          });
        }
      }

      case "resources/list": {
        return makeSuccess(id, {
          resources: MCP_RESOURCES,
        });
      }

      case "resources/read": {
        const uri = typeof params.uri === "string" ? params.uri.trim() : "";
        if (!uri) {
          return makeError(
            id,
            JSON_RPC_ERRORS.INVALID_PARAMS,
            "Invalid params: 'uri' is required for resources/read.",
          );
        }

        try {
          const contents = await readMcpResource(uri);
          return makeSuccess(id, { contents });
        } catch (resErr) {
          const msg =
            resErr instanceof Error ? resErr.message : String(resErr);
          return makeError(id, JSON_RPC_ERRORS.INVALID_PARAMS, msg);
        }
      }

      case "prompts/list": {
        return makeSuccess(id, {
          prompts: MCP_PROMPTS,
        });
      }

      case "prompts/get": {
        const promptName =
          typeof params.name === "string" ? params.name.trim() : "";
        if (!promptName) {
          return makeError(
            id,
            JSON_RPC_ERRORS.INVALID_PARAMS,
            "Invalid params: 'name' is required for prompts/get.",
          );
        }

        const rawPromptArgs = params.arguments;
        if (rawPromptArgs !== undefined && !isPlainObject(rawPromptArgs)) {
          return makeError(
            id,
            JSON_RPC_ERRORS.INVALID_PARAMS,
            "Invalid params: 'arguments' must be an object.",
          );
        }

        try {
          const prompt = getMcpPrompt(promptName, rawPromptArgs);
          return makeSuccess(id, prompt);
        } catch (promptErr) {
          const msg =
            promptErr instanceof Error ? promptErr.message : String(promptErr);
          return makeError(id, JSON_RPC_ERRORS.INVALID_PARAMS, msg);
        }
      }

      default: {
        if (!hasId) {
          return null;
        }
        return makeError(
          id,
          JSON_RPC_ERRORS.METHOD_NOT_FOUND,
          `Method not found: ${method}`,
        );
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return makeError(id, JSON_RPC_ERRORS.INTERNAL_ERROR, msg);
  }
}

/**
 * Handles a single MCP JSON-RPC 2.0 request or a JSON-RPC 2.0 batch array.
 * Returns null for notifications (or batches containing only notifications).
 */
export async function handleMcpJsonRpc(
  payload: unknown,
  context?: McpExecutionContext,
): Promise<McpJsonRpcResult> {
  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      return makeError(
        null,
        JSON_RPC_ERRORS.INVALID_REQUEST,
        "Invalid Request: JSON-RPC batch array cannot be empty.",
      );
    }

    const responses: JsonRpcResponse[] = [];
    for (const item of payload) {
      const res = await handleSingleRequest(item, context);
      if (res !== null) {
        responses.push(res);
      }
    }
    return responses.length > 0 ? responses : null;
  }

  return handleSingleRequest(payload, context);
}

/**
 * Returns server metadata for HTTP GET health/discovery responses.
 */
export function getMcpServerMetadata() {
  return {
    name: MCP_SERVER_INFO.name,
    version: MCP_SERVER_INFO.version,
    protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
    capabilities: MCP_CAPABILITIES,
    toolCount: MCP_TOOLS.length,
    resourceCount: MCP_RESOURCES.length,
    promptCount: MCP_PROMPTS.length,
    tools: MCP_TOOLS.map((t) => t.name),
    resources: MCP_RESOURCES.map((r) => r.uri),
    prompts: MCP_PROMPTS.map((p) => p.name),
  };
}
