"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, CalendarCheck, ListOrdered, Printer, ReceiptText, Users, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/shop/billing", label: "New bill", icon: ReceiptText, owner: false },
  { href: "/shop/billing/bills", label: "Bills", icon: ListOrdered, owner: false },
  { href: "/shop/billing/day", label: "Close day", icon: CalendarCheck, owner: false },
  { href: "/shop/billing/expenses", label: "Expenses", icon: Wallet, owner: false },
  { href: "/shop/billing/reports", label: "Reports", icon: BarChart3, owner: true },
  { href: "/shop/billing/staff", label: "Cashiers", icon: Users, owner: true },
  { href: "/shop/billing/settings", label: "Printer & settings", icon: Printer, owner: false },
];

export function BillingTabs({ owner }: { owner: boolean }) {
  const path = usePathname();
  return (
    <nav className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
      <div className="flex w-max gap-1.5">
        {TABS.filter((t) => owner || !t.owner).map((t) => {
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
