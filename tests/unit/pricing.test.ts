import { describe, expect, it } from "vitest";
import { getEffectivePrice } from "@/lib/pricing";

describe("getEffectivePrice", () => {
  it("uses the sale price when it is below the list price", () => {
    expect(getEffectivePrice({ price: 200, salePrice: 149.99 })).toBe(149.99);
  });

  it("uses the list price when there is no sale price", () => {
    expect(getEffectivePrice({ price: 200, salePrice: null })).toBe(200);
    expect(getEffectivePrice({ price: 200 })).toBe(200);
  });

  it("ignores a sale price that is not a discount", () => {
    expect(getEffectivePrice({ price: 200, salePrice: 250 })).toBe(200);
  });

  it("treats a missing list price as 0", () => {
    expect(getEffectivePrice({ price: null, salePrice: null })).toBe(0);
  });
});
