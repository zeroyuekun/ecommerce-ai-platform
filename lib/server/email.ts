import "server-only";
import nodemailer from "nodemailer";
import { getGmailCredentials } from "./env";

interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Adds RFC 8058 one-click List-Unsubscribe headers. */
  unsubscribeUrl?: string;
}

/**
 * Sends through Gmail SMTP when GMAIL_USER and GMAIL_APP_PASSWORD are set.
 * Otherwise prints the email to the server log, so local dev and CI work
 * without credentials. `delivered: false` lets callers show a fallback.
 */
export async function sendEmail(
  email: OutgoingEmail,
): Promise<{ delivered: boolean }> {
  const gmail = getGmailCredentials();
  if (!gmail) {
    console.log(
      `[email:console] to=${email.to} subject="${email.subject}"\n${email.text}`,
    );
    return { delivered: false };
  }

  const transport = nodemailer.createTransport({
    service: "gmail",
    auth: gmail,
    // The visitor waits on this send; fail fast (and fall back to showing the
    // code) instead of Nodemailer's multi-minute defaults.
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
  });
  await transport.sendMail({
    from: `"Kozy." <${gmail.user}>`,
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
  return { delivered: true };
}
