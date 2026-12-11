# Commerce Service Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the 16 review findings in the commerce core (checkout, Stripe webhook, customer sync, public actions, chat/reindex hardening) by moving business logic into a tested service layer.

**Architecture:** Three layers. Adapters (`app/api/**/route.ts`, `lib/actions/*.ts`) do auth → parse → call service → respond. Services (`lib/services/*.ts`) hold business rules and receive their clients as a `deps` argument, so they are unit-tested with plain fakes. Platform (`lib/server/*.ts`, `import "server-only"`) holds env access, singleton clients, guards and HTTP helpers.

**Tech Stack:** Next.js 16.0.7 (App Router, server actions), TypeScript, Stripe node 22.1.0 (API `2026-04-22.dahlia`), `@sanity/client` 7.16.0 via `next-sanity`, Clerk, Vitest 4 (happy-dom default; new server tests opt into `// @vitest-environment node`), Playwright, Biome, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-10-commerce-service-layer-design.md`

## Global Constraints

- Branch `refactor/commerce-service-layer`. One commit per task. Never stage `docs/PORTFOLIO.md` (owner's uncommitted edit).
- Gate after every task, each command run on its own and its exit code read directly — never piped into `tail`/`head`: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.
- Red first: every new test is run and seen failing for the reason it names before the implementation is written.
- Order document shape in Sanity is unchanged (fields `orderNumber, customer, clerkUserId, email, items[{_key, product, quantity, priceAtPurchase}], total, status: "paid", stripePaymentId, address{name,line1,line2,city,postcode,country}, createdAt`).
- Stripe `apiVersion` stays `"2026-04-22.dahlia"`. Currency stays `"aud"`. The 51 allowed shipping countries stay exactly as today.
- User-facing messages kept verbatim: `"Please sign in to checkout"`, `"Your cart is empty"`, `Product "<name>" is no longer available`, `"<name>" is out of stock`, `Only <n> of "<name>" available`, `"Something went wrong. Please try again."`, `"Request body too large"`, `"Invalid JSON body"`.
- `"use server"` files export only async functions (Next.js rule) — no exported constants or helpers.
- Services never import `next/*` and never read `process.env`.
- No merge to `master`, no production deploy, no Sanity writes from verification without the owner's explicit go-ahead.

## File Structure

| File | Status | Responsibility |
|------|--------|----------------|
| `lib/server/env.ts` | create | `getStripeSecretKey`, `getStripeWebhookSecret`, `getBaseUrl` |
| `lib/server/stripe.ts` | create | `getStripe()` lazy singleton |
| `lib/server/guards.ts` | create | `requireUser`, `requireAdmin` |
| `lib/server/http.ts` | create | `readJsonWithLimit`, `clientIp` |
| `lib/server/rate-limits.ts` | create | `searchRateLimiter`, `newsletterRateLimiter` |
| `lib/server/sanity-order-store.ts` | create | `createSanityOrderStore`, `toOrderDocument` |
| `lib/pricing.ts` | create | `getEffectivePrice` (client-safe) |
| `lib/services/checkout.ts` | create | `validateCart`, `cartShapeError`, `buildLineItems`, `createCheckoutSession` |
| `lib/services/customers.ts` | create (moved) | `getOrCreateStripeCustomer(deps, input)` |
| `lib/services/orders.ts` | create | `fulfillCheckoutSession`, `toFulfilmentItems`, `shippingAddressOf`, `orderIdForSession`, `makeOrderNumber` |
| `sanity/lib/client.ts` | modify | add `freshClient` |
| `lib/actions/checkout.ts` | rewrite | thin adapter |
| `lib/actions/customer.ts` | delete | moved to services |
| `lib/actions/search.ts`, `lib/actions/newsletter.ts` | modify | caps + rate limits |
| `app/api/webhooks/stripe/route.ts` | rewrite | thin adapter |
| `app/api/chat/route.ts` | modify | streaming body cap |
| `app/api/admin/insights/route.ts` | modify | `requireAdmin` |
| `app/api/jobs/reindex-product/route.ts` | modify | fresh read, delete on not-found |
| `lib/ai/tools/get-my-orders.ts` | modify | no user id in logs, no raw error to model |
| `lib/ai/tools/add-to-cart.ts`, `components/app/ProductInfo.tsx` | modify | use `getEffectivePrice` |
| `docs/adr/0006-commerce-service-layer.md` | create | layering ADR |
| `docs/adr/0001-webhook-driven-order-creation.md`, `docs/adr/README.md` | modify | amendment + index row |

---

### Task 0: Rollback point

- [ ] **Step 1: Tag master before any code change**

```bash
git tag pre-commerce-service-layer master
git tag --list pre-commerce-service-layer
```
Expected: prints `pre-commerce-service-layer`. (Local tag only; it is pushed with the branch in Task 13.)

- [ ] **Step 2: Baseline gate on the untouched branch**

Run each separately: `pnpm typegen`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.
Expected: all exit 0. Record the test count printed by `pnpm test` — later tasks compare against it. If any fails here, stop and report: it is pre-existing and must not be attributed to this work.

---

### Task 1: Platform layer (env, Stripe client, guards, HTTP helpers)

**Files:**
- Create: `lib/server/env.ts`, `lib/server/stripe.ts`, `lib/server/guards.ts`, `lib/server/http.ts`
- Test: `tests/unit/server/env.test.ts`, `tests/unit/server/guards.test.ts`, `tests/unit/server/http.test.ts`

**Interfaces:**
- Produces:
  - `getStripeSecretKey(): string`, `getStripeWebhookSecret(): string`, `getBaseUrl(): string`
  - `getStripe(): Stripe`
  - `requireUser(): Promise<{ userId: string; user: ClerkUser } | null>` (`ClerkUser` = non-null `currentUser()` result)
  - `requireAdmin(): Promise<{ ok: true; userId: string } | { ok: false; status: 401 | 403 }>`
  - `readJsonWithLimit(request: Request, maxBytes: number): Promise<{ ok: true; value: unknown } | { ok: false; status: 400 | 413 }>`
  - `clientIp(headers: Headers): string`

- [ ] **Step 1: Write the failing tests**

`tests/unit/server/env.test.ts`:
```ts
// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getBaseUrl,
  getStripeSecretKey,
  getStripeWebhookSecret,
} from "@/lib/server/env";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("stripe env getters", () => {
  it("return the configured values", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_123");
    expect(getStripeSecretKey()).toBe("sk_test_123");
    expect(getStripeWebhookSecret()).toBe("whsec_123");
  });

  it("throw a named error when a value is empty", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect(() => getStripeSecretKey()).toThrow("STRIPE_SECRET_KEY is not defined");
    expect(() => getStripeWebhookSecret()).toThrow(
      "STRIPE_WEBHOOK_SECRET is not defined",
    );
  });
});

describe("getBaseUrl", () => {
  it("prefers NEXT_PUBLIC_BASE_URL", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://kozy.test");
    vi.stubEnv("VERCEL_URL", "preview.vercel.app");
    expect(getBaseUrl()).toBe("https://kozy.test");
  });

  it("falls back to the Vercel URL, then localhost", () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");
    vi.stubEnv("VERCEL_URL", "preview.vercel.app");
    expect(getBaseUrl()).toBe("https://preview.vercel.app");
    vi.stubEnv("VERCEL_URL", "");
    expect(getBaseUrl()).toBe("http://localhost:3000");
  });
});
```

`tests/unit/server/guards.test.ts`:
```ts
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock, currentUserMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  currentUserMock: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: authMock,
  currentUser: currentUserMock,
}));

import { requireAdmin, requireUser } from "@/lib/server/guards";

beforeEach(() => {
  authMock.mockReset();
  currentUserMock.mockReset();
});

describe("requireUser", () => {
  it("returns null when signed out", async () => {
    authMock.mockResolvedValue({ userId: null });
    expect(await requireUser()).toBeNull();
    expect(currentUserMock).not.toHaveBeenCalled();
  });

  it("returns the user id and user when signed in", async () => {
    const user = { id: "user_1" };
    authMock.mockResolvedValue({ userId: "user_1" });
    currentUserMock.mockResolvedValue(user);
    expect(await requireUser()).toEqual({ userId: "user_1", user });
  });
});

describe("requireAdmin", () => {
  it("is 401 when signed out", async () => {
    authMock.mockResolvedValue({ userId: null });
    expect(await requireAdmin()).toEqual({ ok: false, status: 401 });
  });

  it("is 403 for a signed-in non-admin", async () => {
    authMock.mockResolvedValue({ userId: "user_1" });
    currentUserMock.mockResolvedValue({ publicMetadata: { role: "customer" } });
    expect(await requireAdmin()).toEqual({ ok: false, status: 403 });
  });

  it("passes an admin", async () => {
    authMock.mockResolvedValue({ userId: "user_1" });
    currentUserMock.mockResolvedValue({ publicMetadata: { role: "admin" } });
    expect(await requireAdmin()).toEqual({ ok: true, userId: "user_1" });
  });
});
```

`tests/unit/server/http.test.ts`:
```ts
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { clientIp, readJsonWithLimit } from "@/lib/server/http";

function streamRequest(
  chunks: string[],
  headers: Record<string, string> = {},
): Request {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return { headers: new Headers(headers), body } as unknown as Request;
}

describe("readJsonWithLimit", () => {
  it("parses a body under the cap", async () => {
    const result = await readJsonWithLimit(streamRequest(['{"a":', "1}"]), 64);
    expect(result).toEqual({ ok: true, value: { a: 1 } });
  });

  it("rejects by declared Content-Length without reading", async () => {
    const result = await readJsonWithLimit(
      streamRequest(["{}"], { "content-length": "9999" }),
      64,
    );
    expect(result).toEqual({ ok: false, status: 413 });
  });

  it("rejects a chunked body past the cap when Content-Length is absent", async () => {
    const result = await readJsonWithLimit(
      streamRequest(['{"a":"', "x".repeat(600), '"}']),
      512,
    );
    expect(result).toEqual({ ok: false, status: 413 });
  });

  it("returns 400 for invalid JSON", async () => {
    expect(await readJsonWithLimit(streamRequest(["{nope"]), 64)).toEqual({
      ok: false,
      status: 400,
    });
  });

  it("returns 400 when there is no body", async () => {
    const request = { headers: new Headers(), body: null } as unknown as Request;
    expect(await readJsonWithLimit(request, 64)).toEqual({
      ok: false,
      status: 400,
    });
  });
});

describe("clientIp", () => {
  it("uses the first x-forwarded-for entry", () => {
    expect(
      clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" })),
    ).toBe("1.2.3.4");
  });

  it("falls back to x-real-ip, then unknown", () => {
    expect(clientIp(new Headers({ "x-real-ip": "5.6.7.8" }))).toBe("5.6.7.8");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest run tests/unit/server`
Expected: FAIL — `Failed to resolve import "@/lib/server/env"` (and `guards`, `http`).

- [ ] **Step 3: Implement**

`lib/server/env.ts`:
```ts
import "server-only";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not defined`);
  return value;
}

export function getStripeSecretKey(): string {
  return required("STRIPE_SECRET_KEY");
}

export function getStripeWebhookSecret(): string {
  return required("STRIPE_WEBHOOK_SECRET");
}

/** Public origin of the site: explicit config, then the Vercel deployment URL, then local dev. */
export function getBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_BASE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    "http://localhost:3000"
  );
}
```

`lib/server/stripe.ts`:
```ts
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
```

`lib/server/guards.ts`:
```ts
import "server-only";
import { auth, currentUser } from "@clerk/nextjs/server";

