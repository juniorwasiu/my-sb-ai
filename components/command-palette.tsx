"use client";

import * as React from "react";
import { useAui, useAuiState } from "@assistant-ui/react";
import { HelpCircle, Terminal } from "lucide-react";
import {
  SLASH_COMMANDS,
  type SlashCommandDef,
  findSlashCommand,
} from "@/lib/commands";

export function CommandPalette() {
  const aui = useAui();
  const text = useAuiState((s) => s.composer.text);
  const trimmed = text.trim();

  // Case 1: User typed `@@` (show live explanation right above the input, and pressing Enter posts it in chat too)
  const atMatch = trimmed.match(/@@\s*(\/?[a-z0-9-]*)?$/i);
  if (atMatch) {
    const query = (atMatch[1] || "").replace(/^\//, "").toLowerCase();
    const exact = query ? findSlashCommand(query) : undefined;
    const matches: SlashCommandDef[] = exact
      ? [exact]
      : query
        ? SLASH_COMMANDS.filter(
            (c) =>
              c.command.includes(query) ||
              c.shortDesc.toLowerCase().includes(query) ||
              c.aliases?.some((a) => a.includes(query)),
          )
        : SLASH_COMMANDS;

    return (
      <div className="absolute right-0 bottom-full left-0 z-30 mb-2 max-h-[60dvh] w-full max-w-full overflow-x-hidden overflow-y-auto rounded-xl border bg-popover p-2.5 text-xs text-popover-foreground shadow-lg sm:max-h-72 sm:p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5 border-b pb-1.5">
          <span className="flex items-center gap-1.5 font-semibold text-foreground">
            <HelpCircle className="size-3.5 shrink-0 text-primary" />
            Command Guide (@@)
          </span>
          <span className="text-[11px] text-muted-foreground">
            Press Enter to post in chat
          </span>
        </div>

        {exact ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="break-words font-mono text-sm font-semibold text-primary">
              {exact.command}
              {exact.aliases?.length ? (
                <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                  ({exact.aliases.join(", ")})
                </span>
              ) : null}
            </div>
            <p className="break-words leading-relaxed text-foreground">
              {exact.meaning}
            </p>
            <div className="overflow-x-auto rounded-md bg-muted/60 px-2 py-1 font-mono text-[11px] break-words">
              Syntax: {exact.syntax}
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {exact.examples.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    aui.composer().setText(ex);
                  }}
                  className="min-h-[36px] max-w-full cursor-pointer rounded-md border bg-background px-2.5 py-1.5 text-left font-mono text-[11px] break-all hover:bg-accent sm:min-h-0 sm:py-1 sm:break-normal"
                >
                  Use: {ex}
                </button>
              ))}
            </div>
          </div>
        ) : matches.length > 0 ? (
          <div className="grid gap-1">
            {matches.slice(0, 8).map((c) => (
              <button
                key={c.command}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  aui.composer().setText(`@@${c.command}`);
                }}
                className="flex min-h-[44px] w-full min-w-0 cursor-pointer flex-col items-start justify-center rounded-lg px-2.5 py-2 text-left hover:bg-accent"
              >
                <span className="font-mono font-semibold text-primary">
                  {c.command}
                </span>
                <span className="w-full break-words text-[11px] text-muted-foreground">
                  {c.shortDesc}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="break-words text-muted-foreground">
            No command matched &quot;{query}&quot;. Try @@/position or @@/help.
          </div>
        )}
      </div>
    );
  }

  // Case 2: User is typing a `/command` (without spaces yet) -> show clickable command autocomplete
  if (trimmed.startsWith("/") && !trimmed.includes(" ")) {
    const q = trimmed.slice(1).toLowerCase();
    const filtered = SLASH_COMMANDS.filter(
      (c) =>
        !q ||
        c.command.slice(1).includes(q) ||
        c.shortDesc.toLowerCase().includes(q) ||
        c.aliases?.some((a) => a.slice(1).includes(q)),
    );

    if (filtered.length === 0) return null;

    return (
      <div className="absolute right-0 bottom-full left-0 z-30 mb-2 max-h-[60dvh] w-full max-w-full overflow-x-hidden overflow-y-auto rounded-xl border bg-popover p-2 text-xs text-popover-foreground shadow-lg sm:max-h-72">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 px-2 py-1 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5 font-semibold text-foreground">
            <Terminal className="size-3.5 shrink-0 text-primary" />
            Slash Commands
          </span>
          <span>Tip: prefix with @@ for meaning</span>
        </div>
        <div className="grid gap-0.5">
          {filtered.map((c) => (
            <button
              key={c.command}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                aui.composer().setText(c.examples[0] ?? `${c.command} `);
                const input = document.querySelector<HTMLTextAreaElement>(
                  ".aui-composer-input",
                );
                if (input) {
                  input.focus();
                }
              }}
              className="flex min-h-[44px] w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-accent"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="font-mono font-semibold text-foreground">
                  {c.command}
                </span>
                <span className="break-words text-[11px] text-muted-foreground">
                  {c.shortDesc}
                </span>
              </div>
              <span className="hidden shrink-0 font-mono text-[10px] text-muted-foreground sm:inline">
                {c.examples[0]}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return null;
}
