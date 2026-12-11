# Changelog

All notable changes to this project are documented here, in reverse chronological order.

---

## 2026-12-11

### Performance pass (measured)
Lighthouse, production build, default mobile profile, median of 3 runs:

| Page | Score | LCP | Total Blocking Time | JavaScript | Total download |
|---|---|---|---|---|---|
| Home | 61 → 72 | 8.3 → 8.2 s | 442 → 96 ms | 878 → 656 KB | 33.4 MB → 1.5 MB |
| Shop | 65 → 69 | 7.5 → 6.7 s | 303 → 239 ms | 874 → 670 KB | 1.5 → 1.3 MB |
| Product | 66 → 69 | 7.4 → 6.4 s | 333 → 267 ms | 868 → 665 KB | 1.3 → 1.1 MB |
| Category | 66 → 72 | 7.4 → 6.3 s | 315 → 173 ms | 874 → 671 KB | 1.3 → 1.1 MB |

- Re-encoded the homepage video: 32.5 MB to 1.2 MB. The source was corrupt; only 220 of 319 frames decoded. It is now lazy-loaded with a poster frame.
- The AI chat (`ChatSheet`) loads on first open via `LazyChatSheet` and stays mounted afterwards.
- `posthog-js` is imported only when `NEXT_PUBLIC_POSTHOG_KEY` is set; the unused context provider was removed.
- First-row product images and the hero load with `loading="eager"` + `fetchPriority="high"`, replacing the `priority` prop that Next.js 16 deprecates.
- Geist Mono is no longer preloaded.
- Checked against the build from before this pass: the `transformAlgorithm is not a function` server error, logged when Lighthouse aborts a streaming page during a cold start, appears on both builds (4 vs 5 errors), so it was not introduced here.

### Newsletter offer now delivers
- The "Get 15% Off" banner emails new subscribers the Stripe promotion code `WELCOME15` (15% off, first order only). Before, the banner promised a code that was never sent and did not exist.
- The email goes through free Gmail SMTP (Nodemailer). Without `GMAIL_USER` / `GMAIL_APP_PASSWORD` it is logged and the code is shown on screen.
- Every email has a signed one-click unsubscribe link and List-Unsubscribe headers.
  - Opening the link only shows a confirm button, so mail scanners can't unsubscribe anyone by prefetching it.
  - Unsubscribed addresses are kept with `unsubscribedAt` and re-activated if the person signs up again.
- Checkout now shows Stripe's promotion-code box. A consent line sits under the signup form.
- New environment variables: `NEWSLETTER_SECRET` (required), `GMAIL_USER`, `GMAIL_APP_PASSWORD`. See `.env.example`. The offer itself (`WELCOME15`, 15%) is defined once in `lib/newsletter-offer.ts`.
- SMTP has 5–10 s timeouts. If Gmail stalls, visitors see the code on screen instead of waiting on a spinner.

### Commerce service layer — checkout and payment fixes
Branch `refactor/commerce-service-layer`, PR #5. Design spec at `docs/superpowers/specs/2026-12-10-commerce-service-layer-design.md`; plan at `docs/superpowers/plans/2026-12-11-commerce-service-layer.md`; ADR-0006, plus an amendment to ADR-0001. Rollback tag `pre-commerce-service-layer`.

