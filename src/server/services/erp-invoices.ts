import "server-only";

/**
 * Invoices Veloft (the company behind Dukaan Express) raised to a shop in Veloft One, its ERP.
 * Read live from the ERP (server to server, the shared ERP_API_KEY), so a payment posted there shows here at once.
 * ERP contract: GET {ERP_URL}/api/integrations/dukaan/shop-invoices?shopId=&ownerId= and …/<id>/pdf.
 */

export type ErpInvoiceStatus = "UNPAID" | "PARTIAL" | "PAID" | "CANCELLED";

export interface ErpInvoice {
  id: string;
  number: string;
  label: string;
  docType: string;
  date: string;
  dueDate: string | null;
  total: number;
  amountPaid: number;
  balance: number;
  status: ErpInvoiceStatus;
  paidOn: string | null;
  lines: { description: string; periodFrom: string | null; periodTo: string | null; amount: number }[];
}

type ShopRef = { id: string; ownerId: string | null };

function erp(path: string, shop: ShopRef) {
  const base = process.env.ERP_URL?.trim();
  const key = process.env.ERP_API_KEY?.trim();
  if (!base || !key) return null;
  const url = new URL(path, base);
  url.searchParams.set("shopId", shop.id);
  if (shop.ownerId) url.searchParams.set("ownerId", shop.ownerId);
  return { url, init: { headers: { Authorization: `Bearer ${key}` }, cache: "no-store" as const, signal: AbortSignal.timeout(10_000) } };
}

/** The shop's invoices, newest first. `error` is set when the ERP can't be reached (the page says so instead of failing). */
export async function erpInvoicesFor(shop: ShopRef): Promise<{ items: ErpInvoice[]; error: string | null }> {
  const req = erp("/api/integrations/dukaan/shop-invoices", shop);
  if (!req) return { items: [], error: null };
  try {
    const res = await fetch(req.url, req.init);
    if (!res.ok) return { items: [], error: `Invoices are not available right now (${res.status}). Please try again later.` };
    const body = (await res.json()) as { data?: { items?: ErpInvoice[] } };
    return { items: body.data?.items ?? [], error: null };
  } catch {
    return { items: [], error: "Invoices are not available right now. Please try again later." };
  }
}

/** PDF of one of the shop's invoices, or null when it isn't the shop's / the ERP is unavailable. */
export async function erpInvoicePdf(shop: ShopRef, invoiceId: string): Promise<{ bytes: ArrayBuffer; filename: string } | null> {
  const req = erp(`/api/integrations/dukaan/shop-invoices/${encodeURIComponent(invoiceId)}/pdf`, shop);
  if (!req) return null;
  try {
    const res = await fetch(req.url, req.init);
    if (!res.ok) return null;
    const filename = res.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "invoice.pdf";
    return { bytes: await res.arrayBuffer(), filename };
  } catch {
    return null;
  }
}

export interface ErpReceipt {
  id: string; // <payment id>:<invoice id>
  number: string;
  date: string; // YYYY-MM-DD
  invoiceNumber: string;
  description: string;
  amount: number; // with GST
  net: number; // before GST, without yearly plans, less refunds
}

/**
 * Money received from the shop, for referral commission on custom deals.
 * ERP contract: GET {ERP_URL}/api/integrations/dukaan/shop-receipts?shopId=&ownerId=.
 */
export async function erpReceiptsFor(shop: ShopRef): Promise<{ items: ErpReceipt[]; voidedPaymentIds: string[]; error: string | null }> {
  const none = { items: [], voidedPaymentIds: [] };
  const req = erp("/api/integrations/dukaan/shop-receipts", shop);
  if (!req) return { ...none, error: "Veloft One isn't connected (ERP_URL and ERP_API_KEY)" };
  try {
    const res = await fetch(req.url, req.init);
    if (!res.ok) return { ...none, error: `Veloft One answered ${res.status}` };
    const data = ((await res.json()) as { data?: { items: ErpReceipt[]; voidedPaymentIds: string[] } }).data;
    if (!data?.items || !data.voidedPaymentIds) return { ...none, error: "Veloft One sent an unexpected answer" };
    return { ...data, error: null };
  } catch {
    return { ...none, error: "Veloft One can't be reached right now" };
  }
}
