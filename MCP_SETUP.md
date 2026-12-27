# My SB AI MCP Server Setup Guide

This application exposes a full Model Context Protocol (MCP) server (`my-sb-ai-mcp`, JSON-RPC 2.0, protocol versions `2025-03-26` and `2024-11-05`) over two transports:

1. **Remote Streamable HTTP**: `POST /api/mcp` (plus `GET /api/mcp` health/metadata, `DELETE /api/mcp` stateless session close, and `OPTIONS /api/mcp` CORS preflight).
2. **Local Stdio**: `mcp/stdio-server.ts` via `npm run mcp` (or `node --no-warnings mcp/stdio-server.ts` on Node 24+).

Bookings generated through MCP are automatically tagged with `source: "mcp"` and appear with an **MCP** badge and filter pill in the Pattern Lab Booked Codes tab.

---

## 1. Configure `MCP_API_TOKEN`

### Local Development (`.env.local`)

Add a strong random token to `.env.local` in the project root:

```env
MCP_API_TOKEN=replace-with-a-long-random-secret
```

- When `NODE_ENV !== "production"` and neither `MCP_API_TOKEN` nor `APP_ACCESS_KEY` is set, `/api/mcp` allows local testing without a token.
- Once `MCP_API_TOKEN` (or `APP_ACCESS_KEY`) is set, every request to `/api/mcp` must send the token in either `Authorization: Bearer <MCP_API_TOKEN>` or `x-mcp-token: <MCP_API_TOKEN>`.

### Production (Coolify)

1. Open your Coolify service for this app and go to **Environment Variables**.
2. Add `MCP_API_TOKEN` with a high-entropy secret (for example, `openssl rand -hex 32`).
3. Redeploy or restart the container.
4. Notes on production security:
   - `/api/mcp` bypasses the generic `APP_ACCESS_KEY` middleware check and enforces its own dedicated constant-time token verification.
   - If `MCP_API_TOKEN` is unset in production, `/api/mcp` falls back to `APP_ACCESS_KEY`. If neither is configured in production, `/api/mcp` returns `503 Service Unavailable`.
   - Requests are rate-limited to **60 requests per minute per IP**.

---

## 2. Remote Streamable HTTP Client Config

Use this config in Claude Desktop, Cursor, Antigravity, Windsurf, or any MCP client that supports Streamable HTTP.

### Localhost (`http://localhost:3000/api/mcp`)

```json
{
  "mcpServers": {
    "my-sb-ai": {
      "url": "http://localhost:3000/api/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_API_TOKEN"
      }
    }
  }
}
```

### Production / Coolify (`https://ai.socialxchange.xyz/api/mcp`)

```json
{
  "mcpServers": {
    "my-sb-ai": {
      "url": "https://ai.socialxchange.xyz/api/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_MCP_API_TOKEN"
      }
    }
  }
}
```

You can also pass `"x-mcp-token": "YOUR_MCP_API_TOKEN"` instead of the `Authorization` header if your client prefers custom headers.

Quick `curl` health check:

```bash
curl -s -H "Authorization: Bearer YOUR_MCP_API_TOKEN" https://ai.socialxchange.xyz/api/mcp
```

---

## 3. Local Stdio Client Config

The local stdio server runs directly on Node 24+ with zero extra dependencies, automatically loads `.env.local` from the project root, resolves TypeScript `@/` imports, and keeps `stdout` strictly clean for JSON-RPC 2.0 messages.

### Standard Config (Direct Node Command)

```json
{
  "mcpServers": {
    "my-sb-ai-local": {
      "command": "node",
      "args": [
        "--no-warnings",
        "C:/Users/HP/Documents/sb/my ai/mcp/stdio-server.ts"
      ],
      "cwd": "C:/Users/HP/Documents/sb/my ai"
    }
  }
}
```

### Alternative Config (npm script)

```json
{
  "mcpServers": {
    "my-sb-ai-local": {
      "command": "npm",
      "args": ["run", "--silent", "mcp"],
      "cwd": "C:/Users/HP/Documents/sb/my ai"
    }
  }
}
```