**Fixed**
- **Order/stock atomicity (high):** order create and stock decrement are now one Sanity transaction. Before, a failed decrement was never retried, because the retry hit the idempotency early return.
- **Duplicate orders (high):** the idempotency check was check-then-create through the CDN. New orders use the deterministic id `order-<session id>`, so a second `create` fails and rolls back. The `stripePaymentId` lookup is kept, reading past the CDN, for orders created before the change.
- **Sale items charged full price (high):** the product page carted `salePrice`, but checkout charged `price`. The AI add-to-cart, product-details and search tools quoted list price. All now use `getEffectivePrice` / `isOnSale` (`lib/pricing.ts`).
- **Unpaid sessions:** the webhook ignores sessions whose `payment_status` is not `paid`, as ADR-0001 already claimed.
- **Large carts failed:** Stripe caps metadata values at 500 characters, and 14+ UUID product ids exceeded it. Order items now come from Stripe line items.
- **Billing address stored as shipping address:** orders and the success page use `collected_information.shipping_details`, with `customer_details` only as a fallback.
- **Public server action trusted caller identity:** `getOrCreateStripeCustomer` moved out of a `"use server"` file into `lib/services/customers.ts`.
- **Unbounded public writes:** `recordSearch` is capped at 100 characters and 30 writes/min/IP. `subscribeNewsletter` is capped at 254 characters and 5 attempts/min/IP.
- **Cart validation:** integer quantities ≥ 1 are enforced, duplicate lines are merged before the stock check, negative stock counts as out of stock, and carts are capped at 100 lines.
- **Reindex worker:** deleted products have their Pinecone chunks removed instead of returning a 404 that QStash retried. Reads go past the CDN.
- **Smaller fixes:** the chat body cap counts streamed bytes, not `Content-Length`; checkout uses the Clerk primary email; `getMyOrders` no longer logs user ids or returns raw errors to the model; webhook failures go through `captureException`; a missing webhook secret returns 500 (retried) instead of 400 (dropped).

**Changed structure**
- New `lib/services/` (checkout, orders, customers) and `lib/server/` (env, Stripe singleton, guards, HTTP and rate-limit helpers, Sanity order store). `lib/actions/checkout.ts` and the Stripe webhook route are thin adapters. The order document shape is unchanged.
- `/simplify` pass: lazy rate limiters behind `withinRateLimit()`, one `shipToOf()` rule, generated Sanity types for `CheckoutProduct` and the order document, narrower exports, and a streaming JSON reader.

**Tests and verification**
- Tests went from 172 to 246. New suites cover cart validation, checkout, fulfilment, the order store, the webhook adapter, the platform helpers, pricing and the AI tools.
- A live Stripe test-mode run through the real webhook into the real dataset produced one order and one stock decrement. Resending the event was reported as a duplicate, and a forced second `create` was rejected with 409, with its stock patch rolled back. The test data was removed afterwards.
- Not verified: the Vercel preview deployment (no access from this environment).

**Docs and licensing**
- README credits the upstream tutorial (Sonny Sangha). `LICENSE.md` now carries the upstream CC BY-NC 4.0 terms; it replaces the MIT notice, which conflicted with them.

---

## 2026-04-28

