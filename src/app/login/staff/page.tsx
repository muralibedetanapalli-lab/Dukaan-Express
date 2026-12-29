import Link from "next/link";
import { Suspense } from "react";
import { Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WINDOWS_APP_LINK } from "@/lib/windows-app";
import { AuthShell } from "@/components/shared/auth-shell";
import { skipIfSignedIn } from "@/server/auth/session";
import { StaffLoginForm } from "./staff-form";
import { nativeApp } from "@/server/native-app";
import { referralOpen } from "@/server/services/referral";

export const metadata = { title: "Staff login" };

export default async function StaffLoginPage() {
  await skipIfSignedIn();
  // The Partner and Rider apps are for staff only — no customer login link there.
  const app = await nativeApp();
  const referrals = app !== "rider" && (await referralOpen());
  return (
    <AuthShell brand={app === "rider" ? "Dukaan Rider" : "Dukaan Partner"}>
      <h1 className="text-2xl font-bold">Staff login</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {app === "shop" ? "For shop owners and dealers." : app === "rider" ? "For delivery riders." : "For shop owners, dealers, delivery riders and platform administrators."}
      </p>
      <Suspense>
        {/* Rider signup belongs to the Rider app (and the website), not the Partner app. */}
        <StaffLoginForm showRiderSignup={app !== "shop"} showPartnerSignup={app !== "rider"} showReferrals={referrals} />
      </Suspense>
      {!app && (
        <div className="mt-6 border-t pt-6 text-center">
          <Button asChild variant="outline" size="lg" className="w-full">
            {/* A plain link: a file, not a page to load ahead. */}
            <a href={WINDOWS_APP_LINK}>
              <Monitor className="size-4" /> Download for Windows
            </a>
          </Button>
          <p className="mt-2 text-xs text-muted-foreground">For the billing PC: prints bills and kitchen tickets by itself. Windows 10 or 11.</p>
        </div>
      )}
      {app !== "shop" && app !== "rider" && (
        <p className="mt-8 text-center text-xs text-muted-foreground">
          Shopping?{" "}
          <Link href="/login" className="font-medium text-primary hover:underline">
            Customer login
          </Link>
        </p>
      )}
    </AuthShell>
  );
}
