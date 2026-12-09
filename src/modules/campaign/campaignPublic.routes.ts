import { Router } from "express";
import { requireAuth, validateBody, campaignVisitLimiter } from "../../common/middleware";
import { recordCampaignVisitSchema, claimCampaignVisitsSchema } from "./campaign.validation";
import { recordCampaignVisitHandler, claimCampaignVisitsHandler } from "./campaign.controller";

const router = Router();

// Anonymous: an ad click lands before anyone logs in. Per-IP rate limited.
router.post("/visits", campaignVisitLimiter, validateBody(recordCampaignVisitSchema), recordCampaignVisitHandler);
// Links this browser's visits to the logged-in account.
router.post("/visits/claim", requireAuth, validateBody(claimCampaignVisitsSchema), claimCampaignVisitsHandler);

export default router;
