// @vitest-environment node
import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import {
  type FulfilmentDeps,
  fulfillCheckoutSession,
  type OrderStore,
} from "@/lib/services/orders";

function lineItem(
  productId: string | undefined,
  quantity: number,
  amountTotal: number,
) {
  return {
    id: `li_${productId}`,
    quantity,
    amount_total: amountTotal,
    price: {
      product: { id: "prod_x", metadata: productId ? { productId } : {} },
    },
  } as unknown as Stripe.LineItem;
}

function session(over: Record<string, unknown> = {}) {
  return {
    id: "cs_test_1",
    payment_status: "paid",
    payment_intent: "pi_1",
    amount_total: 45000,
    metadata: {
      clerkUserId: "user_1",
      userEmail: "a@b.test",
      sanityCustomerId: "cust-1",
    },
    customer_details: {
      email: "billing@b.test",
      name: "Billing Name",
      address: {
        line1: "9 Billing Rd",
        line2: null,
        city: "Melbourne",
        postal_code: "3000",
        country: "AU",
        state: "VIC",
      },
    },
    collected_information: {
      shipping_details: {
        name: "Ship Name",
        address: {
          line1: "1 Ship St",
          line2: "Unit 2",
          city: "Sydney",
          postal_code: "2000",
          country: "AU",
          state: "NSW",
        },
      },
    },
    ...over,
  } as unknown as Stripe.Checkout.Session;
}

function store(over: Partial<OrderStore> = {}): OrderStore {
  return {
    findOrderIdByPaymentId: vi.fn(async () => null),
    orderExists: vi.fn(async () => false),
    createOrderWithStockDecrement: vi.fn(async () => {}),
    ...over,
  };
}

function deps(
  s: OrderStore,
  items = [lineItem("p1", 2, 30000), lineItem("p2", 1, 15000)],
): FulfilmentDeps {
  return {
    listLineItems: vi.fn(async () => items),
    store: s,
    now: () => new Date("2026-12-11T00:00:00.000Z"),
    makeOrderNumber: () => "ORD-TEST",
  };
}

describe("fulfillCheckoutSession", () => {
  it("writes the order and stock decrements in one store call under a deterministic id", async () => {
    const s = store();
    const result = await fulfillCheckoutSession(deps(s), session());

    expect(result).toEqual({
      status: "created",
      orderId: "order-cs_test_1",
      orderNumber: "ORD-TEST",
    });
    expect(s.createOrderWithStockDecrement).toHaveBeenCalledTimes(1);
    expect(vi.mocked(s.createOrderWithStockDecrement).mock.calls[0][0]).toEqual(
      {
        _id: "order-cs_test_1",
        orderNumber: "ORD-TEST",
        clerkUserId: "user_1",
        email: "a@b.test",
        sanityCustomerId: "cust-1",
        items: [
          { productId: "p1", quantity: 2, unitPrice: 150 },
          { productId: "p2", quantity: 1, unitPrice: 150 },
        ],
        total: 450,
        stripePaymentId: "pi_1",
        address: {
          name: "Ship Name",
          line1: "1 Ship St",
          line2: "Unit 2",
          city: "Sydney",
          postcode: "2000",
          country: "AU",
        },
        createdAt: "2026-12-11T00:00:00.000Z",
      },
    );
  });

  it("falls back to the billing details only when there are no shipping details", async () => {
    const s = store();
    await fulfillCheckoutSession(
      deps(s),
      session({ collected_information: null }),
    );
    expect(
      vi.mocked(s.createOrderWithStockDecrement).mock.calls[0][0].address,
    ).toEqual({
      name: "Billing Name",
      line1: "9 Billing Rd",
      line2: "",
      city: "Melbourne",
      postcode: "3000",
      country: "AU",
    });
  });

  it("skips an unpaid session without touching the store", async () => {
    const s = store();
    const d = deps(s);
    expect(
      await fulfillCheckoutSession(d, session({ payment_status: "unpaid" })),
    ).toEqual({ status: "skipped-unpaid" });
    expect(s.findOrderIdByPaymentId).not.toHaveBeenCalled();
    expect(d.listLineItems).not.toHaveBeenCalled();
    expect(s.createOrderWithStockDecrement).not.toHaveBeenCalled();
  });

  it("treats an existing order found by payment id as a duplicate (orders made before this change)", async () => {
    const s = store({
      findOrderIdByPaymentId: vi.fn(async () => "legacy-random-id"),
    });
    expect(await fulfillCheckoutSession(deps(s), session())).toEqual({
      status: "duplicate",
      orderId: "legacy-random-id",
    });
    expect(s.createOrderWithStockDecrement).not.toHaveBeenCalled();
  });

  it("treats a failed write as a duplicate when the order now exists (a concurrent delivery won)", async () => {
    const s = store({
      createOrderWithStockDecrement: vi.fn(async () => {
        throw new Error("Document by ID already exists");
      }),
      orderExists: vi.fn(async () => true),
    });
    expect(await fulfillCheckoutSession(deps(s), session())).toEqual({
      status: "duplicate",
      orderId: "order-cs_test_1",
    });
    expect(s.orderExists).toHaveBeenCalledWith("order-cs_test_1");
  });

  it("rethrows a failed write when no order exists, so Stripe retries", async () => {
    const s = store({
      createOrderWithStockDecrement: vi.fn(async () => {
        throw new Error("sanity unavailable");
      }),
    });
    await expect(fulfillCheckoutSession(deps(s), session())).rejects.toThrow(
      "sanity unavailable",
    );
  });

  it("keeps every item of a 14-product order", async () => {
    const s = store();
    const items = Array.from({ length: 14 }, () =>
      lineItem(crypto.randomUUID(), 1, 10000),
    );
    await fulfillCheckoutSession(deps(s, items), session());
    expect(
      vi.mocked(s.createOrderWithStockDecrement).mock.calls[0][0].items,
    ).toHaveLength(14);
  });

  it("throws when a line item has no productId", async () => {
    await expect(
      fulfillCheckoutSession(
        deps(store(), [lineItem(undefined, 1, 100)]),
        session(),
      ),
    ).rejects.toThrow("has no productId");
  });

  it("throws when clerkUserId metadata is missing", async () => {
    await expect(
      fulfillCheckoutSession(deps(store()), session({ metadata: {} })),
    ).rejects.toThrow("clerkUserId");
  });
});
