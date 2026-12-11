import { beforeEach, describe, expect, it, vi } from "vitest";

const { sanityFetchMock } = vi.hoisted(() => ({ sanityFetchMock: vi.fn() }));
vi.mock("@/sanity/lib/live", () => ({ sanityFetch: sanityFetchMock }));

import { addToCartTool } from "@/lib/ai/tools/add-to-cart";

type Execute = (input: {
  productSlug: string;
  productName: string;
  quantity: number;
}) => Promise<{
  success: boolean;
  cartItem?: { price: number; priceFormatted: string };
}>;

const execute = addToCartTool.execute as unknown as Execute;

beforeEach(() => {
  sanityFetchMock.mockReset();
});

describe("addToCartTool pricing", () => {
  it("carts the sale price for a product on sale", async () => {
    sanityFetchMock.mockResolvedValue({
      data: {
        _id: "p1",
        name: "Oak Chair",
        slug: "oak-chair",
        price: 200,
        salePrice: 149,
        stock: 4,
        imageUrl: null,
      },
    });
    const result = await execute({
      productSlug: "oak-chair",
      productName: "",
      quantity: 1,
    });
    expect(result.success).toBe(true);
    expect(result.cartItem?.price).toBe(149);
  });
});
