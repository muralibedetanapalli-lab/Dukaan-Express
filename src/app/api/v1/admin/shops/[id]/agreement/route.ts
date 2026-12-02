import { z } from "zod";
import { api } from "@/server/http";
import { zAgreementDetails } from "@/lib/agreement-template";
import { prepareAgreement, saveAgreementDetails, sendAgreement } from "@/server/services/agreement";

/** Admin reviews a shop's agreement: prepare a draft, save its details, or verify and send it to the owner. */
export const POST = api(
  {
    roles: ["SUPER_ADMIN"],
    body: z.discriminatedUnion("action", [
      z.object({ action: z.literal("prepare") }),
      z.object({ action: z.literal("save"), details: zAgreementDetails }),
      z.object({ action: z.literal("send"), details: zAgreementDetails }),
    ]),
  },
  async ({ user, params, body }) => {
    switch (body.action) {
      case "prepare":
        return prepareAgreement(user, params.id);
      case "save":
        return saveAgreementDetails(user, params.id, body.details);
      case "send":
        await saveAgreementDetails(user, params.id, body.details);
        return sendAgreement(user, params.id, body.details);
    }
  },
);
