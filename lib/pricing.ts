export interface Priced {
  price: number | null;
  salePrice?: number | null;
}

/**
 * The unit price a customer pays: the sale price when it is a real discount,
 * otherwise the list price. Same rule the storefront uses to show "on sale"
 * (ProductCard/ProductInfo `isOnSale`), so what is shown is what is charged.
 */
export function getEffectivePrice({ price, salePrice }: Priced): number {
  const list = price ?? 0;
  return salePrice != null && salePrice < list ? salePrice : list;
}
