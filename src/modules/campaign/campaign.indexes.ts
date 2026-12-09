import { CampaignVisit } from "../../database/models";

// Built explicitly and awaited at boot, like the other ensure*Indexes: the
// unique upsert key must exist before the first visit is recorded, or two
// racing first clicks could both insert.
export async function ensureCampaignIndexes(): Promise<void> {
  await CampaignVisit.createIndexes();
  console.log("[campaign] indexes ensured (visitor+utm unique)");
}
