import { z } from "zod";
import { PACK_RECOMMENDATION_STRATEGIES, INDIAN_STATES, MAX_ORDER_NOTIFICATION_CC_EMAILS } from "../../database/models";

// Rupee amount: non-negative and capped at a sane ceiling so a fat-fingered
// "4999999" can't silently switch free shipping off forever. Whole-rupee is
// not enforced — a ₹499.50 threshold is harmless — but the admin form only
// offers integer inputs.
const amount = z
  .number()
  .min(0, "Must be 0 or greater")
  .max(100000, "That value looks too high");

// Both fields optional so the PATCH can carry a single changed value, but at
// least one must be present. Anything not listed here (key, updatedBy,
// timestamps) is stripped — the mass-assignment guard every *.validation.ts
// in this codebase relies on.
export const updateStoreSettingsSchema = z
  .object({
    freeShippingThreshold: amount.optional(),
    flatShippingFee: amount.optional(),
    defaultPackRecommendationStrategy: z.enum(PACK_RECOMMENDATION_STRATEGIES).optional(),
    showMrp: z.boolean().optional(),
    restrictDeliveryToStates: z.boolean().optional(),
    // Only names from the fixed state list; duplicates are collapsed.
    serviceableStates: z
      .array(z.enum(INDIAN_STATES))
      .max(INDIAN_STATES.length)
      .transform((states) => Array.from(new Set(states)))
      .optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  })
  .refine((data) => !(data.restrictDeliveryToStates === true && data.serviceableStates?.length === 0), {
    message: "Select at least one state, or turn the restriction off",
    path: ["serviceableStates"],
  });

export type UpdateStoreSettingsInput = z.infer<typeof updateStoreSettingsSchema>;

// The full CC list, replaced as a whole (the admin form saves add/edit/remove
// together). Addresses are trimmed and lowercased first, so case can never
// make two entries look distinct.
export const updateOrderNotificationEmailsSchema = z.object({
  ccEmails: z
    .array(z.string().trim().toLowerCase().max(254, "Email address is too long"))
    .max(MAX_ORDER_NOTIFICATION_CC_EMAILS, `Add at most ${MAX_ORDER_NOTIFICATION_CC_EMAILS} CC email addresses`)
    .superRefine((emails, ctx) => {
      const seen = new Set<string>();
      for (const email of emails) {
        if (!z.email().safeParse(email).success) {
          ctx.addIssue({ code: "custom", message: `"${email}" is not a valid email address` });
        } else if (seen.has(email)) {
          ctx.addIssue({ code: "custom", message: `${email} is listed more than once` });
        }
        seen.add(email);
      }
    }),
});

export type UpdateOrderNotificationEmailsInput = z.infer<typeof updateOrderNotificationEmailsSchema>;
