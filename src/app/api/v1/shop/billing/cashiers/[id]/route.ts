import { z } from "zod";
import { api } from "@/server/http";
import { resetCashierPassword, setCashierAccess, setCashierActive } from "@/server/services/billing";
import { moveCashier } from "@/server/services/branches";
import { STAFF_ACCESS } from "@/lib/staff-permissions";
import { setStaffPermissions, zPermissions } from "@/server/services/shop-staff";
import { badRequest } from "@/server/errors";

export const POST = api(
  {
    roles: ["SHOP_OWNER"],
    body: z.object({
      action: z.enum(["activate", "deactivate", "reset_password", "move", "access", "permissions"]),
      branch: z.string().max(40).optional(),
      access: z.enum(STAFF_ACCESS).optional(),
      permissions: zPermissions.optional(),
    }),
  },
  async ({ user, params, body }) => {
    if (body.action === "permissions") {
      if (!body.permissions) throw badRequest("Choose what this person can do");
      return setStaffPermissions(user, null, params.id, body.permissions);
    }
    return body.action === "move"
      ? moveCashier(user, params.id, body.branch ?? "main")
      : body.action === "access"
        ? setCashierAccess(user, params.id, body.access ?? "BILLING")
        : body.action === "reset_password"
          ? resetCashierPassword(user, params.id)
          : setCashierActive(user, params.id, body.action === "activate");
  },
);
