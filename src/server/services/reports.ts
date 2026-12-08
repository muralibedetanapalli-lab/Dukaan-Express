import "server-only";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { format } from "date-fns";
import { db } from "@/server/db";
import { badRequest } from "@/server/errors";
import { STATUS_META, type OrderStatusKey } from "@/lib/order-status";
import type { OrderStatus } from "@/generated/prisma/client";

export const REPORT_TYPES = ["daily-sales", "monthly-sales", "shop-sales", "product-sales", "commission", "orders", "delivery", "customers"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export type ReportFormat = "csv" | "xlsx" | "pdf";

export interface Table {
  title: string;
  columns: { key: string; label: string; money?: boolean }[];
  rows: Record<string, string | number | null>[];
}

/** Set on a row (any truthy value) to print it in bold, e.g. a Total row. Not a column. */
export const BOLD = "__bold";

const SALE_EXCLUDED: OrderStatus[] = ["CANCELLED", "SHOP_REJECTED", "PAYMENT_PENDING", "CREATED", "REFUNDED", "REFUND_PENDING"];
const rupees = (p: number) => Math.round(p) / 100;

export async function buildReport(type: ReportType, from: Date, to: Date, shopId?: string): Promise<Table> {
  const range = { gte: from, lte: to };
  const shopFilter = shopId ? { shopId } : {};
  switch (type) {
    case "daily-sales":
    case "monthly-sales": {
      const orders = await db.order.findMany({
        where: { createdAt: range, status: { notIn: SALE_EXCLUDED }, ...shopFilter },
        select: { createdAt: true, total: true, subtotal: true, couponDiscount: true, deliveryFee: true, taxAmount: true, commissionAmount: true },
      });
      const fmt = type === "daily-sales" ? "yyyy-MM-dd" : "yyyy-MM";
      const map = new Map<string, Record<string, number>>();
      for (const o of orders) {
        const k = format(o.createdAt, fmt);
        const v = map.get(k) ?? { orders: 0, gross: 0, discounts: 0, delivery: 0, tax: 0, total: 0, commission: 0 };
        v.orders++;
        v.gross += o.subtotal;
        v.discounts += o.couponDiscount;
        v.delivery += o.deliveryFee;
        v.tax += o.taxAmount;
        v.total += o.total;
        v.commission += o.commissionAmount;
        map.set(k, v);
      }
      return {
        title: type === "daily-sales" ? "Daily sales" : "Monthly sales",
        columns: [
          { key: "period", label: type === "daily-sales" ? "Date" : "Month" },
          { key: "orders", label: "Orders" },
          { key: "gross", label: "Item sales (₹)", money: true },
          { key: "discounts", label: "Coupon discounts (₹)", money: true },
          { key: "delivery", label: "Delivery fees (₹)", money: true },
          { key: "tax", label: "Tax (₹)", money: true },
          { key: "total", label: "Order value (₹)", money: true },
          { key: "commission", label: "Commission (₹)", money: true },
        ],
        rows: [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, v]) => ({ period, ...v })),
      };
    }
    case "shop-sales": {
      const grouped = await db.order.groupBy({
        by: ["shopId"],
        where: { createdAt: range, status: { notIn: SALE_EXCLUDED }, ...shopFilter },
        _count: true,
        _sum: { total: true, subtotal: true, commissionAmount: true, shopEarning: true },
      });
      const shops = await db.shop.findMany({ where: { id: { in: grouped.map((g) => g.shopId) } }, select: { id: true, name: true } });
      const name = new Map(shops.map((s) => [s.id, s.name]));
      return {
        title: "Shop-wise sales",
        columns: [
          { key: "shop", label: "Shop" },
          { key: "orders", label: "Orders" },
          { key: "gross", label: "Item sales (₹)", money: true },
          { key: "total", label: "Order value (₹)", money: true },
          { key: "commission", label: "Commission (₹)", money: true },
          { key: "earning", label: "Shop earning (₹)", money: true },
        ],
        rows: grouped
          .map((g) => ({
            shop: name.get(g.shopId) ?? g.shopId,
            orders: g._count,
            gross: g._sum.subtotal ?? 0,
            total: g._sum.total ?? 0,
            commission: g._sum.commissionAmount ?? 0,
            earning: g._sum.shopEarning ?? 0,
          }))
          .sort((a, b) => b.total - a.total),
      };
    }
    case "product-sales": {
      const grouped = await db.orderItem.groupBy({
        by: ["productId", "productName"],
        where: { order: { createdAt: range, status: { notIn: SALE_EXCLUDED }, ...shopFilter } },
        _sum: { quantity: true, lineTotal: true },
        _count: true,
        orderBy: { _sum: { lineTotal: "desc" } },
      });
      return {
        title: "Product-wise sales",
        columns: [
          { key: "product", label: "Product" },
          { key: "orders", label: "Orders" },
          { key: "units", label: "Units sold" },
          { key: "revenue", label: "Revenue (₹)", money: true },
        ],
        rows: grouped.map((g) => ({ product: g.productName, orders: g._count, units: g._sum.quantity ?? 0, revenue: g._sum.lineTotal ?? 0 })),
      };
    }
    case "commission": {
      const rows = await db.commission.findMany({
        where: { createdAt: range, ...shopFilter },
        include: { order: { select: { orderNumber: true } }, bulkOrder: { select: { number: true } }, shop: { select: { name: true } }, settlement: { select: { status: true } } },
        orderBy: { createdAt: "asc" },
      });
      return {
        title: "Commission report",
        columns: [
          { key: "date", label: "Date" },
          { key: "order", label: "Order" },
          { key: "shop", label: "Shop" },
          { key: "base", label: "Base (₹)", money: true },
          { key: "rate", label: "Rate %" },
          { key: "commission", label: "Commission (₹)", money: true },
          { key: "earning", label: "Shop earning (₹)", money: true },
          { key: "settlement", label: "Settlement" },
        ],
        rows: rows.map((c) => ({
          date: format(c.createdAt, "yyyy-MM-dd"),
          order: c.order?.orderNumber ?? (c.bulkOrder ? `${c.bulkOrder.number} (bulk)` : ""),
          shop: c.shop.name,
          base: c.baseAmount,
          rate: c.rateBps / 100,
          commission: c.amount,
          earning: c.shopEarning,
          settlement: c.settlement?.status ?? "UNSETTLED",
        })),
      };
    }
    case "orders": {
      const rows = await db.order.findMany({
        where: { createdAt: range, ...shopFilter },
        include: { shop: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
        take: 20000,
      });
      return {
        title: "Orders report",
        columns: [
          { key: "date", label: "Placed at" },
          { key: "order", label: "Order" },
          { key: "shop", label: "Shop" },
          { key: "customer", label: "Customer" },
          { key: "status", label: "Status" },
          { key: "payment", label: "Payment" },
          { key: "total", label: "Total (₹)", money: true },
        ],
        rows: rows.map((o) => ({
          date: format(o.createdAt, "yyyy-MM-dd HH:mm"),
          order: o.orderNumber,
          shop: o.shop.name,
          customer: o.contactName,
          status: STATUS_META[o.status as OrderStatusKey].label,
          payment: `${o.paymentMethod} / ${o.paymentStatus}`,
          total: o.total,
        })),
      };
    }
    case "delivery": {
      const rows = await db.shipment.findMany({
        where: { createdAt: range, ...(shopId ? { order: { shopId } } : {}) },
        include: {
          order: { select: { orderNumber: true, deliveredAt: true, packedAt: true, shop: { select: { name: true } } } },
          rider: { select: { user: { select: { name: true } } } },
        },
        orderBy: { createdAt: "asc" },
      });
      return {
        title: "Delivery report",
        columns: [
          { key: "order", label: "Order" },
          { key: "shop", label: "Shop" },
          { key: "mode", label: "Delivered by" },
          { key: "rider", label: "Rider" },
          { key: "status", label: "Status" },
          { key: "attempts", label: "Riders assigned" },
          { key: "failed", label: "Failed deliveries" },
          { key: "minutes", label: "Packed → delivered (min)" },
          { key: "riderFee", label: "Rider fee (₹)", money: true },
        ],
        rows: rows.map((s) => ({
          order: s.order.orderNumber,
          shop: s.order.shop.name,
          mode: s.mode === "OWN" ? "Shop" : s.mode === "SELF_BOOKED" ? "Shop-booked" : "Rider",
          rider: s.rider?.user.name ?? null,
          status: s.status,
          attempts: s.attempts,
          failed: s.failedDeliveryCount,
          minutes: s.order.deliveredAt && s.order.packedAt ? Math.round((s.order.deliveredAt.getTime() - s.order.packedAt.getTime()) / 60000) : null,
          riderFee: s.riderFee,
        })),
      };
    }
    case "customers": {
      const customers = await db.customer.findMany({
        where: { createdAt: { lte: to } },
        include: { user: true, orders: { where: { status: { notIn: SALE_EXCLUDED } }, select: { total: true, createdAt: true } } },
        take: 20000,
      });
      return {
        title: "Customer report",
        columns: [
          { key: "name", label: "Name" },
          { key: "phone", label: "Phone" },
          { key: "email", label: "Email" },
          { key: "joined", label: "Joined" },
          { key: "orders", label: "Orders" },
          { key: "spend", label: "Lifetime spend (₹)", money: true },
          { key: "last", label: "Last order" },
          { key: "status", label: "Status" },
        ],
        rows: customers.map((c) => ({
          name: c.user.name ?? "",
          phone: c.user.phone ?? "",
          email: c.user.email ?? "",
          joined: format(c.createdAt, "yyyy-MM-dd"),
          orders: c.orders.length,
          spend: c.orders.reduce((s, o) => s + o.total, 0),
          last: c.orders.length ? format(c.orders.reduce((m, o) => (o.createdAt > m ? o.createdAt : m), c.orders[0].createdAt), "yyyy-MM-dd") : "",
          status: c.user.status,
        })),
      };
    }
    default:
      throw badRequest("Unknown report type");
  }
}

