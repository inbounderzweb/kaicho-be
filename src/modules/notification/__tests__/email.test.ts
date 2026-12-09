import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  ccEmails: vi.fn(),
  env: { adminNotificationEmail: "admin@example.test" },
}));
vi.mock("../../../config/env", () => ({ env: state.env }));
vi.mock("../../../common/email/email.service", () => ({ sendEmail: state.sendEmail }));
vi.mock("../../settings/settings.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../settings/settings.service")>()),
  getOrderNotificationCcEmails: state.ccEmails,
}));
import { sendNewOrderEmail } from "../email";

const order = { orderNumber: "ORD-100", customerName: "Customer", amount: 350, itemsCount: 2 };
const recipients = () => state.sendEmail.mock.calls.map(([mail]) => mail.to);

beforeEach(() => {
  state.sendEmail.mockReset().mockResolvedValue(undefined);
  state.ccEmails.mockReset().mockResolvedValue([]);
  state.env.adminNotificationEmail = "admin@example.test";
});

describe("admin new-order email", () => {
  it("uses shared delivery with escaped customer details and a plain-text alternative", async () => {
    await sendNewOrderEmail({ orderNumber: "ORD-100", customerName: '<img src="x"> & Customer', amount: 350, itemsCount: 2 });
    const mail = state.sendEmail.mock.calls[0][0];
    expect(mail.to).toBe("admin@example.test");
    expect(mail.html).toContain("&lt;img src=&quot;x&quot;&gt; &amp; Customer");
    expect(mail.html).not.toContain("<img");
    expect(mail.text).toContain("Order: ORD-100");
    expect(mail.text).toContain("Amount: ₹350");
  });

  it("reports failures without rejecting the order flow", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    state.sendEmail.mockRejectedValue(new Error("SMTP rejected"));
    await expect(sendNewOrderEmail(order)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("ORD-100"), "SMTP rejected");
    log.mockRestore();
  });
});

describe("CC recipients", () => {
  it("sends only to the primary admin when no CC addresses are configured", async () => {
    await sendNewOrderEmail(order);
    expect(recipients()).toEqual(["admin@example.test"]);
  });

  it("sends the same email to every CC address alongside the primary", async () => {
    state.ccEmails.mockResolvedValue(["ops@example.test", "owner@example.test"]);
    await sendNewOrderEmail(order);
    expect(recipients()).toEqual(["admin@example.test", "ops@example.test", "owner@example.test"]);
    const [primary, ...copies] = state.sendEmail.mock.calls.map(([mail]) => mail);
    for (const copy of copies) {
      expect(copy).toEqual({ ...primary, to: copy.to });
    }
  });

  it("doesn't email a CC that is already a primary address", async () => {
    state.env.adminNotificationEmail = "Admin@Example.test, boss@example.test";
    state.ccEmails.mockResolvedValue(["admin@example.test", "ops@example.test"]);
    await sendNewOrderEmail(order);
    // The primary list is still one combined send, exactly as before.
    expect(recipients()).toEqual(["Admin@Example.test, boss@example.test", "ops@example.test"]);
  });

  it("keeps the primary email and other CCs going when one CC fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    state.ccEmails.mockResolvedValue(["bad@example.test", "ops@example.test"]);
    state.sendEmail.mockImplementation(async (mail: { to: string }) => {
      if (mail.to === "bad@example.test") throw new Error("Email submission failed for b***@example.test");
    });
    await expect(sendNewOrderEmail(order)).resolves.toBeUndefined();
    expect(recipients()).toEqual(["admin@example.test", "bad@example.test", "ops@example.test"]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("ORD-100 (CC)"), "Email submission failed for b***@example.test");
    log.mockRestore();
  });

  it("still notifies the CC addresses when no primary address is configured", async () => {
    state.env.adminNotificationEmail = "";
    state.ccEmails.mockResolvedValue(["ops@example.test"]);
    await sendNewOrderEmail(order);
    expect(recipients()).toEqual(["ops@example.test"]);
  });

  it("skips sending when there is no recipient at all", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    state.env.adminNotificationEmail = "";
    await sendNewOrderEmail(order);
    expect(state.sendEmail).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("not configured"));
    warn.mockRestore();
  });
});
