// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireUserMock, requireUserIdMock, retrieveMock, runCheckoutMock } =
  vi.hoisted(() => ({
    requireUserMock: vi.fn(),
    requireUserIdMock: vi.fn(),
    retrieveMock: vi.fn(),
    runCheckoutMock: vi.fn(),
  }));

vi.mock("@/lib/server/guards", () => ({
  requireUser: requireUserMock,
  requireUserId: requireUserIdMock,
}));
vi.mock("@/lib/server/env", () => ({ getBaseUrl: () => "https://shop.test" }));
vi.mock("@/lib/server/stripe", () => ({
  getStripe: () => ({
    checkout: { sessions: { retrieve: retrieveMock, create: vi.fn() } },
  }),
}));
vi.mock("@/lib/services/checkout", () => ({
  createCheckoutSession: runCheckoutMock,
}));
vi.mock("@/lib/services/customers", () => ({
  getOrCreateStripeCustomer: vi.fn(),
}));
vi.mock("@/sanity/lib/client", () => ({
  client: {},
  freshClient: { fetch: vi.fn() },
  writeClient: {},
}));

import {
  createCheckoutSession,
  getCheckoutSession,
} from "@/lib/actions/checkout";

const user = {
  firstName: "Ada",
  lastName: "Lovelace",
  primaryEmailAddress: { emailAddress: "primary@b.test" },
  emailAddresses: [
    { emailAddress: "secondary@b.test" },
    { emailAddress: "primary@b.test" },
  ],
};

beforeEach(() => {
  requireUserMock.mockReset();
  requireUserIdMock.mockReset();
  retrieveMock.mockReset();
  runCheckoutMock.mockReset().mockResolvedValue({ success: true, url: "u" });
});

describe("createCheckoutSession action", () => {
  it("asks signed-out users to sign in", async () => {
    requireUserMock.mockResolvedValue(null);
    expect(await createCheckoutSession([])).toEqual({
      success: false,
      error: "Please sign in to checkout",
    });
    expect(runCheckoutMock).not.toHaveBeenCalled();
  });

  it("uses the primary email address, not the first one", async () => {
    requireUserMock.mockResolvedValue({ userId: "user_1", user });
    await createCheckoutSession([]);
    expect(runCheckoutMock.mock.calls[0][1]).toEqual({
      userId: "user_1",
      email: "primary@b.test",
      name: "Ada Lovelace",
    });
  });

  it("hides unexpected errors behind the generic message", async () => {
    requireUserMock.mockResolvedValue({ userId: "user_1", user });
    runCheckoutMock.mockRejectedValue(new Error("stripe down"));
    expect(await createCheckoutSession([])).toEqual({
      success: false,
      error: "Something went wrong. Please try again.",
    });
  });
});

describe("getCheckoutSession action", () => {
  it("returns the shipping address, not the billing address", async () => {
    requireUserIdMock.mockResolvedValue("user_1");
    retrieveMock.mockResolvedValue({
      id: "cs_1",
      metadata: { clerkUserId: "user_1" },
      amount_total: 1000,
      payment_status: "paid",
      customer_details: {
        email: "a@b.test",
        name: "Billing Name",
        address: { line1: "billing", country: "AU" },
      },
      collected_information: {
        shipping_details: {
          name: "Ship Name",
          address: { line1: "1 Ship St", country: "AU" },
        },
      },
      line_items: { data: [] },
    });
    const result = await getCheckoutSession("cs_1");
    expect(result.success).toBe(true);
    expect(result.session?.shippingAddress).toEqual({
      line1: "1 Ship St",
      country: "AU",
    });
    expect(result.session?.customerName).toBe("Ship Name");
  });

  it("hides sessions that belong to another user", async () => {
    requireUserIdMock.mockResolvedValue("user_2");
    retrieveMock.mockResolvedValue({
      id: "cs_1",
      metadata: { clerkUserId: "user_1" },
    });
    expect(await getCheckoutSession("cs_1")).toEqual({
      success: false,
      error: "Session not found",
    });
  });
});
