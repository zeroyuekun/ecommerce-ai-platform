# Commerce Service Layer — Design

**Date:** 2026-12-10
**Branch:** `refactor/commerce-service-layer`
**Status:** Approved design, pending spec review

## 1. Why

A senior-level review of the commerce core (checkout, Stripe webhook, customer sync, public server actions) at `ed823d1` found two high-severity and several medium-severity defects. Most share one structural cause: business logic lives inside route handlers and `"use server"` modules, so it cannot be unit-tested, the same client setup is copy-pasted, and a module meant to be internal is exported as a callable server action.

This change fixes the defects and introduces a small layered structure for the commerce core so the fixes stay fixed.

Out of scope: the RAG subsystem (`lib/ai/rag/**`) — it is already layered and has its own test suite.

## 2. Review findings this design closes

| # | Severity | Defect | Location (at `ed823d1`) |
|---|----------|--------|--------------------------|
| 1 | High | Order create and stock decrement are two writes. If the stock write fails, the Stripe retry hits the idempotency early-return and stock is never decremented. ADR 0001 claims this is atomic. | `app/api/webhooks/stripe/route.ts:149-177` |
| 2 | High | Idempotency is check-then-create, and the check reads through the CDN client. Concurrent or fast-retried deliveries can create duplicate orders and double-decrement stock. | `route.ts:65`, `sanity/lib/client.ts:13` |
| 3 | Medium | `payment_status` is never checked; ADR 0001 says orders are created only when it is `"paid"`. Latent while checkout is card-only. | `route.ts:48` |
| 4 | Medium | `productIds` metadata is a comma-joined list. Stripe metadata values are capped at 500 characters, so a cart of 14+ distinct UUID-keyed products fails checkout with a generic error. | `lib/actions/checkout.ts:133` |
| 5 | Medium | `getOrCreateStripeCustomer(email, name, clerkUserId)` is exported from a `"use server"` module with no auth check and trusts caller-supplied identity. | `lib/actions/customer.ts:19` |
| 6 | Medium | `recordSearch` and `subscribeNewsletter` are unauthenticated, unbounded, un-rate-limited Sanity writes. `recordSearch` output is shown to every visitor as "popular searches". | `lib/actions/search.ts:12`, `lib/actions/newsletter.ts:5` |
| 7 | Medium | Cart quantities are not validated server-side (integer, ≥ 1), and duplicate product lines are stock-checked separately, so their sum can exceed stock. | `lib/actions/checkout.ts:66-88` |
| 8 | Medium | Reindex worker returns 404 for a deleted product, so its Pinecone chunks are never removed; it also reads through the CDN and can index a stale revision. | `app/api/jobs/reindex-product/route.ts:84` |
| 9 | Low | Chat body cap trusts `Content-Length`; a chunked body is read without limit. | `app/api/chat/route.ts:85` |
| 11 | Low | Checkout uses `emailAddresses[0]` instead of the primary email. | `lib/actions/checkout.ts:121` |
| 12 | Low | `getMyOrders` logs the Clerk user id and returns raw `error.message` to the model. | `lib/ai/tools/get-my-orders.ts:56,121` |
| 13 | Low | No unit tests exist for the webhook or checkout. | `tests/unit/` |
| 14 | Low | Stripe client and env checks are duplicated in three modules. | checkout, customer, webhook |
| 15 | High | Sale items are charged full price. The product page shows and carts `salePrice`, but checkout charges `price`. The AI add-to-cart tool has the opposite mismatch (carts `price` for sale items). | `components/app/ProductInfo.tsx:273`, `lib/actions/checkout.ts:114`, `lib/ai/tools/add-to-cart.ts:124` |
| 16 | Medium | Orders store the **billing** address (`customer_details.address`) as the shipping address. With `shipping_address_collection`, Stripe puts the ship-to address on `collected_information.shipping_details`. The success page shows the same wrong field. | `route.ts:136`, `lib/actions/checkout.ts:247` |

Findings 15 and 16 were found while mapping the implementation plan, after the original review.

Finding 10 (admin pages gated by sign-in only, not role) is **not** fixed here: writes on those pages go through the Sanity App SDK and are enforced by Sanity's own auth. It is recorded as a known gap in ADR 0006.

## 3. Architecture

Three layers, each with one job:

```
app/api/**/route.ts, lib/actions/*.ts      ADAPTERS  — auth, parse/validate input, call a service, map result to HTTP / action result
            │
lib/services/*.ts                          SERVICES  — business rules; dependencies passed in; no Next.js imports
            │
lib/server/*.ts                            PLATFORM  — env, singleton clients, guards, HTTP helpers; `import "server-only"`
```

Rules:
- Services never import `next/*`, never read `process.env` directly, and receive their clients as arguments (a `deps` object). This makes them unit-testable with plain fakes.
- Adapters contain no business rules. A route handler should read top to bottom as: authenticate → parse → call service → respond.
- Only adapters are exported from `"use server"` files. Anything else moves out.

### 3.1 Platform (`lib/server/`)

