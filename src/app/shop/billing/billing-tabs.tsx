"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeftRight, BookUser, CalendarCheck, ListOrdered, ChartNoAxesColumn, HandCoins, Printer, ReceiptText, ShieldCheck, Users, UtensilsCrossed, Wallet } from "lucide-react";
import { LinkIcon } from "@/components/shared/slow-page";
import { cn } from "@/lib/utils";

// who: "all", "owner" (shop owner only), "manage" (owner and managers), "manager" (managers only) or "cashier" (all staff;
// owners record expenses and see P&L in Accounts instead).
const TABS = [
  { href: "/shop/billing", label: "New bill", icon: ReceiptText, who: "all", menuOnly: false },
  { href: "/shop/billing/menu", label: "Menu", icon: UtensilsCrossed, who: "owner", menuOnly: true },
  { href: "/shop/billing/bills", label: "Bills", icon: ListOrdered, who: "all", menuOnly: false },
  { href: "/shop/billing/khata", label: "Khata", icon: BookUser, who: "all", menuOnly: false },
  { href: "/shop/billing/shift", label: "Shift", icon: HandCoins, who: "all", menuOnly: false },
  { href: "/shop/billing/day", label: "Close day", icon: CalendarCheck, who: "all", menuOnly: false },
  { href: "/shop/billing/expenses", label: "Expenses", icon: Wallet, who: "cashier", menuOnly: false },
  { href: "/shop/billing/checks", label: "Bill checks", icon: ShieldCheck, who: "manage", menuOnly: false },
  { href: "/shop/billing/reports", label: "Reports", icon: ChartNoAxesColumn, who: "manager", menuOnly: false },
  { href: "/shop/billing/staff", label: "Staff logins", icon: Users, who: "owner", menuOnly: false },
  { href: "/shop/billing/settings", label: "Printer & settings", icon: Printer, who: "all", menuOnly: false },
] as const;

const TRANSFERS = { href: "/shop/stock/transfers", label: "Stock transfers", icon: ArrowLeftRight, who: "cashier", menuOnly: false } as const;

/**
 * Billing screens this person can open. The web sidebar lists them; phones show them as tabs.
 * Cashiers at a shop with several branches also receive stock transfers (owners find them under Inventory).
 */
export function billingLinks({ owner, ownMenu, transfers = false, accounts = true, manager = false, shifts = false }: BillingLinkOptions) {
  const can = { all: true, owner, cashier: !owner, manager, manage: owner || manager };
  const tabs = TABS.filter((t) => {
    if (!can[t.who] || (t.menuOnly && !ownMenu)) return false;
    if (t.href === "/shop/billing/shift") return shifts;
    // With shifts on, a cashier counts their own drawer; the day is closed by a manager or the owner.
    if (t.href === "/shop/billing/day") return !shifts || can.manage;
    return accounts || !["/shop/billing/expenses", "/shop/billing/reports"].includes(t.href);
  });
  return !owner && transfers ? [...tabs, TRANSFERS] : tabs;
}
export type BillingLinkOptions = {
  owner: boolean;
  /** billing-only restaurant with its own menu */
  ownMenu: boolean;
  /** shop has more than one branch */
  transfers?: boolean;
  /** Accounts module on (cashiers record expenses there) */
  accounts?: boolean;
  /** Manager login of this outlet */
  manager?: boolean;
  /** Cash shifts are switched on */
  shifts?: boolean;
};

export function BillingTabs(options: BillingLinkOptions) {
  const path = usePathname();
  return (
    // On the web these are in the sidebar.
    <nav className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:hidden">
      <div className="flex w-max gap-1.5">
        {billingLinks(options).map((t) => {
          const on = t.href === "/shop/billing" ? path === t.href : path.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold whitespace-nowrap transition",
                on ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted",
              )}
            >
              <LinkIcon icon={t.icon} href={t.href} className="size-4" /> {t.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
