import { z } from "zod";
import { api } from "@/server/http";
import { resetCashierPassword, setCashierActive } from "@/server/services/billing";

export const POST = api(
  { roles: ["SHOP_OWNER"], body: z.object({ action: z.enum(["activate", "deactivate", "reset_password"]) }) },
  async ({ user, params, body }) =>
    body.action === "reset_password" ? resetCashierPassword(user, params.id) : setCashierActive(user, params.id, body.action === "activate"),
);
