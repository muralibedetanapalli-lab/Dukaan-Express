import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, IndianRupee, Store, Undo2 } from "lucide-react";
import { db } from "@/server/db";
import { dealerBalance } from "@/server/services/dealer";
import { ActionButton } from "@/components/admin/action-button";
import { PageHeader, StatCard } from "@/components/shared/misc";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate } from "@/lib/format";
import { bpsToPercent, formatINR } from "@/lib/money";

export const metadata = { title: "Channel Partner orders" };

/** The latest orders a Channel Partner earned on, where an order can be excluded. */
export default async function ChannelOrdersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await db.dealer.findFirst({ where: { id, channelPartnerId: { not: null } }, include: { user: { select: { name: true, email: true } }, _count: { select: { shops: { where: { deletedAt: null } } } } } });
  if (!d) notFound();
  const [balance, rows] = await Promise.all([
    dealerBalance(id),
    db.commission.findMany({
      where: { dealerId: id, dealerAmount: { gt: 0 } },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { order: { select: { id: true, orderNumber: true } }, shop: { select: { name: true } }, reversals: { where: { amount: { gt: 0 } } }, dealerPayout: { select: { status: true } } },
    }),
  ]);
  return (
    <div className="space-y-4">
      <Link href="/admin/referrals" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
        <ArrowLeft className="size-4" /> Refer &amp; Earn
      </Link>
      <PageHeader title={d.user.name ?? "Channel Partner"} description={`${d.user.email} · earns ${bpsToPercent(d.commissionShareBps)} of our commission on delivered customer orders`} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Shops" value={d._count.shops} icon={Store} />
        <StatCard label="Not paid out yet" value={formatINR(balance.gross)} hint={`from ${balance.orders} orders, before TDS`} icon={IndianRupee} tone="primary" />
        <StatCard label="To take back" value={formatINR(balance.toRecover)} hint="from the next payout" icon={Undo2} tone={balance.toRecover ? "warning" : "default"} />
      </div>
      <Card className="gap-0 overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Order</TableHead>
              <TableHead>Shop</TableHead>
              <TableHead className="text-right">Our commission</TableHead>
              <TableHead className="text-right">They earn</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                  No delivered orders yet
                </TableCell>
              </TableRow>
            )}
            {rows.map((c) => {
              const back = c.reversals.reduce((s, r) => s + r.amount, 0);
              return (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link href={`/admin/orders/${c.order?.id}`} className="font-semibold text-primary hover:underline">
                      {c.order?.orderNumber}
                    </Link>
                    <span className="block text-xs text-muted-foreground">{fmtDate(c.createdAt)}</span>
                  </TableCell>
                  <TableCell className="text-sm">{c.shop.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(c.amount)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className="font-semibold">{formatINR(c.dealerAmount)}</span>
                    {c.dealerPayout && <span className="block text-xs text-muted-foreground">{c.dealerPayout.status === "PAID" ? "Paid out" : "In a payout"}</span>}
                    {c.reversals.map((r) => (
                      <span key={r.id} className="block text-xs whitespace-normal text-red-600">
                        − {formatINR(r.amount)}: {r.reason}
                      </span>
                    ))}
                  </TableCell>
                  <TableCell className="text-right">
                    {back < c.dealerAmount && (
                      <ActionButton
                        path={`/admin/referrals/commissions/${c.id}/exclude`}
                        requireReason
                        destructive
                        variant="outline"
                        confirm={{ title: `Take back ${formatINR(c.dealerAmount - back)}?`, description: "Use this for fraud, test orders or orders that shouldn't earn. They see your reason, and it comes off their next payout.", label: "Take back" }}
                        success="Taken back"
                      >
                        Take back
                      </ActionButton>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
