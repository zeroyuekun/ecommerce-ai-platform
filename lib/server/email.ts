import "server-only";
import nodemailer from "nodemailer";

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Adds RFC 8058 one-click List-Unsubscribe headers. */
  unsubscribeUrl?: string;
}

export type SendResult =
  | { delivered: true; mode: "gmail" }
  | { delivered: false; mode: "console" };

/**
 * Sends through Gmail SMTP (free, App Password) when GMAIL_USER and
 * GMAIL_APP_PASSWORD are set. Otherwise prints the email to the server log,
 * so local dev and CI work without credentials.
 */
export async function sendEmail(email: OutgoingEmail): Promise<SendResult> {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;

  if (!user || !pass) {
    console.log(
      `[email:console] to=${email.to} subject="${email.subject}"\n${email.text}`,
    );
    return { delivered: false, mode: "console" };
  }

  const transport = nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
  });
  await transport.sendMail({
    from: `"Kozy." <${user}>`,
    to: email.to,
    subject: email.subject,
    text: email.text,
    html: email.html,
    ...(email.unsubscribeUrl && {
      list: {
        unsubscribe: { url: email.unsubscribeUrl, comment: "Unsubscribe" },
      },
      headers: { "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    }),
  });
  return { delivered: true, mode: "gmail" };
}
