// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  create: vi.fn(),
  commit: vi.fn(),
  withinRateLimit: vi.fn(),
}));

vi.mock("@/sanity/lib/client", () => ({
  client: { fetch: mocks.fetch },
  writeClient: {
    create: mocks.create,
    patch: () => ({ inc: () => ({ commit: mocks.commit }) }),
  },
}));
vi.mock("@/lib/server/rate-limits", () => ({
  withinRateLimit: mocks.withinRateLimit,
}));

import { subscribeNewsletter } from "@/lib/actions/newsletter";
import { recordSearch } from "@/lib/actions/search";

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.withinRateLimit.mockResolvedValue(true);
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
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("returns a friendly message when rate limited", async () => {
    mocks.withinRateLimit.mockResolvedValue(false);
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
