import { api } from "@/server/http";
import { createCashier, listCashiers, zCashier } from "@/server/services/billing";

export const GET = api({ roles: ["SHOP_OWNER"] }, async ({ user }) => listCashiers(user));
export const POST = api({ roles: ["SHOP_OWNER"], body: zCashier, rateLimit: { name: "cashier-create", limit: 20 } }, async ({ user, body }) =>
  createCashier(user, body),
);
