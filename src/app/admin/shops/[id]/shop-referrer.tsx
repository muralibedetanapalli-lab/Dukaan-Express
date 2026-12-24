"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Gift, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api-client";

/** Refer & Earn: who referred this shop. Counts for plan payments made from now on. */
export function ShopReferrerCard({ shopId, code, name }: { shopId: string; code: string | null; name: string | null }) {
  const router = useRouter();
  const [value, setValue] = useState(code ?? "");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await api(`/admin/shops/${shopId}/referrer`, { method: "PATCH", body: { code: value.trim() || null } });
      toast.success(value.trim() ? "Referrer saved" : "Referrer removed");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex-row flex-wrap items-center gap-3 p-4">
      <Gift className="size-5 text-primary" />
      <div className="min-w-40 flex-1">
        <p className="text-sm font-semibold">Referred by</p>
        <p className="text-xs text-muted-foreground">{code ? `${name ?? "Referrer"} earns when this shop pays for a plan. Changes count for payments from now on.` : "Nobody. Enter a referral code to add one."}</p>
      </div>
      <Input value={value} onChange={(e) => setValue(e.target.value.toUpperCase())} maxLength={20} placeholder="Referral code" aria-label="Referral code" className="w-44 font-mono" />
      <Button size="sm" onClick={save} disabled={value.trim() === (code ?? "") || busy}>
        {busy && <Loader2 className="animate-spin" />} Save
      </Button>
    </Card>
  );
}
