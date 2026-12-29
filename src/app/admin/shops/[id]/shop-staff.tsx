import Link from "next/link";
import { ChevronRight, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Pill } from "@/components/shared/status-badge";

type Row = { id: string; name: string | null; email: string | null; phone: string | null; status: string; lastLoginAt: Date | null; outlet: string; role: string };

/** The shop's staff logins. Each opens the person's details, where the admin can change their role. */
export function ShopStaffCard({ shopId, staff }: { shopId: string; staff: Row[] }) {
  return (
    <Card className="gap-3 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Users className="size-5 text-primary" /> Staff ({staff.length})
      </p>
      {staff.length === 0 ? (
        <p className="text-sm text-muted-foreground">No staff logins yet. The shop owner adds them in Billing → Staff logins.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {staff.map((s) => (
            <li key={s.id}>
              <Link href={`/admin/shops/${shopId}/staff/${s.id}`} className="flex items-center gap-3 p-3 text-sm hover:bg-muted/50">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{s.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[s.email, s.phone, s.outlet].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {s.status !== "ACTIVE" && <Pill tone="neutral">Switched off</Pill>}
                <Pill tone="primary" className="whitespace-normal">{s.role}</Pill>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
