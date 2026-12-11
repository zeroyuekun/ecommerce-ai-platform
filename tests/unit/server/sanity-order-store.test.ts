// @vitest-environment node
import type { SanityClient } from "@sanity/client";
import { describe, expect, it, vi } from "vitest";
import { createSanityOrderStore } from "@/lib/server/sanity-order-store";
import type { NewOrder } from "@/lib/services/orders";

function fakeClient() {
  const ops: unknown[] = [];
  const tx = {
    create: vi.fn((doc: unknown) => {
      ops.push(["create", doc]);
      return tx;
    }),
    patch: vi.fn(
      (id: string, build: (p: { dec: (a: unknown) => unknown }) => unknown) => {
        const patch = {
          dec: vi.fn((attrs: unknown) => {
            ops.push(["dec", id, attrs]);
            return patch;
          }),
        };
        build(patch);
        return tx;
      },
    ),
    commit: vi.fn(async () => ({})),
  };
  const client = {
    transaction: vi.fn(() => tx),
    getDocument: vi.fn(),
    fetch: vi.fn(),
  };
  return { client, tx, ops, sanity: client as unknown as SanityClient };
}

const order: NewOrder = {
  _id: "order-cs_1",
  orderNumber: "ORD-1",
  clerkUserId: "user_1",
  email: "a@b.test",
  sanityCustomerId: "cust-1",
  items: [
    { productId: "p1", quantity: 2, unitPrice: 150 },
    { productId: "p2", quantity: 1, unitPrice: 99.5 },
  ],
  total: 399.5,
  stripePaymentId: "pi_1",
  address: {
    name: "N",
    line1: "L1",
    line2: "",
    city: "C",
    postcode: "2000",
    country: "AU",
  },
  createdAt: "2026-12-11T00:00:00.000Z",
};

describe("createSanityOrderStore", () => {
  it("creates the order and decrements every product's stock in ONE committed transaction", async () => {
    const f = fakeClient();
    await createSanityOrderStore(f.sanity).createOrderWithStockDecrement(order);

    expect(f.client.transaction).toHaveBeenCalledTimes(1);
    expect(f.tx.commit).toHaveBeenCalledTimes(1);
    expect(f.ops).toEqual([
      [
        "create",
        {
          _id: "order-cs_1",
          _type: "order",
          orderNumber: "ORD-1",
          customer: { _type: "reference", _ref: "cust-1" },
          clerkUserId: "user_1",
          email: "a@b.test",
          items: [
            {
              _key: "item-0",
              product: { _type: "reference", _ref: "p1" },
              quantity: 2,
              priceAtPurchase: 150,
            },
            {
              _key: "item-1",
              product: { _type: "reference", _ref: "p2" },
              quantity: 1,
              priceAtPurchase: 99.5,
            },
          ],
          total: 399.5,
          status: "paid",
          stripePaymentId: "pi_1",
          address: order.address,
          createdAt: "2026-12-11T00:00:00.000Z",
        },
      ],
      ["dec", "p1", { stock: 2 }],
      ["dec", "p2", { stock: 1 }],
    ]);
  });

  it("omits the customer reference when there is no Sanity customer", async () => {
    const f = fakeClient();
    await createSanityOrderStore(f.sanity).createOrderWithStockDecrement({
      ...order,
      sanityCustomerId: undefined,
    });
    expect(
      (f.ops[0] as [string, Record<string, unknown>])[1],
    ).not.toHaveProperty("customer");
  });

  it("reports existence via getDocument and legacy lookup via the payment-id query", async () => {
    const f = fakeClient();
    f.client.getDocument
      .mockResolvedValueOnce({ _id: "order-cs_1" })
      .mockResolvedValueOnce(undefined);
    f.client.fetch
      .mockResolvedValueOnce({ _id: "legacy" })
      .mockResolvedValueOnce(null);
    const store = createSanityOrderStore(f.sanity);

    expect(await store.orderExists("order-cs_1")).toBe(true);
    expect(await store.orderExists("order-cs_2")).toBe(false);
    expect(await store.findOrderIdByPaymentId("pi_1")).toBe("legacy");
    expect(await store.findOrderIdByPaymentId("pi_2")).toBeNull();
    expect(f.client.fetch.mock.calls[0][1]).toEqual({
      stripePaymentId: "pi_1",
    });
  });
});
