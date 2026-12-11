// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  fetch: vi.fn(),
  commit: vi.fn(),
  patch: vi.fn(),
}));

vi.mock("@/lib/server/newsletter-token", () => ({
  verifyEmailToken: mocks.verify,
}));
vi.mock("@/sanity/lib/client", () => ({
  freshClient: { fetch: mocks.fetch },
  writeClient: {
    transaction: () => {
      const tx = {
        patch: (id: string, build: (p: unknown) => unknown) => {
          const p = {
            set: (v: unknown) => {
              mocks.patch(id, v);
              return p;
            },
          };
          build(p);
          return tx;
        },
        commit: mocks.commit,
      };
      return tx;
    },
  },
}));

import { GET, POST } from "@/app/api/newsletter/unsubscribe/route";

const url =
  "http://shop.test/api/newsletter/unsubscribe?email=a%40b.test&token=tok";

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.verify.mockReturnValue(true);
  mocks.fetch.mockResolvedValue(["n1", "n2"]);
  mocks.commit.mockResolvedValue({});
});

describe("newsletter unsubscribe", () => {
  it("GET only shows a confirmation form and changes nothing (link scanners prefetch GETs)", async () => {
    const res = await GET(new Request(url));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('method="post"');
    expect(mocks.commit).not.toHaveBeenCalled();
  });

  it("POST unsubscribes every signup for that email", async () => {
    const res = await POST(new Request(url, { method: "POST" }));
    expect(res.status).toBe(200);
    expect(mocks.verify).toHaveBeenCalledWith("a@b.test", "tok");
    expect(mocks.patch.mock.calls.map((c) => c[0])).toEqual(["n1", "n2"]);
    expect(mocks.patch.mock.calls[0][1]).toEqual({
      unsubscribedAt: expect.any(String),
    });
    expect(mocks.commit).toHaveBeenCalledTimes(1);
  });

  it("rejects a bad token without writing", async () => {
    mocks.verify.mockReturnValue(false);
    for (const handler of [GET, POST]) {
      const res = await handler(new Request(url, { method: "POST" }));
      expect(res.status).toBe(400);
    }
    expect(mocks.commit).not.toHaveBeenCalled();
  });
});
