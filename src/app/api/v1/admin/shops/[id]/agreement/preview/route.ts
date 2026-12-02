import { api } from "@/server/http";
import { previewAgreementPdf } from "@/server/services/agreement";

/** The draft agreement as it would be sent (opens in the browser). */
export const GET = api({ roles: ["SUPER_ADMIN"], raw: true }, async ({ user, params }) => {
  const { pdf, filename } = await previewAgreementPdf(user, params.id);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
});
