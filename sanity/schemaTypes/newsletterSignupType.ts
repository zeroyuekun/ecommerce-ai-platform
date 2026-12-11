import { EnvelopeIcon } from "@sanity/icons";
import { defineField, defineType } from "sanity";

export const newsletterSignupType = defineType({
  name: "newsletterSignup",
  title: "Newsletter Signup",
  type: "document",
  icon: EnvelopeIcon,
  fields: [
    defineField({
      name: "email",
      type: "string",
      validation: (rule) => [rule.required()],
    }),
    defineField({
      name: "signedUpAt",
      type: "datetime",
      validation: (rule) => [rule.required()],
    }),
    defineField({
      name: "unsubscribedAt",
      type: "datetime",
      description:
        "Set when the subscriber uses the unsubscribe link. Do not email unsubscribed addresses.",
      readOnly: true,
    }),
  ],
  preview: {
    select: {
      title: "email",
      signedUpAt: "signedUpAt",
      unsubscribedAt: "unsubscribedAt",
    },
    prepare({ title, signedUpAt, unsubscribedAt }) {
      return {
        title,
        subtitle: unsubscribedAt
          ? `Unsubscribed ${unsubscribedAt}`
          : `Signed up ${signedUpAt ?? ""}`,
      };
    },
  },
});
