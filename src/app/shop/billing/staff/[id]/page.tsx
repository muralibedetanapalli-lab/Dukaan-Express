import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { staffDetails } from "@/server/services/shop-staff";
import { StaffDetailsView } from "@/components/shared/staff-details";

export const metadata = { title: "Staff details" };
export const dynamic = "force-dynamic";

export default async function StaffDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getSessionUser())!;
  if (user.role !== "SHOP_OWNER") redirect("/shop/billing");
  const { id } = await params;
  const staff = await staffDetails(user, null, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  return <StaffDetailsView staff={staff} path={`/shop/billing/cashiers/${id}`} back={{ href: "/shop/billing/staff", label: "Staff logins" }} />;
}
