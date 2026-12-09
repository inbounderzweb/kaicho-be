import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import app from "../../../app";
import { env } from "../../../config/env";
import { connectDatabase } from "../../../database/connection";
import { User, StoreSettings } from "../../../database/models";
import { signSessionToken } from "../../auth/auth.service";
import { getStoreSettingsDoc, primaryOrderNotificationEmails } from "../settings.service";

const RUN_ID = Date.now().toString().slice(-6);
const createdUserIds: mongoose.Types.ObjectId[] = [];
const ROUTE = "/api/admin/settings/notification-emails";

let admin: InstanceType<typeof User>;
let customer: InstanceType<typeof User>;
// The settings doc is a shared singleton holding real configuration: only the
// fields this suite writes are snapshotted and put back, nothing is deleted.
let snapshot: { orderNotificationCcEmails: string[]; updatedBy?: mongoose.Types.ObjectId; updatedAt: Date };

async function makeUser(role: "user" | "admin") {
  const user = await User.create({
    phone: `74${RUN_ID}${String(createdUserIds.length).padStart(3, "0")}`,
    countryCode: "+91",
    phoneVerified: true,
    role,
  });
  createdUserIds.push(user._id);
  return user;
}

const cookie = (user: InstanceType<typeof User>) => `${env.cookieName}=${signSessionToken(user)}`;
const put = (ccEmails: unknown) => request(app).put(ROUTE).set("Cookie", cookie(admin)).send({ ccEmails });

beforeAll(async () => {
  await connectDatabase();
  const doc = await getStoreSettingsDoc();
  snapshot = {
    orderNotificationCcEmails: [...(doc.orderNotificationCcEmails ?? [])],
    updatedBy: doc.updatedBy,
    updatedAt: doc.updatedAt,
  };
  admin = await makeUser("admin");
  customer = await makeUser("user");
});

afterAll(async () => {
  const { updatedBy, ...rest } = snapshot;
  await StoreSettings.updateOne(
    { key: "store" },
    updatedBy ? { $set: { ...rest, updatedBy } } : { $set: rest, $unset: { updatedBy: 1 } },
    { timestamps: false }
  );
  await User.deleteMany({ _id: { $in: createdUserIds } });
  await mongoose.connection.close();
});

describe("order notification CC emails", () => {
  it("is admin-only", async () => {
    expect((await request(app).get(ROUTE)).status).toBe(401);
    expect((await request(app).get(ROUTE).set("Cookie", cookie(customer))).status).toBe(403);
    expect((await request(app).put(ROUTE).set("Cookie", cookie(customer)).send({ ccEmails: [] })).status).toBe(403);
  });

  it("saves the list normalised and returns it alongside the primary address", async () => {
    const res = await put(["  Ops@Example.TEST ", "owner@example.test"]);
    expect(res.status).toBe(200);
    expect(res.body.data.emails.ccEmails).toEqual(["ops@example.test", "owner@example.test"]);

    const read = await request(app).get(ROUTE).set("Cookie", cookie(admin));
    expect(read.body.data.emails).toMatchObject({
      ccEmails: ["ops@example.test", "owner@example.test"],
      primaryEmails: primaryOrderNotificationEmails(),
    });
  });

  it("rejects invalid, duplicate and too many addresses without changing the saved list", async () => {
    await put(["ops@example.test"]);

    const invalid = await put(["ops@example.test", "not-an-email"]);
    expect(invalid.status).toBe(400);
    expect(invalid.body.message).toContain('"not-an-email" is not a valid email address');

    const duplicate = await put(["ops@example.test", "OPS@example.test"]);
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.message).toContain("listed more than once");

    const tooMany = await put(Array.from({ length: 11 }, (_, i) => `cc${i}@example.test`));
    expect(tooMany.status).toBe(400);

    const read = await request(app).get(ROUTE).set("Cookie", cookie(admin));
    expect(read.body.data.emails.ccEmails).toEqual(["ops@example.test"]);
  });

  it.skipIf(!env.adminNotificationEmail.trim())("rejects the primary admin address as a CC", async () => {
    const res = await put([primaryOrderNotificationEmails()[0]]);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain("primary admin address");
  });

  it("allows removing every CC address", async () => {
    const res = await put([]);
    expect(res.status).toBe(200);
    expect(res.body.data.emails.ccEmails).toEqual([]);
  });

  it("never exposes the addresses through the shared settings endpoints", async () => {
    await put(["ops@example.test"]);

    const publicRes = await request(app).get("/api/settings");
    expect(JSON.stringify(publicRes.body)).not.toContain("ops@example.test");
    const adminRes = await request(app).get("/api/admin/settings").set("Cookie", cookie(admin));
    expect(JSON.stringify(adminRes.body)).not.toContain("ops@example.test");

    // And the general settings PATCH can't set them (unknown keys are stripped).
    await request(app)
      .patch("/api/admin/settings")
      .set("Cookie", cookie(admin))
      .send({ showMrp: (await getStoreSettingsDoc()).showMrp !== false, orderNotificationCcEmails: ["sneaky@example.test"] });
    expect((await getStoreSettingsDoc()).orderNotificationCcEmails).toEqual(["ops@example.test"]);
  });
});
