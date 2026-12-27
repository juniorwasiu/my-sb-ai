export interface RateLimitOptions {
  key: string;
  limit: number;
  windowMs?: number;
}

export interface RateLimitResult {
  ok: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();
let lastPruneAt = 0;

function pruneStaleBuckets(now: number, maxWindowMs: number) {
  if (now - lastPruneAt < 60_000) return;
  lastPruneAt = now;
  const cutoff = now - maxWindowMs;
  for (const [k, bucket] of buckets.entries()) {
    const fresh = bucket.timestamps.filter((t) => t > cutoff);
    if (fresh.length === 0) {
      buckets.delete(k);
    } else {
      bucket.timestamps = fresh;
    }
  }
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  return "local";
}

/**
 * Sliding-window per-IP rate limiter for Next.js API routes.
 */
export function checkRateLimit(
  req: Request,
  options: RateLimitOptions,
): RateLimitResult {
  const windowMs = options.windowMs ?? 60_000;
  const now = Date.now();
  pruneStaleBuckets(now, Math.max(windowMs, 60_000));

  const ip = getClientIp(req);
  const bucketKey = `${options.key}:${ip}`;
  const cutoff = now - windowMs;

  const existing = buckets.get(bucketKey);
  const timestamps = existing
    ? existing.timestamps.filter((t) => t > cutoff)
    : [];

  if (timestamps.length >= options.limit) {
    const oldest = timestamps[0] ?? now;
    const retryAfterMs = Math.max(1000, oldest + windowMs - now);
    buckets.set(bucketKey, { timestamps });
    return {
      ok: false,
      limit: options.limit,
      remaining: 0,
      retryAfterSec: Math.ceil(retryAfterMs / 1000),
    };
  }

  timestamps.push(now);
  buckets.set(bucketKey, { timestamps });

  return {
    ok: true,
    limit: options.limit,
    remaining: Math.max(0, options.limit - timestamps.length),
    retryAfterSec: 0,
  };
}

export function rateLimitExceededResponse(result: RateLimitResult): Response {
  return Response.json(
    {
      ok: false,
      error: `Too many requests. Please wait ${result.retryAfterSec}s before trying again.`,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(result.retryAfterSec),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": "0",
      },
    },
  );
}
