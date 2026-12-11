import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Compares two secrets without leaking where they differ through timing. */
export function constantTimeEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "utf8");
  const bBuf = Buffer.from(b, "utf8");
  if (aBuf.length !== bBuf.length) {
    // Run a same-length compare against `b` to keep timing flat regardless
    // of input length, then return false. The lengths themselves leak, but
    // an attacker already knows the secret length once they pick one.
    timingSafeEqual(bBuf, bBuf);
    return false;
  }
  return timingSafeEqual(aBuf, bBuf);
}
