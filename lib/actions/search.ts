"use server";

import { headers } from "next/headers";
import {
  POPULAR_SEARCHES_QUERY,
  SEARCH_QUERY_BY_TEXT_QUERY,
} from "@/lib/sanity/queries/searchQueries";
import { clientIp } from "@/lib/server/http";
import { searchRateLimiter } from "@/lib/server/rate-limits";
import { client, writeClient } from "@/sanity/lib/client";

const MAX_QUERY_LENGTH = 100;

/**
 * Record a search query — creates or increments count. Unauthenticated, so
 * input is capped and writes are rate-limited per client IP.
 */
export async function recordSearch(rawQuery: string) {
  if (typeof rawQuery !== "string") return;
  const query = rawQuery.toLowerCase().trim().slice(0, MAX_QUERY_LENGTH);
  if (query.length < 2) return;

  try {
    const { ok } = await searchRateLimiter.check(clientIp(await headers()));
    searchRateLimiter.prune();
    if (!ok) return;

    const existing = await client.fetch(SEARCH_QUERY_BY_TEXT_QUERY, {
      searchText: query,
    });

    if (existing) {
      await writeClient.patch(existing._id).inc({ count: 1 }).commit();
    } else {
      await writeClient.create({
        _type: "searchQuery",
        query,
        count: 1,
      });
    }
  } catch (error) {
    // Silently fail — search tracking should never block the user
    console.error("Failed to record search:", error);
  }
}

/**
 * Fetch top popular searches
 */
export async function getPopularSearches(): Promise<
  { query: string; count: number }[]
> {
  try {
    const results = await client.fetch(POPULAR_SEARCHES_QUERY);
    return (results ?? [])
      .filter((r): r is typeof r & { query: string } => Boolean(r.query))
      .map((r) => ({
        query: r.query,
        count: r.count ?? 0,
      }));
  } catch (error) {
    console.error("Failed to fetch popular searches:", error);
    return [];
  }
}
