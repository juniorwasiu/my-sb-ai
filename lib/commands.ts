export interface SlashCommandDef {
  command: string;
  aliases?: string[];
  category: "Position Tracking" | "Live & Results" | "Team & Utility";
  shortDesc: string;
  meaning: string;
  syntax: string;
  examples: string[];
  aiDirective: string;
}

export const SLASH_COMMANDS: SlashCommandDef[] = [
  {
    command: "/position",
    aliases: ["/pos"],
    category: "Position Tracking",
    shortDesc: "Track 1 slot (1-10) or ALL slots across 1 league or ALL leagues, for last N or ALL rounds",
    meaning:
      "Each kickoff time in a virtual league plays a full round of matches (usually 10 in England, Spain, Italy, France; 9 in Germany). Position #1 is the 1st match, up to Position #10. You can pass a specific value OR 'all' for <league>, <slot>, or [lastN] (where 'all' scans every round in the 7-day rolling files).",
    syntax: "/position <league|all> <slot 1-10|all> [lastN|all] [what to check]",
    examples: [
      "/position England 2 last 10 draws",
      "/position England all last 10",
      "/position England 2 all",
      "/position all all all",
    ],
    aiDirective:
      "The user invoked /position. Call track_position_across_rounds. Each parameter supports 'ALL': league can be a league name or 'ALL', position can be 1-10 or 'ALL' (to compare all 10 positions in a league), and lastN can be a number (default 10) or 'ALL' (every round in the 7-day files). Show clear stats, streaks/droughts, and live/next upcoming matches.",
  },
  {
    command: "/home-position",
    aliases: ["/home-pos", "/home"],
    category: "Position Tracking",
    shortDesc: "Track Home team outcomes & goals at a specific position",
    meaning:
      "Focuses specifically on the Home side sitting at your chosen slot position (1 to 10) across consecutive rounds: Home Win rate, Home goals scored per match, Home clean sheets, Home win streak or drought, and Home odds value.",
    syntax: "/home-position <league> <slot 1-10> [last N] [extra filter]",
    examples: [
      "/home-position England 1 last 10",
      "/home-position Spain 3 last 15 home wins",
      "/home-position Germany 2 last 12",
    ],
    aiDirective:
      "The user invoked /home-position. Call track_position_across_rounds with focus='home'. Focus the analysis on the Home team at that exact slot position: Home Win count & %, Home win streak/drought, average Home goals, Home team scores in each round, and the next Home team playing at that slot.",
  },
  {
    command: "/away-position",
    aliases: ["/away-pos", "/away"],
    category: "Position Tracking",
    shortDesc: "Track Away team outcomes & upsets at a specific position",
    meaning:
      "Focuses specifically on the Away side sitting at your chosen slot position (1 to 10) across consecutive rounds: Away Win rate, Away goals scored, Away upsets, Away win streak or drought, and upcoming Away team at that slot.",
    syntax: "/away-position <league> <slot 1-10> [last N] [extra filter]",
    examples: [
      "/away-position England 5 last 10",
      "/away-position Italy 2 last 15 away wins",
      "/away-position France 7 last 10",
    ],
    aiDirective:
      "The user invoked /away-position. Call track_position_across_rounds with focus='away'. Focus the analysis on the Away team at that exact slot position: Away Win count & %, Away win streak/drought, average Away goals, round-by-round scores, and the next Away team at that slot.",
  },
  {
    command: "/draw-position",
    aliases: ["/draw-pos", "/draw"],
    category: "Position Tracking",
    shortDesc: "Track Draws, draw streaks & draw droughts at a position",
    meaning:
      "Tracks how often your chosen slot position (1 to 10) ends in a Draw (including HT draws, 0-0, 1-1, 2-2), how many consecutive rounds it has gone without a draw (draw drought), or consecutive draws (draw streak).",
    syntax: "/draw-position <league> <slot 1-10> [last N]",
    examples: [
      "/draw-position England 2 last 10",
      "/draw-position Spain 6 last 20",
      "/draw-position Italy 4 last 15",
    ],
    aiDirective:
      "The user invoked /draw-position. Call track_position_across_rounds with focus='draw'. Highlight FT draws, HT draws, draw %, current draw streak, current draw drought (rounds since last draw), exact draw scores, and the live/next match at that slot.",
  },
  {
    command: "/dc-position",
    aliases: ["/dc-pos", "/dc", "/double-chance", "/12", "/1x", "/x2"],
    category: "Position Tracking",
    shortDesc: "Track Double Chance (1X Home or Draw, 12 Home or Away, X2 Draw or Away) at a position",
    meaning:
      "Tracks Double Chance outcomes at your chosen slot position (1 to 10 or 'all') across recent rounds: 1X (Home or Draw), 12 (Home or Away, meaning either team wins and NOT a Draw), and X2 (Draw or Away), including hit rates and active streaks/droughts.",
    syntax: "/dc-position <league|all> <slot 1-10|all> [lastN|all] [1X|12|X2]",
    examples: [
      "/dc-position England 2 last 10 12",
      "/12 England all last 15",
      "/dc Spain 4 all",
    ],
    aiDirective:
      "The user invoked Double Chance position tracking. Call track_position_across_rounds with focus='dc'. Clearly report 1X (Home or Draw), 12 (Home or Away, NOT 'Home vs Away'), and X2 (Draw or Away) counts, percentages, and active streaks/droughts.",
  },
  {
    command: "/over-position",
    aliases: ["/over-pos", "/over", "/under-position", "/under"],
    category: "Position Tracking",
    shortDesc: "Track Over/Under 1.5, Home 1.5, Away 1.5, Over/Under 2.5 & goal totals at a position",
    meaning:
      "Tracks goal volume at a specific slot position (1 to 10 or 'all') across recent rounds: 1.5 / Over 1.5 (2+ total goals), Under 1.5 (0 or 1 total goal), Home 1.5 (Home Over 1.5 = Home team 2+ goals), Away 1.5 (Away Over 1.5 = Away team 2+ goals), Over 2.5 rate, Under 2.5 rate, average total goals, current Over/Under streak, and O/U odds for the next fixture at that slot.",
    syntax: "/over-position <league|all> <slot 1-10|all> [lastN|all] [1.5|Home 1.5|Away 1.5|2.5]",
    examples: [
      "/over-position Germany 3 last 15",
      "/over-position England 1 last 10 1.5",
      "/over-position Spain 2 last 15 Home 1.5",
      "/over-position France 8 last 12 Away 1.5",
    ],
    aiDirective:
      "The user invoked /over-position. Call track_position_across_rounds with focus='over'. Highlight 1.5 / Over 1.5 (2+ total goals), Under 1.5 (0-1 total goals), Home 1.5 (Home 2+ goals), Away 1.5 (Away 2+ goals), Over 2.5 and Under 2.5 counts & %, average total goals, current Over/Under streak, round-by-round scores with goal totals, and the next match O/U odds at that slot.",
  },
  {
    command: "/goals-1.5",
    aliases: ["/1.5", "/o1.5", "/over-1.5"],
    category: "Position Tracking",
    shortDesc: "Track 1.5 (Over 1.5 = 2+ total goals), Under 1.5, Home 1.5, and Away 1.5 at a position",
    meaning:
      "Tracks 1.5 goal markets at a slot position (1 to 10 or 'all') across a league (or 'all'): 1.5 / Over 1.5 (2 or more total match goals), Under 1.5 (0 or 1 total goal), Home 1.5 (Home team scores 2+ goals), and Away 1.5 (Away team scores 2+ goals).",
    syntax: "/goals-1.5 <league|all> <slot 1-10|all> [lastN|all]",
    examples: [
      "/goals-1.5 England 2 last 15",
      "/1.5 Spain all last 10",
      "/over-1.5 Germany 4 all",
    ],
    aiDirective:
      "The user invoked /goals-1.5. Call track_position_across_rounds with focus='over' (and backtest_custom_rule with market='Over 1.5' if they ask for 7-day backtest stats). Report Over 1.5 (2+ total goals), Under 1.5 (0-1 goal), Home 1.5 (Home 2+ goals), and Away 1.5 (Away 2+ goals) hit rates, recent scores, and the next upcoming match at that slot.",
  },
  {
    command: "/home-1.5",
    aliases: ["/home1.5", "/h1.5"],
    category: "Position Tracking",
    shortDesc: "Track Home 1.5 (Home team scores 2+ goals) at a position",
    meaning:
      "Tracks how often the Home team alone scores 2 or more goals (Home Over 1.5: homeGoals >= 2) at your chosen slot position (1 to 10 or 'all') across recent rounds, including hit rate, average Home goals, and the next Home team at that slot.",
    syntax: "/home-1.5 <league|all> <slot 1-10|all> [lastN|all]",
    examples: [
      "/home-1.5 England 1 last 15",
      "/home1.5 Spain all last 10",
      "/home-1.5 Germany 3 all",
    ],
    aiDirective:
      "The user invoked /home-1.5. Call track_position_across_rounds with focus='home' (and backtest_custom_rule with market='Home Over 1.5' if they ask for backtest ROI/EV). Clearly report Home Over 1.5 (Home 2+ goals) hit rate (home_over_1_5_pct), average Home goals, round-by-round scores where Home scored 2+, and the next Home team at that slot.",
  },
  {
    command: "/away-1.5",
    aliases: ["/away1.5", "/a1.5"],
    category: "Position Tracking",
    shortDesc: "Track Away 1.5 (Away team scores 2+ goals) at a position",
    meaning:
      "Tracks how often the Away team alone scores 2 or more goals (Away Over 1.5: awayGoals >= 2) at your chosen slot position (1 to 10 or 'all') across recent rounds, including hit rate, average Away goals, and the next Away team at that slot.",
    syntax: "/away-1.5 <league|all> <slot 1-10|all> [lastN|all]",
    examples: [
      "/away-1.5 England 5 last 15",
      "/away1.5 Italy all last 10",
      "/away-1.5 France 7 all",
    ],
    aiDirective:
      "The user invoked /away-1.5. Call track_position_across_rounds with focus='away' (and backtest_custom_rule with market='Away Over 1.5' if they ask for backtest ROI/EV). Clearly report Away Over 1.5 (Away 2+ goals) hit rate (away_over_1_5_pct), average Away goals, round-by-round scores where Away scored 2+, and the next Away team at that slot.",
  },
  {
    command: "/btts-position",
    aliases: ["/btts-pos", "/gg-position", "/btts", "/gg"],
    category: "Position Tracking",
    shortDesc: "Track Both Teams To Score (GG / NG) at a position",
    meaning:
      "Tracks how often both teams score (GG / BTTS Yes) vs clean sheets (NG / BTTS No) at your chosen slot position across recent rounds, including active GG/NG streaks.",
    syntax: "/btts-position <league> <slot 1-10> [last N]",
    examples: [
      "/btts-position England 4 last 10",
      "/btts-position Spain 2 last 15",
    ],
    aiDirective:
      "The user invoked /btts-position. Call track_position_across_rounds with focus='btts'. Highlight BTTS (GG) count & %, NG count & %, active BTTS streak or drought, and round-by-round scores.",
  },
  {
    command: "/ht-position",
    aliases: ["/ht-pos", "/ht"],
    category: "Position Tracking",
    shortDesc: "Track Half-Time scores & HT/FT patterns at a position",
    meaning:
      "Tracks Half-Time (HT) scores and HT-to-FT outcomes (e.g. HT Draw / FT Home, comebacks, 1st-half goals) at a specific slot position across recent rounds.",
    syntax: "/ht-position <league> <slot 1-10> [last N]",
    examples: [
      "/ht-position England 2 last 10",
      "/ht-position Italy 5 last 15",
    ],
    aiDirective:
      "The user invoked /ht-position. Call track_position_across_rounds with focus='ht'. Focus on HT scores, HT outcomes (Home/Draw/Away), HT-to-FT patterns, and 1st-half goal rates across the rounds.",
  },
  {
    command: "/live-position",
    aliases: ["/live-pos"],
    category: "Position Tracking",
    shortDesc: "Track a specific slot position in LIVE play & next round",
    meaning:
      "Checks what is happening right now at your chosen slot position (1 to 10) in currently playing LIVE matches (live score, half, clock) plus the next upcoming match and odds at that exact slot.",
    syntax: "/live-position <league> <slot 1-10>",
    examples: [
      "/live-position England 2",
      "/live-position Spain 1",
    ],
    aiDirective:
      "The user invoked /live-position. Call track_position_across_rounds (with lastN=5 for quick context) AND get_live_matches so you report the exact currently playing LIVE match (score, half, clock) and next UPCOMING fixture (with 1X2 & O/U odds) at that slot position.",
  },
  {
    command: "/odds-position",
    aliases: ["/odds-pos"],
    category: "Position Tracking",
    shortDesc: "Compare pre-match odds vs outcomes at a specific position",
    meaning:
      "Compares the pre-match 1X2 and Over/Under 2.5 odds against actual results at a specific slot position (showing when favorites won vs upsets).",
    syntax: "/odds-position <league> <slot 1-10> [last N]",
    examples: [
      "/odds-position England 3 last 10",
      "/odds-position Spain 1 last 15",
    ],
    aiDirective:
      "The user invoked /odds-position. Call track_position_across_rounds and analyze how pre-match odds (when present) compared to actual outcomes, plus show the odds on the next upcoming match at that slot.",
  },
  {
    command: "/streak",
    aliases: ["/streaks", "/scan"],
    category: "Position Tracking",
    shortDesc: "Scan ALL positions (1 to 10) for hottest streaks & droughts",
    meaning:
      "Scans every slot position (1 through 10) in a league across recent rounds and highlights the strongest active streaks and longest droughts (e.g. which position has gone the most rounds without a Draw, or hit Over 2.5 the most times in a row).",
    syntax: "/streak <league> [last N] [optional market: draw/over/home/away/btts]",
    examples: [
      "/streak England last 15",
      "/streak Spain last 20 draws",
      "/streak Germany last 10 over 2.5",
    ],
    aiDirective:
      "The user invoked /streak. Call scan_all_positions_streaks for the requested league and lastN (default 15). Rank the top active streaks and longest droughts across positions 1 to 10 clearly.",
  },
  {
    command: "/lab",
    aliases: ["/die", "/run-lab", "/analyze"],
    category: "Position Tracking",
    shortDesc: "Run automated Pattern Lab analyses, book real SportyBet codes, and save to /lab (0 AI memory impact)",
    meaning:
      "Runs the automated Pattern Lab without touching AI memory or consuming AI tokens. Use /lab by itself to run 5 automated position pattern analyses across Daily, Mid-Week (3-day), and 7-Day windows across ALL leagues and each individual league, prioritizing proven 100% working strategies, booking real SportyBet codes, and saving every run to /lab. Use /lab <spec> (for example /lab 1.5 for Over 1.5 = 2+ total goals, /lab england home 1.5 for Home 2+ goals, /lab spain away 1.5 for Away 2+ goals, /lab england over 2.5, or /lab 2.5) to run a targeted scoped analysis (which also auto-runs the full 5-strategy /lab first if Lab is not active yet).",
    syntax: "/lab [min odd e.g. 2.5 | league | market e.g. 1.5, Home 1.5, Away 1.5 | pos #]",
    examples: [
      "/lab",
      "/lab 1.5",
      "/lab england home 1.5 4 odds",
      "/lab spain away 1.5",
      "/lab england over 2.5 min 3.5",
      "/lab spain 12 @3.0",
    ],
    aiDirective:
      "Intercepted directly on the server with zero LLM calls and zero effect on AI memory.",
  },
  {
    command: "/live",
    category: "Live & Results",
    shortDesc: "Show all currently playing live matches right now",
    meaning:
      "Fetches all currently playing LIVE vFootball matches from the real-time 5-second feed, including live scores, match half/clock, and slot position.",
    syntax: "/live [optional league or team]",
    examples: ["/live", "/live England", "/live ARS"],
    aiDirective:
      "The user invoked /live. Call get_live_matches with status='LIVE' (and optional league/team filter) and display the currently playing matches with their slot position, live score, and clock.",
  },
  {
    command: "/results",
    category: "Live & Results",
    shortDesc: "Show recent completed results from the 7-day files",
    meaning:
      "Queries completed match results (FT score, HT score, slot position, and pre-match odds) from the rolling 7-day local files.",
    syntax: "/results [league] [date: today / all / YYYY-MM-DD]",
    examples: ["/results England today", "/results Spain 2026-12-25", "/results"],
    aiDirective:
      "The user invoked /results. Call get_match_results with the requested league and date (default TODAY) and summarize the results cleanly.",
  },
  {
    command: "/book",
    aliases: ["/bet", "/code", "/slip"],
    category: "Live & Results",
    shortDesc: "Generate a real SportyBet vFootball booking code for 1 or more matches",
    meaning:
      "Creates a real, live SportyBet booking code (no login or stake required) for one or more vFootball upcoming or live matches. You can pick matches by league and slot position (e.g. England position 2), by team names (e.g. ARS vs EVE), or by game_id. Supported markets: Home (1), Draw (X), Away (2), Double Chance 1X (Home or Draw), 12 (Home or Away), X2 (Draw or Away), 1.5 / Over 1.5 (2+ total goals), Under 1.5 (0 or 1 total goal), Home 1.5 / Home Over 1.5 (Home 2+ goals), Away 1.5 / Away Over 1.5 (Away 2+ goals), Over 2.5, Under 2.5, GG (BTTS Yes), NG (BTTS No), and 1st Half 1X2.",
    syntax: "/book <league position | team vs team | game_id> <pick> [, more legs...]",
    examples: [
      "/book England 2 12",
      "/book ARS vs EVE Over 1.5",
      "/book England 1 Home 1.5, Spain 3 Away 1.5",
      "/book England 1 Home, Spain 3 1X, Germany 2 Over 2.5",
      "/book live England 2 1X",
    ],
    aiDirective:
      "The user invoked /book. Call book_vfootball_matches with their requested match selection(s) and market pick(s). Present the returned real SportyBet booking code, shareable URL, total combined odds, and a clean breakdown of every booked leg (League, Position, Day/Date/Time, Matchup, Market/Pick, and Odd). Never invent or guess a booking code; only report what book_vfootball_matches returns.",
  },
  {
    command: "/h2h",
    category: "Team & Utility",
    shortDesc: "Head-to-head stats between two teams over the last 7 days",
    meaning:
      "Finds all meetings between two teams across the last 7 days and computes wins, draws, average goals, Over 2.5 %, BTTS %, and exact recent scores.",
    syntax: "/h2h <team1> <team2>",
    examples: ["/h2h ARS MCI", "/h2h RMA FCB"],
    aiDirective:
      "The user invoked /h2h. Call get_team_or_league_stats with team and opponent over the 7-day window (date='ALL') and summarize the head-to-head record.",
  },
  {
    command: "/team",
    category: "Team & Utility",
    shortDesc: "Full 7-day form & stats for a single team",
    meaning:
      "Computes a team's 7-day win/draw/loss record, average goals, Over 2.5 %, BTTS %, and most recent match scores.",
    syntax: "/team <team code>",
    examples: ["/team ARS", "/team PSG", "/team BMU"],
    aiDirective:
      "The user invoked /team. Call get_team_or_league_stats for that team (date='ALL') and present its 7-day form and recent scores.",
  },
  {
    command: "/compare",
    aliases: ["/relate"],
    category: "Team & Utility",
    shortDesc: "Compare or relate saved AI responses from any day or chat",
    meaning:
      "Use the Bookmark or Compare icon on any AI reply to save it, then click 'Saved' in the top bar to select 1 or more saved replies from any day and compare, relate, or ask custom questions about them.",
    syntax: "/compare [your question about attached saved responses]",
    examples: [
      "/compare highlight what changed and recurring patterns",
      "/relate find common streaks across these saved days",
    ],
    aiDirective:
      "Compare or relate all attached saved responses carefully, referencing each response's #ID and timestamp, and highlight differences, similarities, and patterns.",
  },
  {
    command: "/email",
    aliases: ["/mail", "/send-email"],
    category: "Team & Utility",
    shortDesc: "Send a clean, formatted HTML email via Namecheap Private Email",
    meaning:
      "Formats your requested analysis, booking code, live matches, or results into a clean, responsive HTML email (with zero em-dashes) and sends it directly via Namecheap Private Email SMTP.",
    syntax: "/email <recipient@example.com> <what to send>",
    examples: [
      "/email you@example.com today's England Virtual results summary",
      "/email you@example.com send the last booking code and position 2 analysis",
    ],
    aiDirective:
      "The user invoked /email. Gather any requested data with your tools first if needed, then call send_email with a clear subject, well-structured content (tables, bullets, headings, zero em-dashes), and optional CTA button link.",
  },
  {
    command: "/recall",
    aliases: ["/remember", "/use-lab"],
    category: "Team & Utility",
    shortDesc: "Attach verified working /lab analyses, top-ranked strategies, and 80%+ winners to this AI chat turn",
    meaning:
      "Reads verified working /lab analyses, top-ranked strategies (All-Time and Today), and settled 80%+ winning slips from the Pattern Lab store and attaches them to your current AI conversation so the assistant can use proven patterns to aid your prompt.",
    syntax: "/recall [your question or betting request]",
    examples: [
      "/recall what are the strongest working strategies right now?",
      "/remember build a 3-leg slip from today's top 80%+ winners",
      "/use-lab compare England and Spain working patterns",
    ],
    aiDirective:
      "The user invoked /recall. Use the injected verified Pattern Lab context (and call recall_lab_winners if you need to inspect or filter specific leagues, rankings, or 80%+ winners) to ground your advice in proven working /lab strategies.",
  },
  {
    command: "/open",
    aliases: ["/go", "/visit"],
    category: "Team & Utility",
    shortDesc: "Open any project page (live, results, lab, monitor, sportybet, booking link) in a new tab",
    meaning:
      "Triggers your browser to open any page in this project (/live, /results, /lab, /monitor, /, /api/scraper/status), SportyBet vFootball, or a booking code URL in a new tab.",
    syntax: "/open <live|results|lab|monitor|chat|sportybet|status|booking-code|url>",
    examples: [
      "/open live",
      "/open results",
      "/open lab",
      "/open monitor",
      "/open sportybet",
    ],
    aiDirective:
      "The user invoked /open. Call the frontend tool open_link_in_new_tab with the requested target page or URL, and also provide a clickable markdown link in your reply.",
  },
  {
    command: "/analyse",
    aliases: ["/analyze-now"],
    category: "Position Tracking",
    shortDesc: "On-demand refresh + top 3 patterns & top 3 open picks (0 AI tokens, honest edge check)",
    meaning:
      "Calls refresh(), ranks open pre-match fixtures using code-only Phase 2 survivors, and returns a short summary (top 3 patterns + top 3 picks) with an honest verdict (saying 'no edge found' when 0 patterns meet the 1,000+ unseen picks PROVEN bar).",
    syntax: "/analyse [optional league or market filter]",
    examples: [
      "/analyse",
      "/analyse england over 1.5",
      "/analyse spain 12",
    ],
    aiDirective:
      "Executed directly on the server with 0 AI tokens via runOnDemandAnalysis.",
  },
  {
    command: "/mybets",
    aliases: ["/bets"],
    category: "Live & Results",
    shortDesc: "Show your private real booking codes & paper slips (wins and losses shown clearly)",
    meaning:
      "Calls refresh() and displays only your private real SportyBet booking codes and paper slips scoped to your server-resolved owner_id, showing losses as clearly as wins.",
    syntax: "/mybets",
    examples: ["/mybets"],
    aiDirective:
      "Executed directly on the server with 0 AI tokens via getOwnerBetsSummary.",
  },
  {
    command: "/paper",
    aliases: ["/paper-bet"],
    category: "Live & Results",
    shortDesc: "Track a paper slip without a SportyBet booking code (with analysis, slip chance & kickoffs)",
    meaning:
      "Runs refresh() and analysis on open pre-match fixtures, logs a paper slip under your private owner_id without generating a real booking code, and settles it automatically as matches finish.",
    syntax: "/paper [target odds or market, e.g. 10 odds | england over 1.5]",
    examples: [
      "/paper 10 odds",
      "/paper england 1.5 3 odds",
    ],
    aiDirective:
      "Executed directly on the server with 0 AI tokens via runOnDemandBookOrPaper(isPaper: true).",
  },
  {
    command: "/help",
    aliases: ["/commands"],
    category: "Team & Utility",
    shortDesc: "List all available slash commands and @@ usage",
    meaning:
      "Displays every available /command, its syntax, and how to use @@ before any command to inspect what it does.",
    syntax: "/help",
    examples: ["/help", "@@/position"],
    aiDirective:
      "List all available slash commands clearly for the user.",
  },
];

