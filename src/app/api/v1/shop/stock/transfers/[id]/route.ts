import { z } from "zod";
import { api } from "@/server/http";
import { cancelTransfer, receiveTransfer, zReceive } from "@/server/services/branches";

/** receive: the receiving branch (owner or its cashier) confirms what arrived. cancel: the owner calls it back. */
export const POST = api(
  { roles: ["SHOP_OWNER", "CASHIER"], body: z.discriminatedUnion("action", [zReceive.extend({ action: z.literal("receive") }), z.object({ action: z.literal("cancel") })]) },
  async ({ user, params, body }) => (body.action === "receive" ? receiveTransfer(user, params.id, body) : cancelTransfer(user, params.id)),
);
