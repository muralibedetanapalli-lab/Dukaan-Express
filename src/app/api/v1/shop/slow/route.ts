import { z } from "zod";
import { api } from "@/server/http";
import { audit } from "@/server/services/audit";

const zNote = z.object({
  id: z.string().max(300),
  at: z.coerce.date(),
  what: z.enum(["page", "request"]),
  path: z.string().max(200),
  ms: z.number().int().min(0).max(86_400_000),
  done: z.boolean(),
  online: z.boolean(),
  net: z.string().max(20).nullable(),
});

/** Slow moments noted by the Partner app, kept in the audit log to find out why screens hang. */
export const POST = api(
  { roles: ["SHOP_OWNER", "CASHIER"], body: z.object({ notes: z.array(zNote).min(1).max(20) }), rateLimit: { name: "slow-notes", limit: 10 } },
  async ({ req, user, body }) => {
    const notes = body.notes.map(({ id: _id, ...n }) => n);
    await audit({ id: user.id, role: user.role }, "APP_SLOW", "App", null, { after: { notes, app: /DukaanApp\//.test(req.headers.get("user-agent") ?? "") } });
    return { ok: true };
  },
);
