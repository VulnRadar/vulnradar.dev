import { APP_NAME } from "@/lib/config/constants";
import {
  CONFIG_REFERRAL_ATTRIBUTION_DAYS,
  CONFIG_REFERRAL_CREDIT_EXPIRY_DAYS,
  CONFIG_REFERRAL_DISCOUNT_PERCENT,
  CONFIG_REFERRAL_DISCOUNT_WINDOW_DAYS,
  CONFIG_REFERRAL_HOLD_DAYS,
  CONFIG_REFERRAL_LIFETIME_CAP_CENTS,
  CONFIG_REFERRAL_MAX_REWARDS_PER_YEAR,
  CONFIG_REFERRAL_REWARD_PERCENT,
} from "@/lib/config/config-values";
import { getPaidPlans } from "@/lib/billing/catalog";
import {
  REFERRAL_TERMS_DATE,
  REFERRAL_TERMS_VERSION,
} from "@/lib/referrals/states";
import { DocsBody } from "@/components/docs/docs-body";
import {
  LegalPageHeader,
  LegalSection,
  LegalList,
  LegalCallout,
  LegalToc,
} from "@/components/legal";
import { InlineLink } from "@/components/shared/inline-link";

const SECTIONS = [
  { id: "who-can-join", label: "1. Who Can Join" },
  { id: "how-a-referral-is-counted", label: "2. How a Referral Is Counted" },
  { id: "new-member", label: "3. What the New Member Gets" },
  { id: "referrer", label: "4. What the Referrer Gets" },
  { id: "reversals", label: "5. When Credit Is Taken Back" },
  { id: "not-eligible", label: "6. What Does Not Qualify" },
  { id: "data", label: "7. What We Store" },
  { id: "changes", label: "8. Changing or Ending the Program" },
  { id: "contact", label: "9. Contact" },
];

function usd(cents: number): string {
  const dollars = cents / 100;
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;
}

/** "Pro $4.50, Team $14.50, Business $39.50": each paid plan's share of its monthly price. */
function amountsAt(percent: number): string {
  return getPaidPlans()
    .map((p) => `${p.name} ${usd((p.priceInCents * percent) / 100)}`)
    .join(", ");
}

// Every figure below is the default this site ships with. The admin settings
// that drive the program can change them, and when they do this page changes
// with a new version and date in lib/referrals/states.ts, not a silent edit.
// The compile-legal-knowledge script resolves these names back to the same
// config values, so the names here and there must stay in step.
const discountPercent = CONFIG_REFERRAL_DISCOUNT_PERCENT;
const rewardPercent = CONFIG_REFERRAL_REWARD_PERCENT;
const holdDays = CONFIG_REFERRAL_HOLD_DAYS;
const attributionDays = CONFIG_REFERRAL_ATTRIBUTION_DAYS;
const discountWindowDays = CONFIG_REFERRAL_DISCOUNT_WINDOW_DAYS;
const maxRewardsPerYear = CONFIG_REFERRAL_MAX_REWARDS_PER_YEAR;
const creditExpiryDays = CONFIG_REFERRAL_CREDIT_EXPIRY_DAYS;
const lifetimeCap = usd(CONFIG_REFERRAL_LIFETIME_CAP_CENTS);
const discountAmounts = amountsAt(discountPercent);
const rewardAmounts = amountsAt(rewardPercent);

