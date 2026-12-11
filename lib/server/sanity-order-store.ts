import "server-only";
import type { SanityClient } from "@sanity/client";
import { ORDER_BY_STRIPE_PAYMENT_ID_QUERY } from "@/lib/sanity/queries/orders";
import type { NewOrder, OrderStore } from "@/lib/services/orders";
import type { Order } from "@/sanity.types";

/** Checked against the generated schema type, so a field typo fails typecheck. */
function toOrderDocument(order: NewOrder) {
  return {
    _id: order._id,
    _type: "order" as const,
    orderNumber: order.orderNumber,
    ...(order.sanityCustomerId && {
      customer: { _type: "reference" as const, _ref: order.sanityCustomerId },
    }),
    clerkUserId: order.clerkUserId,
    email: order.email,
    items: order.items.map((item, index) => ({
      _key: `item-${index}`,
      product: { _type: "reference" as const, _ref: item.productId },
      quantity: item.quantity,
      priceAtPurchase: item.unitPrice,
    })),
    total: order.total,
    status: "paid" as const,
    stripePaymentId: order.stripePaymentId,
    address: order.address,
    createdAt: order.createdAt,
  } satisfies Omit<Order, "_createdAt" | "_updatedAt" | "_rev">;
}

/**
 * Sanity implementation of the order store. `write` must be the token client
 * (no CDN), so existence checks see writes made milliseconds earlier.
 */
export function createSanityOrderStore(write: SanityClient): OrderStore {
  return {
    async findOrderIdByPaymentId(stripePaymentId) {
      const existing = await write.fetch(ORDER_BY_STRIPE_PAYMENT_ID_QUERY, {
        stripePaymentId,
      });
      return existing?._id ?? null;
    },

    async orderExists(orderId) {
      return (await write.getDocument(orderId)) != null;
    },

    async createOrderWithStockDecrement(order) {
      // `create` fails if the id exists, and a transaction is all-or-nothing:
      // a duplicate delivery can neither create a second order nor decrement twice.
      const tx = write.transaction().create(toOrderDocument(order));
      for (const item of order.items) {
        tx.patch(item.productId, (p) => p.dec({ stock: item.quantity }));
      }
      await tx.commit();
    },
  };
}
