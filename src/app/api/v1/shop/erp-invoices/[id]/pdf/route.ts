import { NextResponse } from "next/server";
import { getSessionUser } from "@/server/auth/session";
import { activeShopFor } from "@/server/services/inventory";
import { erpInvoicePdf } from "@/server/services/erp-invoices";

/** Download an invoice Veloft raised to the owner's current shop (fetched from Veloft One). */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || user.role !== "SHOP_OWNER") return NextResponse.json({ error: { code: "FORBIDDEN", message: "Sign in as the shop owner" } }, { status: 403 });
  const { shop } = await activeShopFor(user);
  const { id } = await ctx.params;
  const pdf = await erpInvoicePdf({ id: shop.id, ownerId: shop.ownerId }, id);
  if (!pdf) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Invoice not found" } }, { status: 404 });
  return new Response(pdf.bytes, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${pdf.filename.replace(/"/g, "")}"`, "Cache-Control": "no-store" } });
}
