"use server";

import { welcomeEmail } from "@/lib/emails/welcome";
import { sendEmail } from "@/lib/server/email";
import { getBaseUrl } from "@/lib/server/env";
import { signEmail } from "@/lib/server/newsletter-token";
import { withinRateLimit } from "@/lib/server/rate-limits";
import { subscribe } from "@/lib/services/newsletter";
import { freshClient, writeClient } from "@/sanity/lib/client";

const MAX_EMAIL_LENGTH = 254; // RFC 5321 path limit
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Stripe promotion code (15% off, first order only). Created in the Stripe
// dashboard or with the Stripe CLI; override per environment if needed.
const PROMO_CODE = process.env.NEWSLETTER_PROMO_CODE || "WELCOME15";

export async function subscribeNewsletter(email: string) {
  const trimmed = typeof email === "string" ? email.toLowerCase().trim() : "";
  if (!trimmed) return { success: false, message: "Email is required." };

  if (trimmed.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(trimmed)) {
    return { success: false, message: "Please enter a valid email address." };
  }

  try {
    if (!(await withinRateLimit("newsletter"))) {
      return {
        success: false,
        message: "Too many attempts. Please try again in a minute.",
      };
    }

    const result = await subscribe(
      {
        findByEmail: (address) =>
          freshClient.fetch(
            `*[_type == "newsletterSignup" && email == $email][0]{ "id": _id, "unsubscribedAt": coalesce(unsubscribedAt, null) }`,
            { email: address },
          ),
        create: async (address) => {
          await writeClient.create({
            _type: "newsletterSignup",
            email: address,
            signedUpAt: new Date().toISOString(),
          });
        },
        resubscribe: async (id) => {
          await writeClient
            .patch(id)
            .set({ signedUpAt: new Date().toISOString() })
            .unset(["unsubscribedAt"])
            .commit();
        },
        sendWelcome: (address) => {
          const shopUrl = getBaseUrl();
          const unsubscribeUrl = `${shopUrl}/api/newsletter/unsubscribe?email=${encodeURIComponent(address)}&token=${signEmail(address)}`;
          return sendEmail({
            to: address,
            unsubscribeUrl,
            ...welcomeEmail({ code: PROMO_CODE, shopUrl, unsubscribeUrl }),
          });
        },
      },
      trimmed,
    );

    if (result.status === "already-subscribed") {
      return { success: false, message: "You're already signed up!" };
    }
    return {
      success: true,
      message: result.emailSent
        ? "Thanks! Check your inbox for your 15% off code."
        : `You're in! Use code ${PROMO_CODE} for 15% off your first order.`,
    };
  } catch (error) {
    console.error("Newsletter signup failed:", error);
    return {
      success: false,
      message: "Something went wrong. Please try again.",
    };
  }
}
