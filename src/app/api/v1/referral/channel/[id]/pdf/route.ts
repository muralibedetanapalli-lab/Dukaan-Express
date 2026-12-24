import { api } from "@/server/http";
import { channelPdf } from "@/server/services/channel";

/** The agreement as a PDF: the partner's own, or for the admin a preview until it is signed. */
export const GET = api({ roles: ["REFERRER", "SHOP_OWNER", "DEALER", "SUPER_ADMIN"], raw: true }, async ({ user, params }) => {
  const { pdf, filename } = await channelPdf(user, params.id);
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${filename}"`, "Cache-Control": "private, no-store" } });
});
