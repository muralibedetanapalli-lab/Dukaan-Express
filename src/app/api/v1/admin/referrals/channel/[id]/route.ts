import { z } from "zod";
import { api } from "@/server/http";
import { zChannelDetails } from "@/lib/referral";
import { closeChannel, saveChannelDetails, sendChannelAgreement } from "@/server/services/channel";

/** Save the agreement details, send the agreement for signing, or close (decline an application, end an appointment). */
export const POST = api(
  {
    roles: ["SUPER_ADMIN"],
    body: z.discriminatedUnion("action", [
      z.object({ action: z.literal("save"), details: zChannelDetails }),
      z.object({ action: z.literal("send"), details: zChannelDetails }),
      z.object({ action: z.literal("close"), reason: z.string().trim().min(3, "Give a reason").max(300) }),
    ]),
  },
  async ({ user, params, body }) =>
    body.action === "save" ? saveChannelDetails(user, params.id, body.details) : body.action === "send" ? sendChannelAgreement(user, params.id, body.details) : closeChannel(user, params.id, body.reason),
);
