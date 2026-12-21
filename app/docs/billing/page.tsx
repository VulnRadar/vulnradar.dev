import Link from "next/link";
import { pluralize } from "@/lib/ui/plural";

import { APP_NAME, BILLING_ENABLED } from "@/lib/config/constants";
import { PLANS, PRODUCTS } from "@/lib/billing/catalog";
import {
  CREDIT_KIND_ORDER,
  CREDIT_KINDS,
} from "@/components/billing/credit-kinds";
import { AI_CREDIT_TIERS } from "@/lib/billing/ai-credit-catalog";
import { GITHUB_CREDIT_TIERS } from "@/lib/billing/github-credit-catalog";
import { BROWSERBASE_CREDIT_TIERS } from "@/lib/billing/browserbase-credit-catalog";
import {
  CONFIG_AI_USAGE_WINDOW_HOURS,
  CONFIG_BILLING_PLAN_CHANGES_EFFECTIVE_DATE,
  CONFIG_GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS,
} from "@/lib/config/config-values";
import { DocsTocSpy } from "../docs-toc-spy";
import {
  DocsHero,
  DocsSection,
  DocsSubSection,
  DocsCallout,
  DocsCreditName,
  DocsLimitsTable,
  type DocsLimitsRow,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/**
 * Read off the catalog rather than restated, because the discount constant
 * itself is module-private: a yearly product's price against twelve of its
 * plan's monthly price is the same number, and it cannot go stale.
 */
function yearlyDiscountPercent(): number {
  const yearly = PRODUCTS.find((product) => product.interval === "year");
  const plan = PLANS.find((p) => p.id === yearly?.planId);
  if (!yearly || !plan || plan.priceInCents === 0) return 0;
  return Math.round((1 - yearly.priceInCents / (plan.priceInCents * 12)) * 100);
}

function priceLabel(cents: number): string {
  if (cents === 0) return "Free";
  return `$${(cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  })}`;
}

const FREQUENCY_WORDS: Record<number, string> = {
  168: "weekly",
  24: "daily",
  6: "every 6 hours",
  1: "hourly",
};

function retentionLabel(days: number): string {
  if (days % 365 === 0) return pluralize(days / 365, "year");
  return pluralize(Math.round(days / 30.4), "month");
}

const LIMIT_ROWS: DocsLimitsRow[] = [
  { limit: "dailyScans", label: "Scans per day" },
  { limit: "concurrentScans", label: "Scans running at once" },
  { limit: "bulkScanUrls", label: "URLs per bulk scan" },
  { limit: "crawlPages", label: "Pages one crawl may scan" },
  {
    limit: "scheduledScans",
    label: "Monitored sites (scheduled scans)",
    cells: Object.fromEntries(
      PLANS.map((plan) => [
        plan.id,
        `${plan.limits.scheduledScans}, ${FREQUENCY_WORDS[plan.limits.scheduleMinIntervalHours] ?? `every ${plan.limits.scheduleMinIntervalHours} hours`}`,
      ]),
    ),
  },
  { limit: "verifiedDomains", label: "Verified domains" },
  {
    limit: "historyRetentionDays",
    label: "Scan history kept",
    cells: Object.fromEntries(
      PLANS.map((plan) => [
        plan.id,
        retentionLabel(plan.limits.historyRetentionDays),
      ]),
    ),
  },
  { limit: "apiKeys", label: "API keys" },
  { limit: "apiRequestsPerDay", label: "API requests per day" },
  { limit: "webhooks", label: "Webhooks" },
  { limit: "teams", label: "Teams" },
  { limit: "teamMembers", label: "Members per team" },
  { limit: "aiTokensPerWindow", label: "AI tokens per window" },
  {
    limit: "githubReviewTokensPerWindow",
    label: "Repo-review tokens per window",
    // Free has no repo-review token budget but does get a trial run, so
    // "Not included" told people a feature they could use was closed to them.
    cells: {
      free: `One trial review per ${CONFIG_GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS} hours`,
    },
  },
  {
    limit: "browserbaseMinutesPerMonth",
    label: "Live-browser minutes per month",
  },
];

export default function BillingDocsPage() {
  const yearlyPercent = yearlyDiscountPercent();

  return (
    <div className="space-y-12 sm:space-y-16">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Plans and Billing"
        description={`What each plan raises, how to change plan, how the three credit balances work, and exactly what happens when you cancel or a payment fails. Every number below is read from ${APP_NAME}'s own plan catalog at build time, so this page cannot drift from what the app enforces.`}
        stats={[
          { value: String(PLANS.length), label: "Plans" },
          { value: `${yearlyPercent}%`, label: "Off when billed yearly" },
          { value: String(CREDIT_KIND_ORDER.length), label: "Credit balances" },
        ]}
      />

      <DocsSection id="overview" title="Overview">
        <p className="text-sm leading-relaxed text-muted-foreground">
          The detection engine is identical on every plan, down to the check
          IDs. Paying does not unlock checks or a better scanner; it raises
          volume limits and unlocks a short list of features: chat alerts, share
          and badge options, GitHub issues, teams and compliance-mapped reports.
          Every export, diffing, the CLI, the GitHub Action, the basic badge and
          email alerts stay free. That is deliberate, and it is why the free
          tier is worth using on its own.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Two things are billed separately from your plan. Your{" "}
          <strong className="text-foreground">plan</strong> is a monthly or
          yearly subscription.{" "}
          <strong className="text-foreground">Credits</strong> are one-off
          purchases that top up three specific metered features (AI, repo
          review, live browser sessions) once that plan&rsquo;s included
          allowance for the period is spent. You never need credits to scan.
        </p>
        <DocsCallout
          variant="info"
          title="Dropping a plan does not delete your keys, webhooks or schedules"
        >
          <p>
            Moving to a lower plan stops you creating new keys, webhooks or
            schedules past the lower plan&rsquo;s limit. The over-limit check
            runs at creation time, not as a sweep over what exists. Scan history
            is the one thing with a time limit, covered under{" "}
            <a href="#plan-changes" className={LINK}>
              The 4.0 plan changes
            </a>
            .
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="plans" title="What each plan includes">
        <div className="flex flex-col gap-3 sm:flex-row">
          {PLANS.map((plan) => (
            <div
              key={plan.id}
              className="flex-1 rounded-lg border border-border/50 bg-card/50 p-4"
            >
              <div className="text-sm font-semibold text-foreground">
                {plan.name}
              </div>
              <div className="mt-1 text-lg font-semibold tabular-nums text-primary">
                {priceLabel(plan.priceInCents)}
                {plan.priceInCents > 0 && (
                  <span className="text-xs font-normal text-muted-foreground">
                    /month
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {plan.description}
              </p>
            </div>
          ))}
        </div>

        <DocsLimitsTable
          caption="Every per-plan limit the application enforces"
          rows={LIMIT_ROWS}
        />

        <p className="text-sm leading-relaxed text-muted-foreground">
          Nothing in that table is unlimited, on any plan. &ldquo;Not
          included&rdquo; is <InlineCode>0</InlineCode>. The AI, repo-review and
          live-browser rows run on metered third-party capacity rather than our
          own compute, so no tier is an unbounded budget. Bringing your own AI
          key bypasses the two token caps entirely instead of raising them,
          which is covered on the{" "}
          <Link
            href="/docs/ai"
            className="text-primary underline-offset-2 hover:underline"
          >
            AI Features
          </Link>{" "}
          page.
        </p>

        <DocsSubSection id="reading" title="Reading this table">
          <ul className="list-disc space-y-2 pl-6 text-sm leading-relaxed text-muted-foreground">
            <li>Scans and API requests per day reset at 00:00 UTC.</li>
            <li>
              AI tokens and repo-review tokens use a fixed window of{" "}
              {CONFIG_AI_USAGE_WINDOW_HOURS} hours.
            </li>
            <li>Live-browser minutes reset each calendar month.</li>
          </ul>
        </DocsSubSection>

        <DocsSubSection title="Monthly or yearly">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Every paid plan is sold on both intervals: {PRODUCTS.length}{" "}
            purchasable products in total. Yearly is {yearlyPercent}% cheaper
            than twelve monthly payments of the same plan. The limits are
            identical either way; the interval only changes when you are
            charged.
          </p>
        </DocsSubSection>

        <DocsCallout
          variant="info"
          title="An operator can change these numbers"
        >
          <p>
            On a self-hosted instance every limit above is an admin setting, not
            a hard-coded constant. The values shown here are the shipped
            defaults; the running instance reads its own settings, so a
            self-hosted deployment can raise or lower any of them without
            touching the code. See the{" "}
            <Link
              href="/docs/administration"
              className="text-primary underline-offset-2 hover:underline"
            >
              Administration
            </Link>{" "}
            page.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="plan-changes" title="The 4.0 plan changes">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Before 4.0 the plans were Free, Core Supporter ($5), Pro Supporter
          ($10) and Elite Supporter ($20). They are now Free, Pro, Team and
          Business, and several limits that used to be unlimited have a number.
          An account on a pre-4.0 plan moves like this:
        </p>
        <DocsTable
          caption="Where each pre-4.0 plan went"
          columns={[
            { key: "old", header: "Before 4.0" },
            { key: "now", header: "Now" },
          ]}
          data={[
            { old: "Core Supporter", now: "Pro" },
            { old: "Pro Supporter", now: "Pro" },
            { old: "Elite Supporter", now: "Team" },
          ]}
        />
        <DocsCallout
          variant="info"
          title={`Nothing changes until ${CONFIG_BILLING_PLAN_CHANGES_EFFECTIVE_DATE}`}
        >
          <p>
            Until that date every account keeps the higher of its old and new
            limits, every feature that moves behind a plan stays on for
            everyone, and no scan history is deleted or hidden. The date is
            about 60 days after release, and signed-in users see a notice with
            it and a link to their data export under{" "}
            <DocsUiPath to="profile.data" />. On a self-hosted instance with
            billing off, none of this ever applies.
          </p>
        </DocsCallout>
        <p className="text-sm leading-relaxed text-muted-foreground">
          From that date these move behind a plan. Existing things keep working;
          only creating or switching to them is refused.
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>
            <strong className="text-foreground">Pro and up:</strong> Slack,
            Discord and Microsoft Teams webhooks, the{" "}
            <InlineCode>scan.regressed</InlineCode> webhook event (the
            regression email stays free), a custom share-link expiry, saving
            custom badge options, and opening GitHub issues from findings.
          </li>
          <li>
            <strong className="text-foreground">Team and up:</strong> the
            compliance-mapped report export. Every other export format stays
            free.
          </li>
          <li>
            <strong className="text-foreground">Lower than before:</strong> Free
            scans per day (25 to 20), monitored sites (3 daily to 2 weekly) and
            live-browser minutes (30 to 10); Pro Supporter loses its team and 3
            seats; Elite Supporter&rsquo;s unlimited API keys, webhooks and
            scheduled scans become 25, 25 and 30; and every plan gets a
            verified-domain cap.
          </li>
          <li>
            <strong className="text-foreground">Scan history</strong> is kept
            for the window in the table above, and older scans are only removed
            from the effective date on. Export before then if you want to keep
            them.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="upgrading" title="Upgrading and downgrading">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Pick a plan on <InlineCode>/pricing</InlineCode> and choose monthly or
          yearly. That takes you to a checkout page which collects payment
          through Stripe; card details are entered in Stripe&rsquo;s own hosted
          fields and never reach our servers. The new limits apply as soon as
          Stripe confirms the payment.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Moving between paid plans switches the subscription you already have,
          on the card already on file. A higher plan, or a different billing
          period, charges the prorated difference to that card straight away,
          and the new plan starts once that charge goes through; if it is
          declined, you stay on the plan you had. A lower plan on the same
          billing period charges nothing at the time: the unused part of the
          period comes off your next invoice. Invoices, receipts, and your saved
          payment method live in the Stripe billing portal, reachable from{" "}
          <DocsUiPath to="profile.billing" /> under &ldquo;Manage
          billing&rdquo;.
        </p>
      </DocsSection>

      <DocsSection id="free-trial" title="Free trial">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Where free trials are switched on, any paid plan can be tried first,
          monthly or yearly. A card is required before the trial starts: it is
          collected and checked through the same Stripe fields as a purchase,
          and nothing is switched on until that check has passed. The trial runs
          for the <InlineCode>TRIAL_DAYS</InlineCode> setting, 7 days as it
          ships, with the full limits of the plan you picked. When it ends, the
          subscription charges that plan&rsquo;s price to the card by itself.
          You get an email and an in-app notice shortly before that happens,
          whatever your marketing preferences say.
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>
            <strong className="text-foreground">Cancelling is free.</strong>{" "}
            Cancel from <DocsUiPath to="profile.billing" /> at any point in the
            trial and nothing is charged. You keep the plan until the trial
            would have ended, then drop to free. The reminder&rsquo;s Cancel
            link opens that page with the confirmation already showing, so you
            sign in first and it is one click.
          </li>
          <li>
            <strong className="text-foreground">
              Switching plan keeps the end date.
            </strong>{" "}
            Moving to another plan during the trial does not start a new trial
            or move the date the first charge happens.
          </li>
          <li>
            <strong className="text-foreground">A removed card ends it.</strong>{" "}
            If the card is gone when the trial ends, the subscription is
            cancelled rather than left running unpaid.
          </li>
        </ul>
        <DocsCallout
          variant="info"
          title="One trial per person, across all plans"
        >
          <p>
            You get one trial, ever. Whichever plan you trial, you cannot trial
            it again or trial a different one. It is checked against the
            account, its email address (normalised, so plus-addressing and dots
            do not make a new one) and the card, and an earlier trial on an
            account that was later deleted still counts. A refunded or disputed
            first charge does not make you eligible again.
          </p>
          <p>
            A trial is for an account that has never paid for {APP_NAME}:
            verified, not disabled, not staff, with no gifted plan, and not on a
            disposable email address. Someone who has paid before, then
            cancelled, does not get a trial on the way back.
          </p>
        </DocsCallout>
        <p className="text-sm leading-relaxed text-muted-foreground">
          A referral discount and a trial can go together. The discount does not
          get spent on the free trial: it comes off the first paid invoice once
          the trial ends, as the{" "}
          <Link href="/legal/referral-program" className={LINK}>
            referral program terms
          </Link>{" "}
          say.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          For operators, <InlineCode>TRIALS_ENABLED</InlineCode> turns trials on
          and <InlineCode>TRIAL_DAYS</InlineCode> sets the length. Trials ship
          off, and they do nothing unless billing is on as well: with billing
          off there is nothing to trial and no trial controls render. The free
          tier needs no card and is not time-limited, so it works as a trial of
          the scanner whether or not paid trials are on.
        </p>
      </DocsSection>

      <DocsSection id="credits" title="Credits">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Three features meter usage because each one costs real money per call
          to a third party. Each has an allowance included with your plan, and
          each has a matching credit balance you can top up. Credits are spent
          only after the included allowance for that period is gone, they are a
          one-off purchase rather than a subscription, and they do not expire
          with the billing period.
        </p>

        <DocsTable
          caption="The three credit balances, what each one pays for, and when it is spent"
          columns={[
            { key: "credit", header: "Credit" },
            { key: "pays", header: "Pays for", className: "w-full" },
            { key: "included", header: "Included allowance" },
          ]}
          data={[
            {
              credit: <DocsCreditName kind="ai" />,
              pays: "AI finding verification, once the window allowance is gone. Chat and scan summaries do not spend credits.",
              included: "Per fixed window, by plan",
            },
            {
              credit: <DocsCreditName kind="github" />,
              pays: "Whole-repository AI code review on a connected GitHub repo. Metered separately because one review is far larger than one chat message.",
              included: "Per fixed window, by plan",
            },
            {
              credit: <DocsCreditName kind="browser" />,
              pays: "Interactive browser sessions used for authenticated scanning. Billed in minutes of session time.",
              included: "Per calendar month, by plan",
            },
          ]}
        />

        <DocsSubSection title="What a top-up costs">
          <DocsTable
            caption="Credit top-up tiers currently sold"
            columns={[
              { key: "kind", header: "Credit" },
              { key: "tier", header: "Tier" },
              { key: "price", header: "Price" },
            ]}
            data={[
              ...AI_CREDIT_TIERS.map((tier) => ({
                kind: CREDIT_KINDS.ai.name,
                tier: `${tier.tokens.toLocaleString()} tokens`,
                price: priceLabel(tier.priceInCents),
              })),
              ...GITHUB_CREDIT_TIERS.map((tier) => ({
                kind: CREDIT_KINDS.github.name,
                tier: `${tier.tokens.toLocaleString()} tokens`,
                price: priceLabel(tier.priceInCents),
              })),
              ...BROWSERBASE_CREDIT_TIERS.map((tier) => ({
                kind: CREDIT_KINDS.browser.name,
                tier: `${tier.minutes.toLocaleString()} minutes`,
                price: priceLabel(tier.priceInCents),
              })),
            ]}
          />
          <p className="text-sm leading-relaxed text-muted-foreground">
            All three are bought from <DocsUiPath to="profile.billing" />, which
            shows the current balance beside each buy button. A purchase is
            credited once and only once: if the confirmation and the Stripe
            webhook both arrive, the second one is ignored rather than doubling
            your balance.
          </p>
        </DocsSubSection>

        <DocsCallout
          variant="warning"
          title="A refunded or disputed purchase is reversed"
        >
          <p>
            If a credit purchase is fully refunded or charged back, the credits
            it bought are removed from the balance, floored at zero so a spent
            balance cannot go negative. A partial refund is recorded but does
            not remove credits. A refund that arrives before the credits do
            stops them from being granted, and a dispute decided in your favour
            gives back exactly the credits it took.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="cancelling" title="Cancelling and reactivating">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Cancel from <DocsUiPath to="profile.billing" />. There are two options
          and they behave differently, so pick deliberately.
        </p>

        <DocsTable
          caption="The two cancellation options and what each one does"
          columns={[
            { key: "option", header: "Option" },
            { key: "effect", header: "What happens", className: "w-full" },
          ]}
          data={[
            {
              option: "Cancel at period end",
              effect:
                "Stripe stops renewing, and you keep every paid limit until the current period runs out. The account shows as canceling until then, and the plan drops to free when the period ends. This is the reversible one.",
            },
            {
              option: "Cancel immediately",
              effect:
                "The subscription ends now, the plan drops to free immediately, and the remainder of the period is not refunded unless you are inside the 14-day first-purchase refund window. Not reversible: starting again means a new subscription.",
            },
          ]}
        />

        <p className="text-sm leading-relaxed text-muted-foreground">
          While a subscription is in the{" "}
          <strong className="text-foreground">canceling</strong> state a
          Reactivate button appears in the same place. Reactivating clears the
          scheduled cancellation and keeps the existing subscription, so there
          is no new charge and no gap: you are simply billed as normal at the
          next renewal.
        </p>

        <DocsCallout variant="info" title="Cancelling never deletes anything">
          <p>
            Your scans, findings, API keys, webhooks, schedules and team
            memberships all survive a cancellation. You return to free-tier
            limits, which means you cannot create more of the things the free
            tier caps, but nothing you already have is removed. To delete your
            data, use the account deletion and data-export controls described on
            the{" "}
            <Link
              href="/docs/account-security"
              className="text-primary underline-offset-2 hover:underline"
            >
              Account and sign-in
            </Link>{" "}
            page.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="lapses" title="Failed payments and lapses">
        <p className="text-sm leading-relaxed text-muted-foreground">
          A failed renewal does not immediately drop you to free. The account is
          marked past due and you get an email, but paid limits stay in place
          while Stripe retries the charge, because a card that expired on a
          Friday should not cost you your scheduled scans over the weekend.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          The first failed renewal email says the card will be retried. If the
          retry fails too, the subscription is cancelled at once, the plan drops
          to free, and an email explains how to resubscribe from the pricing
          page. Staff accounts and gifted plans are never cancelled this way. If
          a retry succeeds instead, the account goes straight back to active and
          a receipt is recorded in your billing history. Update the card in the
          Stripe billing portal from <DocsUiPath to="profile.billing" /> to end
          the retry cycle early.
        </p>
      </DocsSection>

      <DocsSection id="refunds" title="Refunds">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Your first purchase of a paid plan is fully refundable for 14 days, no
          questions asked. Renewals are not refundable, but you can cancel
          anytime and keep access to the end of the period. Unused credit packs
          are refundable within the same 14 days; used credits are not. The full
          terms are in the{" "}
          <Link
            href="/legal/refunds"
            className="text-primary underline-offset-2 hover:underline"
          >
            Refund Policy
          </Link>
          . If something has gone wrong with a charge, open a{" "}
          <Link
            href="/docs/support#open-ticket"
            className="text-primary underline-offset-2 hover:underline"
          >
            support ticket
          </Link>{" "}
          rather than a chargeback: a dispute automatically claws back any
          credits the payment bought, which is worse for you than a
          conversation.
        </p>
        <DocsCallout variant="info" title="Where the policy lives">
          <p>
            The refund position is stated on the pricing page. Payment
            processing, card handling and what billing data is retained are
            covered in the{" "}
            <Link
              href="/legal/privacy"
              className="text-primary underline-offset-2 hover:underline"
            >
              privacy policy
            </Link>
            .
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="referrals" title="Referrals">
        <p className="text-sm leading-relaxed text-muted-foreground">
          A member can share a referral code. The person who signs up with it
          gets a discount on their first paid plan, and the member gets billing
          credit once that payment has stood for a while without being refunded
          or disputed. The credit comes off the member&rsquo;s next subscription
          invoice, has no cash value, and never pays for the one-time credit
          purchases above. The amounts, the limits and what does not qualify are
          in the{" "}
          <Link href="/legal/referral-program" className={LINK}>
            referral program terms
          </Link>
          , which carry their own version and date.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          For operators, every number is a setting in the{" "}
          <Link href="/docs/config#settings-referrals" className={LINK}>
            Referrals group
          </Link>
          , and <InlineCode>REFERRALS_ENABLED</InlineCode> turns the program on.
          It ships off, and it does nothing unless billing is on as well: with
          billing off, no referral page renders and a referral link goes to
          plain sign-up.
        </p>
      </DocsSection>

      <DocsSection id="self-hosted" title="Self-hosted instances">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Billing is a feature of the hosted service, not a requirement of the
          software.{" "}
          {BILLING_ENABLED
            ? "It is enabled on this deployment."
            : "It is disabled on this deployment, so everything on this page is background information rather than something you will see."}{" "}
          When billing is turned off, every account resolves to unlimited plan
          limits, the pricing and checkout pages say there is nothing to buy,
          and upgrade prompts disappear. To turn billing on for your own
          instance, with your own Stripe account, follow{" "}
          <Link href="/docs/self-hosting/production#stripe" className={LINK}>
            Stripe in the production guide
          </Link>
          .
        </p>
        <DocsCallout
          variant="warning"
          title="Turning it off has a runtime half and a build-time half"
        >
          <p>
            The admin toggle takes effect for limit enforcement within the
            settings cache window, with no redeploy. The user-interface half
            (the pricing page, the nav link, upgrade prompts, the checkout
            guards) and the Stripe client itself read the value compiled into
            the build, so a deployment that should never show billing at all
            wants <InlineCode>CONFIG_BILLING_ENABLED=false</InlineCode> set
            before the build, not just the admin toggle flipped afterwards.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="see-also" title="See also">
        <ul>
          <li>
            <Link href="/docs/ai" className={LINK}>
              AI Features
            </Link>
            : what spends the AI token balance, and the off switch.
          </li>
          <li>
            <Link href="/docs/github" className={LINK}>
              Scanning a GitHub repo
            </Link>
            : what spends repo-review tokens.
          </li>
          <li>
            <Link href="/docs/teams" className={LINK}>
              Teams
            </Link>
            : seat limits per plan.
          </li>
          <li>
            <Link href="/docs/rate-limits" className={LINK}>
              Rate Limits
            </Link>
            : what happens when a daily limit is reached.
          </li>
        </ul>
      </DocsSection>
    </div>
  );
}