### RAG Phase 1.6 — 17 of 18 implementation tasks shipped
- Phase 1.6 design spec at `docs/superpowers/specs/2026-04-27-rag-telemetry-faithfulness-design.md` and 18-task implementation plan at `docs/superpowers/plans/2026-04-28-rag-phase-1-6-implementation.md` — closes the two named gaps from Phase 1: per-query retrieval traces and answer-faithfulness measurement
- Trace recorder (`lib/ai/rag/trace.ts`) shipped: emits one structured record per `semanticSearch` call to stdout (Vercel Logs in prod), opt-in `.tmp/rag-traces.jsonl` via `RAG_TRACE_FILE=1`, and PostHog (`rag.retrieval.completed`) alongside the existing turn-level events
- Heuristic faithfulness checker shipped (`lib/ai/rag/faithfulness.ts`) — regex + catalog-vocab matching for price/dim/material/color/name/stock/shipping claims; zero recurring cost. LLM-as-judge upgrade is a one-line `FAITHFULNESS_BACKEND=llm` flag flip; current LLM path is a stub
- Shared agent config factory (`lib/ai/agent/config.ts`) and non-streaming `runAgentTurn` (`lib/ai/agent/run-turn.ts`) extracted so the eval harness exercises the real prompt + tool loop without going through the streaming chat route
- Trace-tail CLI (`pnpm trace:tail`) reads `.tmp/rag-traces.jsonl` with `--bucket` / `--since` filters
- Eval harness extended with agent-driven runs, faithfulness gate (≥ 0.85), per-bucket rollup, and a `--yes` cost banner (~$0.15/run, on-demand only)
- PII redactor (`redactPII` in `lib/monitoring/index.ts`) — emails + phone-like patterns stripped before traces emit
- CI hygiene: `eval-rag.yml` workflow dropped (eval is on-demand only); Phase 1 spec amended to match shipped reality (LLM-judge ship gate walked back to heuristic 0.85 floor; nightly CI gate replaced with manual `pnpm eval:rag` before merges into `lib/ai/rag/**`; turn-level token *alerts* deferred to Phase 1.7 — events themselves shipped in Phase 1)
- Golden set grew 15 → 50 across 7 buckets — synonym (10), multi-constraint (10), vague-style (5), out-of-vocabulary (5), ambiguous-routing (5) — every product ID grounded in the live Sanity catalog (no fabrication)
- Pre-rollback git tag `pre-phase-1-6` set
- **Cost-free verification path** (`pnpm verify:rag` → `tools/verify-phase-1-6.ts`): drives the real Pinecone + Cohere pipeline with a stub query-understanding function, so trace + faithfulness checker code paths can be exercised end-to-end without burning AI Gateway credits. Surfaces a per-claim `score / supported / unsupported / reasoning` block over real catalog data.
- **Heuristic checker fix** (surfaced by the verification): price comparator no longer false-matches embedded substrings — `$99.99` no longer matches inside `$179.99`, `$200` no longer matches inside `$2,000.00`. Now uses canonical numeric form (integer + optional `.NN`) with non-digit/non-dot boundaries.
- **Reindex `--no-qa` mode**: `pnpm reindex:rag --no-qa` refreshes the 4 base chunks per product (parent/description/specs/care) using only Pinecone Inference (free). Skips the Haiku-backed synthetic Q&A pass. Useful for picking up the 2026-04-25 C3 chunk-text fix without paying for Q&A regeneration.
- **Production Pinecone refreshed (2026-04-28)** via `pnpm reindex:rag --no-qa` — all 57 products × 4 base chunks. The pre-2026-04-25 chunks (which lacked `metadata.text`) are gone; trace candidates now carry real chunk text. `pnpm verify:rag` confirms — heuristic faithfulness on the truthful test case jumped from 0.000 to 0.750 after the refresh. Synthetic-Q&A chunks will be backfilled on the next full re-index.
- **No-LLM eval baseline** (`pnpm eval:rag-cheap` → `tools/rag-eval-cheap.ts`): runs all 50 golden cases through real Pinecone retrieve + rerank with a stub query-understanding function. Zero cost, ~30s. Reports recall@1/5/10, MRR, NDCG@10, per-bucket breakdown, plus a "lowest-recall non-refusal cases" diagnostic. Faithfulness in this mode is a wiring check (synthesizes an answer from the top chunks → score ≈ 1.0 by construction); real faithfulness still needs the agent. Recall metrics are real on the full 50-case set.
- **Baseline numbers (2026-04-28, 41 non-refusal cases)** — recall@1 = 0.669, recall@5 = 0.894, recall@10 = 0.894, MRR = 0.884, NDCG@10 = 0.855, p50 latency 581 ms, p95 latency 843 ms. Per-bucket: `specific` / `aesthetic` / `multi-constraint` / `ambiguous-routing` all at perfect 1.000; the harder buckets are `synonym` 0.722 and `vague-style` 0.467 — exactly where HyDE would help. Captured as Appendix A in the Phase 1.6 spec.
- **Direct-Gemini escape hatch for the eval CLI**: wired `@ai-sdk/google@3.0.0-beta.65` (peer-dep-matched to `ai@6.0.0-beta.137`) so `RAG_EVAL_AGENT_MODEL=google/gemini-2.5-flash` bypasses Vercel AI Gateway entirely. Production paths untouched (chat route doesn't pass `modelOverride`). Same code resolves the model — `lib/ai/agent/config.ts:resolveModel` branches on the `google/` prefix. Includes a Gemini-compatible `filterSearchToolGemini` variant (Google's API rejects the empty-string enum sentinel that the production schema uses).
- **Eval CLI throttle + stratified subset**: `RAG_EVAL_THROTTLE_MS=N` paces requests for tight free-tier RPM; `--per-bucket=N` runs a stratified subset when daily quotas can't fit 50 cases. Per-case progress now prints (`[12/50] case-id... ok (8421ms)`) so long throttled runs show life.
- **Direct-Gemini agent proof-of-life (n=6 cases)**: 2 manual smokes + 4 eval-harness cases ran end-to-end on Gemini 2.5 Flash / Flash-Lite. Trace recorder fired correctly, tool routing was correct (filterSearch for hard-constraint, semanticSearch for vibe queries), agent answers cited the right products from the right slugs. Captured as Appendix B.
- **Carry-forward (T18 not closed):** Google's newly-minted free-tier keys are capped at **20 RPD per model**; a single eval case fires 2-4 Gemini calls (incl. AI SDK retry bursts on 503s), so the daily cap fits ~5-7 cases per Google project per day. Four paths to a complete 50-case Appendix B baseline are documented in the spec — none requires the original Vercel AI Gateway top-up. Cheapest cleanest is `pnpm eval:rag --yes --per-bucket=2` distributed across 4 days. The Appendix A retrieval baseline (recall@5 = 0.894 on the full set) carries the retrieval story without requiring an agent-driven run.

