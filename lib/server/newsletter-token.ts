import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

function secret(): string {
  const value = process.env.NEWSLETTER_SECRET;
  if (!value) throw new Error("NEWSLETTER_SECRET is not defined");
  return value;
}

/** Token that proves an unsubscribe link was issued for this email. */
export function signEmail(email: string): string {
  return createHmac("sha256", secret())
    .update(email.toLowerCase())
    .digest("base64url");
}

export function verifyEmailToken(email: string, token: string): boolean {
  if (!token) return false;
  const expected = Buffer.from(signEmail(email));
  const provided = Buffer.from(token);
  return (
    expected.length === provided.length && timingSafeEqual(expected, provided)
  );
}
