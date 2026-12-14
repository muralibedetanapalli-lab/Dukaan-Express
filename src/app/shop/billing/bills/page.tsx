import { getSessionUser } from "@/server/auth/session";
import { billingShopFor, istDate, listBills } from "@/server/services/billing";
import { BillsClient } from "./bills-client";

export const metadata = { title: "Bills" };
export const dynamic = "force-dynamic";

export default async function BillsPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const sp = await searchParams;
  const user = (await getSessionUser())!;
  const shop = await billingShopFor(user);
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : istDate();
  const bills = await listBills(user, date);
  const a = shop.address;
  return (
    <BillsClient
      date={date}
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
        items: b.items.map((i) => ({ name: i.name, variant: i.variant, quantity: i.quantity, unitPrice: i.unitPrice })),
      }))}
    />
  );
}
