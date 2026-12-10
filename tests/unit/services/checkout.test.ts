// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  buildLineItems,
  type CheckoutDeps,
  type CheckoutProduct,
  createCheckoutSession,
  MAX_CART_LINES,
  validateCart,
} from "@/lib/services/checkout";

const product = (over: Partial<CheckoutProduct> = {}): CheckoutProduct => ({
  _id: "p1",
  name: "Oak Chair",
  price: 200,
  salePrice: null,
  stock: 5,
  image: null,
  ...over,
});
const line = (productId: string, quantity: number) => ({
  productId,
  name: `Item ${productId}`,
  price: 1,
  quantity,
});

describe("validateCart", () => {
  it("rejects an empty cart", () => {
    expect(validateCart([], [])).toEqual({
      ok: false,
      error: "Your cart is empty",
    });
  });

  it("rejects more than MAX_CART_LINES lines", () => {
    const items = Array.from({ length: MAX_CART_LINES + 1 }, (_, i) =>
      line(`p${i}`, 1),
    );
    expect(validateCart(items, [])).toEqual({
      ok: false,
      error: `Your cart can hold at most ${MAX_CART_LINES} different products`,
    });
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects quantity %s", (quantity) => {
    expect(validateCart([line("p1", quantity)], [product()])).toEqual({
      ok: false,
      error: 'Invalid quantity for "Item p1"',
    });
  });

  it("merges duplicate lines before the stock check", () => {
    expect(validateCart([line("p1", 3), line("p1", 3)], [product()])).toEqual({
      ok: false,
      error: 'Only 5 of "Oak Chair" available',
    });
  });

  it("returns merged duplicates within stock as one item", () => {
    expect(validateCart([line("p1", 2), line("p1", 3)], [product()])).toEqual({
      ok: true,
      items: [{ product: product(), quantity: 5 }],
    });
  });

  it("reports a missing product by its cart name", () => {
    expect(validateCart([line("p9", 1)], [product()])).toEqual({
      ok: false,
      error: 'Product "Item p9" is no longer available',
    });
  });

  it("treats zero or negative stock as out of stock", () => {
    for (const stock of [0, -2]) {
      expect(validateCart([line("p1", 1)], [product({ stock })])).toEqual({
        ok: false,
        error: '"Oak Chair" is out of stock',
      });
    }
  });
});

describe("buildLineItems", () => {
  it("charges the sale price in cents when it is a real discount", () => {
    const [item] = buildLineItems([
      { product: product({ salePrice: 149.99 }), quantity: 2 },
    ]);
    expect(item.price_data?.unit_amount).toBe(14999);
    expect(item.price_data?.currency).toBe("aud");
    expect(item.price_data?.product_data?.metadata).toEqual({
      productId: "p1",
    });
    expect(item.quantity).toBe(2);
  });

  it("charges the list price when not on sale", () => {
    const [item] = buildLineItems([{ product: product(), quantity: 1 }]);
    expect(item.price_data?.unit_amount).toBe(20000);
  });
});

describe("createCheckoutSession", () => {
  const shopper = { userId: "user_1", email: "a@b.test", name: "A B" };
  function deps(over: Partial<CheckoutDeps> = {}): CheckoutDeps {
    return {
      fetchProducts: vi.fn(async () => [product()]),
      getOrCreateCustomer: vi.fn(async () => ({
        stripeCustomerId: "cus_1",
        sanityCustomerId: "cust-1",
      })),
      createSession: vi.fn(async () => ({
        url: "https://checkout.stripe.test/s",
      })),
      baseUrl: "https://shop.test",
      ...over,
    };
  }

  it("keeps the item list out of session metadata so 14+ products fit Stripe's 500-char limit", async () => {
    const ids = Array.from({ length: 14 }, () => crypto.randomUUID());
    const d = deps({
      fetchProducts: vi.fn(async () => ids.map((_id) => product({ _id }))),
    });

    const result = await createCheckoutSession(
      d,
      shopper,
      ids.map((id) => line(id, 1)),
    );

    expect(result).toEqual({
      success: true,
      url: "https://checkout.stripe.test/s",
    });
    const params = vi.mocked(d.createSession).mock.calls[0][0];
    expect(params.metadata).toEqual({
      clerkUserId: "user_1",
      userEmail: "a@b.test",
      sanityCustomerId: "cust-1",
    });
    expect(params.line_items).toHaveLength(14);
    expect(params.customer).toBe("cus_1");
    expect(params.success_url).toBe(
      "https://shop.test/checkout/success?session_id={CHECKOUT_SESSION_ID}",
    );
    expect(params.cancel_url).toBe("https://shop.test/checkout");
    expect(params.shipping_address_collection?.allowed_countries).toHaveLength(
      51,
    );
  });

  it("returns a validation error without creating a customer or session", async () => {
    const d = deps({
      fetchProducts: vi.fn(async () => [product({ stock: 0 })]),
    });
    expect(await createCheckoutSession(d, shopper, [line("p1", 1)])).toEqual({
      success: false,
      error: '"Oak Chair" is out of stock',
    });
    expect(d.getOrCreateCustomer).not.toHaveBeenCalled();
    expect(d.createSession).not.toHaveBeenCalled();
  });

  it("rejects an oversized cart before fetching products", async () => {
    const d = deps();
    const items = Array.from({ length: MAX_CART_LINES + 1 }, (_, i) =>
      line(`p${i}`, 1),
    );
    const result = await createCheckoutSession(d, shopper, items);
    expect(result.success).toBe(false);
    expect(d.fetchProducts).not.toHaveBeenCalled();
  });

  it("fetches each product id once", async () => {
    const d = deps();
    await createCheckoutSession(d, shopper, [line("p1", 1), line("p1", 1)]);
    expect(d.fetchProducts).toHaveBeenCalledWith(["p1"]);
  });
});
