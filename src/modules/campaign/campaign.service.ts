import mongoose from "mongoose";
import {
  CampaignVisit,
  Order,
  User,
  type CampaignDeviceType,
  type OrderStatus,
} from "../../database/models";
import type { RecordCampaignVisitInput } from "./campaign.validation";

// Shown as the source when a link carried utm_medium/utm_campaign but no
// utm_source — the same label GA uses.
const NOT_SET = "(not set)";

// An order counts as a campaign conversion once it's real: an unpaid online
// order hasn't converted yet and a cancelled one never did. Returns and
// refunds still count, matching the dashboard's revenue rule.
const NON_CONVERTING_STATUSES: OrderStatus[] = ["PENDING_PAYMENT", "CANCELLED"];

const TOP_CAMPAIGNS = 50;
const SEARCH_USER_LIMIT = 500;

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// source/medium/campaign are grouping keys, so "Meta" and "meta" must land in
// one bucket. term/content are free text and keep their case.
const groupingValue = (value: string | undefined) => (value ?? "").trim().toLowerCase();
const freeValue = (value: string | undefined) => (value ?? "").trim();

export function deviceTypeFromUserAgent(userAgent: string | undefined): CampaignDeviceType {
  if (!userAgent) return "unknown";
  if (/ipad|tablet|kindle|silk|playbook|android(?!.*mobile)/i.test(userAgent)) return "tablet";
  if (/mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(userAgent)) return "mobile";
  return "desktop";
}

