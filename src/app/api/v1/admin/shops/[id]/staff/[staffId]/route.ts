import { z } from "zod";
import { api } from "@/server/http";
import { setStaffPermissions, zPermissions } from "@/server/services/shop-staff";

/** Admin changes what a shop's staff login can do. */
export const POST = api({ roles: ["SUPER_ADMIN"], body: z.object({ action: z.literal("permissions"), permissions: zPermissions }) }, async ({ user, params, body }) =>
  setStaffPermissions(user, params.id, params.staffId, body.permissions),
);
