import { z } from "zod";
import { api } from "@/server/http";
import { closeShift, reviewShift, zShiftClose } from "@/server/services/shifts";

const roles: ("SHOP_OWNER" | "CASHIER")[] = ["SHOP_OWNER", "CASHIER"];

/** Count the drawer and close the shift. */
export const POST = api({ roles, body: zShiftClose }, async ({ user, params, body }) => closeShift(user, params.id, body));
/** A manager or the owner has looked at it. */
export const PATCH = api({ roles, body: z.object({ note: z.string().trim().max(200).nullable().optional() }) }, async ({ user, params, body }) => reviewShift(user, params.id, body.note ?? null));
