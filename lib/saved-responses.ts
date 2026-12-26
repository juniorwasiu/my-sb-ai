export interface SavedResponse {
  id: string;
  title: string;
  savedAt: string;
  dayLabel: string;
  content: string;
}

const STORAGE_KEY = "my_ai_saved_responses_v1";
const SELECTED_KEY = "my_ai_attached_response_ids_v1";
const COUNTER_KEY = "my_ai_saved_counter_v1";
export const SAVED_UPDATED_EVENT = "my-ai-saved-responses-updated";

function notifyUpdate() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SAVED_UPDATED_EVENT));
  }
}

export function formatSavedDayTime(date = new Date()): string {
  const weekday = date.toLocaleDateString("en-US", { weekday: "short" });
  const day = date.getDate();
  const month = date.toLocaleDateString("en-US", { month: "short" });
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${weekday}, ${day} ${month} ${hh}:${mm}`;
}

function buildTitleFromContent(content: string): string {
  const firstLine = content
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#*\->\s`]+/, "").trim())
    .find((l) => l.length > 0);
  if (!firstLine) return "Saved AI Response";
  return firstLine.length > 68 ? `${firstLine.slice(0, 68)}...` : firstLine;
}

export function loadSavedResponses(): SavedResponse[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedResponse[]) : [];
  } catch {
    return [];
  }
}

export function loadAttachedResponseIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SELECTED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

export function setAttachedResponseIds(ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    const unique = Array.from(new Set(ids));
    window.localStorage.setItem(SELECTED_KEY, JSON.stringify(unique));
    notifyUpdate();
  } catch {
    // Ignore storage errors
  }
}

export function getAttachedResponses(): SavedResponse[] {
  const ids = new Set(loadAttachedResponseIds());
  if (ids.size === 0) return [];
  return loadSavedResponses().filter((r) => ids.has(r.id));
}

export function saveResponseItem(
  content: string,
  attachImmediately = false,
): SavedResponse | null {
  if (typeof window === "undefined") return null;
  const trimmed = content.trim();
  if (!trimmed) return null;

  const existing = loadSavedResponses();
  // Avoid exact duplicate save if the same content is already saved
  const dup = existing.find((r) => r.content === trimmed);
  if (dup) {
    if (attachImmediately) {
      setAttachedResponseIds([...loadAttachedResponseIds(), dup.id]);
    }
    return dup;
  }

  const nextNum =
    Number(window.localStorage.getItem(COUNTER_KEY) || existing.length) + 1;
  window.localStorage.setItem(COUNTER_KEY, String(nextNum));

  const now = new Date();
  const item: SavedResponse = {
    id: `#${nextNum}`,
    title: buildTitleFromContent(trimmed),
    savedAt: now.toISOString(),
    dayLabel: formatSavedDayTime(now),
    content: trimmed,
  };

  const updated = [item, ...existing].slice(0, 100);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));

  if (attachImmediately) {
    setAttachedResponseIds([...loadAttachedResponseIds(), item.id]);
  } else {
    notifyUpdate();
  }
  return item;
}

export function deleteSavedResponse(id: string): void {
  if (typeof window === "undefined") return;
  const updated = loadSavedResponses().filter((r) => r.id !== id);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  const attached = loadAttachedResponseIds().filter((x) => x !== id);
  window.localStorage.setItem(SELECTED_KEY, JSON.stringify(attached));
  notifyUpdate();
}

export function toggleAttachResponse(id: string): void {
  const current = loadAttachedResponseIds();
  if (current.includes(id)) {
    setAttachedResponseIds(current.filter((x) => x !== id));
  } else {
    setAttachedResponseIds([...current, id]);
  }
}

export function clearAttachedResponses(): void {
  setAttachedResponseIds([]);
}
