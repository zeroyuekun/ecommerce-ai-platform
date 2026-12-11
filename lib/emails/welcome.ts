import { NEWSLETTER_OFFER } from "@/lib/newsletter-offer";
import { BODY_TEXT, BUTTON, SANS, SERIF, WORDMARK } from "./brand";

/** Welcome email for new subscribers. User input appears only URL-encoded (in the unsubscribe link). */
export function welcomeEmail({
  shopUrl,
  unsubscribeUrl,
}: {
  shopUrl: string;
  unsubscribeUrl: string;
}) {
  const { code, percentOff } = NEWSLETTER_OFFER;
  const subject = `Your ${percentOff}% off code from Kozy.`;
  const text = [
    "Welcome to Kozy.",
    "",
    `Here is ${percentOff}% off your first order: ${code}`,
    "Enter it at checkout. Valid on your first order only.",
    "",
    `Shop now: ${shopUrl}/shop`,
    "",
    "You're receiving this because you signed up at Kozy.",
    `Unsubscribe: ${unsubscribeUrl}`,
  ].join("\n");

  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:0;background:#fafafa;${SANS};color:#18181b">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e4e4e7">
      <tr><td style="padding:40px 32px;text-align:center">
        ${WORDMARK}
        <p style="margin:0 0 8px;font-size:12px;letter-spacing:0.2em;text-transform:uppercase;color:#71717a">Welcome</p>
        <h1 style="margin:0 0 16px;${SERIF};font-size:28px;font-weight:300">Here's ${percentOff}% off your first order</h1>
        <p style="margin:0 0 24px;${BODY_TEXT}">Enter this code at checkout.</p>
        <p style="margin:0 0 28px;display:inline-block;padding:14px 28px;border:1px dashed #18181b;font-size:20px;letter-spacing:0.2em">${code}</p>
        <p style="margin:0"><a href="${shopUrl}/shop" style="${BUTTON}">Shop now</a></p>
      </td></tr>
      <tr><td style="padding:20px 32px;border-top:1px solid #e4e4e7;text-align:center;font-size:12px;color:#71717a">
        You're receiving this because you signed up at Kozy.<br>
        <a href="${unsubscribeUrl}" style="color:#71717a">Unsubscribe</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  return { subject, text, html };
}
