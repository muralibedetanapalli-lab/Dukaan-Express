import { redirect } from "next/navigation";
import { CheckCircle2, Clock, Download, FileText, XCircle } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { activeShopFor } from "@/server/services/inventory";
import { erpInvoicesFor, type ErpInvoice } from "@/server/services/erp-invoices";
import { EmptyState, PageHeader } from "@/components/shared/misc";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatINR } from "@/lib/money";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "Invoices" };
export const dynamic = "force-dynamic";

const STATUS = {
  PAID: { label: "Paid", icon: CheckCircle2, className: "bg-emerald-100 text-emerald-800" },
  PARTIAL: { label: "Part paid", icon: Clock, className: "bg-amber-100 text-amber-800" },
  UNPAID: { label: "Unpaid", icon: Clock, className: "bg-rose-100 text-rose-800" },
  CANCELLED: { label: "Cancelled", icon: XCircle, className: "bg-muted text-muted-foreground" },
} as const;

/** Invoices from Dukaan Express (Veloft Private Limited) to this shop, with their payment status, read live from Veloft One. */
export default async function ShopInvoicesPage() {
  const user = (await getSessionUser())!;
  if (user.role !== "SHOP_OWNER") redirect("/shop");
  const { shop } = await activeShopFor(user);
  const { items, error } = await erpInvoicesFor({ id: shop.id, ownerId: shop.ownerId });
  const due = items.filter((i) => i.status === "UNPAID" || i.status === "PARTIAL").reduce((s, i) => s + i.balance, 0);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Invoices" description="Invoices from Dukaan Express (Veloft Private Limited) for your shop. An invoice shows as paid once your payment is recorded." />
      {error ? (
        <Card className="p-4 text-sm text-muted-foreground">{error}</Card>
      ) : items.length === 0 ? (
        <EmptyState icon={FileText} title="No invoices yet" description="Invoices for your Dukaan Express plan will appear here." />
      ) : (
        <>
          {due > 0 && (
            <Card className="border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Amount due: <span className="font-semibold">{formatINR(due)}</span>
            </Card>
          )}
          <div className="space-y-3">
            {items.map((inv) => (
              <InvoiceCard key={inv.id} inv={inv} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function InvoiceCard({ inv }: { inv: ErpInvoice }) {
  const s = STATUS[inv.status];
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{inv.number}</span>
            <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", s.className)}>
              <s.icon className="size-3.5" /> {s.label}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {inv.label} · {fmtDate(inv.date)}
            {inv.status === "UNPAID" && inv.dueDate ? ` · due ${fmtDate(inv.dueDate)}` : ""}
            {inv.paidOn && (inv.status === "PAID" || inv.status === "PARTIAL") ? ` · paid on ${fmtDate(inv.paidOn)}` : ""}
          </p>
        </div>
        <div className="text-right">
          <div className={cn("text-lg font-bold tabular-nums", inv.status === "CANCELLED" && "text-muted-foreground line-through")}>{formatINR(inv.total)}</div>
          {inv.status === "PARTIAL" && <div className="text-xs text-muted-foreground">Balance {formatINR(inv.balance)}</div>}
        </div>
      </div>
      <ul className="mt-3 space-y-1 border-t pt-3 text-sm">
        {inv.lines.map((l, i) => (
          <li key={i} className="flex justify-between gap-3">
            <span>
              {l.description}
              {l.periodFrom && l.periodTo && (
                <span className="block text-xs text-muted-foreground">
                  Period: {fmtDate(l.periodFrom)} to {fmtDate(l.periodTo)}
                </span>
              )}
            </span>
            <span className="tabular-nums text-muted-foreground">{formatINR(l.amount)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3">
        <Button variant="outline" size="sm" asChild>
          <a href={`/api/v1/shop/erp-invoices/${inv.id}/pdf`} download>
            <Download /> Download PDF
          </a>
        </Button>
      </div>
    </Card>
  );
}
