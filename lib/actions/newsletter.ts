"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/server/http";
import { newsletterRateLimiter } from "@/lib/server/rate-limits";
import { client, writeClient } from "@/sanity/lib/client";

const MAX_EMAIL_LENGTH = 254; // RFC 5321 path limit
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function subscribeNewsletter(email: string) {
  const trimmed = typeof email === "string" ? email.toLowerCase().trim() : "";
  if (!trimmed) return { success: false, message: "Email is required." };

  if (trimmed.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(trimmed)) {
    return { success: false, message: "Please enter a valid email address." };
  }

  try {
    const { ok } = await newsletterRateLimiter.check(clientIp(await headers()));
    newsletterRateLimiter.prune();
    if (!ok) {
      return {
        success: false,
        message: "Too many attempts. Please try again in a minute.",
      };
    }

    const existing = await client.fetch(
      `*[_type == "newsletterSignup" && email == $email][0]`,
      { email: trimmed },
    );

    if (existing) {
      return { success: false, message: "You're already signed up!" };
    }

    await writeClient.create({
      _type: "newsletterSignup",
      email: trimmed,
      signedUpAt: new Date().toISOString(),
    });

    return {
      success: true,
      message: "Thanks! Check your inbox for your code.",
    };
  } catch (error) {
    console.error("Newsletter signup failed:", error);
    return {
      success: false,
      message: "Something went wrong. Please try again.",
    };
  }
}
