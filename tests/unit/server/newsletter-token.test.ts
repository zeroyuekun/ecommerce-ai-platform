// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  unsubscribeUrl,
  verifyEmailToken,
} from "@/lib/server/newsletter-token";

function tokenOf(link: string) {
  return new URL(link).searchParams.get("token") ?? "";
}

beforeEach(() => {
  vi.stubEnv("NEWSLETTER_SECRET", "test-secret-0123456789");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("newsletter unsubscribe link", () => {
  it("builds a link whose token verifies for the same email", () => {
    const link = unsubscribeUrl("https://shop.test", "a@b.test");
    expect(link).toMatch(
      /^https:\/\/shop\.test\/api\/newsletter\/unsubscribe\?email=a%40b\.test&token=/,
    );
    expect(verifyEmailToken("a@b.test", tokenOf(link))).toBe(true);
  });

  it("rejects the token for a different email or a tampered token", () => {
    const token = tokenOf(unsubscribeUrl("https://shop.test", "a@b.test"));
    expect(verifyEmailToken("c@d.test", token)).toBe(false);
    expect(verifyEmailToken("a@b.test", `${token.slice(0, -1)}x`)).toBe(false);
    expect(verifyEmailToken("a@b.test", "")).toBe(false);
  });

  it("refuses to sign without a secret", () => {
    vi.stubEnv("NEWSLETTER_SECRET", "");
    expect(() => unsubscribeUrl("https://shop.test", "a@b.test")).toThrow(
      "NEWSLETTER_SECRET is not defined",
    );
  });
});
