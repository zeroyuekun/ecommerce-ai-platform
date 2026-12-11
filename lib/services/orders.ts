import type Stripe from "stripe";
import type { Order } from "@/sanity.types";

interface FulfilmentItem {
  productId: string;
  quantity: number;
  unitPrice: number;
}

/** The order document's address, field for field (generated from the schema). */
type OrderAddress = Required<NonNullable<Order["address"]>>;

export interface NewOrder {
  _id: string;
  orderNumber: string;
  clerkUserId: string;
  email: string;
  sanityCustomerId?: string;
  items: FulfilmentItem[];
  total: number;
  stripePaymentId: string;
  address?: OrderAddress;
  createdAt: string;
}

export interface OrderStore {
  findOrderIdByPaymentId(stripePaymentId: string): Promise<string | null>;
  orderExists(orderId: string): Promise<boolean>;
  /** Must create the order AND decrement stock atomically: both or neither. */
  createOrderWithStockDecrement(order: NewOrder): Promise<void>;
}

export interface FulfilmentDeps {
  listLineItems(sessionId: string): Promise<Stripe.LineItem[]>;
  store: OrderStore;
  now?: () => Date;
  makeOrderNumber?: (now: Date) => string;
}

type FulfilmentResult =
  | { status: "created"; orderId: string; orderNumber: string }
  | { status: "duplicate"; orderId: string }
  | { status: "skipped-unpaid" };

/** One checkout session → one order. A second create with this id fails. */
function orderIdForSession(sessionId: string): string {
  return `order-${sessionId}`;
}

function makeOrderNumber(now: Date): string {
  const time = now.getTime().toString(36).toUpperCase();
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `ORD-${time}-${random}`;
}

function toFulfilmentItems(lineItems: Stripe.LineItem[]): FulfilmentItem[] {
  return lineItems.map((li) => {
    const product = li.price?.product;
    const productId =
      typeof product === "object" && product !== null && !("deleted" in product)
        ? product.metadata?.productId
        : undefined;
    if (!productId) {
      throw new Error(`Line item ${li.id} has no productId metadata`);
    }

    const quantity = li.quantity ?? 0;
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new Error(`Line item ${li.id} has invalid quantity ${quantity}`);
    }
    return { productId, quantity, unitPrice: li.amount_total / 100 / quantity };
  });
}

/**
 * Ship-to name and address. With shipping_address_collection Stripe puts them
 * on collected_information; customer_details holds the billing details and is
 * only the fallback. Raw Stripe shape, so the success page can use it as is.
 */
export function shipToOf(session: Stripe.Checkout.Session) {
  const shipping = session.collected_information?.shipping_details;
  return {
    name: shipping?.name ?? session.customer_details?.name,
    address: shipping?.address ?? session.customer_details?.address,
  };
}

function shippingAddressOf(
  session: Stripe.Checkout.Session,
): OrderAddress | undefined {
  const { name, address } = shipToOf(session);
  if (!address) return undefined;
  return {
    name: name ?? "",
    line1: address.line1 ?? "",
    line2: address.line2 ?? "",
    city: address.city ?? "",
    postcode: address.postal_code ?? "",
    country: address.country ?? "",
  };
}

export async function fulfillCheckoutSession(
  deps: FulfilmentDeps,
  session: Stripe.Checkout.Session,
): Promise<FulfilmentResult> {
  if (session.payment_status !== "paid") return { status: "skipped-unpaid" };

  const metadata = session.metadata ?? {};
  if (!metadata.clerkUserId) {
    throw new Error(
      `Checkout session ${session.id} is missing clerkUserId metadata`,
    );
  }
  const stripePaymentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent?.id ?? session.id);

  // Orders created before deterministic ids have random ids: find them by payment.
  const legacyOrderId =
    await deps.store.findOrderIdByPaymentId(stripePaymentId);
  if (legacyOrderId) return { status: "duplicate", orderId: legacyOrderId };

  const items = toFulfilmentItems(await deps.listLineItems(session.id));
  if (items.length === 0) {
    throw new Error(`Checkout session ${session.id} has no line items`);
  }

  const now = deps.now?.() ?? new Date();
  const orderId = orderIdForSession(session.id);
  const orderNumber = (deps.makeOrderNumber ?? makeOrderNumber)(now);

  try {
    await deps.store.createOrderWithStockDecrement({
      _id: orderId,
      orderNumber,
      clerkUserId: metadata.clerkUserId,
      email: metadata.userEmail || session.customer_details?.email || "",
      sanityCustomerId: metadata.sanityCustomerId || undefined,
      items,
      total: (session.amount_total ?? 0) / 100,
      stripePaymentId,
      address: shippingAddressOf(session),
      createdAt: now.toISOString(),
    });
  } catch (error) {
    // A concurrent delivery may have committed first; its order then exists.
    if (await deps.store.orderExists(orderId)) {
      return { status: "duplicate", orderId };
    }
    throw error;
  }

  return { status: "created", orderId, orderNumber };
}
