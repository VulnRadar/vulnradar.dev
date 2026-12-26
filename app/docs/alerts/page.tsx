import Link from "next/link";

import { PLANS } from "@/lib/billing/catalog";
import { limitLabel } from "@/lib/ui/plan-labels";
import {
  DELIVERY_TIMEOUT_MS,
  RETRY_DELAY_MS,
  TEST_SEND_TARGET_LIMIT,
  TEST_SEND_USER_LIMIT,
} from "@/lib/webhooks/delivery-contract";
import { FAILURE_PAUSE_THRESHOLD } from "@/lib/webhooks/events";
import {
  DEFAULT_PREFERENCES,
  PREFERENCE_COPY,
} from "@/lib/notifications/columns";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsRelated,
  DocsSection,
  DocsStep,
  DocsSteps,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const WEBHOOK_CAPS = PLANS.map(
  (plan) => `${limitLabel(plan.limits.webhooks)} on ${plan.name}`,
).join(", ");

/** The email categories a scan alert comes from, in the order the tab lists them. */
const SCAN_EMAIL_KEYS = [
  "email_scan_complete",
  "email_critical_findings",
  "email_regression_alert",
  "email_schedules",
  "email_cert_expiry",
] as const;

const EMAIL_ROWS = [
  ...SCAN_EMAIL_KEYS.map((key) => ({
    category: PREFERENCE_COPY[key].label,
    when: PREFERENCE_COPY[key].description,
    on: DEFAULT_PREFERENCES[key] ? "On" : "Off",
  })),
  {
    category: PREFERENCE_COPY.email_posture_digest.label,
    when: PREFERENCE_COPY.email_posture_digest.description,
    // Its opt-in is a separate switch that starts off, not the preference column.
    on: "Off until you turn it on",
  },
  {
    category: PREFERENCE_COPY.email_reminders.label,
    when: PREFERENCE_COPY.email_reminders.description,
    on: DEFAULT_PREFERENCES.email_reminders ? "On" : "Off",
  },
];

const EventChoices = (
  <p>
    The add form asks what to send, with two boxes: Every completed scan, and
    Only new critical or high findings. Discord, Slack and Microsoft Teams start
    with only the second, so a schedule that runs every hour does not post
    twenty-four times a day. Tick the first box as well to hear about every
    scan. Discord, Slack and Teams addresses are a Pro feature (email alerts and
    plain webhooks stay on every plan), and they stay open to every plan until
    the plan-changes date on Plans and Billing.
  </p>
);

const SendTest = (
  <p>
    Press the paper plane, Send test webhook, on its row. A short test message
    lands in the channel within a few seconds. If nothing arrives, open Recent
    deliveries on the same row to see what the destination answered.
  </p>
);

