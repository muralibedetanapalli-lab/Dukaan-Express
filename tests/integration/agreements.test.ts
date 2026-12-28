import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import type { SessionUser } from "@/server/auth/session";
import { createDealer, dealerOnboardShop, zDealerShopInput } from "@/server/services/dealer";
import { setShopActive } from "@/server/services/admin";
import {
  acceptAgreement,
  agreementForToken,
  agreementPdfFor,
  agreementSummary,
  prepareAgreement,
  previewAgreementPdf,
  resendAgreement, setAgreementSkipped,
  saveAgreementDetails,
  sendAgreement,
  sendAgreementCode,
} from "@/server/services/agreement";
import { updateSettingsGroup } from "@/server/services/settings";
import { createRider } from "@/server/services/rider";
import { agreementBlocks } from "@/lib/agreement-gate";
import { decryptField } from "@/server/crypto";
import { fixture, resetDb } from "./helpers";

const asUser = (a: Partial<SessionUser> & { id: string; role: string }) => a as unknown as SessionUser;
const tokenOf = (link?: string) => link!.split("/agreement/")[1];
const meta = { ip: "203.0.113.7", userAgent: "vitest" };

async function onboard() {
  const f = await fixture();
  const { id: dealerId } = await createDealer(asUser(f.admin), {
    name: "Dee",
    email: "dee@dealer.in",
    phone: "9811100055",
    password: "Dealer@123",
    commissionShareBps: 2000,
    regionIds: [],
  });
  const d = await db.dealer.findUniqueOrThrow({ where: { id: dealerId } });
  const dealer = asUser({
    id: d.userId,
    role: "DEALER",
    name: "Dee",
    dealerId,
  });
  const r = await dealerOnboardShop(
    dealer,
    zDealerShopInput.parse({
      name: "Sign Kirana",
      contactPhone: "9822200091",
      deliveryRadiusKm: 4,
      avgPrepMinutes: 10,
      deliveryMode: "SELF_BOOKED",
      address: {
        line1: "1 Test Road",
        city: "Bengaluru",
        state: "Karnataka",
        pincode: "560034",
        latitude: 12.93,
        longitude: 77.62,
      },
      owner: {
        name: "Sita",
        email: "sita@shop.in",
        phone: "9822200092",
        password: "Owner@123",
      },
    }),
  );
  // Onboarding only prepares a draft; the admin reviews and sends it.
  expect(r.agreement).toMatchObject({ status: "DRAFT" });
  const sent = await sendAgreement(asUser(f.admin), r.id);
  return { f, dealer, shopId: r.id, token: tokenOf(sent.devLink) };
}

