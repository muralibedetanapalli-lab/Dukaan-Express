import { api } from "@/server/http";
import { syncCustomDeals } from "@/server/services/referral";

/** Look for new payments on custom deals in Veloft One now, instead of waiting for the periodic job. */
export const POST = api({ roles: ["SUPER_ADMIN"], rateLimit: { name: "referral-sync", limit: 6 } }, async () => syncCustomDeals({ force: true }));
