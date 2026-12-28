import { api } from "@/server/http";
import { moveCash, myShift, openShift, zCashMove, zShiftOpen } from "@/server/services/shifts";

const roles: ("SHOP_OWNER" | "CASHIER")[] = ["SHOP_OWNER", "CASHIER"];

/** My shift: open it, and put cash in or take it out. */
export const GET = api({ roles }, async ({ user }) => myShift(user));
export const POST = api({ roles, body: zShiftOpen }, async ({ user, body }) => openShift(user, body));
export const PATCH = api({ roles, body: zCashMove }, async ({ user, body }) => moveCash(user, body));