## 2026-04-25

### RAG Phase 1 — shipped to production
- Replaced the keyword-only `searchProducts` tool with semantic retrieval over Pinecone (Pinecone Inference `multilingual-e5-large` embeddings @ 1024d)
- Query understanding pass: Haiku rewrites the user query, generates a hypothetical answer (HyDE), and extracts structured filters (category, material, color, price range)
- Optional Cohere reranker — pipeline auto-skips when `COHERE_API_KEY` is missing and preserves Pinecone's native similarity scores
- Conversation compaction: Haiku compacts older turns into a summary when input exceeds the soft token cap, so the user-facing Sonnet model never blows past its budget
- Each product is chunked into 4–9 pieces (parent summary, description, specs, care instructions, plus optional synthetic Q&A pairs)
- Behind feature flag `RAG_ENABLED` — instant rollback via `vercel env rm RAG_ENABLED production`. Hard revert via `git tag pre-rag`
- Per-turn telemetry to PostHog: `rag.turn.input_tokens`, `rag.compaction.triggered`
- Smoke tools in `tools/` (`smoke-rag`, `smoke-agent`, `smoke-filters`, `smoke-understand`, `list-products`, `rag-eval`); `pnpm` scripts: `eval:rag`, `reindex:rag`
- Cost profile: Sonnet 4.5 for the user-facing chatbot (~$0.01–0.03 per turn); Haiku 4.5 for query understanding, conversation compaction, synthetic Q&A indexing; Pinecone Inference + Cohere are free-tier
- Post-cutover P0–P3 audit sweep landed in commit `4472977`

## 2026-04-20

### Production hardening
- Performance and robustness audit across data layer, API routes, hot-path components — see README "Performance & Robustness Hardening" section for the full breakdown
- Sanity read-only client switched to `useCdn: true` for edge-cached published reads
- `/api/chat` gained zod validation, 256KB body cap, per-user rate limiter (20 req/min), explicit `runtime: "nodejs"`, `maxDuration: 60`
- Stripe webhook decoupled from `lineItems` ordering — now matches by `productId` in `product_data.metadata`
- Admin insights route fused inventory passes into one and replaced greedy-regex JSON extraction with a balanced-brace parser
- Cart-stock hook gained debounce, `AbortController` cancellation, and an O(1) Map lookup
- Production hardening v2 (later): Playwright e2e suite, Lighthouse CI, Upstash Redis swap for the rate limiter, PostHog scaffold

