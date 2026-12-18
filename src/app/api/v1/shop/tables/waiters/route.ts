import { z } from "zod";
import { api } from "@/server/http";
import { waiterSummary } from "@/server/services/restaurant";

export const GET = api({ roles: ["SHOP_OWNER"], query: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }) }, async ({ user, query }) => waiterSummary(user, query.date));
