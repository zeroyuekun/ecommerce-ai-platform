# ADR-0006: Service layer for the commerce core

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Checkout, order fulfilment and customer sync lived inside route handlers and `"use server"` modules. A code review found that this layout hid real defects:

- the order create and the stock decrement were two separate writes, so a failed decrement was never retried;
- the idempotency check was check-then-create and read through the Sanity CDN, so concurrent webhook deliveries could create duplicate orders;
- sale items were charged at full price, because the product page and checkout priced items differently;
- the billing address was stored as the shipping address;
- an internal helper that trusts caller-supplied identity was exported from a `"use server"` module.

None of this could be unit-tested without a running Next.js server.

## Decision

The commerce core is split into three layers:

- **Adapters** (`app/api/**/route.ts`, `lib/actions/*.ts`) authenticate, parse input, call one service and map its result. They hold no business rules.
- **Services** (`lib/services/*.ts`) hold the business rules. Their clients are passed in as a `deps` object. Services never import `next/*` and never read `process.env`.
- **Platform** (`lib/server/*.ts`, marked `server-only`) holds env getters, the singleton Stripe client, auth guards, HTTP helpers and the Sanity order store.

Order fulfilment writes the order, under the deterministic id `order-<checkout session id>`, and every stock decrement in **one** Sanity transaction. If a second delivery arrives, its `create` fails, the whole transaction rolls back, and the handler reports "duplicate". Prices for display, cart and checkout all come from `getEffectivePrice` (`lib/pricing.ts`).

Two reads are exceptions to [ADR-0002](./0002-sanity-cdn-for-published-reads.md) and use `freshClient` (published, no CDN): the checkout stock check and the RAG reindex worker. Both must see a write made seconds earlier.

## Consequences

**Positive**
- The money path has unit tests: cart validation, fulfilment, the order store and the webhook adapter.
- Duplicate or concurrent webhook deliveries cannot double-create an order or decrement stock twice.
- A new entry point (for example a second payment provider) is a thin adapter over an existing service, not a copy of its logic.

**Negative**
- One more level of indirection when reading the code.

**Known gaps, accepted**
- *Oversell window:* stock is checked when the checkout session is created, and a payment cannot be refused after it succeeds. Two buyers of the last unit can both pay, and stock can go negative. The admin low-stock view surfaces it.
- *Admin pages:* `/admin` requires sign-in, not the admin role. Its writes go through the Sanity App SDK and are enforced by Sanity's own permissions; `/api/admin/insights` checks the role.
- *Popular-search poisoning:* requests from many IPs are rate-limited but not moderated.
