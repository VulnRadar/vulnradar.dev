import Link from "next/link";
import { cn } from "@/lib/ui/utils";
import { PLANS } from "@/lib/billing/catalog";
import { limitLabel } from "@/lib/ui/plan-labels";
import {
  FREQUENCIES,
  fastestAllowedFrequency,
} from "@/lib/scanner/schedule-timing";
import {
  CONFIG_SCHEDULE_WORKER_BATCH_CONCURRENCY,
  CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS,
} from "@/lib/config/config-values";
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
  DocsSubSection,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const POLL_MINUTES = CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS / 60_000;

const SCHEDULE_CAPS = PLANS.map(
  (plan) => `${limitLabel(plan.limits.scheduledScans)} on ${plan.name}`,
).join(", ");

/** The cheapest plan whose fastest allowed cadence is at least this fast. */
function minPlanName(frequency: keyof typeof FREQUENCIES): string {
  const hours = FREQUENCIES[frequency].hours;
  const plan = PLANS.find(
    (candidate) => candidate.limits.scheduleMinIntervalHours <= hours,
  );
  return plan?.name ?? "No plan";
}

const FREQUENCY_NOTES: Record<keyof typeof FREQUENCIES, string> = {
  hourly:
    "Fires at the top of every hour, so the time of day has no effect. The heaviest option.",
  "6hourly": "Four runs a day, anchored to your time of day plus the interval.",
  daily: "Once a day at your time of day.",
  weekly: "Once a week on your day and time.",
  monthly:
    "Once a month on your day (1 to 28) and time. Every month has a 28th, so February never needs a guess.",
};