export default function ReferralProgramPage() {
  return (
    <DocsBody page="legal-referral-program" as="article" className="space-y-8">
      <LegalPageHeader
        title="Referral Program Terms"
        lastUpdated={REFERRAL_TERMS_DATE}
      />

      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
        These are version {REFERRAL_TERMS_VERSION} of the terms for the{" "}
        {APP_NAME} referral program. They sit beside the{" "}
        <InlineLink href="/legal/terms">Terms of Service</InlineLink> and have
        their own date, so a change here never asks anyone to accept the main
        Terms again. Joining the program records the version you accepted.
      </p>

      <LegalToc items={SECTIONS} />

      <LegalSection id="who-can-join" title="1. Who Can Join">
        <p>
          Any member with a verified email address and an account in good
          standing can join the program from the Referrals section of their
          account, while the program is running on vulnradar.dev. Staff accounts
          cannot join, and nobody can join while a staff member is signed in as
          them. Leaving the program turns your code off: links stop working, and
          nobody else is ever given that code. You can join again later, under
          the terms in force then, and your code works again unless staff had
          turned it off. Credit you already earned stays with you.
        </p>
        <p>
          The program belongs to the hosted service. A self-hosted instance has
          no referral program unless its operator turns on billing and the
          program, and then the numbers on that instance are the operator&apos;s
          to set.
        </p>
      </LegalSection>

      <LegalSection
        id="how-a-referral-is-counted"
        title="2. How a Referral Is Counted"
      >
        <p>
          Opening a referral link stores one first-party cookie that holds only
          the code, for {attributionDays} days, and takes the visitor to the
          sign-up page. The first link wins: a later link does not replace the
          code already stored. The sign-up form shows the code it will use and
          lets the visitor remove it.
        </p>
        <p>
          A referral is counted when a new account is created with that code, by
          email or by signing in with GitHub or Discord. A code can only be
          added while the account is being created. It can never be added to an
          account that already exists.
        </p>
      </LegalSection>

      <LegalSection id="new-member" title="3. What the New Member Gets">
        <p>
          The new member gets {discountPercent}% of the plan&apos;s monthly
          price off the first invoice of their first paid subscription, once. On
          the current prices that is {discountAmounts}. On a monthly plan that
          is {discountPercent}% off the first month. On a yearly plan it is the
          same amount off the first year, so a yearly sign-up never costs more
          than a monthly one.
        </p>
        <LegalList
          items={[
            <>
              The discount is valid for {discountWindowDays} days after the
              account is created.
            </>,
            "It applies only to the first paid subscription, and only to an account that has never paid before.",
            "It never applies to one-time credit purchases.",
            "After a free trial, the discount comes off the first paid invoice, not the free trial invoice.",
          ]}
        />
      </LegalSection>

      <LegalSection id="referrer" title="4. What the Referrer Gets">
        <p>
          When the new member&apos;s first payment succeeds, the referrer earns
          credit of {rewardPercent}% of that plan&apos;s monthly price, and
          never more than the new member actually paid on that first invoice
          before tax. On the current prices that is {rewardAmounts}. The credit
          is paid {holdDays} days after the payment clears, and only if the
          payment was not refunded or disputed in the meantime.
        </p>
        <LegalList
          items={[
            "The credit is a balance on your Stripe customer account. It comes off your next subscription invoice by itself.",
            "It has no cash value, cannot be withdrawn, and cannot be transferred to anyone. It never reaches one-time credit purchases.",
            "If you are on the free plan when it is paid, it waits on your account and reduces your first subscription invoice.",
            <>
              A referrer earns at most {maxRewardsPerYear} rewards in any
              rolling year and {lifetimeCap} in total. A referral over a limit
              earns no reward, and the new member keeps the discount.
            </>,
            <>
              Credit still unspent {creditExpiryDays} days after it was paid,
              with no subscription invoice in between, is removed. The Referrals
              section shows the date.
            </>,
          ]}
        />
        <p>
          You see counts and amounts, never who signed up, and no email names
          the person you referred.
        </p>
      </LegalSection>

      <LegalSection id="reversals" title="5. When Credit Is Taken Back">
        <p>
          A refund, in whole or in part, or a dispute of the new member&apos;s
          first payment cancels the reward before it is paid. If it happens
          after the credit was paid, we take back what is still unspent: at most
          the reward, and at most the balance you have. It never turns into a
          debt, and credit you already used on an invoice is not recovered.
        </p>
        <p>
          If the referrer deletes their account before the reward is paid, the
          reward is forfeited. If the new member deletes their account, the
          reward is still paid unless that payment was refunded.
        </p>
      </LegalSection>

      <LegalSection id="not-eligible" title="6. What Does Not Qualify">
        <p>A referral earns no reward when any of these is true:</p>
        <LegalList
          items={[
            "The new account is the referrer's own account, or uses the referrer's own email address. Plus-tags are ignored, and so are dots in gmail.com and googlemail.com addresses.",
            "The new account signed up with a throwaway email domain.",
            "The email address was referred before, including by an account that has since been deleted. One email address earns one reward, ever.",
            "The new account is a staff account, or shares a team with the referrer when the first payment is made.",
            "The first payment was made with a card the referrer has also used.",
            <>
              The new member&apos;s first paid subscription started more than{" "}
              {discountWindowDays} days after their account was created.
            </>,
            <>
              Its first payment came after those {discountWindowDays} days and
              more than a week after the free trial ended, or after the
              subscription started when there was no trial.
            </>,
            "The referrer has reached a limit in section 4.",
          ]}
        />
        <p>
          Some signals also show up for honest people, so they put a referral on
          hold for a person to review instead of rejecting it: both accounts
          using the same network, both owning the same verified domain, the
          referrer&apos;s account being disabled when the reward falls due, and
          an unusual number of sign-ups on one code in a day. A reviewed
          referral is either released and paid, or rejected with the reason
          recorded.
        </p>
        <LegalCallout variant="warning" title="Abuse">
          <p>
            Creating accounts to refer yourself, buying and refunding, or
            otherwise gaming the program can end your participation, remove the
            credit involved, and fall under the{" "}
            <InlineLink href="/legal/acceptable-use">
              Acceptable Use Policy
            </InlineLink>
            .
          </p>
        </LegalCallout>
      </LegalSection>

      <LegalSection id="data" title="7. What We Store">
        <p>
          A click on a referral link adds one to a counter for that code and
          that day. We keep nothing about the visitor, so someone who clicks and
          never signs up leaves nothing behind. Each sign-up with a code becomes
          one record that holds its state, its amounts and its dates. The new
          member&apos;s email address and card are kept only as keyed digests
          that cannot be turned back into the address or the card.
        </p>
        <p>
          When an account is deleted, its records keep their state, amounts and
          digests but no longer point at anyone, which is how one email address
          stays limited to one reward. The cookie, the rest of what we collect
          and how long we keep it are in the{" "}
          <InlineLink href="/legal/privacy">Privacy Policy</InlineLink>.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="8. Changing or Ending the Program">
        <p>
          We can change the amounts, the limits or these terms, or end the
          program, at any time. A change is posted on this page with a new
          version and date, and applies to referrals counted after it. Credit
          you have already been paid stays on your account and is used and
          expires under the rules above, even if the program ends.
        </p>
      </LegalSection>

      <LegalSection id="contact" title="9. Contact">
        <p>
          Questions about a referral or a reward go through{" "}
          <InlineLink href="/contact">contact</InlineLink>. Please do not open a
          payment dispute for a referral question: a dispute takes back the
          credit it bought.
        </p>
      </LegalSection>
    </DocsBody>
  );
}