- `env.ts` — `getStripeSecretKey()` and `getStripeWebhookSecret()` (each throws `"<NAME> is not defined"` when unset or empty; separate so checkout never depends on the webhook secret), and `getBaseUrl()` (existing precedence: `NEXT_PUBLIC_BASE_URL` → `https://${VERCEL_URL}` → `http://localhost:3000`). Lazy, so importing a module never throws at build time. Scope is limited to the commerce variables; other subsystems keep their existing env handling.
- `stripe.ts` — `getStripe()` lazy singleton with the pinned `apiVersion` (`2026-04-22.dahlia`).
- `guards.ts` — `requireUser()` returns `{ userId, user }` or `null`; `requireAdmin()` returns `{ userId }` or a typed `"unauthorized" | "forbidden"` failure. `/api/admin/insights` switches to `requireAdmin()`.
- `http.ts` — `readJsonWithLimit(request, maxBytes)` reads the body stream and aborts past `maxBytes` regardless of `Content-Length`; `clientIp(headers)` reads the first `x-forwarded-for` entry, falling back to `"unknown"`.

- `sanity/lib/client.ts` gains `freshClient = client.withConfig({ useCdn: false })`: read-only, published perspective, no CDN. Used where a read must see a write made seconds earlier (checkout stock check, reindex worker).
- `lib/pricing.ts` (client-safe) — `getEffectivePrice({ price, salePrice })`: the sale price when it is below the list price, else the list price. Mirrors the storefront's existing `isOnSale` rule. Used by checkout, the product page's add-to-cart, and the AI add-to-cart tool (fixes #15).

### 3.2 Services (`lib/services/`)

**`checkout.ts`**
- `validateCart(items, products)` — pure. Rejects empty carts and more than 100 lines (Stripe's line-item ceiling). Requires each quantity to be an integer ≥ 1. Merges duplicate `productId` lines by summing quantities **before** the stock check. Returns `{ ok: true, items: ValidatedItem[] } | { ok: false, error: string }` with the same user-facing messages as today.
- `buildLineItems(validated)` — pure. Same Stripe `price_data` shape as today, with `product_data.metadata.productId`.
- `createCheckoutSession(deps, { userId, email, name, items })` — fetches products, validates, gets or creates the customer, creates the Stripe session. Session metadata keeps only `clerkUserId`, `userEmail`, `sanityCustomerId`; the item list is no longer duplicated into metadata (fixes #4).

**`orders.ts`**
- `fulfillCheckoutSession(deps, session)`:
  1. If `session.payment_status !== "paid"`, return `{ status: "skipped-unpaid" }` (fixes #3).
  2. Legacy guard: look up an existing order by `stripePaymentId` using the **non-CDN** write client. Covers sessions paid before this change, whose orders have random ids. If found, return `{ status: "duplicate" }`.
  3. Derive items from `stripe.checkout.sessions.listLineItems(session.id, { expand: ["data.price.product"], limit: 100 })`: `productId` from product metadata, `quantity` from the line item, `priceAtPurchase = amount_total / 100 / quantity`. A line item without a `productId` throws (500 → Stripe retries; it is a data defect that must surface).
  4. One transaction: `create` the order with deterministic `_id = "order-" + session.id`, plus one `dec({ stock })` patch per item. Atomic: both happen or neither (fixes #1).
  5. If the commit throws, read `order-<session.id>` with the write client. If it exists, another delivery won the race → return `{ status: "duplicate" }`. Otherwise rethrow so Stripe retries (fixes #2).
  6. Return `{ status: "created", orderId, orderNumber }`.
- The order's `address` comes from `session.collected_information.shipping_details` (name + address), falling back to `customer_details` only when no shipping details exist (fixes #16). `getCheckoutSession` uses the same source for the success page.
- Order document shape is unchanged (same fields, same `status: "paid"`), so admin pages, `ORDERS_BY_USER_QUERY` and the chatbot tools need no changes.

**`customers.ts`**
- `getOrCreateStripeCustomer(deps, { email, name, clerkUserId })` — moved verbatim from `lib/actions/customer.ts` into a non-action module (fixes #5). `lib/actions/customer.ts` is deleted.

### 3.3 Adapters

- **Stripe webhook route** — verify signature (unchanged), on `checkout.session.completed` call `fulfillCheckoutSession`, return 200; on thrown error return 500 (Stripe retries). Logs the result status.
- **`lib/actions/checkout.ts`** — `createCheckoutSession(items)` becomes: `requireUser()` → primary email (`user.primaryEmailAddress?.emailAddress`, fixes #11) → service. `getCheckoutSession` keeps its ownership check and uses `getStripe()`.
- **`lib/actions/search.ts`** — `recordSearch`: trim, lowercase, cap to 100 characters, rate-limit by IP (30/min). Over the limit: return silently, as today's error path does.
- **`lib/actions/newsletter.ts`** — cap email at 254 characters, rate-limit by IP (5/min), unchanged messages, plus a "Too many attempts" message when limited.
- **Chat route** — replace the header-only check with `readJsonWithLimit(request, 256 KiB)` (fixes #9).
- **Reindex worker** — read the product with `useCdn: false`; on "not found", call the existing `deleteByProductId(productId)` from `lib/ai/rag/store.ts` and return 200 so QStash stops retrying (fixes #8).
- **`getMyOrders` tool** — drop the user id from logs and the raw error message from the tool result (fixes #12).

Rate limiting reuses `createRateLimiter` from `lib/ai/rate-limit.ts` (Upstash when configured, in-memory otherwise, per ADR 0004).

## 4. Error handling

- Services return discriminated results for expected outcomes (`skipped-unpaid`, `duplicate`, validation failures) and **throw** only for unexpected faults. Adapters map: expected → 2xx / user message; thrown → 500 / generic message, logged with `console.error` as today.
- The webhook never returns 4xx for a processing failure, because Stripe does not retry 4xx.

## 5. Testing

Test-first, Vitest, plain fakes for Stripe and Sanity (`deps` objects), no network.

- `tests/unit/services/orders.test.ts`
  - creates order and stock patches in **one** transaction with id `order-<session.id>`
  - unpaid session → `skipped-unpaid`, no writes
  - legacy order found by `stripePaymentId` → `duplicate`, no writes
  - commit throws and doc now exists → `duplicate`
  - commit throws and doc absent → rethrows
  - 14 line items with UUID product ids → all 14 in the order (regression for #4)
  - line item missing `productId` → throws
- `tests/unit/services/checkout.test.ts`
  - duplicate lines merged before the stock check (sum > stock → rejected)
  - quantity 0, negative, fractional → rejected
  - more than 100 lines → rejected
  - out of stock / missing product → today's messages
  - metadata no longer carries `productIds`/`quantities`
- `tests/unit/server/http.test.ts` — chunked body past the cap is rejected without `Content-Length`.
- Existing suites must stay green.

### 5.1 Verification ladder (owner requirement: nothing reaches production unverified)

Every update climbs the whole ladder before it is called done. A rung that cannot run is reported as **not verified**, never skipped silently.

1. **Red first.** Each new test is run and seen failing against the old code for the reason it names, then passing after the change.
2. **Static + unit gate** after every task: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` — each run as its own command and its exit code read directly (no pipes into `tail`/`head`, which mask failures).
3. **Browser e2e:** `pnpm test:e2e` (existing Playwright suites: homepage, static pages, cart UI) against a fresh production build, on a port not already in use, so a stale server is never re-tested.
4. **Local end-to-end payment run** (Stripe **test mode** only): `pnpm dev` + `stripe listen --forward-to localhost:3000/api/webhooks/stripe`, then one test-card checkout. Verify in Sanity: exactly one order with `_id = order-<session id>`, correct items and totals, stock decremented once. Then `stripe events resend <event id>` and verify no second order and no second decrement. **This writes to the Sanity dataset**, so it needs the owner's go-ahead at run time; the test order is deleted and stock restored afterwards, and both are re-read to confirm.
5. **Pull request CI** on GitHub must be green.
6. **Vercel preview deployment** of the PR: smoke-test the storefront, product page, cart, sign-in, chat, and `/admin` load without errors (console and network checked).
7. **Production** only after the owner approves the merge. Claude does not merge or deploy to production. Pre-merge tag `pre-commerce-service-layer` on `master` makes rollback one command.

## 6. Rollout and compatibility

- One commit per task so any single change can be reverted on its own.
- No schema change. No feature flag: the order document shape is unchanged, and the legacy `stripePaymentId` lookup keeps sessions paid before deploy idempotent.
- In-flight Stripe retries for pre-deploy sessions: the webhook now derives items from line items instead of metadata. Line items have carried `product_data.metadata.productId` since before this change, so old sessions are handled.

## 7. Documentation

- New ADR `docs/adr/0006-commerce-service-layer.md` (layering rules, known gaps: admin page role gate, oversell window between session creation and payment).
- Amend ADR 0001: the atomicity and `payment_status` claims become true; record the deterministic order id.
- README and CHANGELOG updates happen in the final docs step, after `/simplify`.

## 8. Known residual risks (accepted)

- **Oversell window:** stock is checked when the session is created, and payment cannot be refused afterwards, so two buyers of the last unit can both pay. Stock may go negative; the admin low-stock view surfaces it. Recorded in ADR 0006.
- **Popular-search poisoning from many IPs:** rate limiting raises the cost but does not eliminate it. A moderation step is out of scope.

## 9. Follow-on sub-project: performance

The owner also asked for the site to be faster and more efficient. That is a separate sub-project with its own spec and approval, run after this one merges, because it touches different code (pages, images, bundles, caching) and must be driven by measurement, not guesses:

1. Baseline: production build, Lighthouse on the key pages (home, shop, product, cart), bundle analyzer (`pnpm build:analyze`), and route-level server timings.
2. Rank the opportunities by measured impact.
3. Each optimisation ships with a before/after number from the same instrument and climbs the same verification ladder (§5.1).
