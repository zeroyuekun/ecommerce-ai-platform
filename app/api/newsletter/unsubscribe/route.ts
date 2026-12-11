/**
 * Newsletter unsubscribe.
 *
 * GET shows a confirmation button only: mail security scanners prefetch every
 * link in an email, so a GET that unsubscribed would remove people who never
 * clicked. POST performs the unsubscribe; it is also what mail clients call
 * for RFC 8058 one-click unsubscribe (List-Unsubscribe-Post header).
 */
import { BODY_TEXT, BUTTON, SANS, SERIF, WORDMARK } from "@/lib/emails/brand";
import { verifyEmailToken } from "@/lib/server/newsletter-token";
import { createSanityNewsletterStore } from "@/lib/server/sanity-newsletter-store";
import { normalizeEmail } from "@/lib/services/newsletter";
import { writeClient } from "@/sanity/lib/client";

export const runtime = "nodejs";

function page(status: number, title: string, message: string, extra = "") {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} | Kozy.</title></head>
<body style="margin:0;${SANS};background:#fafafa;color:#18181b">
<main style="max-width:480px;margin:80px auto;padding:40px 32px;background:#fff;border:1px solid #e4e4e7;text-align:center">
${WORDMARK}
<h1 style="margin:0 0 16px;${SERIF};font-size:24px;font-weight:300">${title}</h1>
<p style="margin:0;${BODY_TEXT}">${message}</p>
${extra}
<p style="margin:32px 0 0"><a href="/" style="color:#71717a;font-size:13px">Back to Kozy.</a></p>
</main></body></html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

/** The email the link was signed for, or null if the link is invalid. */
function verifiedEmail(request: Request): string | null {
  const params = new URL(request.url).searchParams;
  const email = normalizeEmail(params.get("email"));
  return email && verifyEmailToken(email, params.get("token") ?? "")
    ? email
    : null;
}

function invalidLink() {
  return page(
    400,
    "This link isn't valid",
    "The unsubscribe link may be incomplete. Use the link from your most recent email.",
  );
}

export async function GET(request: Request) {
  if (!verifiedEmail(request)) return invalidLink();
  return page(
    200,
    "Unsubscribe from Kozy. emails?",
    "You'll stop receiving offers and news from us.",
    `<form method="post" style="margin-top:16px"><button type="submit" style="${BUTTON}">Unsubscribe</button></form>`,
  );
}

export async function POST(request: Request) {
  const email = verifiedEmail(request);
  if (!email) return invalidLink();
  await createSanityNewsletterStore(writeClient).unsubscribeAll(email);
  return page(
    200,
    "You've been unsubscribed",
    "You won't receive any more emails from us. Changed your mind? Sign up again any time from our homepage.",
  );
}
