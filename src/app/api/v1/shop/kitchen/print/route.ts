import { z } from "zod";
import { api } from "@/server/http";
import { finishKotPrint, nextKotToPrint } from "@/server/services/restaurant";

/** The PC with the kitchen printer: say how the last ticket went (if any) and take the next one to print. */
export const POST = api(
  { roles: ["SHOP_OWNER", "CASHIER"], body: z.object({ done: z.object({ id: z.string().max(40), printed: z.boolean() }).optional() }) },
  async ({ user, body }) => {
    if (body.done) await finishKotPrint(user, body.done.id, body.done.printed);
    // After a failed print, wait for the next round rather than taking the same ticket straight back.
    return body.done && !body.done.printed ? { next: null } : { next: await nextKotToPrint(user) };
  },
);
