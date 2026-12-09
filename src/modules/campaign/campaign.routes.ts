import { Router } from "express";
import { requireAuth, requireRole } from "../../common/middleware";
import {
  listCampaignLeadsHandler,
  getCampaignSummaryHandler,
  getCampaignFilterOptionsHandler,
} from "./campaign.controller";

const router = Router();

router.use(requireAuth, requireRole("admin"));

router.get("/summary", getCampaignSummaryHandler);
router.get("/filters", getCampaignFilterOptionsHandler);
router.get("/", listCampaignLeadsHandler);

export default router;