export default function AlertsDocsPage() {
  return (
    <DocsBody page="alerts">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Alerts: email, Discord, Slack, Teams"
        description="Get told when a scan finishes or a new critical or high finding turns up, in the channel your team already reads. Discord, Slack and Teams each have a setup button that walks you through it."
      />

      <DocsRelated
        app={<DocsUiPath to="profile.developer.webhooks" />}
        api={
          <>
            <Link href="/docs/webhooks" className={LINK}>
              Receiving a delivery
            </Link>
            . Adding one is done in the app: there is no public API for it yet.
          </>
        }
        settings={
          <Link href="/docs/config#feature-flags" className={LINK}>
            Feature flags
          </Link>
        }
      />

      <DocsSection id="discord" title="Send scan alerts to Discord">
        <DocsSteps>
          <DocsStep title="Make a webhook in Discord">
            <p>
              In Discord, open the channel&apos;s settings, then Integrations,
              Webhooks, New Webhook, and press Copy Webhook URL. It starts with{" "}
              <InlineCode>https://discord.com/api/webhooks/</InlineCode>. Treat
              it like a password: anyone with it can post to that channel.
            </p>
          </DocsStep>
          <DocsStep title="Add it here">
            <p>
              Open <DocsUiPath to="profile.developer.webhooks" />. Give it a
              name, such as Discord Alerts, paste the address into the URL field
              and press Add. The service is recognised from the address. Your
              plan sets how many you can add: {WEBHOOK_CAPS}.
            </p>
          </DocsStep>
          <DocsStep title="Choose what it is sent">{EventChoices}</DocsStep>
          <DocsStep title="Send a test">{SendTest}</DocsStep>
        </DocsSteps>
        <p>
          The message is an embed coloured by the scan&apos;s verdict, with the
          severity counts and the time it took. A new webhook also shows a
          signing secret once. Discord does not check it, so you can press Done
          and carry on.
        </p>
      </DocsSection>

      <DocsSection id="slack" title="Send them to Slack">
        <DocsSteps>
          <DocsStep title="Make an incoming webhook in Slack">
            <p>
              In Slack, create an app for your workspace, turn on Incoming
              Webhooks, choose Add New Webhook to Workspace, pick the channel,
              and copy the address. It starts with{" "}
              <InlineCode>https://hooks.slack.com/</InlineCode>.
            </p>
          </DocsStep>
          <DocsStep title="Add it here">
            <p>
              Open <DocsUiPath to="profile.developer.webhooks" />, name it,
              paste the address and press Add.
            </p>
          </DocsStep>
          <DocsStep title="Choose what it is sent">{EventChoices}</DocsStep>
          <DocsStep title="Send a test">{SendTest}</DocsStep>
        </DocsSteps>
        <p>
          Slack gets a Block Kit message with the severity counts, plus a plain
          text line that shows in the notification preview.
        </p>
      </DocsSection>

      <DocsSection id="teams" title="Send them to Microsoft Teams">
        <DocsSteps>
          <DocsStep title="Make a workflow in Teams">
            <p>
              In Teams, open the channel&apos;s menu (the three dots), choose
              Workflows, and pick the template Post to a channel when a webhook
              request is received. Finish its steps and copy the address it
              gives you at the end. It is on{" "}
              <InlineCode>logic.azure.com</InlineCode> or{" "}
              <InlineCode>api.powerplatform.com</InlineCode>. The old Office 365
              connector addresses no longer work.
            </p>
          </DocsStep>
          <DocsStep title="Add it here">
            <p>
              Open <DocsUiPath to="profile.developer.webhooks" /> and press
              Microsoft Teams above the form. Paste the address and save: the
              webhook is created and a test message is sent straight away. Slack
              and Discord have the same button.
            </p>
          </DocsStep>
          <DocsStep title="Choose what it is sent">
            <p>
              The button sends only new critical or high findings. To hear about
              every completed scan as well, press Edit webhook on its row and
              tick Every completed scan.
            </p>
          </DocsStep>
        </DocsSteps>
        <p>
          Teams gets an Adaptive Card with the site, its grade, the severity
          counts and a button that opens the result. An alert for new findings
          lists up to ten of them.
        </p>
      </DocsSection>

      <DocsSection id="generic" title="Send them to your own endpoint">
        <p>
          Any other HTTPS address gets plain JSON, signed so you can check it
          came from here. A generic endpoint starts with both events, because it
          is a program rather than a channel people read. How to verify a
          delivery, what each header means and the payload for each event are on{" "}
          <Link href="/docs/webhooks" className={LINK}>
            Webhooks
          </Link>
          .
        </p>
        <DocsCallout variant="info" title="Failed scans send nothing">
          <p>
            A scan that failed, was cancelled or timed out never fires a
            webhook, so silence is not proof the site is fine. A scan that
            finished with some checks missing does fire one.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="email" title="Email alerts">
        <p>
          Email is separate from webhooks and is switched per category under{" "}
          <DocsUiPath to="profile.notifications" />, in the Scans section. The
          two to know are Critical findings, for a scan that found something
          critical, and New critical or high findings, which compares against
          the last scan of the same target. If a scan sends both, you get the
          second one only.
        </p>
        <DocsTable
          caption="The scan emails, when each one is sent and whether it starts on"
          columns={[
            { key: "category", header: "Category" },
            { key: "when", header: "When you get it", className: "w-[55%]" },
            { key: "on", header: "Starts" },
          ]}
          data={EMAIL_ROWS}
        />
        <p>
          A scheduled run does not send the ordinary scan finished email, so an
          hourly schedule does not fill your inbox; it sends Scheduled scans
          instead, and the new critical or high alert when a run finds one. The
          posture digest and the rest of the account emails are on{" "}
          <Link href="/docs/account-security#notifications" className={LINK}>
            Account and sign-in
          </Link>
          , and the schedule side is under{" "}
          <Link href="/docs/scheduled-scans#delivery" className={LINK}>
            Where results go
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="limits" title="Limits and gotchas">
        <DocsTable
          caption="Alert limits, their values and what happens when you reach one"
          columns={[
            { key: "limit", header: "Limit" },
            { key: "value", header: "Value" },
            { key: "happens", header: "What happens", className: "w-[50%]" },
          ]}
          data={[
            {
              limit: "Webhooks per account",
              value: WEBHOOK_CAPS,
              happens:
                "Adding another is refused until you delete one or move to a plan with more.",
            },
            {
              limit: "Answer deadline",
              value: `${DELIVERY_TIMEOUT_MS / 1000} seconds`,
              happens: `A timeout, a 408, a 429 or a 5xx is tried once more after ${RETRY_DELAY_MS / 1000} seconds. Any other answer is final.`,
            },
            {
              limit: "Failed events in a row",
              value: String(FAILURE_PAUSE_THRESHOLD),
              happens:
                "The webhook pauses itself, or at once if the endpoint answers 410 Gone. The first failure of a streak emails you, and a good delivery resets the count. Resume it from its row.",
            },
            {
              limit: "Test sends",
              value: `${TEST_SEND_USER_LIMIT.maxAttempts} per ${TEST_SEND_USER_LIMIT.windowSeconds / 60} minutes per account, ${TEST_SEND_TARGET_LIMIT.maxAttempts} per ${TEST_SEND_TARGET_LIMIT.windowSeconds / 60} minutes per destination`,
              happens:
                "The test is refused for a while. Discord, Slack and Teams count per webhook, since every webhook there shares one domain.",
            },
            {
              limit: "Who can see the address",
              value: "Teams",
              happens:
                "A webhook can be handed to a team. Members who manage scans see the full address. Others see its host only, because the address is what lets someone post to your channel.",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/scheduled-scans",
              label: "Scheduled Scans",
              reason: "An alert is most useful when a scan runs without you.",
            },
            {
              href: "/docs/webhooks",
              label: "Webhooks",
              reason:
                "Verify a delivery and read its payload in your own code.",
            },
            {
              href: "/docs/teams",
              label: "Teams",
              reason: "Hand a webhook or a schedule to the people who read it.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
