import { z } from "zod";
import { api } from "@/server/http";
import { reviewShopAlert } from "@/server/services/bill-control";

export const PATCH = api({ roles: ["SHOP_OWNER", "CASHIER"], body: z.object({ note: z.string().trim().max(200).nullable().optional() }) }, async ({ user, params, body }) => reviewShopAlert(user, params.id, body.note ?? null));
