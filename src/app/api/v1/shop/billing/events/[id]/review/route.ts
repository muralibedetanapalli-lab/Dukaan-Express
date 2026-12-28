import { z } from "zod";
import { api } from "@/server/http";
import { reviewEvent } from "@/server/services/bill-control";

export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: z.object({ note: z.string().trim().max(200).nullable().optional() }) }, async ({ user, params, body }) => reviewEvent(user, params.id, body.note ?? null));
