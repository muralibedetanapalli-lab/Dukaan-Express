"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarCheck, ListOrdered, Printer, ReceiptText, Users, UtensilsCrossed, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

// who: "all", "owner" (shop owner only) or "cashier" (owners record expenses and see P&L in Accounts instead).
const TABS = [
  { href: "/shop/billing", label: "New bill", icon: ReceiptText, who: "all", menuOnly: false },
  { href: "/shop/billing/menu", label: "Menu", icon: UtensilsCrossed, who: "owner", menuOnly: true },
  { href: "/shop/billing/bills", label: "Bills", icon: ListOrdered, who: "all", menuOnly: false },
  { href: "/shop/billing/day", label: "Close day", icon: CalendarCheck, who: "all", menuOnly: false },
  { href: "/shop/billing/expenses", label: "Expenses", icon: Wallet, who: "cashier", menuOnly: false },
  { href: "/shop/billing/staff", label: "Cashiers", icon: Users, who: "owner", menuOnly: false },
  { href: "/shop/billing/settings", label: "Printer & settings", icon: Printer, who: "all", menuOnly: false },
] as const;

export function BillingTabs({ owner, ownMenu }: { owner: boolean; /** billing-only restaurant with its own menu */ ownMenu: boolean }) {
  const path = usePathname();
  return (
    <nav className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
      <div className="flex w-max gap-1.5">
        {TABS.filter((t) => (t.who === "all" || (t.who === "owner") === owner) && (!t.menuOnly || ownMenu)).map((t) => {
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
              <t.icon className="size-4" /> {t.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
