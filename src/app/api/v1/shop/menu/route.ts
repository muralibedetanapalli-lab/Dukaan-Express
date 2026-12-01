import { api } from "@/server/http";
import { addMenuItem, zMenuItem } from "@/server/services/stock";

export const POST = api({ roles: ["SHOP_OWNER"], body: zMenuItem }, async ({ user, body }) => addMenuItem(user, body));
