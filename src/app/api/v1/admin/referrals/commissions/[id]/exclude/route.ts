import { z } from "zod";
import { api } from "@/server/http";
import { excludeOrder } from "@/server/services/channel-commission";

/** Take back a Channel Partner's commission on one order (fraud, test order, excluded). */
export const POST = api({ roles: ["SUPER_ADMIN"], body: z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) }) }, async ({ user, params, body }) => excludeOrder(user, params.id, body.reason));
