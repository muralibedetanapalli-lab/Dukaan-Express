import Link from "next/link";
import { Lock, Mail, MessageCircle, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getSettings } from "@/server/services/settings";

/** How to reach the Dukaan Express team about paid add-ons. */
export async function ContactAdmin({ topic }: { topic: string }) {
  const { platform } = await getSettings();
  const digits = platform.supportPhone.replace(/\D/g, "");
  const wa = digits.length === 10 ? `91${digits}` : digits.length === 12 && digits.startsWith("91") ? digits : null;
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">Contact admin for more details</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <a href={`tel:${platform.supportPhone.replace(/[^\d+]/g, "")}`}>
            <Phone className="size-4" /> {platform.supportPhone}
          </a>
        </Button>
        {wa && (
          <Button asChild variant="outline" size="sm">
            <a href={`https://wa.me/${wa}?text=${encodeURIComponent(`Hi, I'd like to know more about ${topic} for my shop on ${platform.name}.`)}`} target="_blank" rel="noreferrer">
              <MessageCircle className="size-4" /> WhatsApp
            </a>
          </Button>
        )}
        <Button asChild variant="outline" size="sm">
          <a href={`mailto:${platform.supportEmail}?subject=${encodeURIComponent(`${topic} for my shop`)}`}>
            <Mail className="size-4" /> {platform.supportEmail}
          </a>
        </Button>
      </div>
    </div>
  );
}

/** Shown instead of a screen the shop's plan doesn't include. */
export async function LockedModule({ title, description }: { title: string; description: string }) {
  return (
    <Card className="mx-auto mt-4 max-w-xl gap-4 p-6">
      <span className="grid size-12 place-items-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
        <Lock className="size-6" />
      </span>
      <div className="space-y-1">
        <h1 className="text-xl font-bold">{title} is a paid add-on</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
        <p className="text-sm text-muted-foreground">It isn&apos;t included in your current plan. The Dukaan Express team can switch it on for you.</p>
      </div>
      <ContactAdmin topic={title} />
      <Link href="/shop/plan" className="text-sm font-semibold text-primary hover:underline">
        See your plan and add-ons
      </Link>
    </Card>
  );
}

export const LOCKED_COPY = {
  inventory: { title: "Inventory", description: "Track stock for every item: purchases, wastage, low-stock alerts and stock taken off with every bill." },
  accounts: { title: "Accounts", description: "Profit & loss, expenses and sales reports you can download as Excel or PDF." },
} as const;
