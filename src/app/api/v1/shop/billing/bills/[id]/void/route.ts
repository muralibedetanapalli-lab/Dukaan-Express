import { z } from "zod";
import { api } from "@/server/http";
import { voidBill } from "@/server/services/billing";

export const POST = api({ roles: ["SHOP_OWNER"], body: z.object({ reason: z.string().trim().min(3).max(200) }) }, async ({ user, params, body }) =>
  voidBill(user, params.id, body.reason),
);
