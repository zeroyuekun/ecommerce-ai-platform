import "server-only";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not defined`);
  return value;
}

export function getStripeSecretKey(): string {
  return required("STRIPE_SECRET_KEY");
}

export function getStripeWebhookSecret(): string {
  return required("STRIPE_WEBHOOK_SECRET");
}

/** Signs newsletter unsubscribe links. */
export function getNewsletterSecret(): string {
  return required("NEWSLETTER_SECRET");
}

/** Gmail SMTP credentials (free, App Password); null means "log emails instead". */
export function getGmailCredentials(): { user: string; pass: string } | null {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  return user && pass ? { user, pass } : null;
}

/** Public origin of the site: explicit config, then the Vercel deployment URL, then local dev. */
export function getBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    "http://localhost:3000"
  );
}
