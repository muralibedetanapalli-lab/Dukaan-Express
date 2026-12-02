import { z } from "zod";
import { api } from "@/server/http";
import { resetCashierPassword, setCashierActive } from "@/server/services/billing";
import { moveCashier } from "@/server/services/branches";

export const POST = api(
  { roles: ["SHOP_OWNER"], body: z.object({ action: z.enum(["activate", "deactivate", "reset_password", "move"]), branch: z.string().max(40).optional() }) },
  async ({ user, params, body }) =>
    body.action === "move"
      ? moveCashier(user, params.id, body.branch ?? "main")
      : body.action === "reset_password"
        ? resetCashierPassword(user, params.id)
        : setCashierActive(user, params.id, body.action === "activate"),
);
