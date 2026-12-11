interface Priced {
  price: number | null;
  salePrice?: number | null;
}

/**
 * The unit price a customer pays: the sale price when it is a real discount,
 * otherwise the list price. Display, cart and checkout all use this rule, so
 * what is shown is what is charged.
 */
export function getEffectivePrice({ price, salePrice }: Priced): number {
  return isOnSale({ price, salePrice }) ? (salePrice as number) : (price ?? 0);
}

/** A product is on sale when it has a sale price below its list price. */
export function isOnSale({ price, salePrice }: Priced): boolean {
  return salePrice != null && salePrice < (price ?? 0);
}