type ClerkUser = NonNullable<Awaited<ReturnType<typeof currentUser>>>;

export async function requireUser(): Promise<{ userId: string; user: ClerkUser } | null> {
  const { userId } = await auth();
  if (!userId) return null;
  const user = await currentUser();
  if (!user) return null;
  return { userId, user };
}

export type AdminCheck =
  | { ok: true; userId: string }
  | { ok: false; status: 401 | 403 };

export async function requireAdmin(): Promise<AdminCheck> {
  const { userId } = await auth();
  if (!userId) return { ok: false, status: 401 };
  const user = await currentUser();
  if (user?.publicMetadata?.role !== "admin") return { ok: false, status: 403 };
  return { ok: true, userId };
}
```

`lib/server/http.ts`:
```ts
import "server-only";

export type JsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413 };

/**
 * Reads and parses a JSON body, enforcing `maxBytes` on the bytes actually
 * received. `Content-Length` is only a fast-path rejection: a chunked body has
 * no such header, so the stream itself is counted.
 */
export async function readJsonWithLimit(
  request: Request,
  maxBytes: number,
): Promise<JsonBodyResult> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, status: 413 };
  }
  if (!request.body) return { ok: false, status: 400 };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let next = await reader.read();
  while (!next.done) {
    total += next.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return { ok: false, status: 413 };
    }
    chunks.push(next.value);
    next = await reader.read();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: false, status: 400 };
  }
}

/** Best-effort client IP for rate-limit keys. Vercel sets x-forwarded-for. */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip") || "unknown";
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm vitest run tests/unit/server`
Expected: PASS, 15 tests.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, each separately, each exit 0.

- [ ] **Step 6: Commit**

```bash
git add lib/server tests/unit/server
git commit -m "feat(server): platform layer — env getters, Stripe singleton, auth guards, bounded JSON reader"
```

---

### Task 2: Effective price (sale items charged full price — finding #15)

**Files:**
- Create: `lib/pricing.ts`
- Modify: `components/app/ProductInfo.tsx:273`, `lib/ai/tools/add-to-cart.ts` (both queries + cartItem price)
- Test: `tests/unit/pricing.test.ts`, `tests/unit/add-to-cart-tool.test.ts`

**Interfaces:**
- Produces: `getEffectivePrice(p: { price: number | null; salePrice?: number | null }): number`

- [ ] **Step 1: Write the failing tests**

`tests/unit/pricing.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { getEffectivePrice } from "@/lib/pricing";

describe("getEffectivePrice", () => {
  it("uses the sale price when it is below the list price", () => {
    expect(getEffectivePrice({ price: 200, salePrice: 149.99 })).toBe(149.99);
  });

  it("uses the list price when there is no sale price", () => {
    expect(getEffectivePrice({ price: 200, salePrice: null })).toBe(200);
    expect(getEffectivePrice({ price: 200 })).toBe(200);
  });

  it("ignores a sale price that is not a discount", () => {
    expect(getEffectivePrice({ price: 200, salePrice: 250 })).toBe(200);
  });

  it("treats a missing list price as 0", () => {
    expect(getEffectivePrice({ price: null, salePrice: null })).toBe(0);
  });
});
```

`tests/unit/add-to-cart-tool.test.ts`:
```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const { sanityFetchMock } = vi.hoisted(() => ({ sanityFetchMock: vi.fn() }));
vi.mock("@/sanity/lib/live", () => ({ sanityFetch: sanityFetchMock }));

import { addToCartTool } from "@/lib/ai/tools/add-to-cart";

type Execute = (input: {
  productSlug: string;
  productName: string;
  quantity: number;
}) => Promise<{ success: boolean; cartItem?: { price: number; priceFormatted: string } }>;

const execute = addToCartTool.execute as unknown as Execute;

beforeEach(() => {
  sanityFetchMock.mockReset();
});

