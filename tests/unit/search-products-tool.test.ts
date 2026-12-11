import { beforeEach, describe, expect, it, vi } from "vitest";

const { sanityFetchMock } = vi.hoisted(() => ({ sanityFetchMock: vi.fn() }));
vi.mock("@/sanity/lib/live", () => ({ sanityFetch: sanityFetchMock }));

import { searchProductsTool } from "@/lib/ai/tools/search-products";

type Execute = (input: Record<string, unknown>) => Promise<{
  products: Array<{
    price: number | null;
    listPrice: number | null;
    onSale: boolean;
  }>;
}>;
const execute = searchProductsTool.execute as unknown as Execute;

beforeEach(() => {
  sanityFetchMock.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("searchProductsTool pricing", () => {
  it("reports the price checkout charges and flags sale items", async () => {
    sanityFetchMock.mockResolvedValue({
      data: [
        {
          _id: "p1",
          name: "Asher",
          slug: "asher",
          price: 249.99,
          salePrice: 179.99,
          stock: 3,
        },
        {
          _id: "p2",
          name: "Maisie",
          slug: "maisie",
          price: 144.99,
          salePrice: null,
          stock: 3,
        },
      ],
    });
    const { products } = await execute({ query: "chair" });
    expect(products.map((p) => [p.price, p.listPrice, p.onSale])).toEqual([
      [179.99, 249.99, true],
      [144.99, 144.99, false],
    ]);
  });
});
