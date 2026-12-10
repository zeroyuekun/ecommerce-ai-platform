import type { SanityClient } from "@sanity/client";
import type Stripe from "stripe";
import { CUSTOMER_BY_EMAIL_QUERY } from "@/lib/sanity/queries/customers";

export interface CustomerDeps {
  stripe: Stripe;
  read: SanityClient;
  write: SanityClient;
}

/**
 * Gets or creates a Stripe customer by email and keeps the Sanity customer
 * document in sync. Server-internal: callers must have authenticated the user
 * and pass the identity from the session, never from client input.
 */
export async function getOrCreateStripeCustomer(
  { stripe, read, write }: CustomerDeps,
  {
    email,
    name,
    clerkUserId,
  }: { email: string; name: string; clerkUserId: string },
): Promise<{ stripeCustomerId: string; sanityCustomerId: string }> {
  const existingCustomer = await read.fetch(CUSTOMER_BY_EMAIL_QUERY, { email });

  if (existingCustomer?.stripeCustomerId) {
    return {
      stripeCustomerId: existingCustomer.stripeCustomerId,
      sanityCustomerId: existingCustomer._id,
    };
  }

  const existingStripeCustomers = await stripe.customers.list({
    email,
    limit: 1,
  });
  const stripeCustomerId =
    existingStripeCustomers.data[0]?.id ??
    (await stripe.customers.create({ email, name, metadata: { clerkUserId } }))
      .id;

  if (existingCustomer) {
    await write
      .patch(existingCustomer._id)
      .set({ stripeCustomerId, clerkUserId, name })
      .commit();
    return { stripeCustomerId, sanityCustomerId: existingCustomer._id };
  }

  const newSanityCustomer = await write.create({
    _type: "customer",
    email,
    name,
    clerkUserId,
    stripeCustomerId,
    createdAt: new Date().toISOString(),
  });
  return { stripeCustomerId, sanityCustomerId: newSanityCustomer._id };
}
