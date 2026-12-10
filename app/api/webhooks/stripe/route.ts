import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripeWebhookSecret } from "@/lib/server/env";
import { createSanityOrderStore } from "@/lib/server/sanity-order-store";
import { getStripe } from "@/lib/server/stripe";
import { fulfillCheckoutSession } from "@/lib/services/orders";
import { writeClient } from "@/sanity/lib/client";

export async function POST(req: Request) {
  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json(
      { error: "Missing stripe-signature header" },
      { status: 400 },
    );
  }

  const body = await req.text();
  const stripe = getStripe();
  // Outside the try: a missing secret is a server fault (500 → Stripe retries),
  // not a bad request (4xx → Stripe gives up and the order is lost).
  const webhookSecret = getStripeWebhookSecret();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (err) {
    console.error(
      "Webhook signature verification failed:",
      err instanceof Error ? err.message : err,
    );
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  if (event.type !== "checkout.session.completed") {
    console.log(`Unhandled event type: ${event.type}`);
    return NextResponse.json({ received: true });
  }

  const session = event.data.object as Stripe.Checkout.Session;
  try {
    const result = await fulfillCheckoutSession(
      {
        listLineItems: async (sessionId) =>
          (
            await stripe.checkout.sessions.listLineItems(sessionId, {
              expand: ["data.price.product"],
              limit: 100,
            })
          ).data,
        store: createSanityOrderStore(writeClient),
      },
      session,
    );
    console.log(`checkout.session.completed ${session.id}: ${result.status}`);
    return NextResponse.json({ received: true, status: result.status });
  } catch (error) {
    console.error("Error handling checkout.session.completed:", error);
    return NextResponse.json(
      { error: "Webhook handler failed" },
      { status: 500 },
    );
  }
}
