#!/bin/bash
set -e

echo "[Startup] Launching 7-day rolling file scraper in background..."
node /app/scraper/index.js &
SCRAPER_PID=$!

echo "[Startup] Launching Next.js production server on port ${PORT:-3000}..."
npx next start -H 0.0.0.0 -p "${PORT:-3000}" &
WEB_PID=$!

# Keep container alive; exit if either process crashes so Coolify auto-restarts
wait -n "$SCRAPER_PID" "$WEB_PID"
exit $?
