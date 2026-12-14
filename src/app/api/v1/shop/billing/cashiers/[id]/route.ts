import { z } from "zod";
import { api } from "@/server/http";
import { resetCashierPassword, setCashierAccess, setCashierActive } from "@/server/services/billing";
import { moveCashier } from "@/server/services/branches";
import { STAFF_ACCESS } from "@/server/services/staff-access";

export const POST = api(
  {
    roles: ["SHOP_OWNER"],
    body: z.object({
      action: z.enum(["activate", "deactivate", "reset_password", "move", "access"]),
      branch: z.string().max(40).optional(),
      access: z.enum(STAFF_ACCESS).optional(),
    }),
  },
  async ({ user, params, body }) =>
    body.action === "move"
      ? moveCashier(user, params.id, body.branch ?? "main")
      : body.action === "access"
        ? setCashierAccess(user, params.id, body.access ?? "BILLING")
        : body.action === "reset_password"
          ? resetCashierPassword(user, params.id)
          : setCashierActive(user, params.id, body.action === "activate"),
);
