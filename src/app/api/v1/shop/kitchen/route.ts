import { api } from "@/server/http";
import { kitchenBoard } from "@/server/services/restaurant";

export const GET = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user }) => kitchenBoard(user));
