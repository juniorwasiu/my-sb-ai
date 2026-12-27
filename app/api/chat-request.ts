import { frontendTools } from "@assistant-ui/ai-sdk";
import { type JSONSchema7, safeValidateUIMessages, type UIMessage } from "ai";
import {
  resolveModelWithFamilyFallback,
  type ProviderId,
} from "@/lib/models";

export interface AttachedSavedNote {
  id: string;
  title: string;
  dayLabel: string;
  content: string;
}

const MAX_ATTACHED_TOTAL_CHARS = 16_000;
const MAX_ATTACHED_PER_NOTE = 4_000;

// The body comes from the browser, so check its shape before using it.
export async function readChatRequest(req: Request) {
  const body: unknown = await req.json().catch(() => undefined);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { error: "The request body must be a JSON object." };
  }
  const {
    messages,
    system,
    tools,
    provider,
    model,
    apiKey,
    baseUrl,
    attachedResponses,
  } = body as Record<string, unknown>;
  if (system !== undefined && typeof system !== "string") {
    return { error: "`system` must be a string." };
  }
  const validated = await safeValidateUIMessages({ messages });
  if (!validated.success) {
    return { error: `Invalid messages: ${validated.error.message}` };
  }

  // Cap total attachedResponses budget to 16,000 chars across all notes.
  const cleanAttached: AttachedSavedNote[] = [];
  if (Array.isArray(attachedResponses)) {
    let remainingBudget = MAX_ATTACHED_TOTAL_CHARS;
    for (const raw of attachedResponses.slice(0, 8)) {
      if (remainingBudget <= 0) break;
      if (typeof raw !== "object" || raw === null) continue;
      const n = raw as Record<string, unknown>;
      const rawContent = String(n.content ?? "").trim();
      if (!rawContent) continue;
      const cap = Math.min(MAX_ATTACHED_PER_NOTE, remainingBudget);
      const content = rawContent.slice(0, cap);
      remainingBudget -= content.length;
      cleanAttached.push({
        id: String(n.id ?? ""),
        title: String(n.title ?? ""),
        dayLabel: String(n.dayLabel ?? ""),
        content,
      });
    }
  }

  // Validate provider against PROVIDERS and keep invalid/missing model IDs
  // within the SAME provider / model family. Defaults to google/gemini-2.5-flash-lite
  // ONLY when no valid provider is supplied at all.
  const resolved = resolveModelWithFamilyFallback(
    typeof provider === "string" ? provider : undefined,
    typeof model === "string" ? model : undefined,
  );

  try {
    return {
      messages: validated.data,
      system,
      provider: resolved.provider as ProviderId,
      model: resolved.model,
      fallbackModels: resolved.fallbacks,
      apiKey: typeof apiKey === "string" ? apiKey.trim() : "",
      baseUrl: typeof baseUrl === "string" ? baseUrl.trim() : "",
      attachedResponses: cleanAttached,
      frontendTools: frontendTools(
        (tools === undefined ? {} : tools) as Record<
          string,
          { description?: string; parameters: JSONSchema7 }
        >,
      ),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

// Signs each tool approval request, so the client can approve only the exact
// call the server asked about. Set it before you give a server tool
// `needsApproval`: any random string of 32 or more characters (for example
// `openssl rand -hex 32`), the same on every server instance.
export function toolApprovalSecret() {
  const secret = process.env.TOOL_APPROVAL_SECRET;
  if (!secret) return undefined;
  if (secret.length < 32) {
    throw new Error("TOOL_APPROVAL_SECRET must be at least 32 characters.");
  }
  return secret;
}

// Without a secret the server cannot tell a real approval from a forged one,
// so it refuses every approval answer.
export function answersToolApproval(messages: UIMessage[]) {
  return messages.some((message) =>
    message.parts.some(
      (part) => "approval" in part && part.approval?.approved !== undefined,
    ),
  );
}
