import Link from "next/link";
import { Suspense } from "react";
import { LoginForm } from "./login-form";
import { AuthShell } from "@/components/shared/auth-shell";
import { skipIfSignedIn } from "@/server/auth/session";
import { nativeApp } from "@/server/native-app";

export const metadata = { title: "Log in" };

export default async function LoginPage() {
  await skipIfSignedIn();
  // Inside the customer app, staff (shop owners, dealers, riders, admins) use their own apps.
  const inCustomerApp = (await nativeApp()) === "customer";
  return (
    <AuthShell>
      <h1 className="text-2xl font-bold">Welcome back</h1>
      <p className="mt-1 text-sm text-muted-foreground">Log in with your email or mobile number and password.</p>
      <Suspense>
        <LoginForm />
      </Suspense>
      {!inCustomerApp && (
        <p className="mt-8 text-center text-xs text-muted-foreground">
          Shop owner or admin?{" "}
          <Link href="/login/staff" className="font-medium text-primary hover:underline">
            Staff login
          </Link>
        </p>
      )}
    </AuthShell>
  );
}
