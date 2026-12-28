"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeftRight, BookUser, CalendarCheck, ListOrdered, Printer, ReceiptText, ShieldCheck, Users, UtensilsCrossed, Wallet } from "lucide-react";
import { LinkIcon } from "@/components/shared/slow-page";
import { cn } from "@/lib/utils";

// who: "all", "owner" (shop owner only) or "cashier" (owners record expenses and see P&L in Accounts instead).
const TABS = [
  { href: "/shop/billing", label: "New bill", icon: ReceiptText, who: "all", menuOnly: false },
  { href: "/shop/billing/menu", label: "Menu", icon: UtensilsCrossed, who: "owner", menuOnly: true },
  { href: "/shop/billing/bills", label: "Bills", icon: ListOrdered, who: "all", menuOnly: false },
  { href: "/shop/billing/khata", label: "Khata", icon: BookUser, who: "all", menuOnly: false },
  { href: "/shop/billing/day", label: "Close day", icon: CalendarCheck, who: "all", menuOnly: false },
  { href: "/shop/billing/expenses", label: "Expenses", icon: Wallet, who: "cashier", menuOnly: false },
  { href: "/shop/billing/checks", label: "Bill checks", icon: ShieldCheck, who: "owner", menuOnly: false },
  { href: "/shop/billing/staff", label: "Staff logins", icon: Users, who: "owner", menuOnly: false },
  { href: "/shop/billing/settings", label: "Printer & settings", icon: Printer, who: "all", menuOnly: false },
] as const;

const TRANSFERS = { href: "/shop/stock/transfers", label: "Stock transfers", icon: ArrowLeftRight, who: "cashier", menuOnly: false } as const;

/**
 * Billing screens this person can open. The web sidebar lists them; phones show them as tabs.
 * Cashiers at a shop with several branches also receive stock transfers (owners find them under Inventory).
 */
export function billingLinks(owner: boolean, ownMenu: boolean, transfers = false, accounts = true) {
  const tabs = TABS.filter((t) => (t.who === "all" || (t.who === "owner") === owner) && (!t.menuOnly || ownMenu) && (accounts || t.href !== "/shop/billing/expenses"));
  return !owner && transfers ? [...tabs, TRANSFERS] : tabs;
}

export function BillingTabs({
  owner,
  ownMenu,
  transfers = false,
  accounts = true,
}: {
  owner: boolean;
  /** billing-only restaurant with its own menu */
  ownMenu: boolean;
  /** shop has more than one branch */
  transfers?: boolean;
  /** Accounts module on (cashiers record expenses there) */
  accounts?: boolean;
}) {
  const path = usePathname();
  return (
    // On the web these are in the sidebar.
    <nav className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:hidden">
      <div className="flex w-max gap-1.5">
        {billingLinks(owner, ownMenu, transfers, accounts).map((t) => {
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
