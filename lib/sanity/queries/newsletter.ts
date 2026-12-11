import { defineQuery } from "next-sanity";

/** The signup for an email, if any (used to detect duplicates and re-subscribes). */
export const NEWSLETTER_SIGNUP_BY_EMAIL_QUERY = defineQuery(`*[
  _type == "newsletterSignup"
  && email == $email
][0]{ "id": _id, unsubscribedAt }`);

/** Selects every signup for an email, for unsubscribe. */
export const NEWSLETTER_SIGNUPS_FOR_EMAIL = `*[_type == "newsletterSignup" && email == $email]`;
