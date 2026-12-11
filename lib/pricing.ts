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
  const list = price ?? 0;
  return salePrice != null && salePrice < list ? salePrice : list;
}

/** A product is on sale when it has a sale price below its list price. */
export function isOnSale(product: Priced): boolean {
  return getEffectivePrice(product) < (product.price ?? 0);
}
