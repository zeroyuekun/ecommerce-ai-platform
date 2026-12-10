// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  create: vi.fn(),
  commit: vi.fn(),
  searchCheck: vi.fn(),
  newsletterCheck: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "1.2.3.4" }),
}));
vi.mock("@/sanity/lib/client", () => ({
  client: { fetch: mocks.fetch },
  writeClient: {
    create: mocks.create,
    patch: () => ({ inc: () => ({ commit: mocks.commit }) }),
  },
}));
vi.mock("@/lib/server/rate-limits", () => ({
  searchRateLimiter: { check: mocks.searchCheck, prune: vi.fn() },
  newsletterRateLimiter: { check: mocks.newsletterCheck, prune: vi.fn() },
}));

import { subscribeNewsletter } from "@/lib/actions/newsletter";
import { recordSearch } from "@/lib/actions/search";

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.searchCheck.mockResolvedValue({ ok: true, retryAfter: 0 });
  mocks.newsletterCheck.mockResolvedValue({ ok: true, retryAfter: 0 });
  mocks.fetch.mockResolvedValue(null);
  mocks.create.mockResolvedValue({});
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

  it("keys the rate limit on the client IP and writes nothing when limited", async () => {
    mocks.searchCheck.mockResolvedValue({ ok: false, retryAfter: 30 });
    await recordSearch("oak table");
    expect(mocks.searchCheck).toHaveBeenCalledWith("1.2.3.4");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("ignores non-string input", async () => {
    await recordSearch(42 as unknown as string);
    expect(mocks.searchCheck).not.toHaveBeenCalled();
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
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("returns a friendly message when rate limited", async () => {
    mocks.newsletterCheck.mockResolvedValue({ ok: false, retryAfter: 40 });
    expect(await subscribeNewsletter("a@b.co")).toEqual({
      success: false,
      message: "Too many attempts. Please try again in a minute.",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("still signs up a valid new email", async () => {
    expect((await subscribeNewsletter("A@B.co ")).success).toBe(true);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: "a@b.co" }),
    );
  });
});
