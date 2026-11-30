import { api } from "@/server/http";
import { addExpense, zExpense } from "@/server/services/billing";

const roles: ("SHOP_OWNER" | "CASHIER")[] = ["SHOP_OWNER", "CASHIER"];

export const POST = api({ roles, body: zExpense }, async ({ user, body }) => addExpense(user, body));
