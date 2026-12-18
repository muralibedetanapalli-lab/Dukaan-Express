import { api } from "@/server/http";
import { removeTable, saveTable, zTable } from "@/server/services/restaurant";

export const PATCH = api({ roles: ["SHOP_OWNER"], body: zTable }, async ({ user, params, body }) => saveTable(user, params.id, body));
export const DELETE = api({ roles: ["SHOP_OWNER"] }, async ({ user, params }) => removeTable(user, params.id));
