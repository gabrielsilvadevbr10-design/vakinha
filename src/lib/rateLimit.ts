/**
 * Lightweight in-memory rate limiter (token bucket).
 *
 * Adequate for a single-instance sandbox. For production multi-instance,
 * swap with Redis-backed limiter.
 */

interface Bucket {
  tokens: number;
  windowStart: number; // epoch ms
  lastRequest: number;
}

const STORE = new Map<string, Bucket>();

interface LimitConfig {
  capacity: number; // max tokens
  refillPerMinute: number; // tokens added per minute
}

const DEFAULT: LimitConfig = { capacity: 20, refillPerMinute: 20 };

export function checkRateLimit(
  key: string,
  cfg: Partial<LimitConfig> = {},
): { ok: boolean; remaining: number; retryAfterSec: number } {
  const { capacity, refillPerMinute } = { ...DEFAULT, ...cfg };
  const now = Date.now();
  const bucket = STORE.get(key);

  if (!bucket) {
    STORE.set(key, { tokens: capacity - 1, windowStart: now, lastRequest: now });
    return { ok: true, remaining: capacity - 1, retryAfterSec: 0 };
  }

  // Refill tokens based on elapsed time
  const elapsedMin = (now - bucket.windowStart) / 60_000;
  const refill = Math.floor(elapsedMin * refillPerMinute);
  if (refill > 0) {
    bucket.tokens = Math.min(capacity, bucket.tokens + refill);
    bucket.windowStart = now;
  }

  bucket.lastRequest = now;

  if (bucket.tokens <= 0) {
    const retryAfterSec = Math.ceil(60 / refillPerMinute);
    return { ok: false, remaining: 0, retryAfterSec };
  }

  bucket.tokens -= 1;
  return { ok: true, remaining: bucket.tokens, retryAfterSec: 0 };
}

/** Extract the "real" client IP — Caddy forwards X-Forwarded-For. */
export function getClientIP(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}
