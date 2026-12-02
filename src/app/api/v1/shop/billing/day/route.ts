import { z } from "zod";
import { api } from "@/server/http";
import { closeDay, daySummary, istDate, zCloseDay } from "@/server/services/billing";
import { billingScope } from "@/server/services/branches";

const roles: ("SHOP_OWNER" | "CASHIER")[] = ["SHOP_OWNER", "CASHIER"];

export const GET = api({ roles, query: z.object({ date: z.string().optional() }) }, async ({ user, query }) => {
  const { shop, branchId } = await billingScope(user);
  return daySummary(shop.id, query.date || istDate(), branchId);
});

export const POST = api({ roles, body: zCloseDay }, async ({ user, body }) => closeDay(user, body));
