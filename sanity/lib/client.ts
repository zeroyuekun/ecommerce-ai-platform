import { createClient } from "next-sanity";

import { apiVersion, dataset, projectId } from "../env";

// Read-only client (for fetching data).
// CDN is safe for published reads; freshness is handled by Next.js cache + revalidation tags.
// Bypasses CDN automatically when a token is attached (e.g., draft-mode previews).
export const client = createClient({
  projectId,
  dataset,
  apiVersion,
  useCdn: true,
  perspective: "published",
});

// Token client, no CDN: mutations, plus reads that must see a write made
// moments earlier (the order store's idempotency lookups).
export const writeClient = createClient({
  projectId,
  dataset,
  apiVersion,
  useCdn: false,
  token: process.env.SANITY_API_WRITE_TOKEN,
});

// Read-only, published, and NOT served from the CDN. Use where a read must
// see a write made seconds earlier: checkout stock checks, reindex jobs.
export const freshClient = client.withConfig({ useCdn: false });
