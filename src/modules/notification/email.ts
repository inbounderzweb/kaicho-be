import { env } from "../../config/env";
import { sendEmail } from "../../common/email/email.service";
import { getOrderNotificationCcEmails, primaryOrderNotificationEmails } from "../settings/settings.service";

export interface NewOrderEmailDetails {
  orderNumber: string;
  customerName: string;
  amount: number;
  itemsCount: number;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

// Email errors are reported, while the saved order and in-app alert remain
// independent. All mail uses the same bounded, observable SMTP sender.
//
// The primary send (ADMIN_NOTIFICATION_EMAIL) is exactly as before. Each CC
// address from the admin settings gets its own copy alongside it, rather than
// a Cc header: sendEmail treats any rejected recipient as a failed send, so a
// single bad CC must not be able to fail the primary admin's email — and the
// admins don't see each other's addresses.
export async function sendNewOrderEmail(details: NewOrderEmailDetails): Promise<void> {
  const primary = env.adminNotificationEmail.trim();
  const primaryAddresses = new Set(primaryOrderNotificationEmails());
  // A CC that's also a primary address already gets the primary copy.
  const ccEmails = (await getOrderNotificationCcEmails()).filter((email) => !primaryAddresses.has(email));
  if (!primary && !ccEmails.length) {
    console.warn("[notification] ADMIN_NOTIFICATION_EMAIL not configured — skipping new-order email");
    return;
  }

  const message = {
    subject: `New order ${details.orderNumber} — ₹${details.amount}`,
    text: [
      "A new order has been placed.",
      `Order: ${details.orderNumber}`,
      `Customer: ${details.customerName}`,
      `Items: ${details.itemsCount}`,
      `Amount: ₹${details.amount}`,
    ].join("\n"),
    html: `
        <p>A new order has been placed.</p>
        <ul>
          <li><strong>Order:</strong> ${escapeHtml(details.orderNumber)}</li>
          <li><strong>Customer:</strong> ${escapeHtml(details.customerName)}</li>
          <li><strong>Items:</strong> ${details.itemsCount}</li>
          <li><strong>Amount:</strong> ₹${details.amount}</li>
        </ul>
      `,
  };
  const sends = [
    ...(primary ? [{ to: primary, label: "" }] : []),
    ...ccEmails.map((to) => ({ to, label: " (CC)" })),
  ];
  const results = await Promise.allSettled(sends.map(({ to }) => sendEmail({ to, ...message })));
  results.forEach((result, index) => {
    if (result.status === "fulfilled") return;
    // sendEmail's error already names the (masked) recipient.
    const reason = result.reason instanceof Error ? result.reason.message : "unknown error";
    console.error(`[notification] Failed to send new-order email for ${details.orderNumber}${sends[index].label}:`, reason);
  });
}
