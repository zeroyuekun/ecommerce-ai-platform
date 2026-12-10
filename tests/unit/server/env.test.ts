// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getBaseUrl,
  getStripeSecretKey,
  getStripeWebhookSecret,
} from "@/lib/server/env";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("stripe env getters", () => {
  it("return the configured values", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_123");
    expect(getStripeSecretKey()).toBe("sk_test_123");
    expect(getStripeWebhookSecret()).toBe("whsec_123");
  });

  it("throw a named error when a value is empty", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect(() => getStripeSecretKey()).toThrow(
      "STRIPE_SECRET_KEY is not defined",
    );
    expect(() => getStripeWebhookSecret()).toThrow(
      "STRIPE_WEBHOOK_SECRET is not defined",
    );
  });
});

describe("getBaseUrl", () => {
  it("prefers NEXT_PUBLIC_BASE_URL", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://kozy.test");
    vi.stubEnv("VERCEL_URL", "preview.vercel.app");
    expect(getBaseUrl()).toBe("https://kozy.test");
  });

  it("falls back to the Vercel URL, then localhost", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");
    vi.stubEnv("VERCEL_URL", "preview.vercel.app");
    expect(getBaseUrl()).toBe("https://preview.vercel.app");
    vi.stubEnv("VERCEL_URL", "");
    expect(getBaseUrl()).toBe("http://localhost:3000");
  });
});