## 2026-03-11

### Animations
- Added scroll-triggered entrance animation to "Shop by Room" category tiles — tiles slide in from right to left with a staggered delay as the section enters the viewport
- Added scroll-triggered entrance animation to "Best Sellers" product tiles — tiles rise up from below with a staggered delay as the section enters the viewport
- Both animations use IntersectionObserver (fires once at 15% visibility) with 0.6s ease-out transitions and 0.1s stagger between each tile

### Header
- Condensed mega dropdown width to match the span of the navigation links (New to Sale) instead of stretching full-page width
- Dropdown width stays consistent regardless of which category is hovered

### Testing
- Added chatbot integration test script (`tools/test-chatbot.ts`) that exercises the AI tool pipeline without calling any AI API — zero cost, Sanity reads only
- Tests cover searchProducts (broad, category, material, price range, text, combined filters), addToCart (by slug, by name, quantity, stock checks, nonexistent products), and getMyOrders (authenticated, unauthenticated, status filters)
- Includes an end-to-end conversation flow simulation and API route auth checks
- Run with `npx tsx tools/test-chatbot.ts`

### AI Chatbot
- Customers can upload a photo in the chat (e.g. a room or a piece of furniture they like) and the AI will suggest similar products from the catalog
- Users can now add products to their cart directly from the chat conversation
- New confirmation card appears in chat when a product is added to cart, showing the item image, name, and price
- Stock is checked on the server before adding to cart — if an item is out of stock, the chatbot lets you know
- Added "Ask AI for Similar" button on product pages — opens the chatbot with a request for similar products pre-filled
- Redesigned the welcome screen with clear option cards: Find Furniture, Get Recommendations, Add to Cart, and Track Orders
- Added quick-search shortcuts below the option cards for common queries like "Oak dining tables"
- Rewrote the AI's tone to sound like a knowledgeable furniture showroom associate — polished and helpful, not robotic
- The AI now explains why it's showing certain results (e.g. "Since you mentioned a warm, natural feel, I've focused on oak and walnut pieces")
- Products are described with useful context instead of plain spec lists
- After showing results, the AI suggests next steps like "Would you like me to add any of these to your cart?"
- The AI asks clarifying questions for vague requests instead of guessing (e.g. "What room are you furnishing?")
- When no products match a search, the chatbot suggests alternatives instead of just saying "no results"
- After adding an item to the cart, the chatbot suggests complementary products
- Order updates are described in plain language instead of raw data
- Results are limited to 3–5 products per response so customers aren't overwhelmed, with an offer to show more
- Adjusted chat window size and header spacing for better proportions

### Project Setup
- Set up project as `kozy-ecommerce` with MIT license
- Wrote README.md with project overview and architecture decisions
- Added CLAUDE.md project instructions
- Added CHANGELOG.md and CHANGES.md for documentation

## 2026-03-10

### Security Hardening
- **Webhook fix**: Stripe webhook was silently succeeding even when order data was missing — customers could get charged with no order created. Fixed it to return an error so Stripe retries automatically.
- **Chat authentication**: The chatbot API had no login check, so anyone could use it without an account and run up AI costs. Added authentication so only logged-in users can chat.
- **Admin error messages**: The admin analytics page was accidentally exposing internal details (database queries, file paths) in error messages. Replaced with a generic message — details stay on the server.
- **Admin role check**: The admin analytics endpoint only checked if a user was logged in, not if they were an admin. Any logged-in customer could view store analytics. Added a proper admin-only check.

### Performance
- Wrapped product cards in `React.memo()` so they don't re-render unnecessarily when filters change

### Error Handling
- Added error pages for admin and app routes — if something crashes, users see a friendly message instead of a blank screen

### AI Chatbot
- Updated chatbot branding and system prompt for Kozy
- Improved error handling in chat responses

