import { Request, Response } from "express";
import { asyncHandler } from "../../common/utils/asyncHandler";
import {
  getStoreSettings,
  updateStoreSettings,
  getOrderNotificationEmails,
  updateOrderNotificationEmails,
} from "./settings.service";
import type { UpdateStoreSettingsInput, UpdateOrderNotificationEmailsInput } from "./settings.validation";

export const getStoreSettingsHandler = asyncHandler(async (_req: Request, res: Response) => {
  const settings = await getStoreSettings();
  res.status(200).json({ success: true, data: { settings } });
});

export const updateStoreSettingsHandler = asyncHandler(async (req: Request, res: Response) => {
  const patch = req.body as UpdateStoreSettingsInput;
  const settings = await updateStoreSettings(patch, req.userId);
  res.status(200).json({ success: true, message: "Settings updated", data: { settings } });
});

export const getOrderNotificationEmailsHandler = asyncHandler(async (_req: Request, res: Response) => {
  const emails = await getOrderNotificationEmails();
  res.status(200).json({ success: true, data: { emails } });
});

export const updateOrderNotificationEmailsHandler = asyncHandler(async (req: Request, res: Response) => {
  const { ccEmails } = req.body as UpdateOrderNotificationEmailsInput;
  const emails = await updateOrderNotificationEmails(ccEmails, req.userId);
  res.status(200).json({ success: true, message: "Notification emails updated", data: { emails } });
});

// Public, unauthenticated — the storefront cart/checkout pages read the
// shipping policy from here. Same DTO as the admin GET; there is nothing
// admin-only in it yet, so it's returned verbatim.
export const getPublicStoreSettingsHandler = asyncHandler(async (_req: Request, res: Response) => {
  const settings = await getStoreSettings();
  res.status(200).json({ success: true, data: { settings } });
});
