import { printReceiptInBrowser, type Line } from "./receipt";

/** What a kitchen order ticket carries (see restaurant.ts `kotTicket`). */
export type KotPrint = {
  shopName: string;
  branchName: string;
  number: number;
  tableName: string;
  at: string;
  by: string | null;
  items: { name: string; quantity: number; note: string | null; cancelled?: boolean }[];
};

const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""));

/** A kitchen ticket: big KOT number and table, then quantity × item with notes. No prices. */
export function kotLines(k: KotPrint): Line[] {
  const at = new Date(k.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
  return [
    { text: "KITCHEN ORDER", align: "center", bold: true },
    { text: `KOT ${k.number}`, align: "center", bold: true, big: true },
    { text: k.tableName, align: "center", bold: true, big: true },
    { text: `${at}${k.by ? ` · ${k.by}` : ""}`, align: "center" },
    { text: "-".repeat(28) },
    ...k.items.flatMap((i) => [
      { text: `${qty(i.quantity)} x ${i.name}${i.cancelled ? " (CANCELLED)" : ""}`, bold: true },
      ...(i.note ? [{ text: `   > ${i.note}` }] : []),
    ]),
    { text: "-".repeat(28) },
    { text: k.branchName ? `${k.shopName} · ${k.branchName}` : k.shopName, align: "center" },
  ];
}

export const printKot = (k: KotPrint) => printReceiptInBrowser(kotLines(k));
