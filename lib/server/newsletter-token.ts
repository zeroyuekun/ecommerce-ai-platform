import "server-only";
import { createHmac } from "node:crypto";
import { constantTimeEqual } from "./crypto";
import { getNewsletterSecret } from "./env";

/** Emails are normalised (see normalizeEmail) before they reach this module. */
function signEmail(email: string): string {
  return createHmac("sha256", getNewsletterSecret())
    .update(email)
    .digest("base64url");
}

/** Signed link that unsubscribes this email; verified by the unsubscribe route. */
export function unsubscribeUrl(baseUrl: string, email: string): string {
  const params = new URLSearchParams({ email, token: signEmail(email) });
  return `${baseUrl}/api/newsletter/unsubscribe?${params}`;
}

export function verifyEmailToken(email: string, token: string): boolean {
  return Boolean(token) && constantTimeEqual(signEmail(email), token);
}
