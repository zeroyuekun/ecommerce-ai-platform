/**
 * Newsletter unsubscribe.
 *
 * GET shows a confirmation button only: mail security scanners prefetch every
 * link in an email, so a GET that unsubscribed would remove people who never
 * clicked. POST performs the unsubscribe; it is also what mail clients call
 * for RFC 8058 one-click unsubscribe (List-Unsubscribe-Post header).
 */
import { verifyEmailToken } from "@/lib/server/newsletter-token";
import { freshClient, writeClient } from "@/sanity/lib/client";

export const runtime = "nodejs";

function page(status: number, title: string, body: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} | Kozy.</title></head>
<body style="margin:0;font-family:'DM Sans',Helvetica,Arial,sans-serif;background:#fafafa;color:#18181b">
<main style="max-width:480px;margin:80px auto;padding:40px 32px;background:#fff;border:1px solid #e4e4e7;text-align:center">
<p style="margin:0 0 24px;font-family:'Cormorant Garamond',Georgia,serif;font-size:26px;letter-spacing:0.04em">Kozy.</p>
<h1 style="margin:0 0 16px;font-family:'Cormorant Garamond',Georgia,serif;font-size:24px;font-weight:300">${title}</h1>
${body}
<p style="margin:32px 0 0"><a href="/" style="color:#71717a;font-size:13px">Back to Kozy.</a></p>
</main></body></html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function readParams(request: Request) {
  const params = new URL(request.url).searchParams;
  const email = (params.get("email") ?? "").toLowerCase().trim();
  const token = params.get("token") ?? "";
  return {
    email,
    token,
    valid: Boolean(email) && verifyEmailToken(email, token),
  };
}

const INVALID = () =>
  page(
    400,
    "This link isn't valid",
    '<p style="font-size:14px;color:#52525b">The unsubscribe link may be incomplete. Use the link from your most recent email.</p>',
  );

export async function GET(request: Request) {
  const { valid } = readParams(request);
  if (!valid) return INVALID();
  return page(
    200,
    "Unsubscribe from Kozy. emails?",
    `<p style="font-size:14px;color:#52525b">You'll stop receiving offers and news from us.</p>
<form method="post"><button type="submit" style="margin-top:16px;padding:12px 32px;background:#18181b;color:#fff;border:0;font-size:13px;letter-spacing:0.15em;text-transform:uppercase;cursor:pointer">Unsubscribe</button></form>`,
  );
}

export async function POST(request: Request) {
  const { email, valid } = readParams(request);
  if (!valid) return INVALID();

  const ids = await freshClient.fetch<string[]>(
    `*[_type == "newsletterSignup" && email == $email]._id`,
    { email },
  );
  if (ids.length > 0) {
    const now = new Date().toISOString();
    const tx = writeClient.transaction();
    for (const id of ids) tx.patch(id, (p) => p.set({ unsubscribedAt: now }));
    await tx.commit();
  }

  return page(
    200,
    "You've been unsubscribed",
    '<p style="font-size:14px;color:#52525b">You won\'t receive any more emails from us. Changed your mind? Sign up again any time from our homepage.</p>',
  );
}