function cellValue(t: Table, row: Record<string, string | number | null>, key: string) {
  const col = t.columns.find((c) => c.key === key)!;
  const v = row[key];
  if (col.money && typeof v === "number") return rupees(v);
  return v ?? "";
}

export function toCsv(t: Table) {
  const esc = (v: unknown) => {
    let s = String(v ?? "");
    // Neutralise spreadsheet formula injection.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [t.columns.map((c) => esc(c.label)).join(",")];
  for (const r of t.rows) lines.push(t.columns.map((c) => esc(cellValue(t, r, c.key))).join(","));
  return "﻿" + lines.join("\n");
}

/** One sheet per table. */
export async function toXlsx(input: Table | Table[], subtitle: string) {
  const tables = Array.isArray(input) ? input : [input];
  const wb = new ExcelJS.Workbook();
  wb.creator = "Dukaan Express";
  const used = new Set<string>();
  for (const t of tables) {
    // Sheet names: at most 31 characters, no []:*?/\ and unique.
    let name = t.title.replace(/[[\]:*?/\\]/g, " ").slice(0, 30) || "Sheet";
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${name.slice(0, 27)} ${k}`;
    used.add(name.toLowerCase());
    const ws = wb.addWorksheet(name);
    ws.addRow([t.title]).font = { bold: true, size: 14 };
    ws.addRow([subtitle]).font = { italic: true, color: { argb: "FF666666" } };
    ws.addRow([]);
    const header = ws.addRow(t.columns.map((c) => c.label));
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF15803D" } }));
    for (const r of t.rows) {
      const row = ws.addRow(t.columns.map((c) => cellValue(t, r, c.key)));
      if (r[BOLD]) row.font = { bold: true };
    }
    t.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = Math.min(40, Math.max(12, c.label.length + 4, ...t.rows.map((r) => String(r[c.key] ?? "").length + 2)));
      if (c.money) col.numFmt = "#,##0.00";
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Tables one after another; with several, each gets its own heading and `heading` titles the document. */
export async function toPdf(input: Table | Table[], subtitle: string, opts: { heading?: string; portrait?: boolean } = {}) {
  const tables = Array.isArray(input) ? input : [input];
  const many = tables.length > 1;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pageSize: [number, number] = opts.portrait ? [595, 842] : [842, 595]; // A4
  const margin = 32;
  const width = pageSize[0] - margin * 2;
  // StandardFonts are WinAnsi — strip characters they cannot encode (e.g. ₹).
  const safe = (s: string) => s.replace(/₹/g, "Rs").replace(/[^ -~]/g, "");
  const clip = (s: string, w: number, f = font, size = 8) => {
    let out = safe(s);
    while (out.length > 1 && f.widthOfTextAtSize(out, size) > w - 4) out = out.slice(0, -2) + ".";
    return out;
  };
  let page = pdf.addPage(pageSize);
  let y = pageSize[1] - margin;
  const newPage = () => {
    page = pdf.addPage(pageSize);
    y = pageSize[1] - margin;
  };
  page.drawText(safe(opts.heading ?? tables[0].title), { x: margin, y, size: 16, font: bold });
  y -= 16;
  page.drawText(safe(subtitle), { x: margin, y, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
  y -= 20;
  for (const t of tables) {
    const colW = width / t.columns.length;
    // Numbers line up on the right, text on the left.
    const right = t.columns.map((c) => c.money || t.rows.some((r) => typeof r[c.key] === "number"));
    const cell = (text: string, i: number, f: PDFFont, color = rgb(0, 0, 0), dy = 0) => {
      const s = clip(text, colW, f);
      const x = right[i] ? margin + (i + 1) * colW - 3 - f.widthOfTextAtSize(s, 8) : margin + i * colW + 3;
      page.drawText(s, { x, y: y - dy, size: 8, font: f, color });
    };
    const header = () => {
      page.drawRectangle({ x: margin, y: y - 14, width, height: 16, color: rgb(0.08, 0.5, 0.24) });
      t.columns.forEach((c, i) => cell(c.label, i, bold, rgb(1, 1, 1), 10));
      y -= 25;
    };
    if (many) {
      if (y < margin + 70) newPage();
      page.drawText(safe(t.title), { x: margin, y, size: 11, font: bold });
      y -= 16;
    }
    header();
    for (const [idx, r] of t.rows.entries()) {
      if (y < margin + 14) {
        newPage();
        header();
      }
      if (idx % 2 === 0) page.drawRectangle({ x: margin, y: y - 4, width, height: 13, color: rgb(0.95, 0.97, 0.95) });
      t.columns.forEach((c, i) => {
        const v = cellValue(t, r, c.key);
        const text = typeof v === "number" && c.money ? v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v);
        cell(text, i, r[BOLD] ? bold : font);
      });
      y -= 13;
    }
    if (!t.rows.length) {
      page.drawText("No data for the selected period.", { x: margin, y, size: 10, font });
      y -= 13;
    }
    y -= 14;
  }
  return Buffer.from(await pdf.save());
}
