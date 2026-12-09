import { Schema, model, Document, Types } from "mongoose";

export const CAMPAIGN_DEVICE_TYPES = ["mobile", "tablet", "desktop", "unknown"] as const;
export type CampaignDeviceType = (typeof CAMPAIGN_DEVICE_TYPES)[number];

// One row per browser per distinct campaign touch. A repeat click on the same
// ad bumps `visits` rather than adding a row, so the admin list reads as "who
// came from which campaign", not a raw click log. `visitorId` is a random id
// the browser keeps in localStorage; `userId` is filled in once that browser
// logs in or signs up (campaign.service.ts claimCampaignVisits).
//
// Deliberately minimal: the landing path without its query string, the
// referrer's host only, and a coarse device type — never an IP or a raw
// user-agent.
export interface CampaignVisitDocument extends Document {
  visitorId: string;
  userId?: Types.ObjectId | null;
  source: string;
  medium: string;
  campaign: string;
  term: string;
  content: string;
  landingPath: string;
  referrerHost: string;
  deviceType: CampaignDeviceType;
  visits: number;
  firstVisitAt: Date;
  lastVisitAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const CampaignVisitSchema = new Schema<CampaignVisitDocument>(
  {
    visitorId: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    source: { type: String, required: true },
    // Absent UTM values are stored as "" rather than left out, so the unique
    // index below treats "no utm_term" as one consistent value.
    medium: { type: String, default: "" },
    campaign: { type: String, default: "" },
    term: { type: String, default: "" },
    content: { type: String, default: "" },
    landingPath: { type: String, default: "/" },
    referrerHost: { type: String, default: "" },
    deviceType: { type: String, enum: CAMPAIGN_DEVICE_TYPES, default: "unknown" },
    visits: { type: Number, min: 1 },
    firstVisitAt: { type: Date, required: true },
    lastVisitAt: { type: Date, required: true },
  },
  { timestamps: true }
);

// The upsert key. Its visitorId prefix also serves the claim lookup.
CampaignVisitSchema.index(
  { visitorId: 1, source: 1, medium: 1, campaign: 1, term: 1, content: 1 },
  { unique: true }
);
CampaignVisitSchema.index({ firstVisitAt: -1 });
CampaignVisitSchema.index({ source: 1, medium: 1, campaign: 1, firstVisitAt: -1 });
CampaignVisitSchema.index({ userId: 1 });

export const CampaignVisit = model<CampaignVisitDocument>("CampaignVisit", CampaignVisitSchema);
