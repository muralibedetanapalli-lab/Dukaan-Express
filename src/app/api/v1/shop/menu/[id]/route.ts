import { api } from "@/server/http";
import { deleteMenuItem, updateMenuItem, zMenuItemUpdate } from "@/server/services/stock";

export const PATCH = api({ roles: ["SHOP_OWNER"], body: zMenuItemUpdate }, async ({ user, params, body }) => updateMenuItem(user, params.id, body));
export const DELETE = api({ roles: ["SHOP_OWNER"] }, async ({ user, params }) => deleteMenuItem(user, params.id));
