"use client";

import { useEffect } from "react";

/**
 * Client-side PostHog wiring. `posthog-js` (~60 KB) is imported on demand and
 * only when `NEXT_PUBLIC_POSTHOG_KEY` is set, so deployments without analytics
 * download none of it. Nothing in the app uses PostHog's React hooks, so no
 * context provider is needed; captures go through the global client.
 *
 * Reads `NEXT_PUBLIC_POSTHOG_HOST` when pointing at a self-hosted
 * instance; defaults to the US cloud otherwise.
 */
export function PostHogProvider({ children }: { children: React.ReactNode }) {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const host =
    process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com";

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    import("posthog-js").then(({ default: posthog }) => {
      if (cancelled || posthog.__loaded) return;
      posthog.init(key, {
        api_host: host,
        capture_pageview: "history_change",
        capture_pageleave: true,
        // Disable in dev unless explicitly opted-in via NEXT_PUBLIC_POSTHOG_DEBUG.
        loaded: (ph) => {
          if (
            process.env.NODE_ENV === "development" &&
            !process.env.NEXT_PUBLIC_POSTHOG_DEBUG
          ) {
            ph.opt_out_capturing();
          }
        },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [key, host]);

  return <>{children}</>;
}
