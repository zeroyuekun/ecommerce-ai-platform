// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createRateLimiter: vi.fn(),
  check: vi.fn(),
  prune: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }),
}));
vi.mock("@/lib/ai/rate-limit", () => ({
  createRateLimiter: mocks.createRateLimiter,
}));

import { withinRateLimit } from "@/lib/server/rate-limits";

beforeEach(() => {
  mocks.check.mockReset().mockResolvedValue({ ok: true, retryAfter: 0 });
  mocks.prune.mockReset();
});
mocks.createRateLimiter.mockImplementation(() => ({
  check: mocks.check,
  prune: mocks.prune,
  backend: "memory",
}));

describe("withinRateLimit", () => {
  it("keys the limit on the first forwarded client IP and prunes", async () => {
    expect(await withinRateLimit("search")).toBe(true);
    expect(mocks.check).toHaveBeenCalledWith("1.2.3.4");
    expect(mocks.prune).toHaveBeenCalled();
  });

  it("reports false when the limiter rejects", async () => {
    mocks.check.mockResolvedValue({ ok: false, retryAfter: 30 });
    expect(await withinRateLimit("newsletter")).toBe(false);
  });

  it("builds each limiter once, on first use, with its own limits", async () => {
    await withinRateLimit("search");
    await withinRateLimit("newsletter");
    const prefixes = mocks.createRateLimiter.mock.calls.map((call) => call[0]);
    expect(prefixes.sort()).toEqual([
      "ratelimit:newsletter",
      "ratelimit:search",
    ]);
    expect(mocks.createRateLimiter).toHaveBeenCalledWith(
      "ratelimit:newsletter",
      {
        windowMs: 60_000,
        max: 5,
      },
    );
  });
});
