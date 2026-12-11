"use server";

import { welcomeEmail } from "@/lib/emails/welcome";
import { NEWSLETTER_OFFER } from "@/lib/newsletter-offer";
import { sendEmail } from "@/lib/server/email";
import { getBaseUrl } from "@/lib/server/env";
import { unsubscribeUrl } from "@/lib/server/newsletter-token";
import { withinRateLimit } from "@/lib/server/rate-limits";
import { createSanityNewsletterStore } from "@/lib/server/sanity-newsletter-store";
import { normalizeEmail, subscribe } from "@/lib/services/newsletter";
import { writeClient } from "@/sanity/lib/client";

const MAX_EMAIL_LENGTH = 254; // RFC 5321 path limit
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function subscribeNewsletter(rawEmail: string) {
  const email = normalizeEmail(rawEmail);
  if (!email) return { success: false, message: "Email is required." };

  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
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
        ...createSanityNewsletterStore(writeClient),
        sendWelcome: (address) => {
          const shopUrl = getBaseUrl();
          const link = unsubscribeUrl(shopUrl, address);
          return sendEmail({
            to: address,
            unsubscribeUrl: link,
            ...welcomeEmail({ shopUrl, unsubscribeUrl: link }),
          });
        },
      },
      email,
    );

    if (result.status === "already-subscribed") {
      return { success: false, message: "You're already signed up!" };
    }
    const { code, percentOff } = NEWSLETTER_OFFER;
    return {
      success: true,
      message: result.emailSent
        ? `Thanks! Check your inbox for your ${percentOff}% off code.`
        : `You're in! Use code ${code} for ${percentOff}% off your first order.`,
    };
  } catch (error) {
    console.error("Newsletter signup failed:", error);
    return {
      success: false,
      message: "Something went wrong. Please try again.",
    };
  }
}
