import "server-only";
import Stripe from "stripe";
import { getStripeSecretKey } from "./env";

let stripe: Stripe | null = null;

/** One Stripe client per server instance, created on first use so imports never throw at build time. */
export function getStripe(): Stripe {
  stripe ??= new Stripe(getStripeSecretKey(), {
    apiVersion: "2026-04-22.dahlia",
  });
  return stripe;
}
