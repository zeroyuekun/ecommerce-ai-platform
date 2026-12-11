// @vitest-environment node
import type { SanityClient } from "@sanity/client";
import { describe, expect, it, vi } from "vitest";
import { createSanityNewsletterStore } from "@/lib/server/sanity-newsletter-store";

function fakeClient() {
  const commit = vi.fn(async () => ({}));
  const patchBuilder = {
    set: vi.fn(() => patchBuilder),
    unset: vi.fn(() => patchBuilder),
    commit,
  };
  const client = {
    fetch: vi.fn(),
    create: vi.fn(async () => ({})),
    patch: vi.fn(() => patchBuilder),
  };
  return {
    client,
    patchBuilder,
    commit,
    sanity: client as unknown as SanityClient,
  };
}

describe("createSanityNewsletterStore", () => {
  it("creates a signup document for the email", async () => {
    const f = fakeClient();
    await createSanityNewsletterStore(f.sanity).create("a@b.test");
    expect(f.client.create).toHaveBeenCalledWith({
      _type: "newsletterSignup",
      email: "a@b.test",
      signedUpAt: expect.any(String),
    });
  });

  it("re-subscribes by clearing unsubscribedAt", async () => {
    const f = fakeClient();
    await createSanityNewsletterStore(f.sanity).resubscribe("n1");
    expect(f.client.patch).toHaveBeenCalledWith("n1");
    expect(f.patchBuilder.unset).toHaveBeenCalledWith(["unsubscribedAt"]);
    expect(f.commit).toHaveBeenCalled();
  });

  it("unsubscribes every signup for an email in one query-selected mutation", async () => {
    const f = fakeClient();
    await createSanityNewsletterStore(f.sanity).unsubscribeAll("a@b.test");
    expect(f.client.patch).toHaveBeenCalledTimes(1);
    expect(f.client.patch).toHaveBeenCalledWith({
      query: expect.stringContaining('_type == "newsletterSignup"'),
      params: { email: "a@b.test" },
    });
    expect(f.patchBuilder.set).toHaveBeenCalledWith({
      unsubscribedAt: expect.any(String),
    });
  });
});
