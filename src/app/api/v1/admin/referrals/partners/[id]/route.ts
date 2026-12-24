import { z } from "zod";
import { api } from "@/server/http";
import { setReferrerStatus } from "@/server/services/referral";

export const PATCH = api(
  { roles: ["SUPER_ADMIN"], body: z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]), reason: z.string().trim().max(300).nullable().optional() }) },
  async ({ user, params, body }) => setReferrerStatus(user, params.id, body),
);
