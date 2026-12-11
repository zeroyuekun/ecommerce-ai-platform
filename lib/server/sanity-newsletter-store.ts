import "server-only";
import type { SanityClient } from "@sanity/client";
import {
  NEWSLETTER_SIGNUP_BY_EMAIL_QUERY,
  NEWSLETTER_SIGNUPS_FOR_EMAIL,
} from "@/lib/sanity/queries/newsletter";
import type { NewsletterStore } from "@/lib/services/newsletter";

/**
 * Sanity implementation of the newsletter store. `write` must be the token
 * client (no CDN) so a duplicate check sees a signup made moments earlier.
 */
export function createSanityNewsletterStore(
  write: SanityClient,
): NewsletterStore & { unsubscribeAll(email: string): Promise<void> } {
  return {
    findByEmail: (email) =>
      write.fetch(NEWSLETTER_SIGNUP_BY_EMAIL_QUERY, { email }),

    async create(email) {
      await write.create({
        _type: "newsletterSignup",
        email,
        signedUpAt: new Date().toISOString(),
      });
    },

    async resubscribe(id) {
      await write
        .patch(id)
        .set({ signedUpAt: new Date().toISOString() })
        .unset(["unsubscribedAt"])
        .commit();
    },

    /** One mutation for every signup of this email; no-op when none match. */
    async unsubscribeAll(email) {
      await write
        .patch({ query: NEWSLETTER_SIGNUPS_FOR_EMAIL, params: { email } })
        .set({ unsubscribedAt: new Date().toISOString() })
        .commit({ visibility: "async" });
    },
  };
}
