import { z } from "zod";
import { api } from "@/server/http";
import { istDate, listBills, syncBills, zBillSync } from "@/server/services/billing";

const roles: ("SHOP_OWNER" | "CASHIER")[] = ["SHOP_OWNER", "CASHIER"];

/** Bills made on the device (possibly while offline). Safe to send the same bill again. */
export const POST = api({ roles, body: zBillSync, rateLimit: { name: "bill-sync", limit: 120 } }, async ({ user, body }) => syncBills(user, body.bills));

export const GET = api({ roles, query: z.object({ date: z.string().optional() }) }, async ({ user, query }) => listBills(user, query.date || istDate()));
