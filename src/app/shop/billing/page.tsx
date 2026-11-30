import { getSessionUser } from "@/server/auth/session";
import { billingContext } from "@/server/services/billing";
import { Pos } from "./pos";

export const metadata = { title: "Billing" };
export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const user = (await getSessionUser())!;
  const ctx = await billingContext(user);
  return <Pos initial={ctx} />;
}
