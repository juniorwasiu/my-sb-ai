export interface ProjectLink {
  id: string;
  label: string;
  url: string;
  description: string;
  keywords: string[];
}

export const PROJECT_LINKS: ProjectLink[] = [
  {
    id: "chat",
    label: "AI Chat",
    url: "/",
    description: "Main AI assistant chat interface with slash commands and booking tools",
    keywords: ["chat", "home", "assistant", "ai", "/"],
  },
  {
    id: "live",
    label: "Live & Upcoming Matches",
    url: "/live",
    description: "Real-time live playing vFootball matches and upcoming odds (5s auto-refresh)",
    keywords: ["live", "live matches", "upcoming", "playing", "/live"],
  },
  {
    id: "results",
    label: "Match Results (7 Days)",
    url: "/results",
    description: "Completed vFootball match results across the 7-day rolling window with Double Chance and odds",
    keywords: ["results", "result", "history", "scores", "7 days", "/results"],
  },
  {
    id: "match-detail",
    label: "Match Detail Page",
    url: "/match/<gameId>",
    description: "Dedicated mobile-first detail page for any live, upcoming, or completed match with odds, Double Chance, Position Track, and 7-day Head-to-Head",
    keywords: ["match", "match detail", "details", "game", "/match"],
  },
  {
    id: "lab",
    label: "Pattern Lab",
    url: "/lab",
    description: "Automated Pattern Lab runs, strategy rankings, 80%+ elite winners, and real SportyBet booking codes",
    keywords: ["lab", "pattern lab", "die", "recall", "strategies", "/lab"],
  },
  {
    id: "lab-run-detail",
    label: "Pattern Lab Run Detail",
    url: "/lab/<runId>",
    description: "Dedicated deep-dive detail page for a specific Pattern Lab run with all analyses, timeframe stats, and booked legs",
    keywords: ["lab run", "run detail", "lab detail", "/lab/"],
  },
  {
    id: "monitor",
    label: "VPS Monitor",
    url: "/monitor",
    description: "Live VPS health, RAM, CPU, disk usage, and 7-day scraper status",
    keywords: ["monitor", "vps", "health", "ram", "cpu", "server", "/monitor"],
  },
  {
    id: "api-live",
    label: "Live Matches JSON API",
    url: "/api/scraper/live",
    description: "Raw JSON endpoint for live and upcoming vFootball matches",
    keywords: ["api live", "live api", "/api/scraper/live"],
  },
  {
    id: "api-results",
    label: "Results JSON API",
    url: "/api/scraper/results",
    description: "Raw JSON endpoint for 7-day completed vFootball results",
    keywords: ["api results", "results api", "/api/scraper/results"],
  },
  {
    id: "api-status",
    label: "Scraper Status JSON API",
    url: "/api/scraper/status",
    description: "Scraper health, 7-day window dates, and match counts per day",
    keywords: ["status", "scraper status", "/api/scraper/status"],
  },
  {
    id: "sportybet-vfootball",
    label: "SportyBet vFootball Live",
    url: "https://www.sportybet.com/ng/sport/vFootball",
    description: "SportyBet Nigeria vFootball live and upcoming matches page",
    keywords: ["sportybet", "vfootball", "sporty", "sportybet live"],
  },
  {
    id: "sportybet-results",
    label: "SportyBet Live Results",
    url: "https://www.sportybet.com/ng/liveResult/",
    description: "SportyBet official live results page",
    keywords: ["sportybet results", "official results"],
  },
];

export function resolveProjectLink(target: string): {
  url: string;
  label: string;
} {
  const raw = target.trim();
  if (/^https?:\/\//i.test(raw)) {
    return { url: raw, label: raw };
  }
  if (raw.startsWith("/")) {
    const matchDetail = raw.match(/^\/match\/([^/?#]+)/i);
    if (matchDetail) {
      return { url: raw, label: `Match Detail #${decodeURIComponent(matchDetail[1])}` };
    }
    const labDetail = raw.match(/^\/lab\/([^/?#]+)/i);
    if (labDetail) {
      return { url: raw, label: `Lab Run ${decodeURIComponent(labDetail[1])}` };
    }
    const match = PROJECT_LINKS.find((l) => l.url === raw);
    return { url: raw, label: match?.label ?? raw };
  }
  const lower = raw.toLowerCase();
  const exact = PROJECT_LINKS.find(
    (l) =>
      l.id === lower ||
      l.label.toLowerCase() === lower ||
      l.keywords.some((k) => k === lower),
  );
  if (exact) return { url: exact.url, label: exact.label };

  const partial = PROJECT_LINKS.find(
    (l) =>
      l.label.toLowerCase().includes(lower) ||
      l.keywords.some((k) => lower.includes(k) || k.includes(lower)),
  );
  if (partial) return { url: partial.url, label: partial.label };

  // If user passed a 6-char SportyBet booking code directly, open its share link
  if (/^[A-Z0-9]{5,8}$/i.test(raw)) {
    const code = raw.toUpperCase();
    return {
      url: `https://www.sportybet.com/ng/?shareCode=${code}`,
      label: `SportyBet Booking Code ${code}`,
    };
  }

  return { url: "/", label: raw || "AI Chat" };
}

export function buildProjectLinksPromptSection(): string {
  const rows = PROJECT_LINKS.map(
    (l) => `- ${l.label}: ${l.url} (${l.description})`,
  ).join("\n");
  return [
    "PROJECT LINKS & NEW TAB NAVIGATION:",
    "You are aware of all pages and links in this project:",
    rows,
    "Also any SportyBet booking code link (https://www.sportybet.com/ng/?shareCode=<CODE>) or external URL.",
    "Whenever the user asks to open any page, link, booking code, or URL (or uses /open), ALWAYS call the `open_link_in_new_tab` tool with the target URL or page name, AND include a clickable markdown link in your reply.",
  ].join("\n");
}
