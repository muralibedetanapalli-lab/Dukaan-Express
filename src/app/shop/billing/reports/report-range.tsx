"use client";

import { usePathname, useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function ReportRange({ from, to, today, presets }: { from: string; to: string; today: string; presets: { week: string; month: string; d30: string } }) {
  const router = useRouter();
  const path = usePathname();
  const go = (f: string, t: string) => router.push(`${path}?from=${f}&to=${t}`);
  const chips: [string, string, string][] = [
    ["Today", today, today],
    ["7 days", presets.week, today],
    ["This month", presets.month, today],
    ["30 days", presets.d30, today],
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {chips.map(([label, f, t]) => (
        <button
          key={label}
          type="button"
          onClick={() => go(f, t)}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-semibold",
            from === f && to === t ? "border-primary bg-primary/10 text-primary" : "bg-card text-muted-foreground",
          )}
        >
          {label}
        </button>
      ))}
      <Input type="date" value={from} max={to} onChange={(e) => e.target.value && go(e.target.value, to)} className="h-8 w-auto text-xs" aria-label="From" />
      <span className="text-xs text-muted-foreground">to</span>
      <Input type="date" value={to} max={today} onChange={(e) => e.target.value && go(from, e.target.value)} className="h-8 w-auto text-xs" aria-label="To" />
    </div>
  );
}
