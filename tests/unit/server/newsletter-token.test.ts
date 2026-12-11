// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signEmail, verifyEmailToken } from "@/lib/server/newsletter-token";

beforeEach(() => {
  vi.stubEnv("NEWSLETTER_SECRET", "test-secret-0123456789");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("newsletter unsubscribe token", () => {
  it("verifies a token signed for the same email", () => {
    expect(verifyEmailToken("a@b.test", signEmail("a@b.test"))).toBe(true);
  });

  it("rejects a token for a different email or a tampered token", () => {
    const token = signEmail("a@b.test");
    expect(verifyEmailToken("c@d.test", token)).toBe(false);
    expect(verifyEmailToken("a@b.test", `${token.slice(0, -1)}x`)).toBe(false);
    expect(verifyEmailToken("a@b.test", "")).toBe(false);
  });

  it("refuses to sign without a secret", () => {
    vi.stubEnv("NEWSLETTER_SECRET", "");
    expect(() => signEmail("a@b.test")).toThrow(
      "NEWSLETTER_SECRET is not defined",
    );
  });
});
