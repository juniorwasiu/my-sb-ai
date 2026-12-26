"use client";

import * as React from "react";
import { makeAssistantTool } from "@assistant-ui/react";
import { ExternalLink } from "lucide-react";
import { resolveProjectLink } from "@/lib/project-links";

type OpenLinkArgs = {
  target: string;
  label?: string;
};

type OpenLinkResult = {
  opened: boolean;
  blockedByPopupBlocker: boolean;
  url: string;
  label: string;
};

export const OpenLinkTool = makeAssistantTool<OpenLinkArgs, OpenLinkResult>({
  toolName: "open_link_in_new_tab",
  description:
    "Open any project page (/live, /results, /, /api/scraper/live, /api/scraper/results, /api/scraper/status), SportyBet vFootball link, booking code URL, or external URL in a new browser tab.",
  parameters: {
    type: "object",
    properties: {
      target: {
        type: "string",
        description:
          "Page name (e.g. 'live', 'results', 'chat', 'sportybet', 'status'), relative path (e.g. '/live', '/results'), booking code, or full https:// URL",
      },
      label: {
        type: "string",
        description: "Optional human-readable label for the link",
      },
    },
    required: ["target"],
  },
  execute: async ({ target, label }) => {
    const resolved = resolveProjectLink(target);
    const displayLabel = label?.trim() || resolved.label;
    let opened = false;
    try {
      const win = window.open(resolved.url, "_blank", "noopener,noreferrer");
      opened = Boolean(win);
    } catch {
      opened = false;
    }
    return {
      opened,
      blockedByPopupBlocker: !opened,
      url: resolved.url,
      label: displayLabel,
    };
  },
  render: ({ args, result }) => {
    const resolved = resolveProjectLink(args.target || "/");
    const url = result?.url || resolved.url;
    const label = result?.label || args.label || resolved.label;

    return (
      <div className="my-1.5 inline-flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-xs">
        <ExternalLink className="size-3.5 text-primary" />
        <span className="text-muted-foreground">
          {result?.opened
            ? "Opened in new tab:"
            : "Open in new tab:"}
        </span>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-primary underline underline-offset-2 hover:text-primary/80"
        >
          {label}
        </a>
      </div>
    );
  },
});
