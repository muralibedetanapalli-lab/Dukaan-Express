import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { BOLD, toPdf, toXlsx, type Table } from "@/server/services/reports";

const tables: Table[] = [
  { title: "Summary", columns: [{ key: "what", label: "" }, { key: "amount", label: "Amount (₹)", money: true }], rows: [{ what: "Sales", amount: 123450 }, { what: "Profit", amount: -500, [BOLD]: 1 }] },
  { title: "Day by day", columns: [{ key: "date", label: "Date" }, { key: "bills", label: "Bills" }], rows: Array.from({ length: 80 }, (_, i) => ({ date: `2026-01-${i}`, bills: i })) },
  { title: "Expenses by type", columns: [{ key: "category", label: "Type" }], rows: [] },
];

describe("report files", () => {
  it("Excel: one sheet per table, money in rupees, bold total rows", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await toXlsx(tables, "Shop · today")) as never);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Summary", "Day by day", "Expenses by type"]);
    const s = wb.getWorksheet("Summary")!;
    expect(s.getRow(4).values).toEqual([undefined, "", "Amount (₹)"]);
    expect(s.getRow(5).getCell(2).value).toBe(1234.5);
    expect(s.getRow(6).font?.bold).toBe(true);
    expect(wb.getWorksheet("Day by day")!.rowCount).toBe(4 + 80);
  });

  it("PDF: several sections flow onto more pages; a single table still works", async () => {
    const many = await PDFDocument.load(await toPdf(tables, "Shop | today", { heading: "Sales report", portrait: true }));
    expect(many.getPageCount()).toBe(2);
    expect(many.getPage(0).getSize()).toEqual({ width: 595, height: 842 });
    const one = await PDFDocument.load(await toPdf(tables[0], "x"));
    expect(one.getPage(0).getSize()).toEqual({ width: 842, height: 595 });
  });
});
