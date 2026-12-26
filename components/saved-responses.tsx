"use client";

import * as React from "react";
import { useAui, useAuiState } from "@assistant-ui/react";
import {
  Bookmark,
  BookmarkCheck,
  GitCompareArrows,
  Paperclip,
  Trash2,
  X,
} from "lucide-react";
import { TooltipIconButton } from "@/components/tooltip-icon-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  SAVED_UPDATED_EVENT,
  type SavedResponse,
  clearAttachedResponses,
  deleteSavedResponse,
  loadAttachedResponseIds,
  loadSavedResponses,
  saveResponseItem,
  setAttachedResponseIds,
  toggleAttachResponse,
} from "@/lib/saved-responses";

function useSavedResponsesState() {
  const [items, setItems] = React.useState<SavedResponse[]>([]);
  const [attachedIds, setAttachedIds] = React.useState<string[]>([]);

  const refresh = React.useCallback(() => {
    setItems(loadSavedResponses());
    setAttachedIds(loadAttachedResponseIds());
  }, []);

  React.useEffect(() => {
    refresh();
    window.addEventListener(SAVED_UPDATED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(SAVED_UPDATED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [refresh]);

  return { items, attachedIds };
}

function extractMessageText(parts: readonly { type: string; text?: string }[]): string {
  return parts
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text ?? "")
    .join("\n\n")
    .trim();
}

/**
 * 1-click Pin / Save button inside each Assistant message action bar.
 */
export function PinResponseButton() {
  const parts = useAuiState(
    (s) => s.message.parts as readonly { type: string; text?: string }[],
  );
  const [savedId, setSavedId] = React.useState<string | null>(null);

  const handlePin = (attach: boolean) => {
    const text = extractMessageText(parts);
    if (!text) return;
    const saved = saveResponseItem(text, attach);
    if (saved) {
      setSavedId(saved.id);
      window.setTimeout(() => setSavedId(null), 2000);
    }
  };

  return (
    <>
      <TooltipIconButton
        tooltip={savedId ? `Saved as ${savedId}` : "Save response for later compare"}
        onClick={() => handlePin(false)}
      >
        {savedId ? (
          <BookmarkCheck className="text-emerald-500" />
        ) : (
          <Bookmark />
        )}
      </TooltipIconButton>
      <TooltipIconButton
        tooltip="Attach this response to compare or ask about"
        onClick={() => handlePin(true)}
      >
        <GitCompareArrows />
      </TooltipIconButton>
    </>
  );
}

/**
 * Removable chips above the chat input showing which saved responses are attached to the next prompt.
 */
export function AttachedResponsesBar() {
  const { items, attachedIds } = useSavedResponsesState();
  const attached = items.filter((r) => attachedIds.includes(r.id));

  if (attached.length === 0) return null;

  return (
    <div className="mb-1.5 flex w-full max-w-full flex-wrap items-center gap-1.5 overflow-hidden rounded-lg border bg-muted/40 px-2.5 py-1.5 text-xs">
      <span className="inline-flex shrink-0 items-center gap-1 font-medium text-muted-foreground">
        <Paperclip className="size-3" />
        Attached ({attached.length}):
      </span>
      {attached.map((item) => (
        <span
          key={item.id}
          className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border bg-background px-2 py-1 text-[11px] sm:max-w-[260px] sm:py-0.5"
          title={`${item.id} (${item.dayLabel}): ${item.title}`}
        >
          <span className="shrink-0 font-mono font-semibold text-primary">
            {item.id}
          </span>
          <span className="min-w-0 truncate">{item.title}</span>
          <span className="shrink-0 text-[10px] text-muted-foreground">
            ({item.dayLabel})
          </span>
          <button
            type="button"
            onClick={() => toggleAttachResponse(item.id)}
            aria-label={`Detach ${item.id}`}
            className="ml-0.5 shrink-0 cursor-pointer p-0.5 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={() => clearAttachedResponses()}
        className="ml-auto shrink-0 cursor-pointer px-1 py-0.5 text-[11px] text-muted-foreground underline hover:text-foreground"
      >
        Clear
      </button>
    </div>
  );
}

/**
 * Header button + modal to browse saved responses across any day, select 1 or more, and Compare / Relate / Ask.
 */
export function SavedResponsesDrawer() {
  const aui = useAui();
  const { items, attachedIds } = useSavedResponsesState();
  const [open, setOpen] = React.useState(false);
  const [checkedIds, setCheckedIds] = React.useState<string[]>([]);

  React.useEffect(() => {
    if (open) {
      setCheckedIds(attachedIds);
    }
  }, [open, attachedIds]);

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const applySelection = (mode: "compare" | "relate" | "ask") => {
    if (checkedIds.length === 0) return;
    setAttachedResponseIds(checkedIds);
    const chosen = items.filter((r) => checkedIds.includes(r.id));
    const labels = chosen.map((c) => `${c.id} (${c.dayLabel})`).join(" and ");

    if (mode === "compare") {
      aui
        .composer()
        .setText(
          `Compare ${labels}: show what changed, key differences, and which patterns stayed consistent.`,
        );
    } else if (mode === "relate") {
      aui
        .composer()
        .setText(
          `Relate ${labels}: find common patterns, streaks, or connections between them.`,
        );
    }

    setOpen(false);
    window.setTimeout(() => {
      document
        .querySelector<HTMLTextAreaElement>(".aui-composer-input")
        ?.focus();
    }, 60);
  };

  return (
    <>
      <Button
        type="button"
        variant={attachedIds.length > 0 ? "default" : "outline"}
        size="sm"
        onClick={() => setOpen(true)}
        className="shrink-0 gap-1.5 px-2 sm:px-3"
      >
        <Bookmark className="size-3.5" />
        <span className="hidden sm:inline">Saved</span>
        <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold">
          {items.length}
        </span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] w-[calc(100%-1.5rem)] overflow-y-auto p-4 sm:max-w-xl">
          <DialogHeader className="pr-6">
            <DialogTitle>Saved Responses (Compare Across Any Day)</DialogTitle>
            <DialogDescription>
              Click the Bookmark or Compare icon on any AI reply to save it.
              Select 1 or more saved replies below to compare, relate, or ask a
              follow-up prompt about them.
            </DialogDescription>
          </DialogHeader>

          {items.length === 0 ? (
            <div className="rounded-lg border bg-muted/30 p-6 text-center text-xs text-muted-foreground">
              No saved responses yet. Tap or hover over any AI reply and click
              the Bookmark icon to save it for later comparison.
            </div>
          ) : (
            <div className="grid max-h-[45dvh] gap-2 overflow-y-auto pr-1">
              {items.map((item) => {
                const checked = checkedIds.includes(item.id);
                return (
                  <div
                    key={item.id}
                    onClick={() => toggleCheck(item.id)}
                    className={`flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors ${
                      checked
                        ? "border-primary bg-primary/5"
                        : "bg-card hover:bg-muted/40"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCheck(item.id)}
                      onClick={(e) => e.stopPropagation()}
                      className="mt-0.5 size-4 shrink-0 accent-primary"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                        <span className="font-mono font-semibold text-primary">
                          {item.id}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {item.dayLabel}
                        </span>
                      </div>
                      <div className="mt-0.5 break-words font-medium text-foreground">
                        {item.title}
                      </div>
                      <p className="mt-1 line-clamp-2 break-words text-[11px] text-muted-foreground">
                        {item.content}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="shrink-0"
                      aria-label={`Delete ${item.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteSavedResponse(item.id);
                        setCheckedIds((prev) =>
                          prev.filter((x) => x !== item.id),
                        );
                      }}
                    >
                      <Trash2 className="size-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                );
              })}
            </div>
          )}

          <DialogFooter className="flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={checkedIds.length === 0}
              onClick={() => applySelection("ask")}
              className="h-10 w-full sm:h-9 sm:w-auto"
            >
              Ask About ({checkedIds.length})
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={checkedIds.length === 0}
              onClick={() => applySelection("relate")}
              className="h-10 w-full sm:h-9 sm:w-auto"
            >
              Relate / Find Patterns
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={checkedIds.length === 0}
              onClick={() => applySelection("compare")}
              className="h-10 w-full sm:h-9 sm:w-auto"
            >
              Compare Selected ({checkedIds.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
