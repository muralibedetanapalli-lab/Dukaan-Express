import { z } from "zod";
import { api } from "@/server/http";
import { closeDay, daySummary, istDate, zCloseDay } from "@/server/services/billing";
import { billingScope } from "@/server/services/branches";
import { requireManager } from "@/server/services/staff-access";

const roles: ("SHOP_OWNER" | "CASHIER")[] = ["SHOP_OWNER", "CASHIER"];

export const GET = api({ roles, query: z.object({ date: z.string().optional() }) }, async ({ user, query }) => {
  const { shop, branchId } = await billingScope(user);
  if (shop.cashShifts) requireManager(user); // cashiers count their own drawer without seeing what it should hold
  return daySummary(shop.id, query.date || istDate(), branchId);
});

export const POST = api({ roles, body: zCloseDay }, async ({ user, body }) => closeDay(user, body));
