import { api } from "@/server/http";
import { deleteExpense } from "@/server/services/billing";

export const DELETE = api({ roles: ["SHOP_OWNER"] }, async ({ user, params }) => deleteExpense(user, params.id));
