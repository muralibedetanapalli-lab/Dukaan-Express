import { notFound } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { AppError } from "@/server/errors";
import { staffDetails } from "@/server/services/shop-staff";
import { StaffDetailsView } from "@/components/shared/staff-details";

export const metadata = { title: "Staff details" };
export const dynamic = "force-dynamic";

export default async function AdminStaffDetailsPage({ params }: { params: Promise<{ id: string; staffId: string }> }) {
  const user = (await getSessionUser())!;
  const { id, staffId } = await params;
  const staff = await staffDetails(user, id, staffId).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  return <StaffDetailsView staff={staff} path={`/admin/shops/${id}/staff/${staffId}`} back={{ href: `/admin/shops/${id}`, label: staff.shop.name }} />;
}
