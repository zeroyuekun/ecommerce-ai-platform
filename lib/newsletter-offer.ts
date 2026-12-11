/**
 * The newsletter welcome offer. The code must exist as a Stripe promotion code
 * (15% off, first order only). The banner, the welcome email and the signup
 * messages all read from here, so the code and the copy cannot drift apart.
 */
export const NEWSLETTER_OFFER = { code: "WELCOME15", percentOff: 15 } as const;
