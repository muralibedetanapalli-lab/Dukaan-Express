import { api } from "@/server/http";
import { applyForChannel, withdrawChannel, zChannelApply } from "@/server/services/channel";

/** Apply to become a Regional Channel Partner. */
export const POST = api({ roles: ["REFERRER", "SHOP_OWNER", "DEALER"], body: zChannelApply, rateLimit: { name: "channel-apply", limit: 10 } }, async ({ user, body }) => applyForChannel(user, body));

/** Withdraw the application. */
export const DELETE = api({ roles: ["REFERRER", "SHOP_OWNER", "DEALER"] }, async ({ user }) => withdrawChannel(user));
