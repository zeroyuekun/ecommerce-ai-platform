// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { constructEventMock, listLineItemsMock, fulfilMock } = vi.hoisted(
  () => ({
    constructEventMock: vi.fn(),
    listLineItemsMock: vi.fn(),
    fulfilMock: vi.fn(),
  }),
);

vi.mock("@/lib/server/stripe", () => ({
  getStripe: () => ({
    webhooks: { constructEvent: constructEventMock },
    checkout: { sessions: { listLineItems: listLineItemsMock } },
  }),
}));
vi.mock("@/lib/server/env", () => ({
  getStripeWebhookSecret: () => "whsec_test",
}));
vi.mock("@/lib/server/sanity-order-store", () => ({
  createSanityOrderStore: () => ({}),
}));
vi.mock("@/lib/services/orders", () => ({
  fulfillCheckoutSession: fulfilMock,
}));
vi.mock("@/sanity/lib/client", () => ({ writeClient: {} }));

import { POST } from "@/app/api/webhooks/stripe/route";

function webhook(
  headers: Record<string, string> = { "stripe-signature": "t=1,v1=sig" },
) {
  return new Request("http://localhost/api/webhooks/stripe", {
    method: "POST",
    body: '{"id":"evt_1"}',
    headers,
  });
}

beforeEach(() => {
  constructEventMock.mockReset();
  listLineItemsMock.mockReset();
  fulfilMock.mockReset();
});

describe("POST /api/webhooks/stripe", () => {
  it("400s without a signature header", async () => {
    expect((await POST(webhook({}))).status).toBe(400);
    expect(constructEventMock).not.toHaveBeenCalled();
  });

  it("400s on a bad signature without echoing the error", async () => {
    constructEventMock.mockImplementation(() => {
      throw new Error("No signatures found matching the expected signature");
    });
    const res = await POST(webhook());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid signature" });
  });

  it("acknowledges unrelated events without fulfilling", async () => {
    constructEventMock.mockReturnValue({
      type: "payment_intent.created",
      data: { object: {} },
    });
    expect((await POST(webhook())).status).toBe(200);
    expect(fulfilMock).not.toHaveBeenCalled();
  });

  it("fulfils checkout.session.completed and passes the session through", async () => {
    const session = { id: "cs_1" };
    constructEventMock.mockReturnValue({
      type: "checkout.session.completed",
      data: { object: session },
    });
    fulfilMock.mockResolvedValue({
      status: "created",
      orderId: "order-cs_1",
      orderNumber: "ORD-1",
    });

    const res = await POST(webhook());

    expect(res.status).toBe(200);
    expect(constructEventMock).toHaveBeenCalledWith(
      '{"id":"evt_1"}',
      "t=1,v1=sig",
      "whsec_test",
    );
    expect(fulfilMock.mock.calls[0][1]).toBe(session);

    listLineItemsMock.mockResolvedValue({ data: ["li"] });
    expect(await fulfilMock.mock.calls[0][0].listLineItems("cs_1")).toEqual([
      "li",
    ]);
    expect(listLineItemsMock).toHaveBeenCalledWith("cs_1", {
      expand: ["data.price.product"],
      limit: 100,
    });
  });

  it("500s when fulfilment throws, so Stripe retries", async () => {
    constructEventMock.mockReturnValue({
      type: "checkout.session.completed",
      data: { object: { id: "cs_1" } },
    });
    fulfilMock.mockRejectedValue(new Error("sanity down"));
    expect((await POST(webhook())).status).toBe(500);
  });
});
