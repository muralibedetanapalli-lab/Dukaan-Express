import { z } from "zod";
import { api } from "@/server/http";
import { setKotStatus } from "@/server/services/restaurant";

export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: z.object({ status: z.enum(["PREPARING", "READY", "SERVED"]) }) }, async ({ user, params, body }) => setKotStatus(user, params.id, body.status));
