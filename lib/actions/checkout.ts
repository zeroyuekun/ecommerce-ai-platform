"use server";

import { PRODUCTS_BY_IDS_QUERY } from "@/lib/sanity/queries/products";
import { getBaseUrl } from "@/lib/server/env";
import { requireUser } from "@/lib/server/guards";
import { getStripe } from "@/lib/server/stripe";
import {
  type CartItemInput,
  type CheckoutResult,
  createCheckoutSession as runCheckout,
} from "@/lib/services/checkout";
import { getOrCreateStripeCustomer } from "@/lib/services/customers";
import { freshClient, writeClient } from "@/sanity/lib/client";

/** Creates a Stripe Checkout Session for the signed-in user's cart. */
export async function createCheckoutSession(
  items: CartItemInput[],
): Promise<CheckoutResult> {
  try {
    const current = await requireUser();
    if (!current) {
      return { success: false, error: "Please sign in to checkout" };
    }
    const { userId, user } = current;

    const email =
      user.primaryEmailAddress?.emailAddress ??
      user.emailAddresses[0]?.emailAddress ??
      "";
    const name =
      `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || email;
    const stripe = getStripe();

    return await runCheckout(
      {
        // Fresh read: stock must not come from a stale CDN cache.
        fetchProducts: (ids) =>
          freshClient.fetch(PRODUCTS_BY_IDS_QUERY, { ids }),
        getOrCreateCustomer: (input) =>
          getOrCreateStripeCustomer(
            { stripe, read: freshClient, write: writeClient },
            input,
          ),
        createSession: (params) => stripe.checkout.sessions.create(params),
        baseUrl: getBaseUrl(),
      },
      { userId, email, name },
      items,
    );
  } catch (error) {
    console.error("Checkout error:", error);
    return {
      success: false,
      error: "Something went wrong. Please try again.",
    };
  }
}

/** Retrieves a checkout session for the success page; only its owner may read it. */
export async function getCheckoutSession(sessionId: string) {
  try {
    const current = await requireUser();
    if (!current) return { success: false, error: "Not authenticated" };

    const session = await getStripe().checkout.sessions.retrieve(sessionId, {
      expand: ["line_items", "customer_details"],
    });

    if (session.metadata?.clerkUserId !== current.userId) {
      return { success: false, error: "Session not found" };
    }

    // With shipping_address_collection, the ship-to address lives on
    // collected_information; customer_details holds the billing details.
    const shipping = session.collected_information?.shipping_details;
    return {
      success: true,
      session: {
        id: session.id,
        customerEmail: session.customer_details?.email,
        customerName: shipping?.name ?? session.customer_details?.name,
        amountTotal: session.amount_total,
        paymentStatus: session.payment_status,
        shippingAddress: shipping?.address ?? session.customer_details?.address,
        lineItems: session.line_items?.data.map((item) => ({
          name: item.description,
          quantity: item.quantity,
          amount: item.amount_total,
        })),
      },
    };
  } catch (error) {
    console.error("Get session error:", error);
    return { success: false, error: "Could not retrieve order details" };
  }
}
