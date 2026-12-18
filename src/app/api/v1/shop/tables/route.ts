import { z } from "zod";
import { api } from "@/server/http";
import { addTables, saveTable, tableFloor, zTable, zTableBatch } from "@/server/services/restaurant";

export const GET = api({ roles: ["SHOP_OWNER", "CASHIER"] }, async ({ user }) => tableFloor(user));

/** One table, or several at once ({ batch: { prefix, from, count, area, seats } }). */
export const POST = api(
  { roles: ["SHOP_OWNER"], body: z.union([z.object({ batch: zTableBatch }), zTable]) },
  async ({ user, body }) => ("batch" in body ? addTables(user, body.batch) : saveTable(user, null, body)),
);
