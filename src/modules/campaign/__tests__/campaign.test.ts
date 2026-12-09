import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import app from "../../../app";
import { env } from "../../../config/env";
import { connectDatabase } from "../../../database/connection";
import { CampaignVisit, Order, User } from "../../../database/models";
import { signSessionToken } from "../../auth/auth.service";
import { deviceTypeFromUserAgent } from "../campaign.service";

const RUN_ID = Date.now().toString().slice(-6);
// Every visit in this suite uses this campaign, so list/summary assertions can
// filter down to test data regardless of what else is in the database.
const CAMPAIGN = `promo-test-${RUN_ID}`;
const userIds: mongoose.Types.ObjectId[] = [];
const visitorIds: string[] = [];
const orderIds: mongoose.Types.ObjectId[] = [];

let admin: InstanceType<typeof User>;
let customer: InstanceType<typeof User>;
let otherCustomer: InstanceType<typeof User>;

async function makeUser(role: "user" | "admin", firstName: string) {
  const user = await User.create({
    phone: `6${RUN_ID}${String(userIds.length).padStart(3, "0")}`,
    countryCode: "+91",
    phoneVerified: true,
    role,
    firstName,
    lastName: `Camp${RUN_ID}`,
  });
  userIds.push(user._id);
  return user;
}

const cookie = (user: InstanceType<typeof User>) => `${env.cookieName}=${signSessionToken(user)}`;

function newVisitor(): string {
  const id = randomUUID();
  visitorIds.push(id);
  return id;
}

function visit(visitorId: string, utm: Record<string, string>, extra: Record<string, string> = {}) {
  return request(app)
    .post("/api/campaign/visits")
    .set("User-Agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148")
    .send({ visitorId, utm, landingPath: "/products/oats?utm_source=meta#top", referrer: "https://l.facebook.com/x?y=1", ...extra });
}

async function insertOrder(userId: mongoose.Types.ObjectId, status: string, grandTotal: number, createdAt: Date) {
  // Raw insert: the attribution only reads these four fields, and a full
  // checkout fixture would test checkout, not campaigns.
  const _id = new mongoose.Types.ObjectId();
  await Order.collection.insertOne({
    _id,
    orderNumber: `ORD-CAMP-${RUN_ID}-${orderIds.length}`,
    userId,
    status,
    pricing: { grandTotal },
    createdAt,
    updatedAt: createdAt,
  });
  orderIds.push(_id);
}

beforeAll(async () => {
  await connectDatabase();
  await CampaignVisit.createIndexes();
  admin = await makeUser("admin", "Market");
  customer = await makeUser("user", "Asha");
  otherCustomer = await makeUser("user", "Bilal");
});

afterAll(async () => {
  await CampaignVisit.deleteMany({ visitorId: { $in: visitorIds } });
  await Order.deleteMany({ _id: { $in: orderIds } });
  await User.deleteMany({ _id: { $in: userIds } });
  await mongoose.connection.close();
});

