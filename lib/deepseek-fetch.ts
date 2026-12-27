/**
 * DeepSeek thinking-mode reasoning_content compatibility helpers.
 *
 * DeepSeek models in thinking mode (including deepseek-flash and deepseek-v4-pro)
 * reject requests with:
 *   "The 'reasoning_content' in the thinking mode must be passed back to the API."
 * whenever an assistant message (especially one with tool_calls) is sent back
 * without a string `reasoning_content` field.
 *
 * `@ai-sdk/openai-compatible` omits `reasoning_content` whenever accumulated
 * reasoning text is empty (for example after `pruneMessages`, on turns loaded
 * from localStorage, or when a tool-call step emits empty/no reasoning deltas).
 *
 * This module provides:
 * 1. `ensureDeepSeekReasoningContent`: guarantees every assistant message in an
 *    outgoing Chat Completions payload has a valid string `reasoning_content`
 *    (preserving real reasoning text, restoring captured reasoning for matching
 *    tool_calls IDs, or falling back to `""`).
 * 2. `createDeepSeekReasoningFetch`: a per-request fetch wrapper that taps
 *    incoming DeepSeek SSE / JSON responses to capture `reasoning_content` per
 *    tool call ID and injects it into subsequent multi-step tool-call requests.
 */

interface OpenAICompatToolCall {
  id?: unknown;
  [key: string]: unknown;
}

interface OpenAICompatMessage {
  role?: unknown;
  reasoning_content?: unknown;
  tool_calls?: unknown;
  [key: string]: unknown;
}

export function isDeepSeekModel(modelId: string, baseUrl = ""): boolean {
  const m = modelId.toLowerCase();
  const u = baseUrl.toLowerCase();
  return m.includes("deepseek") || u.includes("deepseek");
}

function findCapturedReasoning(
  msg: OpenAICompatMessage,
  capturedByToolCallId?: ReadonlyMap<string, string>,
): string | undefined {
  if (!capturedByToolCallId || capturedByToolCallId.size === 0) {
    return undefined;
  }
  if (!Array.isArray(msg.tool_calls)) {
    return undefined;
  }
  for (const tc of msg.tool_calls as OpenAICompatToolCall[]) {
    if (tc && typeof tc.id === "string" && tc.id.length > 0) {
      const captured = capturedByToolCallId.get(tc.id);
      if (typeof captured === "string" && captured.length > 0) {
        return captured;
      }
    }
  }
  return undefined;
}

/**
 * Ensures every assistant message in a Chat Completions request body carries a
 * string `reasoning_content` field so DeepSeek thinking mode never rejects
 * multi-step tool calls or multi-turn history.
 */
export function ensureDeepSeekReasoningContent<T extends Record<string, unknown>>(
  body: T,
  capturedByToolCallId?: ReadonlyMap<string, string>,
): T {
  const messages = body.messages;
  if (!Array.isArray(messages)) {
    return body;
  }

  let changed = false;
  const normalizedMessages = messages.map((raw) => {
    if (!raw || typeof raw !== "object") {
      return raw;
    }
    const msg = raw as OpenAICompatMessage;
    if (msg.role !== "assistant") {
      return raw;
    }

    const existing =
      typeof msg.reasoning_content === "string" ? msg.reasoning_content : null;

    if (existing !== null && existing.length > 0) {
      return raw;
    }

    const captured = findCapturedReasoning(msg, capturedByToolCallId);
    const nextReasoning = captured ?? existing ?? "";

    if (msg.reasoning_content === nextReasoning) {
      return raw;
    }

    changed = true;
    return {
      ...msg,
      reasoning_content: nextReasoning,
    };
  });

  if (!changed) {
    return body;
  }

  return {
    ...body,
    messages: normalizedMessages,
  };
}

