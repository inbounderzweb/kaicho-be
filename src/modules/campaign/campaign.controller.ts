import { Request, Response } from "express";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { parsePagination } from "../adminDashboard/pagination";
import {
  recordCampaignVisit,
  claimCampaignVisits,
  listCampaignLeads,
  getCampaignSummary,
  getCampaignFilterOptions,
  type CampaignLeadQuery,
} from "./campaign.service";
import type { RecordCampaignVisitInput, ClaimCampaignVisitsInput } from "./campaign.validation";

function leadQuery(req: Request): CampaignLeadQuery {
  const { search, source, medium, campaign, identified, dateFrom, dateTo } = req.query;
  return { search, source, medium, campaign, identified, dateFrom, dateTo };
}

export const recordCampaignVisitHandler = asyncHandler(async (req: Request, res: Response) => {
  await recordCampaignVisit(req.body as RecordCampaignVisitInput, req.get("user-agent"));
  res.status(200).json({ success: true, data: { recorded: true } });
});

export const claimCampaignVisitsHandler = asyncHandler(async (req: Request, res: Response) => {
  const { visitorId } = req.body as ClaimCampaignVisitsInput;
  const claimed = await claimCampaignVisits(visitorId, req.userId!);
  res.status(200).json({ success: true, data: { claimed } });
});

export const listCampaignLeadsHandler = asyncHandler(async (req: Request, res: Response) => {
  const { page, pageSize } = parsePagination(req);
  const data = await listCampaignLeads({ ...leadQuery(req), page, pageSize, sort: req.query.sort });
  res.status(200).json({ success: true, data });
});

export const getCampaignSummaryHandler = asyncHandler(async (req: Request, res: Response) => {
  const data = await getCampaignSummary(leadQuery(req));
  res.status(200).json({ success: true, data });
});

export const getCampaignFilterOptionsHandler = asyncHandler(async (_req: Request, res: Response) => {
  const data = await getCampaignFilterOptions();
  res.status(200).json({ success: true, data });
});