export default function ScheduledScansDocsPage() {
  return (
    <DocsBody page="scheduled-scans">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Scheduled Scans"
        description="Point a URL at a schedule and it is rescanned on its own: hourly, every 6 hours, daily, weekly or monthly. Each run lands in your history and fires your alerts, so a regression shows up without anyone remembering to check."
      />

      <DocsRelated
        app={<DocsUiPath to="profile.developer.schedules" />}
        api={
          <Link
            href="/docs/api#get-schedules"
            className={cn(LINK, "-my-1.5 inline-block py-1.5")}
          >
            Schedules
          </Link>
        }
        settings={
          <Link
            href="/docs/config#feature-flags"
            className={cn(LINK, "-my-1.5 inline-block py-1.5")}
          >
            Feature flags
          </Link>
        }
      />

      <DocsSection id="create" title="Create a schedule">
        <DocsSteps>
          <DocsStep title="Open Scheduled Scans">
            <p>
              Go to <DocsUiPath to="profile.developer.schedules" />. The list of
              recurring scans is under the add form, and a new account starts
              with none.
            </p>
          </DocsStep>
          <DocsStep title="Paste the URL and pick how often">
            <p>
              Choose a cadence in the box beside the URL. The ones your plan
              does not include show a lock and an Upgrade link. For weekly and
              monthly pick the day, and for everything but hourly the time of
              day. The pickers are in your local time; the browser converts it
              to UTC once before saving.
            </p>
          </DocsStep>
          <DocsStep title="Choose what it scans and who sees it">
            <p>
              Who can see the results starts at Private, only you and your team.
              How much of the site is Start page only or Crawl the site. You can
              also capture a screenshot, scan common ports (that needs a
              verified domain) and narrow the scanners.
            </p>
            <p>
              Keep only the newest result stops a schedule from filling your
              history. After each run that works, the older scheduled results of
              that site are deleted for good. Scans you started yourself stay,
              and so does a scan with a share link. A public result stays while
              the newer one is private, so a badge always has a scan to show.
            </p>
            <p>
              Review with AI does by itself what the AI buttons on a report do.
              After each run that works, AI checks every finding and writes a
              summary. Both are saved with the scan, and the summary is in the
              report email. It uses your AI allowance and then your AI credits,
              or your own AI key if you added one. If the allowance runs out or
              the AI does not answer, the scan is still complete and the
              schedule&apos;s row says what was left out.
            </p>
          </DocsStep>
          <DocsStep title="Press Add">
            <p>
              The URL is checked first, the same way a live scan checks it: a
              private, loopback or cloud-metadata address is refused. The new
              row shows the next run and, later, the last one.
            </p>
          </DocsStep>
        </DocsSteps>
        <p>
          To change a schedule afterwards, press the pencil on its row. Pause
          and resume are the pause button, and delete asks before it removes
          anything. A team picker sits on each row, for handing the schedule to
          a team.
        </p>
      </DocsSection>

      <DocsSection id="frequencies" title="Frequencies and plan limits">
        <p>
          Five cadences, and each plan has a fastest one: weekly on Free, daily
          on Pro, every 6 hours on Team, hourly on Business. Faster cadences are
          gated by plan because an hourly schedule is up to 24 times the scan
          volume of a daily one. Every plan can also run the slower ones.
        </p>
        <DocsTable
          caption="Schedule frequency and the minimum plan it needs"
          columns={[
            { key: "frequency", header: "Frequency" },
            { key: "minPlan", header: "Minimum plan" },
            { key: "notes", header: "Notes", className: "w-full" },
          ]}
          data={(Object.keys(FREQUENCIES) as (keyof typeof FREQUENCIES)[]).map(
            (key) => ({
              frequency: FREQUENCIES[key].label,
              minPlan: minPlanName(key),
              notes: FREQUENCY_NOTES[key],
            }),
          )}
        />

        <DocsCallout variant="warning" title="Schedules share your quota">
          <p>
            Every scheduled run spends one scan from your daily allowance
            (resets 00:00 UTC) and needs a free concurrent-scan slot. A schedule
            set to Crawl the site spends one scan per page the crawl scans,
            instead of one. Rule of thumb: runs per day = sum over schedules of
            (24 hourly, 4 for every 6 hours, 1 daily); keep it under your
            plan&apos;s scans per day, with headroom for manual scans.
          </p>
          <p>
            If you are over quota, that run is skipped and the schedule tries
            again at its next slot. If all your slots are busy, the run is
            retried a few times, {POLL_MINUTES} minutes apart, before it counts
            as skipped. The reason shows on the schedule&apos;s row as Not
            running, and the first skip in a row is emailed to you.
          </p>
        </DocsCallout>

        <DocsSubSection
          id="downgrade"
          title="A downgrade does not break an existing schedule"
        >
          <p>
            The frequency gate is re-checked at run time, not just at creation.
            If your plan drops below what a schedule&apos;s cadence needs, the
            schedule is rewritten to the fastest cadence your plan allows and
            keeps running, instead of being deleted or disabled. A schedule past
            your plan&apos;s count is skipped and its owner is emailed once.
            Until the plan-changes date on{" "}
            <Link href="/docs/billing#plan-changes" className={LINK}>
              Plans and Billing
            </Link>
            , every account keeps the higher of its old and new schedule limits.
            Re-upgrade and you can set the faster cadence again.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="timezone" title="Time of day and timezones">
        <p>
          Schedules are stored in UTC, and the app never asks you to think in
          it: the pickers hold your local selection and convert once, at save.
        </p>
        <ul>
          <li>
            The hour and day are converted together, not separately, so a
            late-night local time that lands on a different UTC day picks the
            right day rather than silently sliding by one.
          </li>
          <li>
            Day of month goes up to 28, so a monthly schedule never has to guess
            what to do in February.
          </li>
        </ul>
        <DocsCallout
          variant="info"
          title="Runs land near the slot, not on the second"
        >
          <p>
            Each schedule gets a small, fixed per-schedule offset added to its
            next run: up to 25% of the interval, capped at 59 minutes, and
            capped at 15 minutes for hourly. That is what keeps a wave of
            same-cadence schedules from all firing in the same tick. Combined
            with the polling interval, expect a run close to its slot rather
            than to the exact minute.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="delivery" title="Where results go">
        <p>
          A scheduled run is a normal scan. It shows up in your history, in
          reports, and in the diff against the previous scan of that URL. Nobody
          is watching a run, so it is private unless you set Who can see the
          results to Public on that schedule. Your account default does not
          apply, and making a schedule public asks you to confirm first.
        </p>
        <ul>
          <li>
            <strong className="text-foreground">Scheduled scans email:</strong>{" "}
            after each completed run, if you have that notification on. It is
            its own preference, distinct from the routine scan finished email. A
            site you started watching with the one-click Watch button is the
            exception: it sends no report after a run, only the new critical or
            high finding alert and the certificate expiry warning.
          </li>
          <li>
            <strong className="text-foreground">No scan-finished spam:</strong>{" "}
            the ordinary scan finished email that a manual scan sends is
            suppressed for scheduled runs, so an hourly schedule does not flood
            your inbox.
          </li>
          <li>
            <strong className="text-foreground">
              New critical or high alert:
            </strong>{" "}
            you are still emailed when a run turns up a critical or high finding
            that the previous scan of that URL did not have. A finding that was
            already there does not re-alert, so a persistent issue on an hourly
            schedule does not notify every hour.
          </li>
          <li>
            <strong className="text-foreground">Webhooks:</strong> every active
            webhook fires on a completed scheduled run, both your own and any
            given to the schedule&apos;s team, for the events it was set up to
            receive. Which events, and the Discord and Slack steps, are on{" "}
            <Link href="/docs/alerts" className={LINK}>
              Alerts
            </Link>
            .
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="control" title="Pausing, teams, auto-disable">
        <DocsSubSection id="pause" title="Pause and resume">
          <p>
            Press the pause button on a row to skip it until you resume it.
            Nothing else about the schedule changes, and flipping it back on is
            one press.
          </p>
        </DocsSubSection>

        <DocsSubSection id="run-now" title="Run it now">
          <p>
            Press Run now, the round arrows on a row, to run your schedule
            without waiting for its time. It starts within two minutes and uses
            your scan allowance like any other run. The next planned run stays
            where it was.
          </p>
        </DocsSubSection>

        <DocsSubSection
          id="auto-disable"
          title="Auto-disable on an unsafe target"
        >
          <p>
            The safe-target check runs before every scan, not just when you add
            the schedule. If a target that was public later resolves to a
            private or blocked address (an infrastructure change, DNS
            rebinding), the schedule is switched off and you are emailed why.
            That is deliberate: unlike a transient network blip, this describes
            the target itself and will not clear on its own. Point the URL back
            at a public host and resume it.
          </p>
          <DocsCallout
            variant="info"
            title="A one-off failure never disables a schedule"
          >
            <p>
              A run that something temporary stops before it begins (a name that
              does not resolve, a database hiccup) is tried again a few times, 2
              minutes apart. If it still cannot run, it is recorded as Last run
              failed and the schedule carries on at its normal cadence. Only a
              failed safety check disables it.
            </p>
          </DocsCallout>
        </DocsSubSection>

        <DocsSubSection id="team" title="Sharing with a team">
          <p>
            A schedule can be given to a team so a co-member can manage it and
            the team&apos;s webhooks fire for its runs. Each row on the
            Scheduled Scans page carries the same picker the webhooks have: pick
            a team, or none to stop sharing. Only the owner can change the team,
            but pausing and resuming is open to any team member whose role
            grants scan management. The list shows your own schedules plus every
            schedule on a team you belong to.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="limits" title="Limits and gotchas">
        <DocsTable
          caption="Scheduled scan limits, their values and what happens when you reach one"
          columns={[
            { key: "limit", header: "Limit" },
            { key: "value", header: "Value" },
            { key: "happens", header: "What happens", className: "w-[50%]" },
          ]}
          data={[
            {
              limit: "Schedules you can keep",
              value: SCHEDULE_CAPS,
              happens:
                "Adding another is refused. 0 would mean your plan cannot schedule at all, and an admin can retune these numbers.",
            },
            {
              limit: "Cadences",
              value: PLANS.map(
                (plan) =>
                  `${FREQUENCIES[fastestAllowedFrequency(plan.limits.scheduleMinIntervalHours)].label.toLowerCase()} on ${plan.name}`,
              ).join(", "),
              happens:
                "The lock and an Upgrade link show in the add form. A schedule on a plan that dropped below its cadence is slowed down, not deleted.",
            },
            {
              limit: "Daily scans",
              value: "Shared with your manual scans",
              happens:
                "A run over your quota is skipped, and the first skip in a row is emailed.",
            },
            {
              limit: "Day of month",
              value: "1 to 28",
              happens: "A later day is not offered.",
            },
          ]}
        />
        <DocsCallout variant="info" title="Self-hosted with billing off">
          <p>
            When <InlineCode>BILLING_ENABLED</InlineCode> is false, every plan
            gate here is lifted: no count cap and every cadence unlocked, the
            same way each other plan-gated feature behaves on a self-hosted
            deployment. Staff accounts are treated as Pro, not unlimited.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="api" title="The schedules API">
        <p>
          Everything on this page works from a script too. A key needs{" "}
          <InlineCode>schedule:read</InlineCode> to list schedules and{" "}
          <InlineCode>schedule:write</InlineCode> to make, change, pause or
          delete them, and no key has either until you turn it on. The calls are
          in the{" "}
          <Link href="/docs/api#get-schedules" className={LINK}>
            API reference
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="worker" title="How runs are triggered">
        <p>
          Adding a schedule does not run a scan. A background worker does, on a
          poll, and it is built to stay safe under a backlog or a crash rather
          than to fire on the exact second.
        </p>
        <ul>
          <li>
            <strong className="text-foreground">
              Polls every {POLL_MINUTES} minutes
            </strong>{" "}
            by default, inside the app process, so it runs only in a long-lived
            Node or Docker deployment. A serverless host has no process to poll,
            and schedules there sit due and never fire. An operator can turn the
            feature off with <InlineCode>FEATURE_SCHEDULED_SCANS</InlineCode>.
          </li>
          <li>
            <strong className="text-foreground">Claims safely:</strong> a due
            schedule is claimed and pushed forward as a soft lock before it
            runs, so two workers, or two overlapping ticks, never run the same
            schedule twice, and a crash mid-batch heals itself once that buffer
            runs out.
          </li>
          <li>
            <strong className="text-foreground">Bounded concurrency:</strong>{" "}
            claimed schedules run {CONFIG_SCHEDULE_WORKER_BATCH_CONCURRENCY} at
            a time by default, not all at once. A large backlog runs a bit late,
            in order, instead of launching hundreds of simultaneous scans.
          </li>
          <li>
            <strong className="text-foreground">Isolated failures:</strong> one
            schedule failing never stops the batch. It is recorded and
            rescheduled, and the rest of the tick continues.
          </li>
        </ul>
        <p>
          The poll interval, how many are claimed per tick and the batch
          concurrency are admin settings, so an operator can dial the worker up
          or down without a code change. Bulk scanning, the other way to scan
          many URLs, is on{" "}
          <Link href="/docs/scanning#bulk" className={LINK}>
            Scanning a Site
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/alerts",
              label: "Alerts: email, Discord, Slack, Teams",
              reason: "Choose where a scheduled run tells you what it found.",
            },
            {
              href: "/docs/triage",
              label: "Fixing and tracking findings",
              reason: "Compare two runs and mark what you fixed.",
            },
            {
              href: "/docs/teams",
              label: "Teams",
              reason: "Give a schedule to the people who act on it.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
