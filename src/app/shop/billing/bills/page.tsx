import { getSessionUser } from "@/server/auth/session";
import { billingShopFor, istDate, listBills } from "@/server/services/billing";
import { BillsClient } from "./bills-client";

export const metadata = { title: "Bills" };
export const dynamic = "force-dynamic";

export default async function BillsPage({ searchParams }: { searchParams: Promise<{ date?: string; bill?: string }> }) {
  const sp = await searchParams;
  const user = (await getSessionUser())!;
  const shop = await billingShopFor(user);
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : istDate();
  const bills = await listBills(user, date);
  const a = shop.address;
  return (
    <BillsClient
      key={`${date}${sp.bill ?? ""}`}
      date={date}
      openId={sp.bill ?? null}
      today={istDate()}
      owner={user.role === "SHOP_OWNER"}
      shop={{
        id: shop.id,
        name: shop.name,
        phone: shop.contactPhone,
        gstin: shop.gstNumber,
        nonGst: shop.nonGst,
        footer: shop.receiptFooter,
        logoUrl: shop.logoUrl,
        address: a ? [a.line1, a.line2, `${a.city} ${a.pincode}`].filter(Boolean).join(", ") : "",
      }}
      bills={bills.map((b) => ({
        id: b.id,
        number: b.number,
        clientId: b.clientId,
        token: b.token,
        status: b.status,
        billedAt: b.billedAt.toISOString(),
        cashierName: b.cashierName ?? "",
        paymentMode: b.paymentMode,
        subtotal: b.subtotal,
        discount: b.discount,
        total: b.total,
        cashReceived: b.cashReceived,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        voidReason: b.voidReason,
        adjustReason: b.adjustReason,
        refunds: b.refunds.map((r) => ({ id: r.id, amount: r.amount, mode: r.paymentMode, reason: r.reason, by: r.approvedByName ?? "Owner", at: r.createdAt.toISOString(), lines: (r.lines as { billItemId: string; quantity: number }[] | null) ?? [] })),
        waiting: b.requests.map((r) => ({ id: r.id, kind: r.kind, amount: r.amount, by: r.requestedByName ?? "Staff", mine: r.requestedById === user.id }))[0] ?? null,
        items: b.items.map((i) => ({ id: i.id, tracked: !!(i.stockItemId || i.inventoryId), lineTotal: i.lineTotal, name: i.name, variant: i.variant, quantity: i.quantity, unitPrice: i.unitPrice })),
      }))}
    />
  );
}
