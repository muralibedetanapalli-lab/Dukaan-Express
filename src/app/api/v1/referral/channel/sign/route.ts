import { api } from "@/server/http";
import { signChannel, zChannelSign } from "@/server/services/channel";

export const POST = api({ roles: ["REFERRER", "SHOP_OWNER", "DEALER"], body: zChannelSign, rateLimit: { name: "channel-sign", limit: 10 } }, async ({ user, body, ip, req }) => signChannel(user, body, { ip, userAgent: req.headers.get("user-agent") }));
