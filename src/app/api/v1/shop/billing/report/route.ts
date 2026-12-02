import { z } from "zod";
import { api } from "@/server/http";
import { billingReport } from "@/server/services/billing";
import { billingScope } from "@/server/services/branches";

/** Sales, expenses and P&L for a date range; `format=csv` downloads the day-by-day table. */
export const GET = api(
  { roles: ["SHOP_OWNER"], raw: true, query: z.object({ from: z.string(), to: z.string(), branch: z.string().max(40).optional(), format: z.enum(["json", "csv"]).default("json") }) },
  async ({ user, query }) => {
    // The current branch, or every branch together with branch=all.
    const { shop, branchId } = await billingScope(user);
    const r = await billingReport(shop.id, query.from, query.to, query.branch === "all" ? undefined : branchId);
    if (query.format === "json") return Response.json({ data: r });
    const rows = [
      ["Date", "Bills", "Sales (Rs)", "Expenses (Rs)", "Profit (Rs)"],
      ...r.days.map((d) => [d.date, d.bills, d.sales / 100, d.expenses / 100, d.profit / 100]),
    ];
    rows.push(["Total", r.billCount, r.sales / 100, r.expenses / 100, r.profit / 100]);
    const csv = rows.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    return new Response(csv, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="sales-${query.from}-to-${query.to}.csv"` },
    });
  },
);
