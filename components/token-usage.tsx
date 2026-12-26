"use client";

import * as React from "react";
import { useAuiState } from "@assistant-ui/react";
import { getThreadMessageTokenUsage } from "@assistant-ui/ai-sdk";
import { Coins } from "lucide-react";

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

function estimateTextTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

function extractTextFromParts(
  parts: readonly { type?: string; text?: string }[] | undefined,
): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text ?? "")
    .join(" ");
}

/**
 * Total token usage badge for the active chat conversation (shown in header).
 */
export function ChatTokenSummaryBadge() {
  const messages = useAuiState((s) => s.thread.messages);

  const totals = React.useMemo(() => {
    let input = 0;
    let output = 0;
    let total = 0;
    let cached = 0;
    let reasoning = 0;
    let turnsWithUsage = 0;

    for (const msg of messages) {
      const usage = getThreadMessageTokenUsage(msg);
      if (!usage) continue;
      turnsWithUsage++;
      const inp = usage.inputTokens ?? 0;
      const out = usage.outputTokens ?? 0;
      input += inp;
      output += out;
      total += usage.totalTokens ?? inp + out;
      cached += usage.cachedInputTokens ?? 0;
      reasoning += usage.reasoningTokens ?? 0;
    }

    return { input, output, total, cached, reasoning, turnsWithUsage };
  }, [messages]);

  if (totals.turnsWithUsage === 0) return null;

  const tooltip = [
    `Chat Token Usage (${totals.turnsWithUsage} ${totals.turnsWithUsage === 1 ? "reply" : "replies"})`,
    `Prompt (In): ${totals.input.toLocaleString()}`,
    `Response (Out): ${totals.output.toLocaleString()}`,
    ...(totals.reasoning > 0
      ? [`Reasoning: ${totals.reasoning.toLocaleString()}`]
      : []),
    ...(totals.cached > 0 ? [`Cached: ${totals.cached.toLocaleString()}`] : []),
    `Total: ${totals.total.toLocaleString()} tokens`,
  ].join(" | ");

  return (
    <div
      title={tooltip}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border bg-muted/40 px-2 py-1 font-mono text-[11px] text-muted-foreground"
    >
      <Coins className="size-3.5 text-amber-500" />
      <span className="font-semibold text-foreground">
        {formatCompactTokens(totals.total)} tok
      </span>
      <span className="hidden xl:inline">
        (In {formatCompactTokens(totals.input)} / Out{" "}
        {formatCompactTokens(totals.output)})
      </span>
    </div>
  );
}

/**
 * Token badge displayed directly under each Assistant response.
 */
export function AssistantMessageTokenBadge() {
  const message = useAuiState((s) => s.message);
  const usage = getThreadMessageTokenUsage(message);

  if (!usage) return null;

  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  const total = usage.totalTokens ?? input + output;
  const reasoning = usage.reasoningTokens ?? 0;
  const cached = usage.cachedInputTokens ?? 0;

  return (
    <span
      className="ms-2 inline-flex flex-wrap items-center gap-x-1.5 rounded-md bg-muted/50 px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
      title={`Prompt: ${input.toLocaleString()} | Response: ${output.toLocaleString()} | Total: ${total.toLocaleString()} tokens`}
    >
      <span>Prompt: {input.toLocaleString()}</span>
      <span>|</span>
      <span>Reply: {output.toLocaleString()}</span>
      {reasoning > 0 && (
        <>
          <span>|</span>
          <span>Think: {reasoning.toLocaleString()}</span>
        </>
      )}
      {cached > 0 && (
        <>
          <span>|</span>
          <span>
            Cached: {cached.toLocaleString()}
            {input > 0 ? ` (${Math.round((cached / input) * 100)}%)` : ""}
          </span>
        </>
      )}
      <span>|</span>
      <span className="font-semibold text-foreground">
        Total: {total.toLocaleString()} tok
      </span>
    </span>
  );
}

/**
 * Compact prompt token estimate displayed directly under each User prompt bubble.
 */
export function UserPromptTokenBadge() {
  const parts = useAuiState(
    (s) => s.message.parts as readonly { type?: string; text?: string }[],
  );
  const est = React.useMemo(
    () => estimateTextTokens(extractTextFromParts(parts)),
    [parts],
  );

  if (est <= 0) return null;

  return (
    <div className="col-start-2 flex justify-end pe-1">
      <span
        className="font-mono text-[10px] text-muted-foreground/80"
        title="Estimated tokens in this prompt message"
      >
        Prompt ~{est.toLocaleString()} tok
      </span>
    </div>
  );
}
