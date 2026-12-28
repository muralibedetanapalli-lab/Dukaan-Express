import { api } from "@/server/http";
import { saveDeviceEvents, zDeviceEvents } from "@/server/services/bill-control";

/** Things that happen only on the counter's device (holds removed, reprints…). Safe to send twice. */
export const POST = api({ roles: ["SHOP_OWNER", "CASHIER"], body: zDeviceEvents, rateLimit: { name: "bill-events", limit: 120 } }, async ({ user, body }) => saveDeviceEvents(user, body));
