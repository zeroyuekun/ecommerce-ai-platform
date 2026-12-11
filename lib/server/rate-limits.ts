import "server-only";
import { headers } from "next/headers";
import {
  createRateLimiter,
  type RateLimiterBackend,
} from "@/lib/ai/rate-limit";
import { clientIp } from "./http";

/** Limits for unauthenticated write paths, keyed by client IP. */
const LIMITS = {
  search: { prefix: "ratelimit:search", windowMs: 60_000, max: 30 },
  newsletter: { prefix: "ratelimit:newsletter", windowMs: 60_000, max: 5 },
} as const;

const limiters = new Map<keyof typeof LIMITS, RateLimiterBackend>();

/** Created on first use so importing an action never builds a limiter (or an Upstash client). */
function limiterFor(name: keyof typeof LIMITS): RateLimiterBackend {
  let limiter = limiters.get(name);
  if (!limiter) {
    const { prefix, ...options } = LIMITS[name];
    limiter = createRateLimiter(prefix, options);
    limiters.set(name, limiter);
  }
  return limiter;
}

/** True when the calling client is still within the named limit. */
export async function withinRateLimit(
  name: keyof typeof LIMITS,
): Promise<boolean> {
  const limiter = limiterFor(name);
  const { ok } = await limiter.check(clientIp(await headers()));
  limiter.prune();
  return ok;
}
