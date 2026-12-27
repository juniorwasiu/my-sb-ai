#!/bin/bash
set -e

DATA_DIR="${SCRAPER_DATA_DIR:-/app/scraper/data}"
mkdir -p "$DATA_DIR" "$DATA_DIR/results"

SCRAPER_PID=""
WEB_PID=""

cleanup() {
  echo "[Shutdown] Signal received, stopping scraper and Next.js server..."
  if [ -n "$WEB_PID" ]; then
    kill -TERM "$WEB_PID" 2>/dev/null || true
  fi
  if [ -n "$SCRAPER_PID" ]; then
    kill -TERM "$SCRAPER_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
  exit 0
}

trap cleanup SIGTERM SIGINT

echo "[Startup] Launching 7-day rolling file scraper in background..."
node /app/scraper/index.js &
SCRAPER_PID=$!

echo "[Startup] Launching Next.js production server on port ${PORT:-3000}..."
./node_modules/.bin/next start -H 0.0.0.0 -p "${PORT:-3000}" &
WEB_PID=$!

# Keep container alive; exit if either process crashes so Coolify auto-restarts
set +e
wait -n "$SCRAPER_PID" "$WEB_PID"
EXIT_CODE=$?

echo "[Shutdown] A managed process exited with status $EXIT_CODE; terminating remaining process..."
kill -TERM "$SCRAPER_PID" "$WEB_PID" 2>/dev/null || true
wait 2>/dev/null || true
exit "$EXIT_CODE"
