import { toast } from "sonner";
import { errorMessage } from "@/lib/api-client";
import { canPrintDirect, loadPrinter, printBytes } from "./printer";
import { ascii, printReceiptInBrowser, receiptEscPos, toBase64, type Line } from "./receipt";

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

/** The kitchen printer chosen on this PC, or null (tickets then use the normal print screen). */
const kitchenPrinter = () => (canPrintDirect() ? loadPrinter().kitchen : null);
export const kotPrintsItself = () => !!kitchenPrinter()?.auto;

/** ESC/POS bytes for a ticket. Dots become dashes: thermal printers only know plain letters. */
export const kotEscPos = (k: KotPrint) => receiptEscPos(kotLines(k).map((l) => ({ ...l, text: ascii(l.text.replace(/·/g, "-")) })));

/** Window event: a ticket was just sent from this PC, so print it without waiting for the next check. */
export const KOT_SENT = "dx-kot-sent";

/** How this PC's kitchen printing is going, for Printer & settings. */
export type KotStation = { checkedAt: number | null; printed: string | null; problem: string | null };
export const NOT_CHECKED: KotStation = { checkedAt: null, printed: null, problem: null };
let station = NOT_CHECKED;
const watchers = new Set<() => void>();
export const kotStation = () => station;
export function setKotStation(change: Partial<KotStation>) {
  station = { ...station, ...change };
  watchers.forEach((w) => w());
}
export function watchKotStation(w: () => void) {
  watchers.add(w);
  return () => void watchers.delete(w);
}

/** Print on this PC's kitchen printer; throws when it can't. */
export async function printTicket(k: KotPrint) {
  const to = kitchenPrinter();
  if (!to) throw new Error("Choose the kitchen printer in Printer & settings.");
  await printBytes(to.address, toBase64(kotEscPos(k)));
}

export async function printKot(k: KotPrint) {
  if (!kitchenPrinter()) return printReceiptInBrowser(kotLines(k), 58, null, 28);
  try {
    await printTicket(k);
  } catch (e) {
    toast.error(`KOT ${k.number} didn't print: ${errorMessage(e)}`, { duration: 20000, action: { label: "Try again", onClick: () => void printKot(k) } });
  }
}
