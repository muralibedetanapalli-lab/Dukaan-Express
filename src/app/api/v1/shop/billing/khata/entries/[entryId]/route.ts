import { api } from "@/server/http";
import { deleteKhataEntry } from "@/server/services/khata";

export const DELETE = api({ roles: ["SHOP_OWNER"] }, async ({ user, params }) => deleteKhataEntry(user, params.entryId));