describe("campaign visit capture", () => {
  it("records an anonymous visit with normalised UTM keys and minimal context", async () => {
    const visitorId = newVisitor();
    const res = await visit(visitorId, { source: "Meta", medium: "CPM", campaign: CAMPAIGN.toUpperCase(), content: "Reel-A" });
    expect(res.status).toBe(200);

    const row = await CampaignVisit.findOne({ visitorId }).lean();
    expect(row).toMatchObject({
      source: "meta",
      medium: "cpm",
      campaign: CAMPAIGN,
      term: "",
      content: "Reel-A",
      landingPath: "/products/oats",
      referrerHost: "l.facebook.com",
      deviceType: "mobile",
      visits: 1,
      userId: null,
    });
  });

  it("counts a repeat click on the same ad as another visit, not another row", async () => {
    const visitorId = newVisitor();
    await visit(visitorId, { source: "meta", medium: "cpm", campaign: CAMPAIGN });
    await visit(visitorId, { source: "meta", medium: "cpm", campaign: CAMPAIGN });
    const rows = await CampaignVisit.find({ visitorId }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0].visits).toBe(2);
    expect(rows[0].lastVisitAt.getTime()).toBeGreaterThanOrEqual(rows[0].firstVisitAt.getTime());
  });

  it("keeps a different ad creative as its own row", async () => {
    const visitorId = newVisitor();
    await visit(visitorId, { source: "meta", campaign: CAMPAIGN, content: "a" });
    await visit(visitorId, { source: "meta", campaign: CAMPAIGN, content: "b" });
    expect(await CampaignVisit.countDocuments({ visitorId })).toBe(2);
  });

  it("labels a link with no utm_source as (not set)", async () => {
    const visitorId = newVisitor();
    await visit(visitorId, { medium: "cpm", campaign: CAMPAIGN });
    expect((await CampaignVisit.findOne({ visitorId }).lean())?.source).toBe("(not set)");
  });

  it("rejects a malformed visitor id and a link with no campaign keys", async () => {
    expect((await visit("not-a-uuid", { source: "meta" })).status).toBe(400);
    expect((await visit(newVisitor(), { term: "oats" })).status).toBe(400);
  });

  it("classifies devices from the user agent", () => {
    expect(deviceTypeFromUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari")).toBe("mobile");
    expect(deviceTypeFromUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("tablet");
    expect(deviceTypeFromUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120")).toBe("desktop");
    expect(deviceTypeFromUserAgent(undefined)).toBe("unknown");
  });
});

describe("claiming visits for an account", () => {
  it("requires a session", async () => {
    const res = await request(app).post("/api/campaign/visits/claim").send({ visitorId: newVisitor() });
    expect(res.status).toBe(401);
  });

  it("links a browser's visits to the account and keeps them on later clicks", async () => {
    const visitorId = newVisitor();
    await visit(visitorId, { source: "meta", medium: "cpm", campaign: CAMPAIGN, content: "claim-1" });

    const res = await request(app).post("/api/campaign/visits/claim").set("Cookie", cookie(customer)).send({ visitorId });
    expect(res.status).toBe(200);
    expect(res.body.data.claimed).toBe(1);

    // A later ad click while logged out still belongs to the same customer.
    await visit(visitorId, { source: "google", medium: "cpc", campaign: CAMPAIGN });
    const rows = await CampaignVisit.find({ visitorId }).lean();
    expect(rows.every((row) => String(row.userId) === String(customer._id))).toBe(true);
  });

  it("never moves visits already claimed by another account", async () => {
    const visitorId = newVisitor();
    await visit(visitorId, { source: "meta", campaign: CAMPAIGN, content: "shared-device" });
    await request(app).post("/api/campaign/visits/claim").set("Cookie", cookie(customer)).send({ visitorId });

    const res = await request(app).post("/api/campaign/visits/claim").set("Cookie", cookie(otherCustomer)).send({ visitorId });
    expect(res.body.data.claimed).toBe(0);
    expect(String((await CampaignVisit.findOne({ visitorId }).lean())?.userId)).toBe(String(customer._id));
  });
});

describe("admin campaign leads", () => {
  let converterVisit: Date;

  beforeAll(async () => {
    // otherCustomer arrives via a dedicated content, then orders: one real
    // order after the visit, plus an unpaid, a cancelled and an earlier one
    // that must not count.
    const visitorId = newVisitor();
    await visit(visitorId, { source: "meta", medium: "cpm", campaign: CAMPAIGN, content: "converter" });
    await request(app).post("/api/campaign/visits/claim").set("Cookie", cookie(otherCustomer)).send({ visitorId });
    converterVisit = (await CampaignVisit.findOne({ visitorId }).lean())!.firstVisitAt;

    const after = new Date(converterVisit.getTime() + 60_000);
    await insertOrder(otherCustomer._id, "DELIVERED", 850, after);
    await insertOrder(otherCustomer._id, "PENDING_PAYMENT", 400, after);
    await insertOrder(otherCustomer._id, "CANCELLED", 300, after);
    await insertOrder(otherCustomer._id, "CONFIRMED", 999, new Date(converterVisit.getTime() - 86_400_000));
  });

  it("is admin-only", async () => {
    expect((await request(app).get("/api/admin/campaign-leads")).status).toBe(401);
    expect((await request(app).get("/api/admin/campaign-leads").set("Cookie", cookie(customer))).status).toBe(403);
  });

  it("lists leads with UTM details, the linked customer and post-visit orders", async () => {
    const res = await request(app)
      .get(`/api/admin/campaign-leads?campaign=${CAMPAIGN}&identified=yes&pageSize=100`)
      .set("Cookie", cookie(admin));
    expect(res.status).toBe(200);

    const converter = res.body.data.items.find((item: { content: string }) => item.content === "converter");
    expect(converter).toMatchObject({
      source: "meta",
      medium: "cpm",
      campaign: CAMPAIGN,
      user: { id: String(otherCustomer._id), name: `Bilal Camp${RUN_ID}` },
      orders: 1,
      revenue: 850,
    });
    expect(res.body.data.items.every((item: { user: unknown }) => item.user !== null)).toBe(true);
  });

  it("filters anonymous visitors and searches by customer name", async () => {
    const anonymous = await request(app)
      .get(`/api/admin/campaign-leads?campaign=${CAMPAIGN}&identified=no&pageSize=100`)
      .set("Cookie", cookie(admin));
    expect(anonymous.body.data.items.length).toBeGreaterThan(0);
    expect(anonymous.body.data.items.every((item: { user: unknown }) => item.user === null)).toBe(true);

    const search = await request(app)
      .get(`/api/admin/campaign-leads?campaign=${CAMPAIGN}&search=Bilal&pageSize=100`)
      .set("Cookie", cookie(admin));
    expect(search.body.data.items.length).toBeGreaterThan(0);
    expect(search.body.data.items.every((item: { user: { name: string } | null }) => item.user?.name.startsWith("Bilal"))).toBe(true);
  });

  it("summarises visitors, leads and converted revenue per campaign", async () => {
    const res = await request(app)
      .get(`/api/admin/campaign-leads/summary?campaign=${CAMPAIGN}`)
      .set("Cookie", cookie(admin));
    expect(res.status).toBe(200);

    const { totals, campaigns } = res.body.data;
    const ownVisitors = await CampaignVisit.distinct("visitorId", { campaign: CAMPAIGN });
    expect(totals.visitors).toBe(ownVisitors.length);
    // Two test customers claimed visits; only one placed a counting order.
    expect(totals.leads).toBe(2);
    expect(totals).toMatchObject({ customers: 1, orders: 1, revenue: 850 });

    const metaCpm = campaigns.find((c: { source: string; medium: string }) => c.source === "meta" && c.medium === "cpm");
    expect(metaCpm).toMatchObject({ campaign: CAMPAIGN, customers: 1, orders: 1, revenue: 850 });
  });

  it("offers the recorded sources, mediums and campaigns as filter values", async () => {
    const res = await request(app).get("/api/admin/campaign-leads/filters").set("Cookie", cookie(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.campaigns).toContain(CAMPAIGN);
    expect(res.body.data.sources).toEqual(expect.arrayContaining(["meta", "google"]));
  });
});
