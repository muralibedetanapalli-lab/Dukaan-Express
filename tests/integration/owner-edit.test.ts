import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { updateOwner } from "@/server/services/admin";
import { fixture, resetDb } from "./helpers";

describe("admin edits a shop owner", () => {
  beforeEach(resetDb);

  it("changes name, email (lowercased) and phone; refuses an email or phone another account uses", async () => {
    const f = await fixture();
    const admin = f.admin as unknown as SessionUser;
    const before = await db.user.findUniqueOrThrow({ where: { id: f.owner.id } });

    await updateOwner(admin, f.owner.id, { name: "Ayesha Islam", email: "New.Owner@Example.com", phone: "9876501234" });
    const u = await db.user.findUniqueOrThrow({ where: { id: f.owner.id } });
    expect([u.name, u.email, u.phone]).toEqual(["Ayesha Islam", "new.owner@example.com", "9876501234"]);
    expect(u.sessionVersion).toBe(before.sessionVersion); // editing details doesn't sign the owner out

    // Saving unchanged details is fine.
    await updateOwner(admin, f.owner.id, { email: "new.owner@example.com", phone: "9876501234" });

    const other = await db.user.create({ data: { role: "SHOP_OWNER", name: "Other", email: "other@t.in", phone: "9123456780", passwordHash: "x" } });
    await expect(updateOwner(admin, f.owner.id, { email: other.email!.toUpperCase() })).rejects.toMatchObject({ status: 409 });
    await expect(updateOwner(admin, f.owner.id, { phone: other.phone! })).rejects.toMatchObject({ status: 409 });
    await expect(updateOwner(admin, f.customer.userId, { name: "X Y" })).rejects.toMatchObject({ status: 404 });
  });
});
