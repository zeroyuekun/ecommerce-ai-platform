// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  unsubscribeAll: vi.fn(),
}));

vi.mock("@/lib/server/newsletter-token", () => ({
  verifyEmailToken: mocks.verify,
}));
vi.mock("@/lib/server/sanity-newsletter-store", () => ({
  createSanityNewsletterStore: () => ({ unsubscribeAll: mocks.unsubscribeAll }),
}));
vi.mock("@/sanity/lib/client", () => ({ writeClient: {} }));

import { GET, POST } from "@/app/api/newsletter/unsubscribe/route";

const url =
  "http://shop.test/api/newsletter/unsubscribe?email=A%40b.test%20&token=tok";

beforeEach(() => {
  mocks.verify.mockReset().mockReturnValue(true);
  mocks.unsubscribeAll.mockReset().mockResolvedValue(undefined);
});

describe("newsletter unsubscribe", () => {
  it("GET only shows a confirmation form and changes nothing (link scanners prefetch GETs)", async () => {
    const res = await GET(new Request(url));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('method="post"');
    expect(mocks.unsubscribeAll).not.toHaveBeenCalled();
  });

  it("POST unsubscribes the normalised email after verifying the token", async () => {
    const res = await POST(new Request(url, { method: "POST" }));
    expect(res.status).toBe(200);
    expect(mocks.verify).toHaveBeenCalledWith("a@b.test", "tok");
    expect(mocks.unsubscribeAll).toHaveBeenCalledWith("a@b.test");
  });

  it("rejects a bad token without writing", async () => {
    mocks.verify.mockReturnValue(false);
    for (const handler of [GET, POST]) {
      const res = await handler(new Request(url, { method: "POST" }));
      expect(res.status).toBe(400);
    }
    expect(mocks.unsubscribeAll).not.toHaveBeenCalled();
  });
});