describe("seller agreements", () => {
  beforeEach(resetDb);

  it("onboarding emails an agreement; signing with the email code activates the shop", async () => {
    const { f, shopId, token } = await onboard();
    expect(token).toBeTruthy();
    const view = await agreementForToken(token);
    expect(view.status).toBe("PENDING");
    expect(view.terms.shop.name).toBe("Sign Kirana");
    expect(view.terms.commercial.deliveryMode).toMatch(/Booked by shop/);
    expect(view.email).toBe("si**@shop.in");

    // The admin can't switch it on before the owner signs.
    await expect(setShopActive(asUser(f.admin), shopId, true)).rejects.toMatchObject({ status: 400 });

    // The owner's login details wait (encrypted) for the shop to go live.
    const ownerBefore = await db.user.findUniqueOrThrow({ where: { email: "sita@shop.in" } });
    expect(ownerBefore.welcomeSentAt).toBeNull();
    expect(decryptField(ownerBefore.welcomeSecret!)).toBe("Owner@123");

    const { devCode } = await sendAgreementCode(token);
    expect(devCode).toMatch(/^\d{6}$/);
    const wrong = devCode === "000000" ? "111111" : "000000";
    await expect(acceptAgreement(token, { name: "Sita Devi", code: wrong }, meta)).rejects.toMatchObject({ status: 400 });
    expect(await acceptAgreement(token, { name: "Sita Devi", code: devCode! }, meta)).toEqual({ signed: true, activated: true });

    const shop = await db.shop.findUniqueOrThrow({
      where: { id: shopId },
      include: { owner: { include: { user: true } } },
    });
    expect(shop.isActive).toBe(true);
    expect(shop.agreementAcceptedAt).not.toBeNull();
    expect(shop.owner?.user.emailVerifiedAt).not.toBeNull();
    // Signed and live → welcome sent, held password erased.
    expect(shop.owner?.user.welcomeSentAt).not.toBeNull();
    expect(shop.owner?.user.welcomeSecret).toBeNull();
    const ag = await db.shopAgreement.findFirstOrThrow({ where: { shopId } });
    expect(ag).toMatchObject({
      status: "ACCEPTED",
      acceptedName: "Sita Devi",
      acceptedIp: "203.0.113.7",
    });

    // Signing twice is refused; the signed PDF is available to the admin.
    await expect(acceptAgreement(token, { name: "Sita Devi", code: devCode! }, meta)).rejects.toMatchObject({ status: 400 });
    const { pdf, filename } = await agreementPdfFor(asUser(f.admin), shopId);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(filename).toMatch(/-signed\.pdf$/);
  });

  it("resending voids the old link; only the shop's dealer, owner or admin can resend", async () => {
    const { f, dealer, shopId, token } = await onboard();
    await db.shopAgreement.updateMany({
      where: { shopId },
      data: { sentAt: new Date(Date.now() - 120_000) },
    }); // past the resend cooldown
    const before = await db.shopAgreement.findFirstOrThrow({ where: { shopId } });
    const again = await resendAgreement(dealer, shopId);
    const fresh = tokenOf(again.devLink);
    expect(fresh).not.toBe(token);
    // Still the one agreement for the shop; only the link changed.
    expect(again.number).toBe(before.number);
    expect(await db.shopAgreement.count({ where: { shopId } })).toBe(1);
    await expect(agreementForToken(token)).rejects.toMatchObject({ status: 404 });
    await expect(sendAgreementCode(token)).rejects.toMatchObject({ status: 404 });
    expect((await agreementForToken(fresh)).status).toBe("PENDING");

    const other = await createDealer(asUser(f.admin), {
      name: "Other",
      email: "o@dealer.in",
      phone: "9811100056",
      password: "Dealer@123",
      commissionShareBps: 2000,
      regionIds: [],
    });
    const od = await db.dealer.findUniqueOrThrow({ where: { id: other.id } });
    await expect(resendAgreement(asUser({ id: od.userId, role: "DEALER", dealerId: od.id }), shopId)).rejects.toMatchObject({ status: 403 });
    await expect(agreementForToken("not-a-real-token-but-long-enough")).rejects.toMatchObject({ status: 404 });
  });

  it("onboarding drafts the agreement; the admin fills in the term and fee, previews, then sends it", async () => {
    const f = await fixture();
    const admin = asUser(f.admin);
    const { id: dealerId } = await createDealer(admin, { name: "Dee", email: "dee@dealer.in", phone: "9811100055", password: "Dealer@123", commissionShareBps: 2000, regionIds: [] });
    const d = await db.dealer.findUniqueOrThrow({ where: { id: dealerId } });
    const dealer = asUser({ id: d.userId, role: "DEALER", name: "Dee", dealerId });
    const r = await dealerOnboardShop(
      dealer,
      zDealerShopInput.parse({
        name: "Bill Only Mart",
        contactPhone: "9822200081",
        deliveryRadiusKm: 3,
        avgPrepMinutes: 10,
        mode: "BILLING",
        address: { line1: "3 Test Road", city: "Bengaluru", state: "Karnataka", pincode: "560034", latitude: 12.93, longitude: 77.62 },
        owner: { name: "Ravi", email: "ravi@shop.in", phone: "9822200082", password: "Owner@123" },
      }),
    );
    const shopId = r.id;
    // Nothing is emailed yet: no link, the dealer can't send it and nothing can be signed.
    const draft = await db.shopAgreement.findFirstOrThrow({ where: { shopId } });
    expect(draft).toMatchObject({ status: "DRAFT", tokenHash: null, sentAt: null, terms: null });
    await expect(resendAgreement(dealer, shopId)).rejects.toMatchObject({ status: 400 });
    await expect(sendAgreement(dealer, shopId)).rejects.toMatchObject({ status: 403 });
    await expect(saveAgreementDetails(dealer, shopId, (await agreementSummary(shopId))!.details)).rejects.toMatchObject({ status: 403 });
    expect((await agreementSummary(shopId))!.details).toMatchObject({ termMonths: 12, noticeDays: 30, feeAmount: 0 });

    // The template's placeholders are filled from the shop and the details.
    await updateSettingsGroup(
      "agreement",
      { billingTemplate: "# 1. Term\n- {{shop_name}} uses the software for {{term}} from {{start_date}} to {{end_date}}.\n- Fee: {{fee}}.\n- {{dealer_clause}}\n# 2. Empty\n- {{cod_clause}}" },
      null,
    );
    await expect(updateSettingsGroup("agreement", { billingTemplate: "{{nope}}" }, null)).rejects.toThrow(/Unknown placeholder: \{\{nope\}\}/);
    await saveAgreementDetails(admin, shopId, {
      termMonths: 24,
      startDate: "2027-01-01",
      feeAmount: 49_900,
      feePeriod: "MONTH",
      noticeDays: 60,
      payoutDays: 3,
      extraTerms: "First 3 months free.\n",
    });
    const preview = await previewAgreementPdf(admin, shopId);
    expect(preview.pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect((await db.shopAgreement.findFirstOrThrow({ where: { shopId } })).status).toBe("DRAFT");

    const sent = await sendAgreement(admin, shopId);
    expect(sent).toMatchObject({ status: "PENDING", sentTo: "ravi@shop.in", sent: true });
    const view = await agreementForToken(tokenOf(sent.devLink));
    expect(view.terms.kind).toBe("BILLING");
    expect(view.terms.period).toEqual({ term: "2 years", start: "1 January 2027", end: "31 December 2028" });
    expect(view.terms.sections).toEqual([
      {
        title: "1. Term",
        items: [
          "Bill Only Mart uses the software for 2 years from 1 January 2027 to 31 December 2028.",
          "Fee: ₹499 per month.",
          "The shop was onboarded by Dee, the Platform's regional partner, who supports the shop locally.",
        ],
      },
      { title: "2. Additional terms", items: ["First 3 months free."] },
    ]);
    expect(view.terms.keyTerms).toEqual([
      ["Term", "2 years (1 January 2027 to 31 December 2028)"],
      ["Fee", "₹499 per month"],
      ["Notice period", "60 days"],
    ]);

    // Edit & resend: the same agreement goes back to draft with its details; the emailed link stops working.
    await prepareAgreement(admin, shopId);
    const s1 = (await agreementSummary(shopId))!;
    expect(s1).toMatchObject({ status: "DRAFT", number: sent.number, details: { termMonths: 24, feeAmount: 49_900 } });
    await expect(agreementForToken(tokenOf(sent.devLink))).rejects.toMatchObject({ status: 404 });
    const again = await sendAgreement(admin, shopId, { ...s1.details, termMonths: 12 });
    expect(again.number).toBe(sent.number);
    expect(await db.shopAgreement.count({ where: { shopId } })).toBe(1);
    expect((await agreementForToken(tokenOf(again.devLink))).terms.period?.term).toBe("1 year");

    // Billing-only owners get their login once they sign.
    expect((await db.user.findUniqueOrThrow({ where: { email: "ravi@shop.in" } })).welcomeSentAt).toBeNull();
    const t2 = tokenOf(again.devLink);
    const { devCode } = await sendAgreementCode(t2);
    expect(await acceptAgreement(t2, { name: "Ravi", code: devCode! }, meta)).toEqual({ signed: true, activated: false });
    expect((await db.user.findUniqueOrThrow({ where: { email: "ravi@shop.in" } })).welcomeSentAt).not.toBeNull();
    const shop = await db.shop.findUniqueOrThrow({ where: { id: shopId } });
    expect(shop.isActive).toBe(false); // never listed online
    expect(shop.agreementAcceptedAt).not.toBeNull();
  });

  it("the admin can open a billing-only shop before it is signed; online shops can't, and it can still be signed", async () => {
    const { f, dealer, shopId, token } = await onboard();
    const admin = asUser({ ...f.admin, name: "Head Office" });
    const get = () => db.shop.findUniqueOrThrow({ where: { id: shopId } });
    await expect(setAgreementSkipped(admin, shopId, true)).rejects.toThrow(/Only billing-only/);
    await db.shop.update({ where: { id: shopId }, data: { mode: "BILLING" } });
    expect(agreementBlocks(await get(), true)).toBe(true);
    await expect(setAgreementSkipped(dealer, shopId, true)).rejects.toMatchObject({ status: 403 });

    await setAgreementSkipped(admin, shopId, true);
    await setAgreementSkipped(admin, shopId, true);
    const s = await get();
    expect([agreementBlocks(s, true), s.agreementSkippedBy, s.agreementAcceptedAt, s.isActive]).toEqual([false, "Head Office", null, false]);
    expect(await db.auditLog.count({ where: { action: "agreement.skip", entityId: shopId } })).toBe(1);
    // Going online later still needs the signature.
    expect(agreementBlocks({ ...s, mode: "BOTH" }, true)).toBe(true);
    // The link already sent still works.
    expect(await db.shopAgreement.count({ where: { shopId, status: "PENDING" } })).toBe(1);
    expect(token).toBeTruthy();

    await setAgreementSkipped(admin, shopId, false);
    expect(agreementBlocks(await get(), true)).toBe(true);
    await db.shop.update({ where: { id: shopId }, data: { agreementAcceptedAt: new Date() } });
    await expect(setAgreementSkipped(admin, shopId, true)).rejects.toMatchObject({ status: 409 });
    // Shops that signed up themselves have no agreement and aren't held back.
    expect(agreementBlocks({ mode: "BILLING", agreementAcceptedAt: null, agreementSkippedAt: null }, false)).toBe(false);
  });

  it("dealers and riders added by staff get their welcome right away", async () => {
    const { dealer } = await onboard();
    const d = await db.user.findUniqueOrThrow({ where: { id: dealer.id } });
    expect(d.welcomeSentAt).not.toBeNull();
    expect(d.welcomeSecret).toBeNull();

    const r = await createRider(dealer, {
      name: "Ravi Rider",
      email: "ravi@rider.in",
      phone: "9822200093",
      password: null,
      vehicleType: "BIKE",
      vehicleNumber: null,
    });
    const ru = await db.rider.findUniqueOrThrow({ where: { id: r.id }, include: { user: true } });
    expect(r.temporaryPassword).toBeTruthy();
    expect(ru.user.welcomeSentAt).not.toBeNull();
    expect(ru.user.welcomeSecret).toBeNull();
  });
});
