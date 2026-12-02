"use client";

import { usePathname, useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function ReportRange({
  from,
  to,
  today,
  presets,
  branches,
}: {
  from: string;
  to: string;
  today: string;
  presets: { week: string; month: string; d30: string };
  /** Shops with more than one branch: this branch or all branches together. */
  branches: { current: string; all: boolean } | null;
}) {
  const router = useRouter();
  const path = usePathname();
  const go = (f: string, t: string, all = branches?.all) => router.push(`${path}?from=${f}&to=${t}${all ? "&branch=all" : ""}`);
  const chips: [string, string, string][] = [
    ["Today", today, today],
    ["7 days", presets.week, today],
    ["This month", presets.month, today],
    ["30 days", presets.d30, today],
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {branches && (
        <div className="mr-1 flex rounded-full border bg-card p-0.5">
          {[
            [branches.current, false],
            ["All branches", true],
          ].map(([label, all]) => (
            <button
              key={String(all)}
              type="button"
              onClick={() => go(from, to, all as boolean)}
              className={cn("rounded-full px-3 py-1 text-xs font-semibold", branches.all === all ? "bg-primary text-primary-foreground" : "text-muted-foreground")}
            >
              {label as string}
            </button>
          ))}
        </div>
      )}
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
