import { captureException } from "@/lib/monitoring";

export interface Subscriber {
  id: string;
  unsubscribedAt: string | null;
}

export interface NewsletterStore {
  findByEmail(email: string): Promise<Subscriber | null>;
  create(email: string): Promise<void>;
  resubscribe(id: string): Promise<void>;
}

export interface NewsletterDeps extends NewsletterStore {
  sendWelcome(email: string): Promise<{ delivered: boolean }>;
}

type SubscribeResult =
  | { status: "subscribed"; emailSent: boolean }
  | { status: "already-subscribed" };

/** The one place an email address is canonicalised (signup, token, unsubscribe). */
export function normalizeEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.toLowerCase().trim() : "";
}

/**
 * Adds (or re-activates) a subscriber and sends the welcome offer. The signup
 * is kept even if the email fails, so the visitor still gets the code on screen.
 */
export async function subscribe(
  deps: NewsletterDeps,
  email: string,
): Promise<SubscribeResult> {
  const existing = await deps.findByEmail(email);
  if (existing && !existing.unsubscribedAt) {
    return { status: "already-subscribed" };
  }

  if (existing) await deps.resubscribe(existing.id);
  else await deps.create(email);

  try {
    const { delivered } = await deps.sendWelcome(email);
    return { status: "subscribed", emailSent: delivered };
  } catch (error) {
    captureException(error, { tags: { context: "newsletter.welcome" } });
    return { status: "subscribed", emailSent: false };
  }
}