function landingPathOf(raw: string | undefined): string {
  const path = (raw ?? "").split(/[?#]/)[0].trim();
  return path.startsWith("/") ? path : "/";
}

function referrerHostOf(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function displayName(user: { firstName?: string; lastName?: string; phone?: string; email?: string }): string {
  return [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.phone || user.email || "Customer";
}

// ---------------------------------------------------------------------------
// Storefront capture
// ---------------------------------------------------------------------------

export async function recordCampaignVisit(
  input: RecordCampaignVisitInput,
  userAgent: string | undefined
): Promise<void> {
  const now = new Date();
  const visitorId = input.visitorId.toLowerCase();
  const key = {
    visitorId,
    source: groupingValue(input.utm.source) || NOT_SET,
    medium: groupingValue(input.utm.medium),
    campaign: groupingValue(input.utm.campaign),
    term: freeValue(input.utm.term),
    content: freeValue(input.utm.content),
  };

  // A browser already tied to an account keeps that identity for later
  // campaign clicks, including ones made while logged out.
  const known = await CampaignVisit.findOne({ visitorId, userId: { $ne: null } }).select("userId").lean();

  const update = {
    $inc: { visits: 1 },
    $set: { lastVisitAt: now },
    $setOnInsert: {
      firstVisitAt: now,
      landingPath: landingPathOf(input.landingPath),
      referrerHost: referrerHostOf(input.referrer),
      deviceType: deviceTypeFromUserAgent(userAgent),
      userId: known?.userId ?? null,
    },
  };
  try {
    await CampaignVisit.updateOne(key, update, { upsert: true });
  } catch (err) {
    // Two first-ever clicks racing on the same key: one insert wins the
    // unique index, the other lands as a plain increment.
    if ((err as { code?: number }).code !== 11000) throw err;
    await CampaignVisit.updateOne(key, update);
  }
}

// Ties a browser's anonymous campaign visits to the account now using it.
// Only unclaimed rows move: a shared browser later used by a second account
// must not take over the first account's attribution.
export async function claimCampaignVisits(visitorId: string, userId: string): Promise<number> {
  const result = await CampaignVisit.updateMany(
    { visitorId: visitorId.toLowerCase(), userId: null },
    { $set: { userId: new mongoose.Types.ObjectId(userId) } }
  );
  return result.modifiedCount;
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export interface CampaignLeadQuery {
  search?: unknown;
  source?: unknown;
  medium?: unknown;
  campaign?: unknown;
  identified?: unknown;
  dateFrom?: unknown;
  dateTo?: unknown;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// A bare date from the admin's date picker covers that whole day.
function dateBoundary(value: unknown, endOfDay: boolean): Date | null {
  if (typeof value !== "string" || !value) return null;
  const date = DATE_ONLY.test(value)
    ? new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}`)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function buildFilter(query: CampaignLeadQuery): Promise<Record<string, unknown>> {
  const filter: Record<string, unknown> = {};
  for (const field of ["source", "medium", "campaign"] as const) {
    const value = query[field];
    if (typeof value === "string" && value) filter[field] = value;
  }
  if (query.identified === "yes") filter.userId = { $ne: null };
  else if (query.identified === "no") filter.userId = null;

  const from = dateBoundary(query.dateFrom, false);
  const to = dateBoundary(query.dateTo, true);
  if (from || to) filter.firstVisitAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };

  if (typeof query.search === "string" && query.search.trim()) {
    const rx = new RegExp(escapeRegex(query.search.trim()), "i");
    const users = await User.find({ $or: [{ firstName: rx }, { lastName: rx }, { phone: rx }, { email: rx }] })
      .select("_id")
      .limit(SEARCH_USER_LIMIT)
      .lean();
    filter.$or = [
      { campaign: rx },
      { source: rx },
      { medium: rx },
      { term: rx },
      { content: rx },
      ...(users.length ? [{ userId: { $in: users.map((user) => user._id) } }] : []),
    ];
  }
  return filter;
}

interface Touch {
  userId?: mongoose.Types.ObjectId | null;
  firstVisitAt: Date;
}

interface Conversion {
  orders: number;
  revenue: number;
}

// Orders each user placed at or after their campaign visit. One query for the
// whole batch, then matched per touch in memory so every row is measured from
// its own first visit.
async function conversionsFor(touches: Touch[]): Promise<(touch: Touch) => Conversion> {
  const identified = touches.filter((touch) => touch.userId);
  if (!identified.length) return () => ({ orders: 0, revenue: 0 });

  const since = identified.reduce(
    (min, touch) => (touch.firstVisitAt < min ? touch.firstVisitAt : min),
    identified[0].firstVisitAt
  );
  const orders = await Order.find({
    userId: { $in: [...new Set(identified.map((touch) => String(touch.userId)))] },
    status: { $nin: NON_CONVERTING_STATUSES },
    createdAt: { $gte: since },
  })
    .select("userId createdAt pricing.grandTotal")
    .lean();

  const byUser = new Map<string, { at: number; totalMinor: number }[]>();
  for (const order of orders) {
    const key = String(order.userId);
    const list = byUser.get(key) ?? [];
    list.push({ at: order.createdAt.getTime(), totalMinor: Math.round(order.pricing.grandTotal * 100) });
    byUser.set(key, list);
  }

  return (touch) => {
    if (!touch.userId) return { orders: 0, revenue: 0 };
    const after = (byUser.get(String(touch.userId)) ?? []).filter((order) => order.at >= touch.firstVisitAt.getTime());
    return { orders: after.length, revenue: after.reduce((sum, order) => sum + order.totalMinor, 0) / 100 };
  };
}

const SORTS: Record<string, Record<string, 1 | -1>> = {
  newest: { firstVisitAt: -1 },
  oldest: { firstVisitAt: 1 },
  recent: { lastVisitAt: -1 },
  visits: { visits: -1, lastVisitAt: -1 },
};

export async function listCampaignLeads(query: CampaignLeadQuery & { page: number; pageSize: number; sort?: unknown }) {
  const filter = await buildFilter(query);
  const sort = SORTS[String(query.sort ?? "")] ?? SORTS.newest;

  const [docs, total] = await Promise.all([
    CampaignVisit.find(filter)
      .sort({ ...sort, _id: -1 })
      .skip((query.page - 1) * query.pageSize)
      .limit(query.pageSize)
      .lean(),
    CampaignVisit.countDocuments(filter),
  ]);

  const userIds = [...new Set(docs.filter((doc) => doc.userId).map((doc) => String(doc.userId)))];
  const [users, conversion] = await Promise.all([
    userIds.length ? User.find({ _id: { $in: userIds } }).select("firstName lastName phone email").lean() : [],
    conversionsFor(docs),
  ]);
  const userById = new Map(users.map((user) => [user._id.toString(), user]));

  return {
    items: docs.map((doc) => {
      const user = doc.userId ? userById.get(String(doc.userId)) : undefined;
      return {
        id: doc._id.toString(),
        visitorId: doc.visitorId,
        user: user
          ? { id: user._id.toString(), name: displayName(user), phone: user.phone ?? null, email: user.email ?? null }
          : null,
        source: doc.source,
        medium: doc.medium,
        campaign: doc.campaign,
        term: doc.term,
        content: doc.content,
        landingPath: doc.landingPath,
        referrerHost: doc.referrerHost,
        deviceType: doc.deviceType,
        visits: doc.visits,
        firstVisitAt: doc.firstVisitAt.toISOString(),
        lastVisitAt: doc.lastVisitAt.toISOString(),
        ...conversion(doc),
      };
    }),
    page: query.page,
    pageSize: query.pageSize,
    total,
  };
}

interface LeadRef {
  userId: mongoose.Types.ObjectId;
  firstVisitAt: Date;
}

interface AggregateRow {
  _id: { source: string; medium: string; campaign: string } | null;
  visitors: number;
  visits: number;
  leads: (LeadRef | null)[];
}

// One person can be a lead through more than one browser; each counts once,
// from their earliest visit.
function uniqueLeads(leads: (LeadRef | null)[]): LeadRef[] {
  const earliest = new Map<string, LeadRef>();
  for (const lead of leads) {
    if (!lead) continue;
    const key = String(lead.userId);
    const previous = earliest.get(key);
    if (!previous || lead.firstVisitAt < previous.firstVisitAt) earliest.set(key, lead);
  }
  return [...earliest.values()];
}

export async function getCampaignSummary(query: CampaignLeadQuery) {
  const filter = await buildFilter(query);

  // Collapse each visitor's repeat touches first, so the next stage counts
  // people rather than clicks.
  const perVisitor = (id: Record<string, string>) => [
    { $match: filter },
    {
      $group: {
        _id: id,
        visits: { $sum: "$visits" },
        userId: { $max: "$userId" },
        firstVisitAt: { $min: "$firstVisitAt" },
      },
    },
  ];
  const leadOf = { $cond: [{ $gt: ["$userId", null] }, { userId: "$userId", firstVisitAt: "$firstVisitAt" }, null] };

  const [campaignRows, totalRows] = await Promise.all([
    CampaignVisit.aggregate<AggregateRow>([
      ...perVisitor({ source: "$source", medium: "$medium", campaign: "$campaign", visitorId: "$visitorId" }),
      {
        $group: {
          _id: { source: "$_id.source", medium: "$_id.medium", campaign: "$_id.campaign" },
          visitors: { $sum: 1 },
          visits: { $sum: "$visits" },
          leads: { $addToSet: leadOf },
        },
      },
      { $sort: { visitors: -1, visits: -1 } },
      { $limit: TOP_CAMPAIGNS },
    ]),
    CampaignVisit.aggregate<AggregateRow>([
      ...perVisitor({ visitorId: "$visitorId" }),
      { $group: { _id: null, visitors: { $sum: 1 }, visits: { $sum: "$visits" }, leads: { $addToSet: leadOf } } },
    ]),
  ]);

  const totalLeads = uniqueLeads(totalRows[0]?.leads ?? []);
  const campaigns = campaignRows.map((row) => ({ row, leads: uniqueLeads(row.leads) }));
  const conversion = await conversionsFor([...totalLeads, ...campaigns.flatMap((c) => c.leads)]);

  const rollup = (leads: LeadRef[]) => {
    let customers = 0;
    let orders = 0;
    let revenueMinor = 0;
    for (const lead of leads) {
      const result = conversion(lead);
      if (!result.orders) continue;
      customers += 1;
      orders += result.orders;
      revenueMinor += Math.round(result.revenue * 100);
    }
    return { customers, orders, revenue: revenueMinor / 100 };
  };

  return {
    totals: {
      visitors: totalRows[0]?.visitors ?? 0,
      visits: totalRows[0]?.visits ?? 0,
      leads: totalLeads.length,
      ...rollup(totalLeads),
    },
    campaigns: campaigns.map(({ row, leads }) => ({
      source: row._id?.source ?? NOT_SET,
      medium: row._id?.medium ?? "",
      campaign: row._id?.campaign ?? "",
      visitors: row.visitors,
      visits: row.visits,
      leads: leads.length,
      ...rollup(leads),
    })),
  };
}

export async function getCampaignFilterOptions() {
  const [sources, mediums, campaigns] = await Promise.all(
    (["source", "medium", "campaign"] as const).map((field) => CampaignVisit.distinct(field))
  );
  const clean = (values: unknown[]) =>
    values.filter((value): value is string => typeof value === "string" && value !== "").sort();
  return { sources: clean(sources), mediums: clean(mediums), campaigns: clean(campaigns) };
}
