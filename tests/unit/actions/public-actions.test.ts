// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  create: vi.fn(),
  commit: vi.fn(),
  withinRateLimit: vi.fn(),
  sendEmail: vi.fn(),
  storeFind: vi.fn(),
  storeCreate: vi.fn(),
  storeResubscribe: vi.fn(),
}));

vi.mock("@/sanity/lib/client", () => ({
  client: { fetch: mocks.fetch },
  freshClient: { fetch: mocks.fetch },
  writeClient: {
    create: mocks.create,
    patch: () => ({ inc: () => ({ commit: mocks.commit }) }),
  },
}));
vi.mock("@/lib/server/rate-limits", () => ({
  withinRateLimit: mocks.withinRateLimit,
}));
vi.mock("@/lib/server/email", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("@/lib/server/newsletter-token", () => ({
  unsubscribeUrl: (base: string, email: string) =>
    `${base}/api/newsletter/unsubscribe?email=${encodeURIComponent(email)}&token=tok`,
}));
vi.mock("@/lib/server/sanity-newsletter-store", () => ({
  createSanityNewsletterStore: () => ({
    findByEmail: mocks.storeFind,
    create: mocks.storeCreate,
    resubscribe: mocks.storeResubscribe,
  }),
}));
vi.mock("@/lib/server/env", () => ({ getBaseUrl: () => "https://shop.test" }));

import { subscribeNewsletter } from "@/lib/actions/newsletter";
import { recordSearch } from "@/lib/actions/search";

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.withinRateLimit.mockResolvedValue(true);
  mocks.fetch.mockResolvedValue(null);
  mocks.create.mockResolvedValue({});
  mocks.sendEmail.mockResolvedValue({ delivered: true });
  mocks.storeFind.mockResolvedValue(null);
});

describe("recordSearch", () => {
  it("caps stored queries at 100 characters", async () => {
    await recordSearch(`  ${"A".repeat(500)}  `);
    expect(mocks.create).toHaveBeenCalledWith({
      _type: "searchQuery",
      query: "a".repeat(100),
      count: 1,
    });
  });

  it("checks the search limit and writes nothing when limited", async () => {
    mocks.withinRateLimit.mockResolvedValue(false);
    await recordSearch("oak table");
    expect(mocks.withinRateLimit).toHaveBeenCalledWith("search");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("ignores non-string input", async () => {
    await recordSearch(42 as unknown as string);
    expect(mocks.withinRateLimit).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("subscribeNewsletter", () => {
  it("rejects an over-long email without touching Sanity", async () => {
    const result = await subscribeNewsletter(`${"a".repeat(250)}@b.co`);
    expect(result).toEqual({
      success: false,
      message: "Please enter a valid email address.",
    });
    expect(mocks.storeFind).not.toHaveBeenCalled();
  });

  it("returns a friendly message when rate limited", async () => {
    mocks.withinRateLimit.mockResolvedValue(false);
    expect(await subscribeNewsletter("a@b.co")).toEqual({
      success: false,
      message: "Too many attempts. Please try again in a minute.",
    });
    expect(mocks.storeCreate).not.toHaveBeenCalled();
  });

  it("still signs up a valid new email, normalised", async () => {
    expect((await subscribeNewsletter("A@B.co ")).success).toBe(true);
    expect(mocks.storeCreate).toHaveBeenCalledWith("a@b.co");
  });

  it("emails the 15% code with a signed unsubscribe link", async () => {
    expect(await subscribeNewsletter("a@b.co")).toEqual({
      success: true,
      message: "Thanks! Check your inbox for your 15% off code.",
    });
    const email = mocks.sendEmail.mock.calls[0][0];
    expect(email.to).toBe("a@b.co");
    expect(email.text).toContain("WELCOME15");
    expect(email.unsubscribeUrl).toBe(
      "https://shop.test/api/newsletter/unsubscribe?email=a%40b.co&token=tok",
    );
    expect(email.text).toContain(email.unsubscribeUrl);
  });

  it("shows the code on screen when the email could not be delivered", async () => {
    mocks.sendEmail.mockResolvedValue({ delivered: false });
    expect(await subscribeNewsletter("a@b.co")).toEqual({
      success: true,
      message: "You're in! Use code WELCOME15 for 15% off your first order.",
    });
  });
});
