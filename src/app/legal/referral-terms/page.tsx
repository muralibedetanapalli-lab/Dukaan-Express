import { notFound } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { getSettings } from "@/server/services/settings";
import { bpsToPercent, formatINR } from "@/lib/money";
import { REFERRAL_TERMS_VERSION } from "@/lib/referral";
import { legalContext } from "../_lib/context";
import { Doc, List, Mail, Section } from "../_lib/ui";

export const metadata = { title: "Refer & Earn Terms" };

/** The terms referrers accept when they join. Until the programme opens only the admin can read them. Changed the text? Raise REFERRAL_TERMS_VERSION. */
export default async function ReferralTermsPage() {
  const [c, s] = await Promise.all([legalContext(), getSettings()]);
  const r = s.referral;
  if (!r.enabled && (await getSessionUser())?.role !== "SUPER_ADMIN") notFound();
  return (
    <Doc
      title="Refer & Earn Terms"
      intro={
        <p>
          These terms apply to people who refer shops to Dukaan Partner, operated by <b>{c.entity}</b> (&quot;we&quot;). By joining Refer &amp; Earn you accept them. Version {REFERRAL_TERMS_VERSION}.
        </p>
      }
    >
      <Section title="1. Who can join">
        <List>
          <li>Any eligible person or registered business can join. You need an active Dukaan Partner account.</li>
          <li>Give correct details. We may ask you to verify them. A valid PAN and bank account are needed before we can pay you.</li>
        </List>
      </Section>
      <Section title="2. What you earn">
        <List>
          <li>
            {formatINR(r.standardReward)} when a shop you referred pays for the Standard yearly plan and {formatINR(r.proReward)} for the Pro yearly plan. The current rates are always shown on your Refer &amp; Earn screen.
          </li>
          <li>One reward is earned per paid plan, whatever number of outlets the plan covers.</li>
          <li>If a shop moves from Standard to Pro while its Standard plan is running, you earn the difference between the two rewards.</li>
          <li>
            For a custom plan agreed with us, you earn {bpsToPercent(r.customBps)} of the money we actually receive for it, not counting GST, refunds and costs we only pass on. If the shop pays in instalments, you earn on each instalment. This percentage doesn&apos;t apply to Standard and Pro plans.
          </li>
          <li>Free plans, free trials, and unpaid or cancelled plans earn nothing.</li>
          <li>Rewards come only from shops you refer yourself. Nothing is earned for bringing in other referrers.</li>
        </List>
      </Section>
      <Section title="3. Renewals">
        <List>
          <li>You earn again each time a shop you referred renews and pays, at the reward rate on that day.</li>
          <li>You look after the shops you refer: we remind you before their plan ends, and you get in touch and help them renew. You can write down your follow-ups on your Refer &amp; Earn screen.</li>
          <li>A referral stays yours when the shop&apos;s plan ends, changes or renews.</li>
          <li>If we close the programme to new referrals, you keep earning on renewals of shops you had already referred, unless these terms are changed with notice under section 9.</li>
        </List>
      </Section>
      <Section title="4. Whose referral it is">
        <List>
          <li>A referral counts when the shop signs up with your link or code. The first valid referral recorded for a shop is the one that counts.</li>
          <li>Shops that are already our customers, or already in contact with us, may be excluded.</li>
          <li>You can&apos;t refer your own shop, use more than one account, or create shops only to earn rewards.</li>
          <li>If there is a dispute, our verified referral records decide.</li>
        </List>
      </Section>
      <Section title="5. Approval and payment">
        <List>
          <li>We check each reward and can approve it from {r.holdDays} days after the shop&apos;s payment.{s.plans.moneyBackEnabled && <> For a shop&apos;s first paid plan we wait until its {s.plans.moneyBackDays}-day money-back period is over.</>}</li>
          <li>We aim to transfer approved rewards to your bank account within one working day of approval, once your PAN and bank details are complete.</li>
          <li>Tax is deducted at source (TDS) where the law requires it. Your earnings, TDS and payments are shown on your Refer &amp; Earn screen.</li>
          <li>If a transfer fails because of wrong bank details, we pay again after you correct them.</li>
          <li>If a shop&apos;s plan is refunded before we pay you, that reward is cancelled.</li>
          <li>If a shop is refunded after you were paid for it, that reward is deducted from your next payout.</li>
        </List>
      </Section>
      <Section title="6. What is not allowed">
        <List>
          <li>Fake shops, artificial purchases, duplicate accounts or false information.</li>
          <li>Collecting money from shops on our behalf, or promising prices, discounts or features we haven&apos;t published.</li>
          <li>Misusing information about shops or their customers. You see a shop&apos;s business name, owner name, plan and renewal status. Use these only to help the shop with its plan, and don&apos;t pass them on.</li>
        </List>
      </Section>
      <Section title="7. Suspension">
        <List>
          <li>We may hold disputed rewards, and suspend or end your participation for a serious breach, fraud or misuse. We may recover amounts paid because of fraud, as the law allows.</li>
          <li>Rewards that were earned honestly and approved are still paid.</li>
        </List>
      </Section>
      <Section title="8. Regional Channel Partner">
        <List>
          <li>With {r.channelMinShops} paid and verified shops you can apply to become a Regional Channel Partner. We look at your results, the region, your ability to run it and your record.</li>
          <li>Reaching the number doesn&apos;t guarantee an appointment. It needs our written approval and a separate signed agreement on the territory, duties and commercial terms.</li>
          <li>Your referral rewards are kept separate and continue as before.</li>
        </List>
      </Section>
      <Section title="9. Changes">
        <p>We may change future reward rates and these terms with reasonable notice. Rewards already approved are not reduced, except for corrections, refunds, fraud or legal requirements.</p>
      </Section>
      <Section title="10. Tax and law">
        <List>
          <li>You are responsible for your own tax returns and registrations. We give you the TDS documents the law requires.</li>
          <li>These terms are governed by the laws of India. We try to settle disputes by discussion first; otherwise the courts at {c.jurisdiction} have jurisdiction.</li>
        </List>
      </Section>
      <Section title="11. Contact">
        <p>
          <Mail to={c.supportEmail} /> · {c.supportPhone}
        </p>
      </Section>
    </Doc>
  );
}
