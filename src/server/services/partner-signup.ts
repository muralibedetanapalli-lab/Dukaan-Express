import "server-only";
import { pushToErp } from "@/server/integrations/erp-push";
import { z } from "zod";
import { db } from "@/server/db";
import { badRequest, conflict } from "@/server/errors";
import { hashPassword, passwordPolicy } from "@/server/auth/password";
import { zPhone, zPincode } from "@/server/http";
import { slugify } from "@/lib/format";
import { assertVerifiedEmail, normaliseEmail } from "./auth";
import { audit } from "./audit";
import { notifyAdmins } from "./notification";
import { sendWelcome } from "./welcome";
import { partnerForCode, notifyReferred } from "./referral";

/**
 * Shop owners sign up themselves from the Dukaan Partner app (email verified first, like riders).
 * They get a billing-only shop on the FREE plan: counter billing from their own menu, one outlet.
 * Inventory, Accounts, more outlets and online orders stay locked until the admin switches them on.
 */

export const zPartnerSignup = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  phone: zPhone,
  email: z.email().max(120),
  password: z.string().min(8).max(100),
  verificationToken: z.string().min(10).max(2000),
  /** Refer & Earn code of the person who referred the shop. */
  referralCode: z.string().trim().max(20).nullable().optional(),
  shop: z.object({
    name: z.string().trim().min(2, "Enter your shop's name").max(80),
    address: z.string().trim().min(5, "Enter the shop's address").max(200),
    city: z.string().trim().min(2, "Enter the city").max(60),
    state: z.string().trim().max(60).default(""),
    pincode: zPincode,
  }),
});

async function uniqueSlug(name: string) {
  const base = slugify(name) || "shop";
  for (let i = 1; ; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    if (!(await db.shop.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
}

export async function signupPartner(input: z.infer<typeof zPartnerSignup>, ip: string) {
  const email = normaliseEmail(input.email);
  await assertVerifiedEmail(email, input.verificationToken);
  if (!passwordPolicy.test(input.password)) throw badRequest(passwordPolicy.message);
  const [byEmail, byPhone] = await Promise.all([
    db.user.findUnique({ where: { email }, select: { id: true } }),
    db.user.findUnique({ where: { phone: input.phone }, select: { id: true } }),
  ]);
  if (byEmail) throw conflict("An account with this email already exists. Please log in.");
  if (byPhone) throw conflict("This mobile number is already registered. Please log in.");

  const referrer = input.referralCode ? await partnerForCode(input.referralCode) : null;

  const slug = await uniqueSlug(input.shop.name);
  const { user, shop } = await db
    .$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          role: "SHOP_OWNER",
          name: input.name,
          email,
          phone: input.phone,
          passwordHash: await hashPassword(input.password),
          emailVerifiedAt: new Date(),
          lastLoginAt: new Date(),
          shopOwner: { create: {} },
        },
        include: { shopOwner: true },
      });
      const shop = await tx.shop.create({
        data: {
          name: input.shop.name,
          slug,
          ownerId: user.shopOwner!.id,
          contactPhone: input.phone,
          contactEmail: email,
          // Counter billing only, never listed online; nothing to approve.
          mode: "BILLING",
          billingStyle: "MENU",
          approvalStatus: "APPROVED",
          isActive: false,
          plan: "FREE",
          moduleInventory: false,
          moduleAccounts: false,
          maxOutlets: 1,
          maxStaff: 1,
          selfSignup: true,
          referredById: referrer?.id ?? null,
          referredAt: referrer ? new Date() : null,
          // Printed on bills. Not on the map: billing-only shops aren't listed (the admin sets the pin if it goes online).
          address: { create: { line1: input.shop.address, city: input.shop.city, state: input.shop.state, pincode: input.shop.pincode, latitude: 0, longitude: 0 } },
        },
      });
      return { user, shop };
    })
    .catch((e: unknown) => {
      if (e && typeof e === "object" && "code" in e && e.code === "P2002") throw conflict("This email or mobile number is already registered");
      throw e;
    });

  await audit({ id: user.id, role: "SHOP_OWNER" }, "shop.self_signup", "Shop", shop.id, { ip, after: { shop: shop.name, city: input.shop.city, plan: "FREE", referredBy: referrer?.code } });
  await notifyAdmins({
    type: "SHOP",
    title: "New shop signed up",
    body: `${shop.name}, ${input.shop.city} (${input.name}, ${input.phone}) started on the Free plan.`,
    link: `/admin/shops/${shop.id}`,
  }).catch(() => undefined);
  if (referrer) await notifyReferred(referrer.id, shop.name).catch(() => undefined);
  await sendWelcome(user.id, null).catch(() => undefined);
  // Add the organization (and its Free subscription) to Veloft One's CRM straight away.
  pushToErp("organization signed up");
  return { user, shop };
}
