import { z } from "zod";
import { requireModule } from "@/server/services/plan";
import { api } from "@/server/http";
import { billingReport } from "@/server/services/billing";
import { isOwner, requireManager } from "@/server/services/staff-access";
import { audit } from "@/server/services/audit";
import { billingScope } from "@/server/services/branches";
import { BOLD, toPdf, toXlsx, type Table } from "@/server/services/reports";

type Report = Awaited<ReturnType<typeof billingReport>>;

/** Everything on the Reports page, as tables for the Excel and PDF downloads. */
function reportTables(r: Report, byBranch: { name: string; r: Report }[]): Table[] {
  const money = (key: string, label: string) => ({ key, label: `${label} (₹)`, money: true });
  const tables: Table[] = [
    {
      title: "Summary",
      columns: [{ key: "what", label: "" }, { key: "count", label: "Bills" }, money("amount", "Amount")],
      rows: [
        { what: "Sales", amount: r.sales, count: r.billCount },
        { what: "Discounts given", amount: r.discount, count: null },
        { what: "Average bill", amount: r.avgBill, count: null },
        ...(r.refunds ? [{ what: "Refunds", amount: r.refunds, count: null }] : []),
        { what: "Expenses", amount: r.expenses, count: null },
        { what: "Profit", amount: r.profit, count: null, [BOLD]: 1 },
      ],
    },
  ];
  if (byBranch.length)
    tables.push({
      title: "By branch",
      columns: [{ key: "name", label: "Branch" }, { key: "bills", label: "Bills" }, money("sales", "Sales"), money("expenses", "Expenses"), money("profit", "Profit")],
      rows: byBranch.map(({ name, r: b }) => ({ name, bills: b.billCount, sales: b.sales, expenses: b.expenses, profit: b.profit })),
    });
  tables.push(
    {
      title: "Day by day",
      columns: [{ key: "date", label: "Date" }, { key: "bills", label: "Bills" }, money("sales", "Sales"), money("refunds", "Refunds"), money("expenses", "Expenses"), money("profit", "Profit")],
      rows: [
        ...r.days.map((d) => ({ ...d })),
        ...(r.days.length ? [{ date: "Total", bills: r.billCount, sales: r.sales, refunds: r.refunds, expenses: r.expenses, profit: r.profit, [BOLD]: 1 }] : []),
      ],
    },
    {
      title: "Payments",
      columns: [{ key: "mode", label: "Mode" }, { key: "count", label: "Bills" }, money("amount", "Amount")],
      rows: [...r.byMode.map((m) => ({ ...m })), ...(r.khataCollected ? [{ mode: "Khata payments received", count: "", amount: r.khataCollected }] : [])],
    },
    {
      title: "Best sellers",
      columns: [{ key: "name", label: "Item" }, { key: "quantity", label: "Quantity" }, money("amount", "Sales")],
      rows: r.topItems.map((i) => ({ name: i.name, quantity: Number(i.quantity.toFixed(3)), amount: i.amount })),
    },
    {
      title: "Expenses by type",
      columns: [{ key: "category", label: "Type" }, money("amount", "Amount")],
      rows: r.expenseCategories.map((e) => ({ ...e })),
    },
  );
  return tables;
}

/** Sales, expenses and P&L for a date range; `format=csv|xlsx|pdf` downloads it. */
export const GET = api(
  {
    roles: ["SHOP_OWNER", "CASHIER"],
    raw: true,
    query: z.object({ from: z.string(), to: z.string(), branch: z.string().max(40).optional(), format: z.enum(["json", "csv", "xlsx", "pdf"]).default("json") }),
  },
  async ({ user, query }) => {
    requireManager(user);
    // The current branch, or every branch together with branch=all.
    const { shop, branch, branches, branchId } = await billingScope(user);
    requireModule(shop, "accounts");
    const all = query.branch === "all" && isOwner(user);
    const r = await billingReport(shop.id, query.from, query.to, all ? undefined : branchId);
    if (query.format === "json") return Response.json({ data: r });
    await audit({ id: user.id, role: user.role }, "billing.report_download", "Shop", shop.id, { after: { from: r.from, to: r.to, format: query.format, allBranches: all } });

    const file = `sales-${r.from}-to-${r.to}`;
    const download = (body: BodyInit, type: string, ext: string) =>
      new Response(body, { headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${file}.${ext}"` } });

    if (query.format === "csv") {
      const rows = [
        ["Date", "Bills", "Sales (Rs)", "Refunds (Rs)", "Expenses (Rs)", "Profit (Rs)"],
        ...r.days.map((d) => [d.date, d.bills, d.sales / 100, d.refunds / 100, d.expenses / 100, d.profit / 100]),
      ];
      rows.push(["Total", r.billCount, r.sales / 100, r.refunds / 100, r.expenses / 100, r.profit / 100]);
      const csv = rows.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
      return download(csv, "text/csv; charset=utf-8", "csv");
    }

    const multi = branches.length > 1;
    const byBranch = all && multi ? await Promise.all(branches.map(async (b) => ({ name: b.name, r: await billingReport(shop.id, r.from, r.to, b.id) }))) : [];
    const where = multi ? (all ? "All branches" : branch.name) : null;
    const period = r.from === r.to ? r.from : `${r.from} to ${r.to}`;
    const subtitle = [shop.name, where, period].filter(Boolean).join(" · ");
    const tables = reportTables(r, byBranch);

    if (query.format === "xlsx")
      return download(new Uint8Array(await toXlsx(tables, subtitle)), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx");
    return download(new Uint8Array(await toPdf(tables, subtitle.replace(/ · /g, "  |  "), { heading: "Sales report", portrait: true })), "application/pdf", "pdf");
  },
);