export function findSlashCommand(rawToken: string): SlashCommandDef | undefined {
  const normalized = rawToken.trim().toLowerCase();
  const withSlash = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return SLASH_COMMANDS.find(
    (c) =>
      c.command === withSlash ||
      (c.aliases && c.aliases.includes(withSlash)),
  );
}

export function formatSingleCommandHelp(cmd: SlashCommandDef): string {
  const aliases = cmd.aliases?.length ? ` (aliases: ${cmd.aliases.join(", ")})` : "";
  return [
    `**${cmd.command}**${aliases}`,
    "",
    `**What it does:** ${cmd.meaning}`,
    "",
    `**Syntax:** \`${cmd.syntax}\``,
    "",
    "**Examples:**",
    ...cmd.examples.map((ex) => `- \`${ex}\``),
  ].join("\n");
}

export function formatAllCommandsHelp(): string {
  const groups: Record<string, SlashCommandDef[]> = {};
  for (const cmd of SLASH_COMMANDS) {
    if (!groups[cmd.category]) groups[cmd.category] = [];
    groups[cmd.category].push(cmd);
  }
  const lines: string[] = [
    "**Available Chat Commands**",
    "",
    "Tip: Type `@@` before any command (for example `@@/position` or `@@/home-position`) to see what it means right in chat without using AI tokens.",
    "",
  ];
  for (const [category, cmds] of Object.entries(groups)) {
    lines.push(`**${category}**`);
    for (const c of cmds) {
      lines.push(`- \`${c.command}\`: ${c.shortDesc} (e.g. \`${c.examples[0]}\`)`);
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}

/**
 * Checks if a chat message is a `@@` command-help lookup (e.g. `@@/position`, `@@home-position`, `@@`, or `/help`).
 * Returns formatted help text if matched, otherwise null.
 */
export function resolveInstantCommandHelp(userText: string): string | null {
  const trimmed = userText.trim();
  if (!trimmed) return null;

  if (/^\/(help|commands)$/i.test(trimmed)) {
    return formatAllCommandsHelp();
  }

  // Matches standalone `@@`, `@@ /position`, `@@/position`, `@@/home-1.5`, or `@@position`
  const atMatch = trimmed.match(/^@@(?:\s*(\/?[a-z0-9.-]+))?$/i);
  if (!atMatch) return null;

  const target = (atMatch[1] || "").trim();
  if (!target) {
    return formatAllCommandsHelp();
  }

  const found = findSlashCommand(target);
  if (found) {
    return formatSingleCommandHelp(found);
  }

  // Partial fuzzy match if user typed a prefix like @@home or @@draw
  const clean = target.replace(/^\//, "").toLowerCase();
  const partials = SLASH_COMMANDS.filter(
    (c) =>
      c.command.includes(clean) ||
      c.shortDesc.toLowerCase().includes(clean) ||
      c.aliases?.some((a) => a.includes(clean)),
  );

  if (partials.length === 1) {
    return formatSingleCommandHelp(partials[0]);
  }
  if (partials.length > 1) {
    return [
      `Matching commands for \`${target}\`:`,
      "",
      ...partials.map((p) => `- \`${p.command}\`: ${p.shortDesc}`),
      "",
      "Type `@@` followed by the exact command name to see full details.",
    ].join("\n");
  }

  return `Unknown command \`${target}\`.\n\n${formatAllCommandsHelp()}`;
}

/**
 * If the user's message starts with a known `/command`, returns a tailored system directive
 * so the AI knows the exact meaning of the command and which tool to call immediately.
 */
export function buildSlashCommandDirective(userText: string): string | null {
  const trimmed = userText.trim();
  if (!trimmed.startsWith("/")) return null;
  const firstToken = trimmed.split(/\s+/)[0];
  const cmd = findSlashCommand(firstToken);
  if (!cmd) return null;
  return [
    `ACTIVE SLASH COMMAND: ${cmd.command}`,
    `COMMAND DEFINITION: ${cmd.meaning}`,
    `EXECUTION INSTRUCTION: ${cmd.aiDirective}`,
  ].join("\n");
}
