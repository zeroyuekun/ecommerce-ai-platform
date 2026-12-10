import type Stripe from "stripe";
import { getEffectivePrice } from "@/lib/pricing";

/** Stripe Checkout accepts at most 100 line items per session. */
export const MAX_CART_LINES = 100;

export interface CartItemInput {
  productId: string;
  name: string;
  price: number;
  quantity: number;
  image?: string;
}

export interface CheckoutProduct {
  _id: string;
  name: string | null;
  price: number | null;
  salePrice: number | null;
  stock: number | null;
  image: { asset: { url: string | null } | null } | null;
}

export interface ValidatedItem {
  product: CheckoutProduct;
  quantity: number;
}

export type CartValidation =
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

/** Cheap checks that need no product data; run before any fetch. */
export function cartShapeError(items: unknown): string | null {
  if (!Array.isArray(items) || items.length === 0) return "Your cart is empty";
  if (items.length > MAX_CART_LINES) {
    return `Your cart can hold at most ${MAX_CART_LINES} different products`;
  }
  return null;
}

export function validateCart(
  items: CartItemInput[],
  products: CheckoutProduct[],
): CartValidation {
  const shapeError = cartShapeError(items);
  if (shapeError) return { ok: false, error: shapeError };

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
    if (stock <= 0) {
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
  const shapeError = cartShapeError(items);
  if (shapeError) return { success: false, error: shapeError };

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
