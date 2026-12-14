import { api } from "@/server/http";
import { addKhataEntry, zKhataEntry } from "@/server/services/khata";

/** Payment received (anyone at the counter) or credit written in by hand (owner). */
export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zKhataEntry }, async ({ user, params, body }) => addKhataEntry(user, params.id, body));