function recordJsonResponseReasoning(
  data: unknown,
  capturedByToolCallId: Map<string, string>,
): void {
  if (!data || typeof data !== "object") return;
  const choices = (data as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return;
  const first = choices[0] as { message?: OpenAICompatMessage } | undefined;
  const msg = first?.message;
  if (!msg || typeof msg !== "object") return;

  const reasoning =
    typeof msg.reasoning_content === "string"
      ? msg.reasoning_content
      : typeof (msg as { reasoning?: unknown }).reasoning === "string"
        ? ((msg as { reasoning: string }).reasoning)
        : "";

  if (!Array.isArray(msg.tool_calls)) return;
  for (const tc of msg.tool_calls as OpenAICompatToolCall[]) {
    if (tc && typeof tc.id === "string" && tc.id.length > 0) {
      capturedByToolCallId.set(tc.id, reasoning);
    }
  }
}

function wrapSseResponseForReasoningCapture(
  response: Response,
  capturedByToolCallId: Map<string, string>,
): Response {
  if (!response.body) {
    return response;
  }

  const decoder = new TextDecoder();
  let lineBuffer = "";
  let accumulatedReasoning = "";
  const seenToolCallIds = new Set<string>();

  const syncCaptured = () => {
    for (const id of seenToolCallIds) {
      capturedByToolCallId.set(id, accumulatedReasoning);
    }
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;

    try {
      const parsed = JSON.parse(payload) as {
        choices?: Array<{
          delta?: {
            reasoning_content?: unknown;
            reasoning?: unknown;
            tool_calls?: OpenAICompatToolCall[];
          };
        }>;
      };
      const delta = parsed?.choices?.[0]?.delta;
      if (!delta) return;

      const reasoningDelta =
        typeof delta.reasoning_content === "string"
          ? delta.reasoning_content
          : typeof delta.reasoning === "string"
            ? delta.reasoning
            : "";

      if (reasoningDelta.length > 0) {
        accumulatedReasoning += reasoningDelta;
        if (seenToolCallIds.size > 0) {
          syncCaptured();
        }
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          if (tc && typeof tc.id === "string" && tc.id.length > 0) {
            seenToolCallIds.add(tc.id);
            capturedByToolCallId.set(tc.id, accumulatedReasoning);
          }
        }
      }
    } catch {
      // Ignore malformed or partial SSE JSON lines
    }
  };

  const tapStream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      try {
        lineBuffer += decoder.decode(chunk, { stream: true });
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() ?? "";
        for (const line of lines) {
          processLine(line);
        }
      } catch {
        // Never disrupt the response stream on inspection errors
      }
    },
    flush() {
      try {
        lineBuffer += decoder.decode();
        if (lineBuffer.length > 0) {
          processLine(lineBuffer);
          lineBuffer = "";
        }
        syncCaptured();
      } catch {
        // Ignore flush inspection errors
      }
    },
  });

  const headers = new Headers(response.headers);
  return new Response(response.body.pipeThrough(tapStream), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function stripContentLengthHeader(
  headers: RequestInit["headers"],
): RequestInit["headers"] {
  if (!headers) return headers;
  const next = new Headers(headers);
  next.delete("content-length");
  return next;
}

/**
 * Creates a per-request `fetch` wrapper for DeepSeek Chat Completions calls.
 * Instantiate once per `streamText` / `generateText` request so captured
 * `reasoning_content` stays scoped to that request's multi-step tool loop.
 */
export function createDeepSeekReasoningFetch(
  baseFetch: typeof fetch = globalThis.fetch,
): typeof fetch {
  const capturedByToolCallId = new Map<string, string>();

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let nextInit = init;

    if (init && typeof init.body === "string") {
      try {
        const parsed = JSON.parse(init.body) as Record<string, unknown>;
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.messages)) {
          const normalized = ensureDeepSeekReasoningContent(
            parsed,
            capturedByToolCallId,
          );
          if (normalized !== parsed) {
            nextInit = {
              ...init,
              headers: stripContentLengthHeader(init.headers),
              body: JSON.stringify(normalized),
            };
          }
        }
      } catch {
        // Non-JSON request body: pass through untouched
      }
    }

    const response = await baseFetch(input, nextInit);
    if (!response.ok) {
      return response;
    }

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("text/event-stream")) {
      return wrapSseResponseForReasoningCapture(response, capturedByToolCallId);
    }

    if (contentType.includes("application/json")) {
      try {
        const data = await response.clone().json();
        recordJsonResponseReasoning(data, capturedByToolCallId);
      } catch {
        // Ignore malformed non-SSE JSON bodies
      }
    }

    return response;
  };
}
