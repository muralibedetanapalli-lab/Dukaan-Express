import { redirect } from "next/navigation";
import { Check, Lock } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/misc";
import { getSessionUser } from "@/server/auth/session";
import { activeShopFor } from "@/server/services/inventory";
import { branchesOf } from "@/server/services/branches";
import { planOf } from "@/server/services/plan";
import { ContactAdmin } from "../locked-module";

export const metadata = { title: "Your plan" };
export const dynamic = "force-dynamic";

/** What the shop's plan includes, and the paid add-ons (switched on by the admin). */
export default async function PlanPage() {
  const user = (await getSessionUser())!;
  if (user.role !== "SHOP_OWNER") redirect("/shop/billing");
  const { shop } = await activeShopFor(user);
  const p = planOf(shop);
  const outlets = (await branchesOf(shop)).length;
  const included = ["Counter billing: printed, WhatsApp and UPI QR bills", "Menu: your items and prices", "Khata (customer credit)", "Cashiers and day close"];
  const addOns = [
    { name: "More outlets", note: "Bill from several branches with one account", on: p.maxOutlets == null || p.maxOutlets > 1, detail: p.maxOutlets == null ? "No limit" : `${outlets} of ${p.maxOutlets} used` },
    { name: "Inventory", note: "Stock for every item, purchases, wastage, low-stock alerts", on: p.inventory },
    { name: "Accounts (P&L)", note: "Profit & loss, expenses, Excel and PDF reports", on: p.accounts },
    { name: "Online orders", note: "List your shop on Dukaan Express for home delivery", on: p.online },
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Your plan" description={p.free ? "You're on the Free plan." : "Your shop's plan and add-ons."} />
      <Card className="gap-3 p-5">
        <div className="flex items-center justify-between">
          <p className="text-lg font-bold">{p.free ? "Free plan" : "Paid plan"}</p>
          {p.free && <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">₹0</span>}
        </div>
        <div className="grid gap-1.5 text-sm">
          {included.map((t) => (
            <p key={t} className="flex items-center gap-2">
              <Check className="size-4 shrink-0 text-emerald-600" /> {t}
            </p>
          ))}
          <p className="flex items-center gap-2">
            <Check className="size-4 shrink-0 text-emerald-600" /> {p.maxOutlets == null ? "Unlimited outlets" : `${p.maxOutlets} outlet${p.maxOutlets === 1 ? "" : "s"}`}
          </p>
        </div>
      </Card>
      <Card className="gap-0 p-0">
        <p className="border-b px-5 py-3 font-semibold">Add-ons (separate cost)</p>
        <div className="divide-y">
          {addOns.map((a) => (
            <div key={a.name} className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <p className="font-semibold">{a.name}</p>
                <p className="text-xs text-muted-foreground">{a.note}</p>
              </div>
              {a.on ? (
                <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800">{a.detail ?? "On"}</span>
              ) : (
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-800">
                  <Lock className="size-3" /> {a.detail ?? "Locked"}
                </span>
              )}
            </div>
          ))}
        </div>
      </Card>
      <Card className="p-5">
        <ContactAdmin topic="paid add-ons" />
      </Card>
    </div>
  );
}
