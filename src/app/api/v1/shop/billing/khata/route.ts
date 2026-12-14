import { api } from "@/server/http";
import { billingScope } from "@/server/services/branches";
import { createKhataCustomer, khataCustomers, zKhataCustomer } from "@/server/services/khata";

const roles: ("SHOP_OWNER" | "CASHIER")[] = ["SHOP_OWNER", "CASHIER"];

/** Everyone on the shop's khata, most owed first. */
export const GET = api({ roles }, async ({ user }) => khataCustomers((await billingScope(user)).shop.id));
export const POST = api({ roles, body: zKhataCustomer }, async ({ user, body }) => createKhataCustomer(user, body));
