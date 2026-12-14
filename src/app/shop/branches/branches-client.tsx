"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Loader2,
  MapPin,
  Package,
  Pencil,
  Phone,
  Plus,
  Trash2,
  Users,
  Lock,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Pill } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api-client";
import type { BranchList } from "@/server/services/branches";

type B = BranchList["branches"][number];

export function BranchesClient({
  current,
  branches,
  maxOutlets = null,
}: BranchList & { maxOutlets?: number | null }) {
  const full = maxOutlets != null && branches.length >= maxOutlets;
  const router = useRouter();
  const [edit, setEdit] = useState<B | "new" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialogKey, setDialogKey] = useState(0);

  async function run(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    try {
      await fn();
      toast.success(ok);
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const open = (b: B | "new") => {
    setDialogKey((k) => k + 1);
    setEdit(b);
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {branches.map((b) => (
          <Card key={b.key} className="gap-3 p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-semibold">
                  <MapPin className="size-4 shrink-0 text-primary" />
                  <span className="truncate">{b.name}</span>
                </p>
                {b.address && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {b.address}
                  </p>
                )}
                {b.phone && (
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Phone className="size-3" /> {b.phone}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {b.main && <Pill>Main</Pill>}
                {b.key === current && <Pill tone="success">Working here</Pill>}
              </div>
            </div>
            <div className="flex gap-4 text-sm text-muted-foreground">
              <span className="flex items-center gap-1">
                <Package className="size-4" /> {b.items} item
                {b.items === 1 ? "" : "s"}
              </span>
              <span className="flex items-center gap-1">
                <Users className="size-4" /> {b.cashiers} cashier
                {b.cashiers === 1 ? "" : "s"}
              </span>
            </div>
            <div className="mt-auto flex flex-wrap gap-2">
              {b.key !== current && (
                <Button
                  size="sm"
                  onClick={() =>
                    run(
                      b.key,
                      () =>
                        api("/shop/branches/switch", {
                          body: { branch: b.key },
                        }),
                      `Now working at ${b.name}`,
                    )
                  }
                  disabled={!!busy}
                >
                  {busy === b.key ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Check className="size-4" />
                  )}{" "}
                  Work here
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => open(b)}>
                <Pencil className="size-4" /> Edit
              </Button>
              {!b.main && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-red-600"
                  disabled={!!busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Remove ${b.name}? Its bills and history are kept in reports.`,
                      )
                    ) {
                      void run(
                        `rm${b.key}`,
                        () =>
                          api(`/shop/branches/${b.key}`, { method: "DELETE" }),
                        `${b.name} removed`,
                      );
                    }
                  }}
                >
                  {busy === `rm${b.key}` ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Trash2 className="size-4" />
                  )}{" "}
                  Remove
                </Button>
              )}
            </div>
          </Card>
        ))}
        {full ? (
          <Link
            href="/shop/plan"
            className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-4 text-center text-sm text-muted-foreground transition hover:border-primary"
          >
            <Lock className="size-6 text-amber-600" />
            <span className="font-semibold text-foreground">
              Your plan includes {maxOutlets} outlet
              {maxOutlets === 1 ? "" : "s"}
            </span>
            <span>
              More outlets are a paid add-on. Contact admin for more details.
            </span>
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => open("new")}
            className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-sm font-semibold text-muted-foreground transition hover:border-primary hover:text-primary"
          >
            <Plus className="size-6" /> Add a branch
          </button>
        )}
      </div>
      {edit && (
        <BranchDialog
          key={dialogKey}
          b={edit === "new" ? null : edit}
          branches={branches}
          onClose={() => setEdit(null)}
          onDone={() => router.refresh()}
        />
      )}
    </div>
  );
}

function BranchDialog({
  b,
  branches,
  onClose,
  onDone,
}: {
  b: B | null;
  branches: B[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(b?.name ?? "");
  const [address, setAddress] = useState(b && !b.main ? (b.address ?? "") : "");
  const [phone, setPhone] = useState(b && !b.main ? (b.phone ?? "") : "");
  const [copy, setCopy] = useState("none");
  const [busy, setBusy] = useState(false);
  const main = !!b?.main;

  async function save() {
    setBusy(true);
    try {
      if (b) {
        await api(`/shop/branches/${b.key}`, {
          method: "PATCH",
          body: main
            ? { name: name.trim() }
            : {
                name: name.trim(),
                address: address.trim() || null,
                phone: phone.trim() || null,
              },
        });
        toast.success("Branch saved");
      } else {
        await api("/shop/branches", {
          body: {
            name: name.trim(),
            address: address.trim() || null,
            phone: phone.trim() || null,
            copyItemsFrom: copy === "none" ? null : copy,
          },
        });
        toast.success(
          `${name.trim()} added. Switch to it from the menu to set up its stock and cashiers.`,
        );
      }
      onDone();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{b ? `Edit ${b.name}` : "Add a branch"}</DialogTitle>
          <DialogDescription>
            {main
              ? "The main branch uses the shop's address and phone (change them in Settings)."
              : "The address and phone print on this branch's bills."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="bname">Branch name</Label>
            <Input
              id="bname"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              placeholder="e.g. Kukatpally"
              autoFocus
            />
          </div>
          {!main && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="baddr">Address (optional)</Label>
                <Input
                  id="baddr"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  maxLength={200}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bphone">Phone (optional)</Label>
                <Input
                  id="bphone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  inputMode="tel"
                  maxLength={15}
                />
              </div>
            </>
          )}
          {!b && (
            <div className="space-y-1.5">
              <Label>Stock items</Label>
              <Select value={copy} onValueChange={setCopy}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Start empty</SelectItem>
                  {branches.map((x) => (
                    <SelectItem key={x.key} value={x.key}>
                      Same items as {x.name} (quantity 0)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Copying saves adding items again: names, units and prices come
                across, stock starts at 0. Send stock with a transfer.
              </p>
            </div>
          )}
          <Button
            type="submit"
            className="w-full"
            disabled={busy || name.trim().length < 2}
          >
            {busy && <Loader2 className="size-4 animate-spin" />}{" "}
            {b ? "Save" : "Add branch"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