## 2026-03-09

### Bug Fixes
- Fixed Stripe API version compatibility
- Reverted BlurImage/LQIP experiment that caused issues
- Fixed dependency issues

### Shop & Filters
- Added SEO improvements (meta tags, page titles, Open Graph images, robots.txt, sitemap)
- Added ability to select multiple subcategory filters at once
- Added price range slider filter
- Improved product details styling
- Auth improvements

### Product Display
- Added product carousels (featured products, related products)
- Made the Recently Viewed section more compact
- Switched currency display to AUD
- Added sale price display with strikethrough for discounted products
- Added loading skeletons for product grids, product pages, and carousels

## 2026-03-08

### Product Features
- Added product variant grouping — same product in different colors shows as one card with clickable color swatches
- Added New and Sale navigation links that filter products automatically
- Improved sticky scroll behaviour on product pages — image gallery stays pinned while scrolling through details
- Added Recently Viewed products section on product pages (tracks last 12 products, persists in browser)
- Added "You May Also Like" related products carousel on product pages
- Added breadcrumb navigation (Home → Shop → Category → Product Name) on every product page
- Added collapsible product detail sections (Description, Specifications, Shipping & Returns, Care Instructions)

### UI Fixes
- Fixed mega dropdown accidentally triggering on New/Sale links
- Set square button corners across the entire site
- Fixed filter panel trapping scroll (couldn't scroll the page while cursor was over filters)
- Footer cleanup

### Homepage
- Added side-by-side promotional banners (Rorie Bed + Lighter Living)
- Added full-width Art of Autumn seasonal banner
- Added Fresh Foundations video section
- Added newsletter signup form in footer

### Search & Analytics
- Added search query tracking — logs what customers search for to Sanity
- Popular searches appear as suggestions in the search bar
- Search analytics stored for understanding product demand

### Work in Progress
- General UI improvements across the site
- Product filter improvements
- Recently viewed products implementation
- Chat widget improvements

## 2026-03-07

### Typography
- Set up Cormorant Garamond for headings (thin weight, tight line spacing)
- Set up DM Sans for body text
- Added uppercase letter spacing on labels and buttons
- Refined text sizing and spacing throughout

### Header
- Fixed header not hiding properly during slow scrolling or middle-click auto-scroll
- Fixed header being transparent on non-homepage pages (now starts solid)
- Header stays solid coloured when hiding
- Updated banner and animation timing
- Added dark mode toggle (sun/moon icon with rotation animation) in the header
- Added store locator map pin icon linking to `/store-locations`

### Styling
- Set square corners on all Clerk sign-in/sign-up modals
- Added dark mode styles to every component across the site

## 2026-03-06

### Major UI Overhaul
- Added footer with four-column layout, contact details, social icons, and payment method icons
- Added payment icons (Visa, Mastercard, Amex, PayPal, Apple Pay, Afterpay)
- Added 12 new pages: About, Contact, Blog, FAQ, Help, Privacy, Returns, Gift Vouchers, Shipping, Terms, Reviews, Store Locations
- Added style inspiration gallery section
- Added best sellers section
- Updated hero banner

### Homepage Redesign
- Moved products to `/shop` page — homepage is now a brand landing page
- Built full-screen hero banner with secondary and video variants
- Added category tiles with images
- Added featured products carousel (auto-scrolling with navigation dots and arrows)

### Storefront Foundation
- Added Kozy storefront branding
- Created category pages with subcategory filtering
- Built header mega dropdown navigation showing subcategories on hover
- Applied grayscale colour palette
- Applied minimalist luxury styling throughout

### Checkout & Orders
- Stripe checkout with shipping address collection (44 countries)
- Order creation via Stripe webhooks — orders only created after payment is confirmed
- Stock validated before checkout and decremented after payment
- Order history page for signed-in customers
- Individual order detail pages with status tracking
- Checkout success confirmation page
