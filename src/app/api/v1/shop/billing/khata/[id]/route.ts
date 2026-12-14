import { z } from "zod";
import { api } from "@/server/http";
import { khataStatement, updateKhataCustomer, zKhataCustomer } from "@/server/services/khata";

/** A customer's statement (entries with the balance after each). */
export const GET = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user, params }) => khataStatement(user, params.id));
export const PATCH = api(
  { roles: ["SHOP_OWNER"], body: zKhataCustomer.partial().extend({ archived: z.boolean().optional() }) },
  async ({ user, params, body }) => updateKhataCustomer(user, params.id, body),
);
