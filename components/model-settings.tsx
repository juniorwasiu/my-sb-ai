"use client";

import * as React from "react";
import { Check, Eye, EyeOff, KeyRound, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  type AISettings,
  PROVIDERS,
  type ProviderId,
  getProviderById,
} from "@/lib/models";

interface ModelSettingsProps {
  settings: AISettings;
  onChange: (next: AISettings) => void;
}

export function ModelSettings({ settings, onChange }: ModelSettingsProps) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<AISettings>(settings);
  const [visibleKeys, setVisibleKeys] = React.useState<Record<string, boolean>>(
    {},
  );
  const [savedToast, setSavedToast] = React.useState(false);

  React.useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const activeProvider = getProviderById(settings.provider);
  const hasActiveKey =
    settings.provider === "custom" ||
    Boolean(settings.keys[settings.provider]?.trim());
  const configuredCount = Object.values(settings.keys).filter((k) =>
    Boolean(k?.trim()),
  ).length;

  const selectedValue = `${settings.provider}::${settings.model}`;

  const handleModelSelect = (value: string) => {
    const [providerId, ...modelParts] = value.split("::");
    const modelId = modelParts.join("::");
    const nextProvider = providerId as ProviderId;
    const resolvedModel =
      nextProvider === "custom" && settings.customModelId.trim()
        ? settings.customModelId.trim()
        : modelId;

    onChange({
      ...settings,
      provider: nextProvider,
      model: resolvedModel,
    });
  };

  const handleSave = () => {
    const cleanedKeys: Partial<Record<ProviderId, string>> = {};
    for (const p of PROVIDERS) {
      const val = draft.keys[p.id]?.trim();
      if (val) cleanedKeys[p.id] = val;
    }
    const nextSettings: AISettings = {
      ...draft,
      keys: cleanedKeys,
      customBaseUrl:
        draft.customBaseUrl.trim() || "http://localhost:11434/v1",
      customModelId: draft.customModelId.trim() || "llama3.2",
      model:
        draft.provider === "custom"
          ? draft.customModelId.trim() || "llama3.2"
          : draft.model,
    };
    onChange(nextSettings);
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 1800);
    setOpen(false);
  };

  const toggleVisible = (providerId: ProviderId) => {
    setVisibleKeys((prev) => ({ ...prev, [providerId]: !prev[providerId] }));
  };

  return (
    <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
      <div className="flex min-w-0 items-center gap-1 rounded-lg border bg-background px-2 py-1 text-xs shadow-xs sm:gap-1.5 sm:px-2.5">
        <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />
        <select
          aria-label="Select AI Model"
          value={
            settings.provider === "custom"
              ? `custom::${settings.customModelId || "llama3.2"}`
              : selectedValue
          }
          onChange={(e) => handleModelSelect(e.target.value)}
          className="max-w-[145px] min-w-0 cursor-pointer truncate bg-transparent font-medium text-foreground outline-none sm:max-w-[220px] lg:max-w-[260px]"
        >
          {PROVIDERS.map((provider) => (
            <optgroup
              key={provider.id}
              label={`${provider.name}${settings.keys[provider.id]?.trim() ? " (Key Set)" : ""}`}
            >
              {provider.id === "custom" ? (
                <option value={`custom::${settings.customModelId || "llama3.2"}`}>
                  Custom: {settings.customModelId || "llama3.2"}
                </option>
              ) : (
                provider.models.map((m) => (
                  <option key={`${provider.id}::${m.id}`} value={`${provider.id}::${m.id}`}>
                    {m.label}
                  </option>
                ))
              )}
            </optgroup>
          ))}
        </select>
        <span
          title={
            hasActiveKey
              ? `${activeProvider.name} key configured`
              : `No UI key saved for ${activeProvider.name} (will check .env.local)`
          }
          className={`size-2 shrink-0 rounded-full ${
            hasActiveKey ? "bg-emerald-500" : "bg-amber-500"
          }`}
        />
      </div>

      <Button
        type="button"
        variant={hasActiveKey ? "outline" : "default"}
        size="sm"
        onClick={() => setOpen(true)}
        className="shrink-0 gap-1.5 px-2 sm:px-3"
      >
        {savedToast ? (
          <>
            <Check className="size-3.5" />
            <span>Saved</span>
          </>
        ) : (
          <>
            <KeyRound className="size-3.5" />
            <span className="hidden sm:inline">API Keys</span>
            {configuredCount > 0 && (
              <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold">
                {configuredCount}
              </span>
            )}
          </>
        )}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] w-[calc(100%-1.5rem)] overflow-y-auto p-4 sm:max-w-lg">
          <DialogHeader className="pr-6">
            <DialogTitle>AI Provider API Keys & Custom Model</DialogTitle>
            <DialogDescription>
              Keys are stored locally in your browser and sent only to your
              local API route. Leave any field blank to fall back to .env.local.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3.5 py-2">
            {PROVIDERS.filter((p) => p.id !== "custom").map((provider) => {
              const value = draft.keys[provider.id] ?? "";
              const isVisible = Boolean(visibleKeys[provider.id]);
              return (
                <div key={provider.id} className="grid gap-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label
                      htmlFor={`key-${provider.id}`}
                      className="font-medium text-foreground"
                    >
                      {provider.name}
                    </label>
                    <div className="flex shrink-0 items-center gap-2">
                      {value.trim() && (
                        <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          Set
                        </span>
                      )}
                      {provider.keyUrl && (
                        <a
                          href={provider.keyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-muted-foreground underline hover:text-foreground"
                        >
                          Get key
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Input
                      id={`key-${provider.id}`}
                      type={isVisible ? "text" : "password"}
                      placeholder={provider.placeholder}
                      value={value}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          keys: { ...prev.keys, [provider.id]: e.target.value },
                        }))
                      }
                      autoComplete="off"
                      className="h-10 w-full sm:h-9"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-10 shrink-0 sm:size-8"
                      onClick={() => toggleVisible(provider.id)}
                      aria-label={isVisible ? "Hide key" : "Show key"}
                    >
                      {isVisible ? (
                        <EyeOff className="size-4" />
                      ) : (
                        <Eye className="size-4" />
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}

            <div className="mt-1 grid gap-2.5 rounded-lg border bg-muted/30 p-3">
              <div className="text-xs font-semibold text-foreground">
                Custom / Local OpenAI-Compatible (Ollama, LM Studio, vLLM)
              </div>
              <div className="grid gap-1.5">
                <label
                  htmlFor="custom-base-url"
                  className="text-xs text-muted-foreground"
                >
                  Base URL
                </label>
                <Input
                  id="custom-base-url"
                  type="text"
                  placeholder="http://localhost:11434/v1"
                  value={draft.customBaseUrl}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      customBaseUrl: e.target.value,
                    }))
                  }
                  className="h-10 w-full sm:h-9"
                />
              </div>
              <div className="grid gap-1.5">
                <label
                  htmlFor="custom-model-id"
                  className="text-xs text-muted-foreground"
                >
                  Custom Model ID
                </label>
                <Input
                  id="custom-model-id"
                  type="text"
                  placeholder="llama3.2, qwen2.5:14b, etc."
                  value={draft.customModelId}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      customModelId: e.target.value,
                    }))
                  }
                  className="h-10 w-full sm:h-9"
                />
              </div>
              <div className="grid gap-1.5">
                <label
                  htmlFor="key-custom"
                  className="text-xs text-muted-foreground"
                >
                  API Key (optional for local Ollama)
                </label>
                <Input
                  id="key-custom"
                  type={visibleKeys.custom ? "text" : "password"}
                  placeholder="Optional"
                  value={draft.keys.custom ?? ""}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      keys: { ...prev.keys, custom: e.target.value },
                    }))
                  }
                  className="h-10 w-full sm:h-9"
                />
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              className="h-10 w-full sm:h-9 sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              className="h-10 w-full sm:h-9 sm:w-auto"
            >
              Save Keys
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
