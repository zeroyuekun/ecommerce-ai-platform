import type Stripe from "stripe";
import { isOutOfStock } from "@/lib/constants/stock";
import { getEffectivePrice } from "@/lib/pricing";
import type { PRODUCTS_BY_IDS_QUERYResult } from "@/sanity.types";

/** Stripe Checkout accepts at most 100 line items per session. */
export const MAX_CART_LINES = 100;

export interface CartItemInput {
  productId: string;
  name: string;
  price: number;
  quantity: number;
  image?: string;
}

/** The fields checkout reads, taken from the query's generated type so they cannot drift. */
export type CheckoutProduct = Pick<
  PRODUCTS_BY_IDS_QUERYResult[number],
  "_id" | "name" | "price" | "salePrice" | "stock" | "image"
>;

interface ValidatedItem {
  product: CheckoutProduct;
  quantity: number;
}

type CartValidation =
  | { ok: true; items: ValidatedItem[] }
  | { ok: false; error: string };

export interface CheckoutResult {
  success: boolean;
  url?: string;
  error?: string;
}

export interface CheckoutDeps {
  fetchProducts(ids: string[]): Promise<CheckoutProduct[]>;
  getOrCreateCustomer(input: {
    email: string;
    name: string;
    clerkUserId: string;
  }): Promise<{ stripeCustomerId: string; sanityCustomerId: string }>;
  createSession(
    params: Stripe.Checkout.SessionCreateParams,
  ): Promise<{ url: string | null }>;
  baseUrl: string;
}

type LineItem = NonNullable<
  Stripe.Checkout.SessionCreateParams["line_items"]
>[number];
type AllowedCountries = NonNullable<
  Stripe.Checkout.SessionCreateParams["shipping_address_collection"]
>["allowed_countries"];

const SHIPPING_COUNTRIES: AllowedCountries = [
  "GB",
  "US",
  "CA",
  "AU",
  "NZ",
  "IE",
  "DE",
  "FR",
  "ES",
  "IT",
  "NL",
  "BE",
  "AT",
  "CH",
  "SE",
  "NO",
  "DK",
  "FI",
  "PT",
  "PL",
  "CZ",
  "GR",
  "HU",
  "RO",
  "BG",
  "HR",
  "SI",
  "SK",
  "LT",
  "LV",
  "EE",
  "LU",
  "MT",
  "CY",
  "JP",
  "SG",
  "HK",
  "KR",
  "TW",
  "MY",
  "TH",
  "IN",
  "AE",
  "SA",
  "IL",
  "ZA",
  "BR",
  "MX",
  "AR",
  "CL",
  "CO",
];

/** Checks quantities and stock for a non-empty cart of at most MAX_CART_LINES lines. */
export function validateCart(
  items: CartItemInput[],
  products: CheckoutProduct[],
): CartValidation {
  // Merge duplicate lines so the stock check sees the real total per product.
  const merged = new Map<string, { name: string; quantity: number }>();
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      return { ok: false, error: `Invalid quantity for "${item.name}"` };
    }
    const existing = merged.get(item.productId);
    if (existing) existing.quantity += item.quantity;
    else
      merged.set(item.productId, { name: item.name, quantity: item.quantity });
  }

  const byId = new Map(products.map((p) => [p._id, p]));
  const errors: string[] = [];
  const validated: ValidatedItem[] = [];
  for (const [productId, { name, quantity }] of merged) {
    const product = byId.get(productId);
    if (!product) {
      errors.push(`Product "${name}" is no longer available`);
      continue;
    }
    const stock = product.stock ?? 0;
    if (isOutOfStock(stock)) {
      errors.push(`"${product.name}" is out of stock`);
      continue;
    }
    if (quantity > stock) {
      errors.push(`Only ${stock} of "${product.name}" available`);
      continue;
    }
    validated.push({ product, quantity });
  }

  return errors.length > 0
    ? { ok: false, error: errors.join(". ") }
    : { ok: true, items: validated };
}

export function buildLineItems(items: ValidatedItem[]): LineItem[] {
  return items.map(({ product, quantity }) => ({
    price_data: {
      currency: "aud",
      product_data: {
        name: product.name ?? "Product",
        images: product.image?.asset?.url ? [product.image.asset.url] : [],
        // The webhook reads the product id back from here to build the order.
        metadata: { productId: product._id },
      },
      unit_amount: Math.round(getEffectivePrice(product) * 100), // dollars → cents
    },
    quantity,
  }));
}

export async function createCheckoutSession(
  deps: CheckoutDeps,
  shopper: { userId: string; email: string; name: string },
  items: CartItemInput[],
): Promise<CheckoutResult> {
  // Cheap checks first, so an oversized cart never reaches the product fetch.
  if (!Array.isArray(items) || items.length === 0) {
    return { success: false, error: "Your cart is empty" };
  }
  if (items.length > MAX_CART_LINES) {
    return {
      success: false,
      error: `Your cart can hold at most ${MAX_CART_LINES} different products`,
    };
  }

  const ids = [...new Set(items.map((item) => item.productId))];
  const validation = validateCart(items, await deps.fetchProducts(ids));
  if (!validation.ok) return { success: false, error: validation.error };

  const { stripeCustomerId, sanityCustomerId } = await deps.getOrCreateCustomer(
    {
      email: shopper.email,
      name: shopper.name,
      clerkUserId: shopper.userId,
    },
  );

  const session = await deps.createSession({
    mode: "payment",
    payment_method_types: ["card"],
    line_items: buildLineItems(validation.items),
    customer: stripeCustomerId,
    shipping_address_collection: { allowed_countries: SHIPPING_COUNTRIES },
    // Shows Stripe's promo-code box (e.g. the newsletter's WELCOME15).
    allow_promotion_codes: true,
    // Items are NOT duplicated here: metadata values are capped at 500 chars.
    metadata: {
      clerkUserId: shopper.userId,
      userEmail: shopper.email,
      sanityCustomerId,
    },
    success_url: `${deps.baseUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${deps.baseUrl}/checkout`,
  });

  return { success: true, url: session.url ?? undefined };
}
