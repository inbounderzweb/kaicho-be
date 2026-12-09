import { z } from "zod";

// crypto.randomUUID() output — the browser mints it, so the server only checks
// the shape. An arbitrary string here would let one client pollute another
// visitor's rows.
const visitorId = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Invalid visitor id");

// The storefront truncates to these same limits before sending, so a long
// utm_content from a marketer is shortened rather than the visit being lost.
const utmValue = (max: number) => z.string().trim().max(max).optional();

export const recordCampaignVisitSchema = z.object({
  visitorId,
  utm: z
    .object({
      source: utmValue(100),
      medium: utmValue(100),
      campaign: utmValue(150),
      term: utmValue(200),
      content: utmValue(200),
    })
    .refine((utm) => Boolean(utm.source || utm.medium || utm.campaign), {
      message: "At least one of utm_source, utm_medium or utm_campaign is required",
    }),
  landingPath: z.string().trim().max(300).optional(),
  referrer: z.string().trim().max(500).optional(),
});
export type RecordCampaignVisitInput = z.infer<typeof recordCampaignVisitSchema>;

export const claimCampaignVisitsSchema = z.object({ visitorId });
export type ClaimCampaignVisitsInput = z.infer<typeof claimCampaignVisitsSchema>;
