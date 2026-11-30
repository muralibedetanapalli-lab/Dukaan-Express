import { z } from "zod";
import { api } from "@/server/http";
import { billingShopFor, closeDay, daySummary, istDate, zCloseDay } from "@/server/services/billing";

const roles: ("SHOP_OWNER" | "CASHIER")[] = ["SHOP_OWNER", "CASHIER"];

export const GET = api({ roles, query: z.object({ date: z.string().optional() }) }, async ({ user, query }) => {
  const shop = await billingShopFor(user);
  return daySummary(shop.id, query.date || istDate());
});

export const POST = api({ roles, body: zCloseDay }, async ({ user, body }) => closeDay(user, body));
