/** Welcome email for new newsletter subscribers. No user input is interpolated. */
export function welcomeEmail({
  code,
  shopUrl,
  unsubscribeUrl,
}: {
  code: string;
  shopUrl: string;
  unsubscribeUrl: string;
}) {
  const subject = "Your 15% off code from Kozy.";
  const text = [
    "Welcome to Kozy.",
    "",
    `Here is 15% off your first order: ${code}`,
    "Enter it at checkout. Valid on your first order only.",
    "",
    `Shop now: ${shopUrl}/shop`,
    "",
    "You're receiving this because you signed up at Kozy.",
    `Unsubscribe: ${unsubscribeUrl}`,
  ].join("\n");

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#fafafa;font-family:'DM Sans',Helvetica,Arial,sans-serif;color:#18181b">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e4e4e7">
      <tr><td style="padding:40px 32px;text-align:center">
        <p style="margin:0 0 24px;font-family:'Cormorant Garamond',Georgia,serif;font-size:26px;letter-spacing:0.04em">Kozy.</p>
        <p style="margin:0 0 8px;font-size:12px;letter-spacing:0.2em;text-transform:uppercase;color:#71717a">Welcome</p>
        <h1 style="margin:0 0 16px;font-family:'Cormorant Garamond',Georgia,serif;font-size:28px;font-weight:300">Here's 15% off your first order</h1>
        <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#52525b">Enter this code at checkout.</p>
        <p style="margin:0 0 28px;display:inline-block;padding:14px 28px;border:1px dashed #18181b;font-size:20px;letter-spacing:0.2em">${code}</p>
        <p style="margin:0"><a href="${shopUrl}/shop" style="display:inline-block;padding:12px 32px;background:#18181b;color:#ffffff;text-decoration:none;font-size:13px;letter-spacing:0.15em;text-transform:uppercase">Shop now</a></p>
      </td></tr>
      <tr><td style="padding:20px 32px;border-top:1px solid #e4e4e7;text-align:center;font-size:12px;color:#a1a1aa">
        You're receiving this because you signed up at Kozy.<br>
        <a href="${unsubscribeUrl}" style="color:#71717a">Unsubscribe</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  return { subject, text, html };
}