On Windows, if your MCP host requires the `.cmd` shim for npm, set `"command": "npm.cmd"`. Using `"command": "node"` directly (first snippet) is faster and avoids npm wrapper output.

---

## 4. Exposed MCP Capabilities

### Tools (15)

| Tool Name | Purpose |
| --- | --- |
| `get_live_matches` | Get live playing and upcoming SportyBet vFootball matches with scores, clock, slot position (1 to 10), bookable flag, and pre-match odds. |
| `get_match_results` | Query completed vFootball match results (FT/HT scores, slot position, and pre-match odds) from the rolling 7-day files. |
| `get_match_details` | Get full details for a `game_id`, including Double Chance outcomes (`1X`, `12`, `X2`), 10-round slot position track, and 7-day H2H stats. |
| `track_position_across_rounds` | Track a round slot position (1 to 10 or `ALL`) across consecutive rounds in a league (or `ALL`) with percentages, Double Chance, streaks, droughts, and live/next match. |
| `get_team_or_league_stats` | Compute rolling W/D/L, average goals, Over 2.5%, BTTS%, frequent scores, and recent matches for a team, head-to-head matchup, or league. |
| `backtest_custom_rule` | Deterministically backtest a custom rule across the 7-day dataset by league, slot position, target market, and optional odds or team filter. |
| `get_scraper_status` | Read live scraper health, rolling 7-day retention window, live/upcoming counts, and per-day match totals. |
| `book_vfootball_matches` | Generate a real SportyBet booking code for one or more upcoming vFootball matches and record it in the tracker with `source: "mcp"`. |
| `get_tracked_bookings` | Auto-settle pending bookings and return tracked SportyBet booking codes with Full-Code Wins, Total Match Wins, and filters by source or status. |
| `run_pattern_lab` | Run automated Pattern Lab actions: `full` (5 analyses + booking codes), `scoped` (targeted spec), `verify` (settle legs), or `reuse` (re-book a proven strategy). |
| `get_lab_dashboard` | Read Pattern Lab status, summary stats, top all-time and today strategies, elite 80%+ winners, and recent runs. |
| `get_lab_run_detail` | Retrieve full details for a specific Pattern Lab run by `runId`, including analyses, timeframe stats, and booked legs. |
| `recall_lab_winners` | Recall deduplicated verified working Pattern Lab strategies cross-checked against live upcoming odds and Expected Value (EV%), plus 80%+ elite winners. |
| `send_email` | Send a clean, responsive HTML email (zero em-dashes) via Namecheap Private Email SMTP with optional booking code callout and CTA button. |
| `list_project_links` | List all app pages, JSON API routes, and SportyBet vFootball links (optionally resolved against a provided `baseUrl`). |

### Resources (4)

| URI | Name | Description |
| --- | --- | --- |
| `sb://live` | Live and Upcoming vFootball Matches | Real-time live playing and upcoming matches with scores, slot positions, and odds. |
| `sb://status` | 7-Day Scraper Status | Current scraper health, 7-day rolling date window, and match counts per day. |
| `sb://lab/summary` | Pattern Lab Summary | Active Pattern Lab status, overall hit-rate summary, top strategies, and elite 80%+ winner count. |
| `sb://bookings` | Tracked SportyBet Bookings | Settled and pending tracked SportyBet booking codes with strict Full-Code Wins and Total Match Wins. |

### Prompts (7)

| Prompt Name | Slash Command | Arguments |
| --- | --- | --- |
| `position` | `/position` | `position` (required), `league`, `lastN` |
| `dc-position` | `/dc-position` | `position` (required), `league`, `lastN`, `option` (`1X`, `12`, or `X2`) |
| `lab` | `/lab` | `spec` |
| `recall` | `/recall` | `spec`, `question` |
| `book` | `/book` | `selections` (required), `region` |
| `streak` | `/streak` | `league` (required), `lastN` |
| `h2h` | `/h2h` | `team1` (required), `team2` (required) |
