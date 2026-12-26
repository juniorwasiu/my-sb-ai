import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import {
  SCRAPER_DATA_DIR,
  readScraperStatus,
} from "@/lib/scraper-store";

export const dynamic = "force-dynamic";

function getDirectorySizeBytes(dirPath: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  try {
    if (!fs.existsSync(dirPath)) return { bytes: 0, files: 0 };
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const sub = getDirectorySizeBytes(full);
        bytes += sub.bytes;
        files += sub.files;
      } else if (entry.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          files++;
        } catch {
          // Ignore transient file moves
        }
      }
    }
  } catch {
    // Ignore permission errors
  }
  return { bytes, files };
}

function getDiskStats(targetPath: string) {
  try {
    const checkPath = fs.existsSync(targetPath) ? targetPath : process.cwd();
    const stat = fs.statfsSync(checkPath);
    const totalBytes = Number(stat.blocks) * Number(stat.bsize);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedPct =
      totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;
    return {
      available: true,
      totalGb: Number((totalBytes / 1024 ** 3).toFixed(2)),
      usedGb: Number((usedBytes / 1024 ** 3).toFixed(2)),
      freeGb: Number((freeBytes / 1024 ** 3).toFixed(2)),
      usedPct,
    };
  } catch {
    return {
      available: false,
      totalGb: 0,
      usedGb: 0,
      freeGb: 0,
      usedPct: 0,
    };
  }
}

export async function GET() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const memUsedPct =
    totalMem > 0 ? Number(((usedMem / totalMem) * 100).toFixed(1)) : 0;

  const procMem = process.memoryUsage();
  const cpus = os.cpus();
  const cpuCount = cpus.length || 1;
  const loadAvg = os.loadavg().map((v) => Number(v.toFixed(2)));
  const cpuLoadPct = Number(
    Math.min(100, (loadAvg[0] / cpuCount) * 100).toFixed(1),
  );

  const scraper = readScraperStatus();
  const lastPollAgeSec = scraper.last_live_poll
    ? Math.max(
        0,
        Math.round((Date.now() - Date.parse(scraper.last_live_poll)) / 1000),
      )
    : null;

  const dataFolder = getDirectorySizeBytes(SCRAPER_DATA_DIR);
  const disk = getDiskStats(SCRAPER_DATA_DIR);

  const issues: string[] = [];
  if (memUsedPct >= 90) issues.push(`High VPS RAM usage (${memUsedPct}%)`);
  if (disk.available && disk.usedPct >= 90)
    issues.push(`High Disk usage (${disk.usedPct}%)`);
  if (!scraper.running) issues.push("Scraper live feed is stale or stopped");

  const health: "HEALTHY" | "WARNING" | "DEGRADED" =
    issues.length === 0
      ? "HEALTHY"
      : memUsedPct >= 95 || (disk.available && disk.usedPct >= 95)
        ? "DEGRADED"
        : "WARNING";

  return NextResponse.json({
    timestamp: new Date().toISOString(),
    health,
    issues,
    system: {
      hostname: os.hostname(),
      platform: `${os.platform()} (${os.arch()})`,
      release: os.release(),
      nodeVersion: process.version,
      env: process.env.NODE_ENV || "development",
      systemUptimeSec: Math.floor(os.uptime()),
      appUptimeSec: Math.floor(process.uptime()),
      smtpConfigured: Boolean(
        process.env.SMTP_OUTREACH_USER && process.env.SMTP_OUTREACH_PASS,
      ),
    },
    memory: {
      totalMb: Math.round(totalMem / 1024 ** 2),
      usedMb: Math.round(usedMem / 1024 ** 2),
      freeMb: Math.round(freeMem / 1024 ** 2),
      usedPct: memUsedPct,
      processRssMb: Number((procMem.rss / 1024 ** 2).toFixed(1)),
      processHeapUsedMb: Number((procMem.heapUsed / 1024 ** 2).toFixed(1)),
      processHeapTotalMb: Number((procMem.heapTotal / 1024 ** 2).toFixed(1)),
    },
    cpu: {
      cores: cpuCount,
      model: cpus[0]?.model?.trim() || "Unknown CPU",
      load1m: loadAvg[0],
      load5m: loadAvg[1],
      load15m: loadAvg[2],
      loadPct: cpuLoadPct,
    },
    disk: {
      ...disk,
      scraperDataDir: SCRAPER_DATA_DIR,
      scraperDataMb: Number((dataFolder.bytes / 1024 ** 2).toFixed(2)),
      scraperFiles: dataFolder.files,
    },
    scraper: {
      running: scraper.running,
      liveCount: scraper.live_count,
      upcomingCount: scraper.upcoming_count,
      totalResults7d: scraper.total_results_7d,
      lastPollAt: scraper.last_live_poll,
      lastPollAgeSec,
      windowStart: scraper.window_start,
      windowEnd: scraper.window_end,
      days: scraper.days,
    },
  });
}
