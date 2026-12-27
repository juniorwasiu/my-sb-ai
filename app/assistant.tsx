"use client";

import * as React from "react";
import { useChat } from "@ai-sdk/react";
import {
  createLocalStorageAdapter,
  type AsyncStorageLike,
} from "@assistant-ui/core/react";
import {
  AssistantRuntimeProvider,
  useRemoteThreadListRuntime,
} from "@assistant-ui/react";
import { AssistantChatTransport, useAISDKRuntime } from "@assistant-ui/ai-sdk";
import { lastAssistantMessageIsCompleteWithToolCalls } from "ai";
import { Thread } from "@/components/thread.aui";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { ThreadListSidebar } from "@/components/threadlist-sidebar.aui";
import { Separator } from "@/components/ui/separator";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb";
import { AppNav, MobileBottomNav } from "@/components/app-nav";
import { LabStatusPill } from "@/components/lab-status-pill";
import { ModelSettings } from "@/components/model-settings";
import { OpenLinkTool } from "@/components/open-link-tool";
import { SavedResponsesDrawer } from "@/components/saved-responses";
import { ChatTokenSummaryBadge } from "@/components/token-usage";
import {
  type AISettings,
  DEFAULT_AI_SETTINGS,
  loadAISettings,
  saveAISettings,
} from "@/lib/models";
import { getAttachedResponses } from "@/lib/saved-responses";

const browserAsyncStorage: AsyncStorageLike = {
  async getItem(key: string) {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  async setItem(key: string, value: string) {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage quota errors
    }
  },
  async removeItem(key: string) {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  },
};

function deriveLocalChatTitle(
  messages: readonly { role?: string; content?: unknown }[],
): string {
  for (const msg of messages) {
    if (msg.role !== "user") continue;
    if (typeof msg.content === "string" && msg.content.trim()) {
      const clean = msg.content.trim().replace(/\s+/g, " ");
      return clean.length > 48 ? `${clean.slice(0, 48)}...` : clean;
    }
    if (Array.isArray(msg.content)) {
      const text = msg.content
        .filter(
          (p): p is { type?: string; text?: string } =>
            typeof p === "object" && p !== null && p.type === "text",
        )
        .map((p) => p.text ?? "")
        .join(" ")
        .trim()
        .replace(/\s+/g, " ");
      if (text) {
        return text.length > 48 ? `${text.slice(0, 48)}...` : text;
      }
    }
  }
  return "New Chat";
}

export const Assistant = () => {
  const [settings, setSettings] = React.useState<AISettings>(
    DEFAULT_AI_SETTINGS,
  );
  const settingsRef = React.useRef<AISettings>(DEFAULT_AI_SETTINGS);

  React.useEffect(() => {
    const loaded = loadAISettings();
    settingsRef.current = loaded;
    setSettings(loaded);
  }, []);

  const handleSettingsChange = React.useCallback((next: AISettings) => {
    settingsRef.current = next;
    setSettings(next);
    saveAISettings(next);
  }, []);

  const threadListAdapter = React.useMemo(
    () =>
      createLocalStorageAdapter({
        storage: browserAsyncStorage,
        prefix: "my-ai-chat:",
        titleGenerator: {
          generateTitle: async (messages) => deriveLocalChatTitle(messages),
        },
      }),
    [],
  );

  const useThreadRuntime = React.useCallback(function useLocalChatThread() {
    const threadTransport = React.useMemo(
      () =>
        new AssistantChatTransport({
          api: "/api/chat",
          body: () => {
            const current = settingsRef.current;
            return {
              provider: current.provider,
              model:
                current.provider === "custom"
                  ? current.customModelId || "llama3.2"
                  : current.model,
              apiKey: current.keys[current.provider] ?? "",
              baseUrl:
                current.provider === "custom" ? current.customBaseUrl : "",
              attachedResponses: getAttachedResponses(),
            };
          },
        }),
      [],
    );

    const chat = useChat({
      transport: threadTransport,
      sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    });
    const runtime = useAISDKRuntime(chat);

    React.useEffect(() => {
      threadTransport.setRuntime(runtime);
    }, [threadTransport, runtime]);

    return runtime;
  }, []);

  const runtime = useRemoteThreadListRuntime({
    runtimeHook: useThreadRuntime,
    adapter: threadListAdapter,
    allowNesting: true,
  });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <OpenLinkTool />
      <SidebarProvider>
        <div className="flex h-dvh w-full overflow-x-hidden pr-0.5">
          <ThreadListSidebar />
          <SidebarInset className="min-w-0">
            <header className="flex h-14 shrink-0 items-center gap-1.5 border-b px-2.5 sm:h-16 sm:gap-2 sm:px-4">
              <SidebarTrigger className="shrink-0" />
              <Separator
                orientation="vertical"
                className="mr-1 hidden h-4 md:block"
              />
              <Breadcrumb className="hidden md:block">
                <BreadcrumbList>
                  <BreadcrumbItem>
                    <BreadcrumbPage>My AI</BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
              <Separator
                orientation="vertical"
                className="mx-1 hidden h-4 md:block"
              />
              <AppNav className="hidden md:flex" />
              <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
                <LabStatusPill />
                <ChatTokenSummaryBadge />
                <ModelSettings
                  settings={settings}
                  onChange={handleSettingsChange}
                />
                <SavedResponsesDrawer />
              </div>
            </header>
            <div className="flex-1 overflow-hidden pb-14 md:pb-0">
              <Thread />
            </div>
            <MobileBottomNav />
          </SidebarInset>
        </div>
      </SidebarProvider>
    </AssistantRuntimeProvider>
  );
};
