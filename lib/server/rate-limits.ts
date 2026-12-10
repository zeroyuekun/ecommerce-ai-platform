import "server-only";
import { createRateLimiter } from "@/lib/ai/rate-limit";

/** Unauthenticated write paths, keyed by client IP. */
export const searchRateLimiter = createRateLimiter("ratelimit:search", {
  windowMs: 60_000,
  max: 30,
});

export const newsletterRateLimiter = createRateLimiter("ratelimit:newsletter", {
  windowMs: 60_000,
  max: 5,
});