describe("addToCartTool pricing", () => {
  it("carts the sale price for a product on sale", async () => {
    sanityFetchMock.mockResolvedValue({
      data: {
        _id: "p1",
        name: "Oak Chair",
        slug: "oak-chair",
        price: 200,
        salePrice: 149,
        stock: 4,
        imageUrl: null,
      },
    });
    const result = await execute({ productSlug: "oak-chair", productName: "", quantity: 1 });
    expect(result.success).toBe(true);
    expect(result.cartItem?.price).toBe(149);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest run tests/unit/pricing.test.ts tests/unit/add-to-cart-tool.test.ts`
Expected: `pricing` FAIL on unresolved import `@/lib/pricing`; `add-to-cart-tool` FAIL with `expected 200 to be 149` (the tool currently carts `price`). If the tool test fails for any other reason (e.g. the `execute` call shape), fix the test until the failure is that assertion — a red from an incidental error is not evidence.

- [ ] **Step 3: Implement**

`lib/pricing.ts`:
```ts
export interface Priced {
  price: number | null;
  salePrice?: number | null;
}

/**
 * The unit price a customer pays: the sale price when it is a real discount,
 * otherwise the list price. Same rule the storefront uses to show "on sale"
 * (ProductCard/ProductInfo `isOnSale`), so what is shown is what is charged.
 */
export function getEffectivePrice({ price, salePrice }: Priced): number {
  const list = price ?? 0;
  return salePrice != null && salePrice < list ? salePrice : list;
}
```

`components/app/ProductInfo.tsx`: add `import { getEffectivePrice } from "@/lib/pricing";` after the `@/lib/constants/filters` import, and change line 273:
```tsx
          price={getEffectivePrice(product)}
```

`lib/ai/tools/add-to-cart.ts`:
- In both `PRODUCT_BY_SLUG_QUERY` and `PRODUCT_BY_NAME_QUERY`, add `salePrice,` on the line after `price,`.
- Add `import { getEffectivePrice } from "@/lib/pricing";` after the `@/lib/constants/stock` import.
- Replace the `cartItem` price lines:
```ts
      const unitPrice = getEffectivePrice(product);
      return {
        success: true,
        message: `Added ${quantity}x ${product.name} to your cart.`,
        cartItem: {
          productId: product._id,
          name: product.name ?? "Unknown Product",
          price: unitPrice,
          priceFormatted: formatPrice(unitPrice),
          quantity,
          image: product.imageUrl ?? undefined,
          slug: product.slug ?? "",
        },
      } satisfies AddToCartResult;
```
(`formatPrice(0)` was previously special-cased to `"$0.00"`; check `formatPrice` in `lib/utils.ts` returns `$0.00` for 0 — if it does not, keep `unitPrice ? formatPrice(unitPrice) : "$0.00"`.)

Then regenerate query types: `pnpm typegen`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm vitest run tests/unit/pricing.test.ts tests/unit/add-to-cart-tool.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add lib/pricing.ts components/app/ProductInfo.tsx lib/ai/tools/add-to-cart.ts tests/unit/pricing.test.ts tests/unit/add-to-cart-tool.test.ts
git commit -m "fix(pricing): one effective-price rule for display, cart and checkout"
```

---

### Task 3: Checkout service (findings #4, #7, #15)

**Files:**
- Create: `lib/services/checkout.ts`
- Test: `tests/unit/services/checkout.test.ts`

**Interfaces:**
- Consumes: `getEffectivePrice` (Task 2)
- Produces:
  - `MAX_CART_LINES = 100`
  - `interface CartItemInput { productId: string; name: string; price: number; quantity: number; image?: string }`
  - `interface CheckoutProduct { _id: string; name: string | null; price: number | null; salePrice: number | null; stock: number | null; image: { asset: { url: string | null } | null } | null }`
  - `cartShapeError(items: unknown): string | null`
  - `validateCart(items: CartItemInput[], products: CheckoutProduct[]): { ok: true; items: ValidatedItem[] } | { ok: false; error: string }`
  - `buildLineItems(items: ValidatedItem[]): LineItem[]`
  - `interface CheckoutDeps { fetchProducts(ids: string[]): Promise<CheckoutProduct[]>; getOrCreateCustomer(input: { email: string; name: string; clerkUserId: string }): Promise<{ stripeCustomerId: string; sanityCustomerId: string }>; createSession(params: Stripe.Checkout.SessionCreateParams): Promise<{ url: string | null }>; baseUrl: string }`
  - `interface CheckoutResult { success: boolean; url?: string; error?: string }`
  - `createCheckoutSession(deps: CheckoutDeps, shopper: { userId: string; email: string; name: string }, items: CartItemInput[]): Promise<CheckoutResult>`

- [ ] **Step 1: Write the failing test**

`tests/unit/services/checkout.test.ts`:
```ts
// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  buildLineItems,
  type CheckoutDeps,
  type CheckoutProduct,
  createCheckoutSession,
  MAX_CART_LINES,
  validateCart,
} from "@/lib/services/checkout";

const product = (over: Partial<CheckoutProduct> = {}): CheckoutProduct => ({
  _id: "p1",
  name: "Oak Chair",
  price: 200,
  salePrice: null,
  stock: 5,
  image: null,
  ...over,
});
const line = (productId: string, quantity: number) => ({
  productId,
  name: `Item ${productId}`,
  price: 1,
  quantity,
});

describe("validateCart", () => {
  it("rejects an empty cart", () => {
    expect(validateCart([], [])).toEqual({ ok: false, error: "Your cart is empty" });
  });

  it("rejects more than MAX_CART_LINES lines", () => {
    const items = Array.from({ length: MAX_CART_LINES + 1 }, (_, i) => line(`p${i}`, 1));
    expect(validateCart(items, [])).toEqual({
      ok: false,
      error: `Your cart can hold at most ${MAX_CART_LINES} different products`,
    });
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects quantity %s", (quantity) => {
    expect(validateCart([line("p1", quantity)], [product()])).toEqual({
      ok: false,
      error: 'Invalid quantity for "Item p1"',
    });
  });

  it("merges duplicate lines before the stock check", () => {
    expect(validateCart([line("p1", 3), line("p1", 3)], [product()])).toEqual({
      ok: false,
      error: 'Only 5 of "Oak Chair" available',
    });
  });

  it("returns merged duplicates within stock as one item", () => {
    expect(validateCart([line("p1", 2), line("p1", 3)], [product()])).toEqual({
      ok: true,
      items: [{ product: product(), quantity: 5 }],
    });
  });

  it("reports a missing product by its cart name", () => {
    expect(validateCart([line("p9", 1)], [product()])).toEqual({
      ok: false,
      error: 'Product "Item p9" is no longer available',
    });
  });

  it("treats zero or negative stock as out of stock", () => {
    for (const stock of [0, -2]) {
      expect(validateCart([line("p1", 1)], [product({ stock })])).toEqual({
        ok: false,
        error: '"Oak Chair" is out of stock',
      });
    }
  });
});

describe("buildLineItems", () => {
  it("charges the sale price in cents when it is a real discount", () => {
    const [item] = buildLineItems([
      { product: product({ salePrice: 149.99 }), quantity: 2 },
    ]);
    expect(item.price_data?.unit_amount).toBe(14999);
    expect(item.price_data?.currency).toBe("aud");
    expect(item.price_data?.product_data?.metadata).toEqual({ productId: "p1" });
    expect(item.quantity).toBe(2);
  });

  it("charges the list price when not on sale", () => {
    const [item] = buildLineItems([{ product: product(), quantity: 1 }]);
    expect(item.price_data?.unit_amount).toBe(20000);
  });
});

describe("createCheckoutSession", () => {
  const shopper = { userId: "user_1", email: "a@b.test", name: "A B" };
  function deps(over: Partial<CheckoutDeps> = {}): CheckoutDeps {
    return {
      fetchProducts: vi.fn(async () => [product()]),
      getOrCreateCustomer: vi.fn(async () => ({
        stripeCustomerId: "cus_1",
        sanityCustomerId: "cust-1",
      })),
      createSession: vi.fn(async () => ({ url: "https://checkout.stripe.test/s" })),
      baseUrl: "https://shop.test",
      ...over,
    };
  }

  it("keeps the item list out of session metadata so 14+ products fit Stripe's 500-char limit", async () => {
    const ids = Array.from({ length: 14 }, () => crypto.randomUUID());
    const d = deps({ fetchProducts: vi.fn(async () => ids.map((_id) => product({ _id }))) });

    const result = await createCheckoutSession(d, shopper, ids.map((id) => line(id, 1)));

    expect(result).toEqual({ success: true, url: "https://checkout.stripe.test/s" });
    const params = vi.mocked(d.createSession).mock.calls[0][0];
    expect(params.metadata).toEqual({
      clerkUserId: "user_1",
      userEmail: "a@b.test",
      sanityCustomerId: "cust-1",
    });
    expect(params.line_items).toHaveLength(14);
    expect(params.customer).toBe("cus_1");
    expect(params.success_url).toBe(
      "https://shop.test/checkout/success?session_id={CHECKOUT_SESSION_ID}",
    );
    expect(params.cancel_url).toBe("https://shop.test/checkout");
    expect(params.shipping_address_collection?.allowed_countries).toHaveLength(51);
  });

  it("returns a validation error without creating a customer or session", async () => {
    const d = deps({ fetchProducts: vi.fn(async () => [product({ stock: 0 })]) });
    expect(await createCheckoutSession(d, shopper, [line("p1", 1)])).toEqual({
      success: false,
      error: '"Oak Chair" is out of stock',
    });
    expect(d.getOrCreateCustomer).not.toHaveBeenCalled();
    expect(d.createSession).not.toHaveBeenCalled();
  });

  it("rejects an oversized cart before fetching products", async () => {
    const d = deps();
    const items = Array.from({ length: MAX_CART_LINES + 1 }, (_, i) => line(`p${i}`, 1));
    const result = await createCheckoutSession(d, shopper, items);
    expect(result.success).toBe(false);
    expect(d.fetchProducts).not.toHaveBeenCalled();
  });

  it("fetches each product id once", async () => {
    const d = deps();
    await createCheckoutSession(d, shopper, [line("p1", 1), line("p1", 1)]);
    expect(d.fetchProducts).toHaveBeenCalledWith(["p1"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/services/checkout.test.ts`
Expected: FAIL — unresolved import `@/lib/services/checkout`.

- [ ] **Step 3: Implement** `lib/services/checkout.ts`:

```ts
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

type LineItem = NonNullable<Stripe.Checkout.SessionCreateParams["line_items"]>[number];
type AllowedCountries = NonNullable<
  Stripe.Checkout.SessionCreateParams["shipping_address_collection"]
>["allowed_countries"];

const SHIPPING_COUNTRIES: AllowedCountries = [
  "GB", "US", "CA", "AU", "NZ", "IE", "DE", "FR", "ES", "IT", "NL", "BE", "AT",
  "CH", "SE", "NO", "DK", "FI", "PT", "PL", "CZ", "GR", "HU", "RO", "BG", "HR",
  "SI", "SK", "LT", "LV", "EE", "LU", "MT", "CY", "JP", "SG", "HK", "KR", "TW",
  "MY", "TH", "IN", "AE", "SA", "IL", "ZA", "BR", "MX", "AR", "CL", "CO",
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
    else merged.set(item.productId, { name: item.name, quantity: item.quantity });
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

  const { stripeCustomerId, sanityCustomerId } = await deps.getOrCreateCustomer({
    email: shopper.email,
    name: shopper.name,
    clerkUserId: shopper.userId,
  });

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
```
Biome may reformat the country array to one entry per line — accept `pnpm format` output; do not hand-fight the formatter.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/unit/services/checkout.test.ts`
Expected: PASS, 15 tests.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add lib/services/checkout.ts tests/unit/services/checkout.test.ts
git commit -m "feat(checkout): checkout service with cart validation and metadata-free line items"
```

---

### Task 4: Customer service move + checkout adapter (findings #5, #11, #16 success page)

**Files:**
- Create: `lib/services/customers.ts`
- Delete: `lib/actions/customer.ts`
- Modify: `sanity/lib/client.ts` (add `freshClient`)
- Rewrite: `lib/actions/checkout.ts`
- Test: `tests/unit/actions/checkout-action.test.ts`

**Interfaces:**
- Consumes: Task 1 (`requireUser`, `getStripe`, `getBaseUrl`), Task 3 (`createCheckoutSession`, `CartItemInput`, `CheckoutResult`)
- Produces:
  - `getOrCreateStripeCustomer(deps: { stripe: Stripe; read: SanityClient; write: SanityClient }, input: { email: string; name: string; clerkUserId: string }): Promise<{ stripeCustomerId: string; sanityCustomerId: string }>`
  - `freshClient` export from `@/sanity/lib/client`
  - Server actions keep their names and signatures: `createCheckoutSession(items)`, `getCheckoutSession(sessionId)`

- [ ] **Step 1: Write the failing test**

`tests/unit/actions/checkout-action.test.ts`:
```ts
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireUserMock, retrieveMock, runCheckoutMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  retrieveMock: vi.fn(),
  runCheckoutMock: vi.fn(),
}));

vi.mock("@/lib/server/guards", () => ({ requireUser: requireUserMock }));
vi.mock("@/lib/server/env", () => ({ getBaseUrl: () => "https://shop.test" }));
vi.mock("@/lib/server/stripe", () => ({
  getStripe: () => ({
    checkout: { sessions: { retrieve: retrieveMock, create: vi.fn() } },
  }),
}));
vi.mock("@/lib/services/checkout", () => ({ createCheckoutSession: runCheckoutMock }));
vi.mock("@/lib/services/customers", () => ({ getOrCreateStripeCustomer: vi.fn() }));
vi.mock("@/sanity/lib/client", () => ({
  client: {},
  freshClient: { fetch: vi.fn() },
  writeClient: {},
}));

import { createCheckoutSession, getCheckoutSession } from "@/lib/actions/checkout";

const user = {
  firstName: "Ada",
  lastName: "Lovelace",
  primaryEmailAddress: { emailAddress: "primary@b.test" },
  emailAddresses: [{ emailAddress: "secondary@b.test" }, { emailAddress: "primary@b.test" }],
};

beforeEach(() => {
  requireUserMock.mockReset();
  retrieveMock.mockReset();
  runCheckoutMock.mockReset().mockResolvedValue({ success: true, url: "u" });
});

describe("createCheckoutSession action", () => {
  it("asks signed-out users to sign in", async () => {
    requireUserMock.mockResolvedValue(null);
    expect(await createCheckoutSession([])).toEqual({
      success: false,
      error: "Please sign in to checkout",
    });
    expect(runCheckoutMock).not.toHaveBeenCalled();
  });

  it("uses the primary email address, not the first one", async () => {
    requireUserMock.mockResolvedValue({ userId: "user_1", user });
    await createCheckoutSession([]);
    expect(runCheckoutMock.mock.calls[0][1]).toEqual({
      userId: "user_1",
      email: "primary@b.test",
      name: "Ada Lovelace",
    });
  });

  it("hides unexpected errors behind the generic message", async () => {
    requireUserMock.mockResolvedValue({ userId: "user_1", user });
    runCheckoutMock.mockRejectedValue(new Error("stripe down"));
    expect(await createCheckoutSession([])).toEqual({
      success: false,
      error: "Something went wrong. Please try again.",
    });
  });
});

describe("getCheckoutSession action", () => {
  it("returns the shipping address, not the billing address", async () => {
    requireUserMock.mockResolvedValue({ userId: "user_1", user });
    retrieveMock.mockResolvedValue({
      id: "cs_1",
      metadata: { clerkUserId: "user_1" },
      amount_total: 1000,
      payment_status: "paid",
      customer_details: {
        email: "a@b.test",
        name: "Billing Name",
        address: { line1: "billing", country: "AU" },
      },
      collected_information: {
        shipping_details: {
          name: "Ship Name",
          address: { line1: "1 Ship St", country: "AU" },
        },
      },
      line_items: { data: [] },
    });
    const result = await getCheckoutSession("cs_1");
    expect(result.success).toBe(true);
    expect(result.session?.shippingAddress).toEqual({ line1: "1 Ship St", country: "AU" });
    expect(result.session?.customerName).toBe("Ship Name");
  });

  it("hides sessions that belong to another user", async () => {
    requireUserMock.mockResolvedValue({ userId: "user_2", user });
    retrieveMock.mockResolvedValue({ id: "cs_1", metadata: { clerkUserId: "user_1" } });
    expect(await getCheckoutSession("cs_1")).toEqual({
      success: false,
      error: "Session not found",
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/actions/checkout-action.test.ts`
Expected: FAIL. The old action imports `@clerk/nextjs/server` directly (not the mocked guard) and throws `STRIPE_SECRET_KEY is not defined` at import. That is a wiring failure, which is what this task changes; confirm the message is one of those two before continuing.

- [ ] **Step 3: Implement**

`sanity/lib/client.ts` — append:
```ts
// Read-only, published, and NOT served from the CDN. Use where a read must
// see a write made seconds earlier: checkout stock checks, reindex jobs.
export const freshClient = client.withConfig({ useCdn: false });
```

`lib/services/customers.ts` — body moved verbatim from `lib/actions/customer.ts`, clients injected:
```ts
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
  { email, name, clerkUserId }: { email: string; name: string; clerkUserId: string },
): Promise<{ stripeCustomerId: string; sanityCustomerId: string }> {
  const existingCustomer = await read.fetch(CUSTOMER_BY_EMAIL_QUERY, { email });

  if (existingCustomer?.stripeCustomerId) {
    return {
      stripeCustomerId: existingCustomer.stripeCustomerId,
      sanityCustomerId: existingCustomer._id,
    };
  }

  const existingStripeCustomers = await stripe.customers.list({ email, limit: 1 });
  const stripeCustomerId =
    existingStripeCustomers.data[0]?.id ??
    (await stripe.customers.create({ email, name, metadata: { clerkUserId } })).id;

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
```
If `read.fetch(CUSTOMER_BY_EMAIL_QUERY, …)` loses its typegen result type through the `SanityClient` type, annotate: `read.fetch<CUSTOMER_BY_EMAIL_QUERYResult>(…)` with the type imported from `@/sanity.types`.

Delete the old module: `git rm lib/actions/customer.ts`. Confirm no remaining importers: `git grep -n "actions/customer"` → no output.

`lib/actions/checkout.ts` — full replacement:
```ts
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
    if (!current) return { success: false, error: "Please sign in to checkout" };
    const { userId, user } = current;

    const email =
      user.primaryEmailAddress?.emailAddress ??
      user.emailAddresses[0]?.emailAddress ??
      "";
    const name = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || email;
    const stripe = getStripe();

    return await runCheckout(
      {
        // Fresh read: stock must not come from a stale CDN cache.
        fetchProducts: (ids) => freshClient.fetch(PRODUCTS_BY_IDS_QUERY, { ids }),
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
    return { success: false, error: "Something went wrong. Please try again." };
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
```
Note: `getCheckoutSession` previously checked only `auth().userId`; `requireUser()` also loads `currentUser()`. That costs one extra Clerk call on the success page; acceptable for one consistent guard. `CheckoutButton.tsx` passes `CartItem[]` from the cart store — confirm its shape satisfies `CartItemInput` (`productId, name, price, quantity, image?`) during `pnpm typecheck`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/unit/actions/checkout-action.test.ts tests/unit/services/checkout.test.ts`
Expected: PASS.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add sanity/lib/client.ts lib/services/customers.ts lib/actions/checkout.ts tests/unit/actions/checkout-action.test.ts
git commit -m "refactor(checkout): thin server action over the checkout service; customer sync no longer a public action"
```
(`git rm` in Step 3 already staged the deletion.)

---

### Task 5: Order fulfilment service (findings #1, #2, #3, #4, #16)

**Files:**
- Create: `lib/services/orders.ts`
- Test: `tests/unit/services/orders.test.ts`

**Interfaces:**
- Produces:
  - `interface FulfilmentItem { productId: string; quantity: number; unitPrice: number }`
  - `interface OrderAddress { name: string; line1: string; line2: string; city: string; postcode: string; country: string }`
  - `interface NewOrder { _id: string; orderNumber: string; clerkUserId: string; email: string; sanityCustomerId?: string; items: FulfilmentItem[]; total: number; stripePaymentId: string; address?: OrderAddress; createdAt: string }`
  - `interface OrderStore { findOrderIdByPaymentId(stripePaymentId: string): Promise<string | null>; orderExists(orderId: string): Promise<boolean>; createOrderWithStockDecrement(order: NewOrder): Promise<void> }`
  - `interface FulfilmentDeps { listLineItems(sessionId: string): Promise<Stripe.LineItem[]>; store: OrderStore; now?: () => Date; makeOrderNumber?: (now: Date) => string }`
  - `type FulfilmentResult = { status: "created"; orderId: string; orderNumber: string } | { status: "duplicate"; orderId: string } | { status: "skipped-unpaid" }`
  - `orderIdForSession(sessionId: string): string`, `toFulfilmentItems(lineItems: Stripe.LineItem[]): FulfilmentItem[]`, `shippingAddressOf(session): OrderAddress | undefined`, `makeOrderNumber(now: Date): string`, `fulfillCheckoutSession(deps, session): Promise<FulfilmentResult>`

- [ ] **Step 1: Write the failing test**

`tests/unit/services/orders.test.ts`:
```ts
// @vitest-environment node
import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import {
  type FulfilmentDeps,
  fulfillCheckoutSession,
  type OrderStore,
} from "@/lib/services/orders";

function lineItem(productId: string | undefined, quantity: number, amountTotal: number) {
  return {
    id: `li_${productId}`,
    quantity,
    amount_total: amountTotal,
    price: { product: { id: "prod_x", metadata: productId ? { productId } : {} } },
  } as unknown as Stripe.LineItem;
}

function session(over: Record<string, unknown> = {}) {
  return {
    id: "cs_test_1",
    payment_status: "paid",
    payment_intent: "pi_1",
    amount_total: 45000,
    metadata: { clerkUserId: "user_1", userEmail: "a@b.test", sanityCustomerId: "cust-1" },
    customer_details: {
      email: "billing@b.test",
      name: "Billing Name",
      address: { line1: "9 Billing Rd", line2: null, city: "Melbourne", postal_code: "3000", country: "AU", state: "VIC" },
    },
    collected_information: {
      shipping_details: {
        name: "Ship Name",
        address: { line1: "1 Ship St", line2: "Unit 2", city: "Sydney", postal_code: "2000", country: "AU", state: "NSW" },
      },
    },
    ...over,
  } as unknown as Stripe.Checkout.Session;
}

function store(over: Partial<OrderStore> = {}): OrderStore {
  return {
    findOrderIdByPaymentId: vi.fn(async () => null),
    orderExists: vi.fn(async () => false),
    createOrderWithStockDecrement: vi.fn(async () => {}),
    ...over,
  };
}

function deps(s: OrderStore, items = [lineItem("p1", 2, 30000), lineItem("p2", 1, 15000)]): FulfilmentDeps {
  return {
    listLineItems: vi.fn(async () => items),
    store: s,
    now: () => new Date("2026-12-11T00:00:00.000Z"),
    makeOrderNumber: () => "ORD-TEST",
  };
}

describe("fulfillCheckoutSession", () => {
  it("writes the order and stock decrements in one store call under a deterministic id", async () => {
    const s = store();
    const result = await fulfillCheckoutSession(deps(s), session());

    expect(result).toEqual({ status: "created", orderId: "order-cs_test_1", orderNumber: "ORD-TEST" });
    expect(s.createOrderWithStockDecrement).toHaveBeenCalledTimes(1);
    expect(vi.mocked(s.createOrderWithStockDecrement).mock.calls[0][0]).toEqual({
      _id: "order-cs_test_1",
      orderNumber: "ORD-TEST",
      clerkUserId: "user_1",
      email: "a@b.test",
      sanityCustomerId: "cust-1",
      items: [
        { productId: "p1", quantity: 2, unitPrice: 150 },
        { productId: "p2", quantity: 1, unitPrice: 150 },
      ],
      total: 450,
      stripePaymentId: "pi_1",
      address: { name: "Ship Name", line1: "1 Ship St", line2: "Unit 2", city: "Sydney", postcode: "2000", country: "AU" },
      createdAt: "2026-12-11T00:00:00.000Z",
    });
  });

  it("falls back to the billing details only when there are no shipping details", async () => {
    const s = store();
    await fulfillCheckoutSession(deps(s), session({ collected_information: null }));
    expect(vi.mocked(s.createOrderWithStockDecrement).mock.calls[0][0].address).toEqual({
      name: "Billing Name", line1: "9 Billing Rd", line2: "", city: "Melbourne", postcode: "3000", country: "AU",
    });
  });

  it("skips an unpaid session without touching the store", async () => {
    const s = store();
    const d = deps(s);
    expect(await fulfillCheckoutSession(d, session({ payment_status: "unpaid" }))).toEqual({ status: "skipped-unpaid" });
    expect(s.findOrderIdByPaymentId).not.toHaveBeenCalled();
    expect(d.listLineItems).not.toHaveBeenCalled();
    expect(s.createOrderWithStockDecrement).not.toHaveBeenCalled();
  });

  it("treats an existing order found by payment id as a duplicate (orders made before this change)", async () => {
    const s = store({ findOrderIdByPaymentId: vi.fn(async () => "legacy-random-id") });
    expect(await fulfillCheckoutSession(deps(s), session())).toEqual({ status: "duplicate", orderId: "legacy-random-id" });
    expect(s.createOrderWithStockDecrement).not.toHaveBeenCalled();
  });

  it("treats a failed write as a duplicate when the order now exists (a concurrent delivery won)", async () => {
    const s = store({
      createOrderWithStockDecrement: vi.fn(async () => { throw new Error("Document by ID already exists"); }),
      orderExists: vi.fn(async () => true),
    });
    expect(await fulfillCheckoutSession(deps(s), session())).toEqual({ status: "duplicate", orderId: "order-cs_test_1" });
    expect(s.orderExists).toHaveBeenCalledWith("order-cs_test_1");
  });

  it("rethrows a failed write when no order exists, so Stripe retries", async () => {
    const s = store({
      createOrderWithStockDecrement: vi.fn(async () => { throw new Error("sanity unavailable"); }),
    });
    await expect(fulfillCheckoutSession(deps(s), session())).rejects.toThrow("sanity unavailable");
  });

  it("keeps every item of a 14-product order", async () => {
    const s = store();
    const items = Array.from({ length: 14 }, () => lineItem(crypto.randomUUID(), 1, 10000));
    await fulfillCheckoutSession(deps(s, items), session());
    expect(vi.mocked(s.createOrderWithStockDecrement).mock.calls[0][0].items).toHaveLength(14);
  });

  it("throws when a line item has no productId", async () => {
    await expect(fulfillCheckoutSession(deps(store(), [lineItem(undefined, 1, 100)]), session())).rejects.toThrow("has no productId");
  });

  it("throws when clerkUserId metadata is missing", async () => {
    await expect(fulfillCheckoutSession(deps(store()), session({ metadata: {} }))).rejects.toThrow("clerkUserId");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/services/orders.test.ts`
Expected: FAIL — unresolved import `@/lib/services/orders`.

- [ ] **Step 3: Implement** `lib/services/orders.ts`:

```ts
import type Stripe from "stripe";

export interface FulfilmentItem {
  productId: string;
  quantity: number;
  unitPrice: number;
}

export interface OrderAddress {
  name: string;
  line1: string;
  line2: string;
  city: string;
  postcode: string;
  country: string;
}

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

export type FulfilmentResult =
  | { status: "created"; orderId: string; orderNumber: string }
  | { status: "duplicate"; orderId: string }
  | { status: "skipped-unpaid" };

/** One checkout session → one order. A second create with this id fails. */
export function orderIdForSession(sessionId: string): string {
  return `order-${sessionId}`;
}

export function makeOrderNumber(now: Date): string {
  const time = now.getTime().toString(36).toUpperCase();
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `ORD-${time}-${random}`;
}

export function toFulfilmentItems(lineItems: Stripe.LineItem[]): FulfilmentItem[] {
  return lineItems.map((li) => {
    const product = li.price?.product;
    const productId =
      typeof product === "object" && product !== null && !("deleted" in product)
        ? product.metadata?.productId
        : undefined;
    if (!productId) throw new Error(`Line item ${li.id} has no productId metadata`);

    const quantity = li.quantity ?? 0;
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new Error(`Line item ${li.id} has invalid quantity ${quantity}`);
    }
    return { productId, quantity, unitPrice: li.amount_total / 100 / quantity };
  });
}

/** Ship-to address: Stripe stores it on collected_information when shipping is collected. */
export function shippingAddressOf(session: Stripe.Checkout.Session): OrderAddress | undefined {
  const shipping = session.collected_information?.shipping_details;
  const address = shipping?.address ?? session.customer_details?.address;
  if (!address) return undefined;
  return {
    name: shipping?.name ?? session.customer_details?.name ?? "",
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
    throw new Error(`Checkout session ${session.id} is missing clerkUserId metadata`);
  }
  const stripePaymentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent?.id ?? session.id);

  // Orders created before deterministic ids have random ids: find them by payment.
  const legacyOrderId = await deps.store.findOrderIdByPaymentId(stripePaymentId);
  if (legacyOrderId) return { status: "duplicate", orderId: legacyOrderId };

  const items = toFulfilmentItems(await deps.listLineItems(session.id));
  if (items.length === 0) throw new Error(`Checkout session ${session.id} has no line items`);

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
    if (await deps.store.orderExists(orderId)) return { status: "duplicate", orderId };
    throw error;
  }

  return { status: "created", orderId, orderNumber };
}
```
Note the `toEqual` in test 1 expects `sanityCustomerId: "cust-1"` and no `undefined` keys elsewhere; `toEqual` ignores `undefined`-valued properties, so the fallback test is unaffected.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/unit/services/orders.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add lib/services/orders.ts tests/unit/services/orders.test.ts
git commit -m "feat(orders): idempotent order fulfilment service with atomic store contract"
```

---

### Task 6: Sanity order store (atomic transaction)

**Files:**
- Create: `lib/server/sanity-order-store.ts`
- Test: `tests/unit/server/sanity-order-store.test.ts`

**Interfaces:**
- Consumes: `NewOrder`, `OrderStore` (Task 5); `ORDER_BY_STRIPE_PAYMENT_ID_QUERY` from `@/lib/sanity/queries/orders`
- Produces: `createSanityOrderStore(write: SanityClient): OrderStore`, `toOrderDocument(order: NewOrder)`

- [ ] **Step 1: Write the failing test**

`tests/unit/server/sanity-order-store.test.ts`:
```ts
// @vitest-environment node
import type { SanityClient } from "@sanity/client";
import { describe, expect, it, vi } from "vitest";
import { createSanityOrderStore } from "@/lib/server/sanity-order-store";
import type { NewOrder } from "@/lib/services/orders";

function fakeClient() {
  const ops: unknown[] = [];
  const tx = {
    create: vi.fn((doc: unknown) => {
      ops.push(["create", doc]);
      return tx;
    }),
    patch: vi.fn((id: string, build: (p: { dec: (a: unknown) => unknown }) => unknown) => {
      const patch = {
        dec: vi.fn((attrs: unknown) => {
          ops.push(["dec", id, attrs]);
          return patch;
        }),
      };
      build(patch);
      return tx;
    }),
    commit: vi.fn(async () => ({})),
  };
  const client = {
    transaction: vi.fn(() => tx),
    getDocument: vi.fn(),
    fetch: vi.fn(),
  };
  return { client, tx, ops, sanity: client as unknown as SanityClient };
}

const order: NewOrder = {
  _id: "order-cs_1",
  orderNumber: "ORD-1",
  clerkUserId: "user_1",
  email: "a@b.test",
  sanityCustomerId: "cust-1",
  items: [
    { productId: "p1", quantity: 2, unitPrice: 150 },
    { productId: "p2", quantity: 1, unitPrice: 99.5 },
  ],
  total: 399.5,
  stripePaymentId: "pi_1",
  address: { name: "N", line1: "L1", line2: "", city: "C", postcode: "2000", country: "AU" },
  createdAt: "2026-12-11T00:00:00.000Z",
};

describe("createSanityOrderStore", () => {
  it("creates the order and decrements every product's stock in ONE committed transaction", async () => {
    const f = fakeClient();
    await createSanityOrderStore(f.sanity).createOrderWithStockDecrement(order);

    expect(f.client.transaction).toHaveBeenCalledTimes(1);
    expect(f.tx.commit).toHaveBeenCalledTimes(1);
    expect(f.ops).toEqual([
      [
        "create",
        {
          _id: "order-cs_1",
          _type: "order",
          orderNumber: "ORD-1",
          customer: { _type: "reference", _ref: "cust-1" },
          clerkUserId: "user_1",
          email: "a@b.test",
          items: [
            { _key: "item-0", product: { _type: "reference", _ref: "p1" }, quantity: 2, priceAtPurchase: 150 },
            { _key: "item-1", product: { _type: "reference", _ref: "p2" }, quantity: 1, priceAtPurchase: 99.5 },
          ],
          total: 399.5,
          status: "paid",
          stripePaymentId: "pi_1",
          address: order.address,
          createdAt: "2026-12-11T00:00:00.000Z",
        },
      ],
      ["dec", "p1", { stock: 2 }],
      ["dec", "p2", { stock: 1 }],
    ]);
  });

  it("omits the customer reference when there is no Sanity customer", async () => {
    const f = fakeClient();
    await createSanityOrderStore(f.sanity).createOrderWithStockDecrement({ ...order, sanityCustomerId: undefined });
    expect((f.ops[0] as [string, Record<string, unknown>])[1]).not.toHaveProperty("customer");
  });

  it("reports existence via getDocument and legacy lookup via the payment-id query", async () => {
    const f = fakeClient();
    f.client.getDocument.mockResolvedValueOnce({ _id: "order-cs_1" }).mockResolvedValueOnce(undefined);
    f.client.fetch.mockResolvedValueOnce({ _id: "legacy" }).mockResolvedValueOnce(null);
    const store = createSanityOrderStore(f.sanity);

    expect(await store.orderExists("order-cs_1")).toBe(true);
    expect(await store.orderExists("order-cs_2")).toBe(false);
    expect(await store.findOrderIdByPaymentId("pi_1")).toBe("legacy");
    expect(await store.findOrderIdByPaymentId("pi_2")).toBeNull();
    expect(f.client.fetch.mock.calls[0][1]).toEqual({ stripePaymentId: "pi_1" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/server/sanity-order-store.test.ts`
Expected: FAIL — unresolved import `@/lib/server/sanity-order-store`.

- [ ] **Step 3: Implement** `lib/server/sanity-order-store.ts`:

```ts
import "server-only";
import type { SanityClient } from "@sanity/client";
import { ORDER_BY_STRIPE_PAYMENT_ID_QUERY } from "@/lib/sanity/queries/orders";
import type { NewOrder, OrderStore } from "@/lib/services/orders";

export function toOrderDocument(order: NewOrder) {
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
  };
}

/**
 * Sanity implementation of the order store. `write` must be the token client
 * (no CDN), so existence checks see writes made milliseconds earlier.
 */
export function createSanityOrderStore(write: SanityClient): OrderStore {
  return {
    async findOrderIdByPaymentId(stripePaymentId) {
      const existing = await write.fetch<{ _id: string } | null>(
        ORDER_BY_STRIPE_PAYMENT_ID_QUERY,
        { stripePaymentId },
      );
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/unit/server/sanity-order-store.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add lib/server/sanity-order-store.ts tests/unit/server/sanity-order-store.test.ts
git commit -m "feat(orders): Sanity order store — order create and stock decrement in one transaction"
```

---

### Task 7: Stripe webhook adapter

**Files:**
- Rewrite: `app/api/webhooks/stripe/route.ts`
- Test: `tests/unit/webhooks/stripe-route.test.ts`

**Interfaces:**
- Consumes: `getStripe`, `getStripeWebhookSecret` (Task 1); `fulfillCheckoutSession` (Task 5); `createSanityOrderStore` (Task 6)

- [ ] **Step 1: Write the failing test**

`tests/unit/webhooks/stripe-route.test.ts`:
```ts
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { constructEventMock, listLineItemsMock, fulfilMock } = vi.hoisted(() => ({
  constructEventMock: vi.fn(),
  listLineItemsMock: vi.fn(),
  fulfilMock: vi.fn(),
}));

vi.mock("@/lib/server/stripe", () => ({
  getStripe: () => ({
    webhooks: { constructEvent: constructEventMock },
    checkout: { sessions: { listLineItems: listLineItemsMock } },
  }),
}));
vi.mock("@/lib/server/env", () => ({ getStripeWebhookSecret: () => "whsec_test" }));
vi.mock("@/lib/server/sanity-order-store", () => ({ createSanityOrderStore: () => ({}) }));
vi.mock("@/lib/services/orders", () => ({ fulfillCheckoutSession: fulfilMock }));
vi.mock("@/sanity/lib/client", () => ({ writeClient: {} }));

import { POST } from "@/app/api/webhooks/stripe/route";

function webhook(headers: Record<string, string> = { "stripe-signature": "t=1,v1=sig" }) {
  return new Request("http://localhost/api/webhooks/stripe", {
    method: "POST",
    body: '{"id":"evt_1"}',
    headers,
  });
}

beforeEach(() => {
  constructEventMock.mockReset();
  listLineItemsMock.mockReset();
  fulfilMock.mockReset();
});

describe("POST /api/webhooks/stripe", () => {
  it("400s without a signature header", async () => {
    expect((await POST(webhook({}))).status).toBe(400);
    expect(constructEventMock).not.toHaveBeenCalled();
  });

  it("400s on a bad signature without echoing the error", async () => {
    constructEventMock.mockImplementation(() => {
      throw new Error("No signatures found matching the expected signature");
    });
    const res = await POST(webhook());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid signature" });
  });

  it("acknowledges unrelated events without fulfilling", async () => {
    constructEventMock.mockReturnValue({ type: "payment_intent.created", data: { object: {} } });
    expect((await POST(webhook())).status).toBe(200);
    expect(fulfilMock).not.toHaveBeenCalled();
  });

  it("fulfils checkout.session.completed and passes the session through", async () => {
    const session = { id: "cs_1" };
    constructEventMock.mockReturnValue({ type: "checkout.session.completed", data: { object: session } });
    fulfilMock.mockResolvedValue({ status: "created", orderId: "order-cs_1", orderNumber: "ORD-1" });

    const res = await POST(webhook());

    expect(res.status).toBe(200);
    expect(constructEventMock).toHaveBeenCalledWith('{"id":"evt_1"}', "t=1,v1=sig", "whsec_test");
    expect(fulfilMock.mock.calls[0][1]).toBe(session);

    listLineItemsMock.mockResolvedValue({ data: ["li"] });
    expect(await fulfilMock.mock.calls[0][0].listLineItems("cs_1")).toEqual(["li"]);
    expect(listLineItemsMock).toHaveBeenCalledWith("cs_1", { expand: ["data.price.product"], limit: 100 });
  });

  it("500s when fulfilment throws, so Stripe retries", async () => {
    constructEventMock.mockReturnValue({ type: "checkout.session.completed", data: { object: { id: "cs_1" } } });
    fulfilMock.mockRejectedValue(new Error("sanity down"));
    expect((await POST(webhook())).status).toBe(500);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/webhooks/stripe-route.test.ts`
Expected: FAIL — the old route throws `STRIPE_SECRET_KEY is not defined` at import (it does not use the mocked platform modules). Confirm that is the message.

- [ ] **Step 3: Implement** — full replacement of `app/api/webhooks/stripe/route.ts`:

```ts
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { createSanityOrderStore } from "@/lib/server/sanity-order-store";
import { getStripeWebhookSecret } from "@/lib/server/env";
import { getStripe } from "@/lib/server/stripe";
import { fulfillCheckoutSession } from "@/lib/services/orders";
import { writeClient } from "@/sanity/lib/client";

export async function POST(req: Request) {
  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing stripe-signature header" }, { status: 400 });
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
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }
}
```
Biome sorts imports — run `pnpm format` if lint reports import order.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/unit/webhooks/stripe-route.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add app/api/webhooks/stripe/route.ts tests/unit/webhooks/stripe-route.test.ts
git commit -m "fix(webhook): atomic, race-safe order fulfilment; respect payment_status"
```

---

### Task 8: Public server actions — length caps and rate limits (finding #6)

**Files:**
- Create: `lib/server/rate-limits.ts`
- Modify: `lib/actions/search.ts`, `lib/actions/newsletter.ts`
- Test: `tests/unit/actions/public-actions.test.ts`

**Interfaces:**
- Consumes: `clientIp` (Task 1); `createRateLimiter` from `@/lib/ai/rate-limit`
- Produces: `searchRateLimiter`, `newsletterRateLimiter` (`RateLimiterBackend`)

- [ ] **Step 1: Write the failing test**

`tests/unit/actions/public-actions.test.ts`:
```ts
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  create: vi.fn(),
  commit: vi.fn(),
  searchCheck: vi.fn(),
  newsletterCheck: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "1.2.3.4" }),
}));
vi.mock("@/sanity/lib/client", () => ({
  client: { fetch: mocks.fetch },
  writeClient: {
    create: mocks.create,
    patch: () => ({ inc: () => ({ commit: mocks.commit }) }),
  },
}));
vi.mock("@/lib/server/rate-limits", () => ({
  searchRateLimiter: { check: mocks.searchCheck, prune: vi.fn() },
  newsletterRateLimiter: { check: mocks.newsletterCheck, prune: vi.fn() },
}));

import { subscribeNewsletter } from "@/lib/actions/newsletter";
import { recordSearch } from "@/lib/actions/search";

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.searchCheck.mockResolvedValue({ ok: true, retryAfter: 0 });
  mocks.newsletterCheck.mockResolvedValue({ ok: true, retryAfter: 0 });
  mocks.fetch.mockResolvedValue(null);
  mocks.create.mockResolvedValue({});
});

describe("recordSearch", () => {
  it("caps stored queries at 100 characters", async () => {
    await recordSearch(`  ${"A".repeat(500)}  `);
    expect(mocks.create).toHaveBeenCalledWith({ _type: "searchQuery", query: "a".repeat(100), count: 1 });
  });

  it("keys the rate limit on the client IP and writes nothing when limited", async () => {
    mocks.searchCheck.mockResolvedValue({ ok: false, retryAfter: 30 });
    await recordSearch("oak table");
    expect(mocks.searchCheck).toHaveBeenCalledWith("1.2.3.4");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("ignores non-string input", async () => {
    await recordSearch(42 as unknown as string);
    expect(mocks.searchCheck).not.toHaveBeenCalled();
  });
});

describe("subscribeNewsletter", () => {
  it("rejects an over-long email without touching Sanity", async () => {
    const result = await subscribeNewsletter(`${"a".repeat(250)}@b.co`);
    expect(result).toEqual({ success: false, message: "Please enter a valid email address." });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("returns a friendly message when rate limited", async () => {
    mocks.newsletterCheck.mockResolvedValue({ ok: false, retryAfter: 40 });
    expect(await subscribeNewsletter("a@b.co")).toEqual({
      success: false,
      message: "Too many attempts. Please try again in a minute.",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("still signs up a valid new email", async () => {
    expect((await subscribeNewsletter("A@B.co ")).success).toBe(true);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ email: "a@b.co" }));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/actions/public-actions.test.ts`
Expected: FAIL — `caps stored queries` fails with the 500-char string in the create call; `rate limit` tests fail because `check` is never called. (If the import of `@/lib/server/rate-limits` fails first because the module does not exist yet, that is because `vi.mock` of a missing path still resolves — confirm the reported failures are the assertions above.)

- [ ] **Step 3: Implement**

`lib/server/rate-limits.ts`:
```ts
import "server-only";
import { createRateLimiter } from "@/lib/ai/rate-limit";

/** Unauthenticated write paths, keyed by client IP. */
export const searchRateLimiter = createRateLimiter("ratelimit:search", {
  windowMs: 60_000,
  max: 30,
});

export const newsletterRateLimiter = createRateLimiter("ratelimit:newsletter", {
  windowMs: 60_000,
  max: 5,
});
```

`lib/actions/search.ts` — replace `recordSearch` (keep `getPopularSearches` unchanged) and add imports:
```ts
import { headers } from "next/headers";
import { clientIp } from "@/lib/server/http";
import { searchRateLimiter } from "@/lib/server/rate-limits";

const MAX_QUERY_LENGTH = 100;

/** Record a search query — creates or increments count. Never throws. */
export async function recordSearch(rawQuery: string) {
  if (typeof rawQuery !== "string") return;
  const query = rawQuery.toLowerCase().trim().slice(0, MAX_QUERY_LENGTH);
  if (query.length < 2) return;

  try {
    const { ok } = await searchRateLimiter.check(clientIp(await headers()));
    searchRateLimiter.prune();
    if (!ok) return;

    const existing = await client.fetch(SEARCH_QUERY_BY_TEXT_QUERY, { searchText: query });
    if (existing) {
      await writeClient.patch(existing._id).inc({ count: 1 }).commit();
    } else {
      await writeClient.create({ _type: "searchQuery", query, count: 1 });
    }
  } catch (error) {
    // Search tracking must never block the user.
    console.error("Failed to record search:", error);
  }
}
```

`lib/actions/newsletter.ts` — full replacement:
```ts
"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/server/http";
import { newsletterRateLimiter } from "@/lib/server/rate-limits";
import { client, writeClient } from "@/sanity/lib/client";

const MAX_EMAIL_LENGTH = 254; // RFC 5321 path limit
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function subscribeNewsletter(email: string) {
  const trimmed = typeof email === "string" ? email.toLowerCase().trim() : "";
  if (!trimmed) return { success: false, message: "Email is required." };
  if (trimmed.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(trimmed)) {
    return { success: false, message: "Please enter a valid email address." };
  }

  try {
    const { ok } = await newsletterRateLimiter.check(clientIp(await headers()));
    newsletterRateLimiter.prune();
    if (!ok) {
      return { success: false, message: "Too many attempts. Please try again in a minute." };
    }

    const existing = await client.fetch(
      `*[_type == "newsletterSignup" && email == $email][0]`,
      { email: trimmed },
    );
    if (existing) return { success: false, message: "You're already signed up!" };

    await writeClient.create({
      _type: "newsletterSignup",
      email: trimmed,
      signedUpAt: new Date().toISOString(),
    });
    return { success: true, message: "Thanks! Check your inbox for your code." };
  } catch (error) {
    console.error("Newsletter signup failed:", error);
    return { success: false, message: "Something went wrong. Please try again." };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/unit/actions/public-actions.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add lib/server/rate-limits.ts lib/actions/search.ts lib/actions/newsletter.ts tests/unit/actions/public-actions.test.ts
git commit -m "fix(actions): cap and rate-limit unauthenticated search and newsletter writes"
```

---

### Task 9: Chat body cap and admin guard (findings #9, consistency for #10)

**Files:**
- Modify: `app/api/chat/route.ts:85-95`, `app/api/admin/insights/route.ts:69-84`
- Test: `tests/unit/rag/chat-route-context.test.ts` (add one case), `tests/unit/admin-insights-route.test.ts` (new)

**Interfaces:**
- Consumes: `readJsonWithLimit`, `requireAdmin` (Task 1)

- [ ] **Step 1: Write the failing tests**

Append to `tests/unit/rag/chat-route-context.test.ts`, inside its top-level `describe` (reuse the file's existing mocks; read the file first and match how it calls `POST` and sets the signed-in user):
```ts
  it("413s a chunked body over the cap even without Content-Length", async () => {
    const big = JSON.stringify({
      messages: [{ id: "1", role: "user", parts: [{ type: "text", text: "x".repeat(300 * 1024) }] }],
    });
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(big));
        controller.close();
      },
    });
    const res = await POST({ headers: new Headers(), body } as unknown as Request);
    expect(res.status).toBe(413);
  });
```

`tests/unit/admin-insights-route.test.ts`:
```ts
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, generateTextMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  generateTextMock: vi.fn(),
}));
vi.mock("@/lib/server/guards", () => ({ requireAdmin: requireAdminMock }));
vi.mock("ai", () => ({ gateway: vi.fn(), generateText: generateTextMock }));
vi.mock("@/sanity/lib/client", () => ({ client: { fetch: vi.fn() } }));

import { GET } from "@/app/api/admin/insights/route";

beforeEach(() => {
  requireAdminMock.mockReset();
  generateTextMock.mockReset();
});

describe("GET /api/admin/insights", () => {
  it.each([
    [401, "Unauthorized"],
    [403, "Forbidden"],
  ] as const)("maps guard status %s", async (status, error) => {
    requireAdminMock.mockResolvedValue({ ok: false, status });
    const res = await GET();
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ success: false, error });
    expect(generateTextMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest run tests/unit/rag/chat-route-context.test.ts tests/unit/admin-insights-route.test.ts`
Expected: chat test FAIL with `expected 200 to be 413` or `expected 400 to be 413` (today's code trusts the missing header) — any status other than 413 from the new case is the red. Insights test FAIL: the route still calls Clerk `auth()` directly, so the mocked guard is ignored and Clerk errors outside a request context — confirm the error mentions `auth()`/Clerk before continuing.

- [ ] **Step 3: Implement**

`app/api/chat/route.ts`: add `import { readJsonWithLimit } from "@/lib/server/http";` and replace lines 85-95 (the `contentLength` check through the `request.json()` try/catch) with:
```ts
  const body = await readJsonWithLimit(request, MAX_BODY_BYTES);
  if (!body.ok) {
    return body.status === 413
      ? errorResponse(413, "Request body too large")
      : errorResponse(400, "Invalid JSON body");
  }
  const raw = body.value;
```
(Remove the now-unused `let raw: unknown;`.)

`app/api/admin/insights/route.ts`: replace the import `import { auth, currentUser } from "@clerk/nextjs/server";` with `import { requireAdmin } from "@/lib/server/guards";`, and replace lines 70-84 with:
```ts
  const admin = await requireAdmin();
  if (!admin.ok) {
    return Response.json(
      { success: false, error: admin.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: admin.status },
    );
  }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm vitest run tests/unit/rag/chat-route-context.test.ts tests/unit/admin-insights-route.test.ts`
Expected: PASS (all pre-existing chat-route cases still pass).

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add app/api/chat/route.ts app/api/admin/insights/route.ts tests/unit/rag/chat-route-context.test.ts tests/unit/admin-insights-route.test.ts
git commit -m "fix(api): enforce chat body cap on streamed bytes; insights uses shared admin guard"
```

---

### Task 10: Reindex worker — delete chunks for removed products (finding #8)

**Files:**
- Modify: `app/api/jobs/reindex-product/route.ts`
- Test: `tests/unit/rag/job-reindex.test.ts`

**Interfaces:**
- Consumes: `freshClient` (Task 4), `deleteByProductId(productId: string): Promise<void>` from `@/lib/ai/rag/store`

- [ ] **Step 1: Update the tests (guard kept, accident replaced)**

In `tests/unit/rag/job-reindex.test.ts`:
- Add `mockDelete: vi.fn()` to the `vi.hoisted` object.
- Change the client mock to `vi.mock("@/sanity/lib/client", () => ({ freshClient: { fetch: mockFetch } }));`
- Add `vi.mock("@/lib/ai/rag/store", () => ({ deleteByProductId: mockDelete }));`
- In `beforeEach`, add `mockDelete.mockReset().mockResolvedValue(undefined);`
- Replace the `"returns 404 when the product no longer exists in Sanity"` test. Its guard (never index a missing product) is kept; its accident (404, which makes QStash retry and leaves stale chunks) is replaced:
```ts
  it("deletes the chunks of a product that no longer exists and acknowledges the job", async () => {
    mockFetch.mockResolvedValueOnce(null);
    const res = await POST(makeRequest({ productId: "missing" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, deleted: true, productId: "missing" });
    expect(mockDelete).toHaveBeenCalledWith("missing");
    expect(mockIndex).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm vitest run tests/unit/rag/job-reindex.test.ts`
Expected: FAIL — the route imports `client`, which the updated mock no longer provides (`client` is undefined → `Cannot read properties of undefined (reading 'fetch')`), so the happy-path test reports 500 instead of 200, and the new test reports 500/404. This red is the wiring change itself (fresh client) plus the missing delete.

- [ ] **Step 3: Implement** in `app/api/jobs/reindex-product/route.ts`:
- Replace `import { client as sanityClient } from "@/sanity/lib/client";` with `import { freshClient } from "@/sanity/lib/client";` and add `import { deleteByProductId } from "@/lib/ai/rag/store";`.
- Replace the fetch and not-found block inside `try`:
```ts
    // Fresh read: the webhook fires right after a mutation, before the CDN catches up.
    const product = await freshClient.fetch<SanityProduct | null>(PRODUCT_QUERY, {
      id: parsed.data.productId,
    });
    if (!product) {
      // Deleted or unpublished: remove its chunks so the assistant stops recommending it.
      await deleteByProductId(parsed.data.productId);
      return new Response(
        JSON.stringify({ ok: true, deleted: true, productId: parsed.data.productId }),
        { status: 200 },
      );
    }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm vitest run tests/unit/rag/job-reindex.test.ts`
Expected: PASS.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add app/api/jobs/reindex-product/route.ts tests/unit/rag/job-reindex.test.ts
git commit -m "fix(rag): reindex worker removes chunks of deleted products and reads past the CDN"
```

---

### Task 11: getMyOrders — no user id in logs, no raw errors to the model (finding #12)

**Files:**
- Modify: `lib/ai/tools/get-my-orders.ts:56-58,66,113-123`
- Test: `tests/unit/get-my-orders-tool.test.ts`

- [ ] **Step 1: Write the failing test**

`tests/unit/get-my-orders-tool.test.ts`:
```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const { sanityFetchMock } = vi.hoisted(() => ({ sanityFetchMock: vi.fn() }));
vi.mock("@/sanity/lib/live", () => ({ sanityFetch: sanityFetchMock }));

import { createGetMyOrdersTool } from "@/lib/ai/tools/get-my-orders";

type Execute = (input: { status: string }) => Promise<Record<string, unknown>>;

beforeEach(() => {
  sanityFetchMock.mockReset();
});

describe("getMyOrders tool", () => {
  it("never logs the user id", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    sanityFetchMock.mockResolvedValue({ data: [] });
    const tool = createGetMyOrdersTool("user_secret_123");
    await (tool?.execute as unknown as Execute)({ status: "" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("user_secret_123");
    log.mockRestore();
  });

  it("does not hand raw error text to the model", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    sanityFetchMock.mockRejectedValue(new Error("token sk_live_leak rejected"));
    const tool = createGetMyOrdersTool("user_1");
    const result = await (tool?.execute as unknown as Execute)({ status: "" });
    expect(JSON.stringify(result)).not.toContain("sk_live_leak");
    expect(result.found).toBe(false);
    err.mockRestore();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run tests/unit/get-my-orders-tool.test.ts`
Expected: FAIL — first test: log calls contain `user_secret_123`; second: result contains `sk_live_leak` in `error`.

- [ ] **Step 3: Implement** in `lib/ai/tools/get-my-orders.ts`:
- Replace the first `console.log` (lines 56-58) with `console.log("[GetMyOrders] Fetching orders", { status });`
- Delete the `error: error instanceof Error ? error.message : "Unknown error",` line from the catch-block return (line 121). The `console.error("[GetMyOrders] Error:", error)` server log stays.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run tests/unit/get-my-orders-tool.test.ts`
Expected: PASS, 2 tests.

- [ ] **Step 5: Gate** — `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.

- [ ] **Step 6: Commit**

```bash
git add lib/ai/tools/get-my-orders.ts tests/unit/get-my-orders-tool.test.ts
git commit -m "fix(ai): getMyOrders keeps user ids out of logs and error details out of model context"
```

---

### Task 12: ADRs

**Files:**
- Create: `docs/adr/0006-commerce-service-layer.md`
- Modify: `docs/adr/0001-webhook-driven-order-creation.md`, `docs/adr/README.md`

- [ ] **Step 1: Write ADR 0006**

`docs/adr/0006-commerce-service-layer.md`:
```markdown
# 0006 — Service layer for the commerce core

**Date:** 2026-12-11
**Status:** Accepted

## Context

Checkout, order fulfilment and customer sync lived inside route handlers and `"use server"` modules. A review found that this hid real defects: a non-atomic order write that could lose stock decrements, a racy idempotency check read through the CDN, sale items charged at full price, billing addresses stored as shipping addresses, and an internal helper exported as a callable server action. None of it could be unit-tested without a running Next.js server.

## Decision

The commerce core is split into three layers:

- **Adapters** (`app/api/**/route.ts`, `lib/actions/*.ts`): authenticate, parse input, call one service, map the result. No business rules.
- **Services** (`lib/services/*.ts`): business rules. Clients are passed in as a `deps` object; services never import `next/*` or read `process.env`.
- **Platform** (`lib/server/*.ts`, `server-only`): env getters, singleton clients, auth guards, HTTP helpers, the Sanity order store.

Order fulfilment writes the order (deterministic id `order-<checkout session id>`) and every stock decrement in one Sanity transaction. A duplicate delivery fails the `create`, the whole transaction rolls back, and the handler reports "duplicate".

## Consequences

- Positive: the money path has unit tests; duplicate and concurrent webhook deliveries cannot double-create or double-decrement; adding an entry point means writing a thin adapter, not copying logic.
- Negative: one more indirection when reading the code.
- Known gaps, accepted:
  - Oversell window: stock is checked when the checkout session is created; two buyers of the last unit can both pay, and stock can go negative. Surfaced by the admin low-stock view.
  - `/admin` pages require sign-in, not the admin role. Their writes go through the Sanity App SDK and are enforced by Sanity permissions; `/api/admin/insights` checks the role.
  - Popular-search poisoning from many IPs is rate-limited, not moderated.
```

- [ ] **Step 2: Amend ADR 0001**

Append to `docs/adr/0001-webhook-driven-order-creation.md`:
```markdown

## Amendment — 2026-12-11

Before this date the implementation did not match two claims above: the order create and the stock decrement were separate writes, and `payment_status` was not checked. Both are now true (see ADR 0006). Idempotency no longer relies only on a check-then-create query: new orders use the deterministic id `order-<checkout session id>` inside the same transaction as the stock decrements, and the `stripePaymentId` lookup is kept for orders created before the change. Order items are built from Stripe line items rather than session metadata, which was limited to 500 characters per value.
```

- [ ] **Step 3: Index rows** — in `docs/adr/README.md`, add after the `0004` row (and a `0005` row if it is missing — `0005-rag-stack-choice.md` exists on disk; read its title line first):
```markdown
| [0006](./0006-commerce-service-layer.md) | Service layer for the commerce core | Accepted |
```

- [ ] **Step 4: Gate** — `pnpm lint` (Biome checks only code, but run it to be sure nothing else changed), `git status --short` shows only the three docs.

- [ ] **Step 5: Commit**

```bash
git add docs/adr/0006-commerce-service-layer.md docs/adr/0001-webhook-driven-order-creation.md docs/adr/README.md
git commit -m "docs(adr): 0006 commerce service layer; amend 0001 to match the implementation"
```

---

### Task 13: Verification ladder (spec §5.1) and pull request

No code changes unless a rung fails; a failure goes back to the owning task as a new red test first.

- [ ] **Step 1: Full gate on a clean checkout (CI parity)**

```bash
git status --short          # only docs/PORTFOLIO.md may appear
git stash list              # note it; do not use stash for anything here
rm -rf .next
pnpm install --frozen-lockfile
pnpm typegen
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
Each command on its own; read each exit code. Expected: all 0; test count = Task 0 baseline + new tests.

- [ ] **Step 2: Browser e2e on the fresh build**

First make sure nothing is already serving port 3000 (`netstat -ano | findstr :3000` on Windows → no LISTENING line; if one exists, stop it or the runner may reuse a stale server). Then `pnpm test:e2e`. Expected: all Playwright specs pass. If e2e needs env not present locally, report the rung as **not verified** with the exact error.

- [ ] **Step 3: Local Stripe test-mode payment run — ASK THE OWNER FIRST**

This writes an order and a stock change to the Sanity dataset. Get explicit approval, then:
1. `stripe --version` (if the Stripe CLI is missing, report the rung as not verified and ask).
2. Confirm `.env.local` holds a **test** key: `grep -c "^STRIPE_SECRET_KEY=sk_test_" .env.local` → `1`. Stop if not.
3. Terminal A: `stripe listen --forward-to localhost:3000/api/webhooks/stripe` — copy the printed `whsec_…` into `.env.local` `STRIPE_WEBHOOK_SECRET` for this run only.
4. Terminal B: `pnpm dev`. Record one product's current `stock` in Sanity.
5. In the browser: sign in, add that product (quantity 2), pay with card `4242 4242 4242 4242`, any future expiry, any CVC, a full shipping address.
6. Verify in Sanity: document `order-<cs_…>` exists, items/total/shipping address correct, product stock dropped by exactly 2. Success page shows the shipping address.
7. `stripe events resend <evt_id of checkout.session.completed>` → webhook log shows `duplicate`; still one order; stock unchanged.
8. Clean up: delete the test order, restore the stock to the recorded value, re-read both to confirm. Restore the original `STRIPE_WEBHOOK_SECRET`.

- [ ] **Step 4: Push branch and open the PR**

```bash
git push -u origin refactor/commerce-service-layer
git push origin pre-commerce-service-layer
gh pr create --base master --title "Commerce service layer: fix checkout/webhook defects, add tests" --body-file <scratch file with summary, findings table, verification results, and the Claude Code footer>
```
Expected: PR URL printed.

- [ ] **Step 5: CI green** — `gh pr checks --watch`. Expected: all required checks pass. A failure is fixed on the branch (new red test first), never bypassed.

- [ ] **Step 6: Vercel preview smoke test**

Open the PR's preview URL. Check, with the browser console and network panel open: home, `/shop`, one product page (sale item shows and carts the sale price), cart, sign-in, chat opens and answers, `/admin` loads for an admin. Record each as verified / not verified.

- [ ] **Step 7: Stop.** Report results per rung to the owner. Do not merge. Production deploy only after the owner approves the merge.
