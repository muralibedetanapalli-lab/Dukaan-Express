import { api } from "@/server/http";
import { sendChannelCode } from "@/server/services/channel";

/** Email a one-time code to sign the Channel Partner agreement. */
export const POST = api({ roles: ["REFERRER", "SHOP_OWNER"], rateLimit: { name: "channel-code", limit: 5 } }, async ({ user }) => sendChannelCode(user));
