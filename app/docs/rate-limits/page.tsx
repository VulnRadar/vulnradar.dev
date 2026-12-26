import Link from "next/link";
import { Card } from "@/components/ui/card";

import { APP_NAME, APP_URL } from "@/lib/config/constants";
import { apiPath } from "@/lib/api/api-path";
import {
  CONFIG_DEMO_SCAN_LIMIT,
  CONFIG_DEMO_WINDOW_HOURS,
} from "@/lib/config/config-values";
import { STAFF_ROLES } from "@/lib/rate-limiting/daily-limits";
import { PLANS } from "@/lib/billing/catalog";
import { cn } from "@/lib/ui/utils";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsHero,
  DocsSection,
  DocsSubSection,
  DocsCallout,
  CodeBlock,
  DocsTable,
  InlineCode,
} from "@/components/docs";
import {
  BUDGET_ROWS,
  NAMED_LIMIT_ROWS,
  SAMPLES_429,
  TARGET_LIMIT,
  backoffPython,
  backoffTypeScript,
  limitNumbers,
  renderSample,
} from "./limits-data";

/** -1 is the unlimited sentinel, the same one lib/rate-limiting/daily-limits.ts
 *  checks for before it stops counting. */
function quota(value: number): string {
  return value === -1 ? "Unlimited" : value.toLocaleString();
}

// Presentation only, keyed by plan id. The NUMBERS come from the catalog
// below, never from this table.
const QUOTA_TONE: Record<string, string> = {
  free: "text-muted-foreground",
  pro: "text-[hsl(var(--severity-low))]",
  team: "text-[hsl(var(--warning))]",
  business: "text-primary",
};

const plans = PLANS.map((plan, i) => ({
  plan: plan.name,
  scans: quota(plan.limits.dailyScans),
  api: quota(plan.limits.apiRequestsPerDay),
  concurrent: quota(plan.limits.concurrentScans),
  keys: quota(plan.limits.apiKeys),
  color: QUOTA_TONE[plan.id] ?? "text-muted-foreground",
  highlight: i === PLANS.length - 1,
}));

const namedLimits = NAMED_LIMIT_ROWS.map((row) => {
  const { attempts, minutes } = limitNumbers(row.limit);
  return {
    action: row.action,
    attempts: String(attempts),
    window: String(minutes),
    keyedOn: row.keyedOn,
  };
});

const budgetRows = BUDGET_ROWS.map((row) => ({ ...row }));

export default function RateLimitsPage() {
  return (
    <DocsBody page="rate-limits">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Rate Limits"
        description={`${APP_NAME} limits how much you can scan in a day, how fast you can call any one action, how many scans run at once, and how often one site can be scanned. Each limit has its own 429 and its own wait.`}
        stats={[
          {
            value: "Two counters",
            label: "Scans per account, requests per key",
          },
          { value: "Per IP or user", label: "Burst limit" },
          { value: "Headers", label: "Scan starts (Bearer) and every 429" },
        ]}
      />

      <DocsSection id="overview" title="Overview">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Four separate limits can answer a request with a 429. They are
          enforced in different places, count different things, and tell you to
          wait different lengths of time, so read the body before you decide how
          long to back off.
        </p>
        <ol className="list-decimal space-y-2 pl-6 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">Two daily counters.</strong> The
            scans your account may start per day, and the requests each API key
            may make per 24 hours. They are different numbers and a Bearer scan
            spends both.
          </li>
          <li>
            <strong className="text-foreground">Named limits.</strong> A cap on
            how often one action may be called inside a fixed window, keyed on
            the user, the IP, an email address or a key, depending on the
            action.
          </li>
          <li>
            <strong className="text-foreground">The per-target limit.</strong>{" "}
            How many scans of one domain, from every account together, the last
            hour may hold.
          </li>
          <li>
            <strong className="text-foreground">Concurrent scans.</strong> How
            many of your scans may be running at the same moment, set by plan.
          </li>
        </ol>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Some actions below are listed by what they do rather than by URL.
          Those belong to the web app. They appear here because they are rate
          limited, not because they are a supported API.
        </p>
      </DocsSection>

      <DocsSection id="limits-by-plan" title="Daily Quotas by Plan">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          <strong className="text-foreground">Scans per day</strong> belongs to
          your account and is spent by every way of starting a scan, whether the
          call is made from the web app or with a key.{" "}
          <strong className="text-foreground">API requests per day</strong>{" "}
          belongs to each key and is spent only by calls that carry that key. A
          scan started with a key takes one of each.
        </p>

        {/* Two per row on a phone. px-2.5 below sm had bought enough room for
            four cells at 375px, but not at 320px: there each cell is about
            52px of content box and "5,000/day" needs roughly 76px, so the last
            cell was still being shaved off by the row's overflow-hidden. */}
        <div className="flex flex-wrap divide-x divide-border/50 overflow-hidden rounded-lg border border-border/50 bg-card/50">
          {plans.map((plan) => (
            <div
              key={plan.plan}
              className={cn(
                "flex min-w-0 flex-1 basis-1/2 flex-col gap-0.5 px-2.5 py-3 sm:basis-0 sm:px-4",
                plan.highlight && "bg-primary/5",
              )}
            >
              <span
                className={cn(
                  "text-lg font-semibold tabular-nums leading-none",
                  plan.color,
                )}
              >
                {plan.scans}
                <span className="text-xs font-normal text-muted-foreground">
                  /day
                </span>
              </span>
              {/* A plan name we wrote, so it wraps rather than clips. */}
              <span className="text-[11px] text-muted-foreground">
                {plan.plan}
              </span>
            </div>
          ))}
        </div>

        <DocsTable
          caption="Each plan's daily scans, per-key request budget, concurrent scans and API key allowance"
          columns={[
            { key: "plan", header: "Plan" },
            { key: "scans", header: "Scans per day (account)" },
            { key: "api", header: "API requests per day (each key)" },
            { key: "concurrent", header: "Scans at once" },
            { key: "keys", header: "API keys" },
          ]}
          data={plans}
        />

        <DocsSubSection id="resets" title="When each counter resets">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Scans per day reset at{" "}
            <strong className="text-foreground">00:00 UTC</strong>, for every
            account and every kind of caller. The request budget of a key is a
            rolling 24 hours: a request frees its slot 24 hours after it was
            made. Both report the moment they next free up as an ISO 8601
            timestamp in <InlineCode>X-RateLimit-Reset</InlineCode>, and a 429
            from either one carries it.
          </p>
        </DocsSubSection>

        <DocsSubSection id="what-spends-what" title="What spends what">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            The key budget is charged when a call is accepted for processing,
            before the body is checked. A scan is charged to the account only
            once it is accepted, so a URL that is refused as invalid, blocked or
            unsafe never costs one. Polling{" "}
            <InlineCode>GET /scan/status/{"{id}"}</InlineCode> and cancelling a
            scan cost nothing from either counter, so a client can wait on a
            long crawl as often as it needs to.
          </p>
          <DocsTable
            caption="What each call takes from the account's daily scans and from the key's request budget"
            columns={[
              { key: "call", header: "Call" },
              { key: "scans", header: "Daily scans" },
              { key: "requests", header: "Key requests (Bearer)" },
            ]}
            data={budgetRows}
          />
        </DocsSubSection>

        <DocsCallout variant="info" title="Where the numbers come from">
          <p>
            The quotas are one entry per plan in{" "}
            <InlineCode>lib/billing/catalog.ts</InlineCode>. A new key&rsquo;s
            request budget is your plan&rsquo;s{" "}
            <InlineCode>apiRequestsPerDay</InlineCode>, not a separate default,
            and every key is checked against your live plan on each call, so a
            change of plan applies to keys you already hold with nothing to
            rotate.
          </p>
        </DocsCallout>

        <DocsCallout variant="info" title="Staff accounts scan on a plan">
          <p>
            A user whose role is one of{" "}
            {STAFF_ROLES.map((role, i) => (
              <span key={role}>
                {i > 0 && (i === STAFF_ROLES.length - 1 ? " or " : ", ")}
                <InlineCode>{role}</InlineCode>
              </span>
            ))}{" "}
            is resolved to the <InlineCode>staff</InlineCode> plan tag, which
            carries the same daily allowance as Pro, unless a paid or gifted
            plan on the account ranks higher, in which case that plan applies.
            That is a plan, not an exemption: staff still spend against a quota
            and can still run out. Only running {APP_NAME} with billing turned
            off makes a daily limit unlimited.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="concurrency" title="Concurrent Scans">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          {APP_NAME} runs scans in one process with no queue, so the number of
          scans running at once is capped by plan:{" "}
          {plans
            .map((p) => `${p.plan} ${p.concurrent.toLowerCase()}`)
            .join(", ")}
          . A single scan and a crawl each hold one slot while they run, and a
          crawl&rsquo;s individual pages do not hold one of their own. A bulk
          batch is admitted as one unit and runs its URLs one at a time, so it
          needs one free slot however many URLs it holds, and keeps the
          account&rsquo;s slots taken until it drains.
        </p>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Over the cap you get a 429 with{" "}
          <InlineCode>CONCURRENT_SCAN_LIMIT</InlineCode> and a fixed{" "}
          <InlineCode>Retry-After: 10</InlineCode>. Nothing knows when a running
          scan will end, so the number is a polling interval, not a promise.
          Poll the scans you started, and start the next one when a slot frees.
        </p>
      </DocsSection>

      <DocsSection id="ip-rate-limits" title="Named Rate Limits">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Each limit below counts calls to one action inside a{" "}
          <strong className="text-foreground">fixed window</strong>. Windows are
          aligned to the clock, not to your first call: a 60 minute limit rolls
          over on the hour and a 15 minute one on the quarter hour, and the
          count goes back to zero all at once.
        </p>
        <DocsCallout
          variant="warning"
          title="Read every number as up to double"
        >
          <p>
            Because the window is fixed, a caller who spends the whole allowance
            in the last moments of one window and the whole allowance again in
            the first moments of the next gets two allowances close together:
            ten sign-in attempts in a few minutes on a limit of five per 15. Do
            not size a client to burst against the edge. The{" "}
            <InlineCode>Retry-After</InlineCode> on a refusal is the time to the
            next boundary.
          </p>
        </DocsCallout>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Every number in the table is a{" "}
          <strong className="text-foreground">shipped default</strong>. An
          operator can change any of them in the admin settings (the{" "}
          <InlineCode>RATE_LIMIT_*</InlineCode> pair for each), so a self-hosted
          instance may differ. The{" "}
          <strong className="text-foreground">Keyed on</strong> column is what
          the count follows: a limit keyed on the user is not reset by changing
          IP, and one keyed on the IP is shared by everyone behind the same NAT
          or proxy.
        </p>

        <DocsTable
          caption="Every named rate limit, its shipped default, and what it counts against"
          columns={[
            { key: "action", header: "Action" },
            { key: "attempts", header: "Max attempts" },
            { key: "window", header: "Window (min)" },
            { key: "keyedOn", header: "Keyed on" },
          ]}
          data={namedLimits}
        />

        <DocsCallout
          variant="info"
          title="The two-factor email resend is a cooldown"
        >
          <p>
            Sending another two-factor code by email is not a named limit. It
            waits for the cooldown in{" "}
            <InlineCode>EMAIL_2FA_RESEND_COOLDOWN_SECONDS</InlineCode> (60
            seconds by default, editable) and answers 429 if a code for that
            user was made inside it. It is keyed on the user from the pending
            sign-in, not the IP.
          </p>
        </DocsCallout>

        <DocsCallout variant="success" title="What a crawl costs">
          <p>
            A crawl spends one daily scan for each page it scans, with a session
            or with a key, so ten pages is ten. A Bearer crawl also spends one
            request from the key&rsquo;s budget for the call. Discovering URLs
            first (<InlineCode>{apiPath("/scan/crawl/discover")}</InlineCode>)
            spends no daily scans and no key requests: it fetches and reads
            links, it does not scan. It is still held to the scan burst limit
            above.
          </p>
        </DocsCallout>

        <DocsCallout variant="info" title="Not the same as IP session binding">
          <p>
            These are frequency limits. A separate, optional setting can also
            bind a session or API key to the subnet it started on and end it on
            a mismatch. That is an identity check, off by default, documented on
            the{" "}
            <Link
              href="/docs/config"
              className="text-primary underline-offset-2 hover:underline"
            >
              Configuration
            </Link>{" "}
            page, not a rate limit.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="per-target" title="The Per-Target Limit">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          One scan sends a few dozen requests to the site it scans, and a crawl
          many times that. So there is a limit on the site as well as on you:{" "}
          <strong className="text-foreground">
            {TARGET_LIMIT.attempts} scans per {TARGET_LIMIT.minutes} minutes for
            one registrable domain
          </strong>
          , counted across every account together. It is not your allowance:
          other people scanning the same domain use it up, and you will be
          refused with <InlineCode>TARGET_RATE_LIMIT</InlineCode> through no
          fault of your own.
        </p>
        <ul className="list-disc space-y-2 pl-6 text-sm text-muted-foreground">
          <li>
            The key is the domain, not the host, so{" "}
            <InlineCode>a.example.com</InlineCode> and{" "}
            <InlineCode>b.example.com</InlineCode> share one bucket.
          </li>
          <li>
            The domain is worked out from the ICANN section of the Public Suffix
            List, so <InlineCode>example.com.sg</InlineCode> and{" "}
            <InlineCode>example.co.uk</InlineCode> are each their own bucket.
            Hosting platforms such as <InlineCode>github.io</InlineCode> are not
            split per tenant here.
          </li>
          <li>
            Each account also has the same hourly allowance for every server
            address a target resolves to, shared by all the names it points at
            that address, so extra domains aimed at one server buy no extra
            scans. Every address also has a total across all accounts (2,000 an
            hour by default, set by an admin), high enough that the many sites
            behind one CDN address do not reach it.
          </li>
          <li>
            An account that has verified the domain and whose server serves its{" "}
            <Link
              href="/docs/sharing#server-token"
              className="text-primary underline-offset-2 hover:underline"
            >
              token file
            </Link>{" "}
            is exempt. Verifying the DNS alone is not enough, because a name can
            point at a server that is not yours. The scan still counts toward
            the total, so your own scans of your own site are not free to
            everyone else.
          </li>
          <li>
            The anonymous demo scan has its own, smaller bucket per domain, so
            it cannot use up the one signed-in accounts share.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="headers" title="Rate Limit Headers">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The two daily counters report themselves in{" "}
          <InlineCode>X-RateLimit-*</InlineCode> headers. A 429 from either one
          carries all five and a <InlineCode>Retry-After</InlineCode>. The
          named, per-target and concurrency limits send only{" "}
          <InlineCode>Retry-After</InlineCode>: there is no counter to report.
          The exceptions are{" "}
          <InlineCode>GET {apiPath("/finding-types")}</InlineCode> and{" "}
          <InlineCode>GET {apiPath("/billing/plan-limits")}</InlineCode>, which
          need no key: every answer carries the limit per address in{" "}
          <InlineCode>RateLimit-Policy</InlineCode> and what is left of it in{" "}
          <InlineCode>RateLimit</InlineCode>, the fields of the IETF draft.
        </p>

        <Card className="p-6 border-border/40">
          <CodeBlock
            code={`HTTP/1.1 429 Too Many Requests
Retry-After: 43200
X-RateLimit-Limit: 25
X-RateLimit-Remaining: 0
X-RateLimit-Used: 25
X-RateLimit-Policy: daily
X-RateLimit-Reset: 2026-12-07T00:00:00.000Z`}
            language="http"
          />

          <div className="mt-6 space-y-3">
            {[
              {
                header: "X-RateLimit-Limit",
                desc: "The size of the counter that was spent",
              },
              {
                header: "X-RateLimit-Remaining",
                desc: "Units left before it is spent",
              },
              {
                header: "X-RateLimit-Used",
                desc: "Units already used",
              },
              {
                header: "X-RateLimit-Policy",
                desc: 'Always "daily" for these two counters',
              },
              {
                header: "X-RateLimit-Reset",
                desc: "ISO 8601 timestamp at which the counter frees up",
              },
              {
                header: "Retry-After",
                desc: "Whole seconds to wait, on every 429 and 503",
              },
            ].map((item) => (
              <div key={item.header} className="flex items-start gap-3">
                <InlineCode className="shrink-0">{item.header}</InlineCode>
                <span className="text-sm text-muted-foreground">
                  {item.desc}
                </span>
              </div>
            ))}
          </div>
        </Card>

        <DocsSubSection id="success-headers" title="On a successful response">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Coverage here is narrower than you might expect, so track your own
            count rather than wait for a header that will not arrive.
          </p>
          <ul className="list-disc space-y-2 pl-6 text-sm text-muted-foreground">
            <li>
              <InlineCode>POST /scan</InlineCode>,{" "}
              <InlineCode>/scan/crawl</InlineCode> and{" "}
              <InlineCode>/scan/bulk</InlineCode> called with a key send{" "}
              <InlineCode>Limit</InlineCode>, <InlineCode>Remaining</InlineCode>{" "}
              and <InlineCode>Reset</InlineCode> for the key&rsquo;s budget.
            </li>
            <li>
              <InlineCode>POST /scan/bulk</InlineCode> from the web app sends
              all five, for the account&rsquo;s daily scans.
            </li>
            <li>
              Calls to <InlineCode>/history</InlineCode> and its children with a
              key send <InlineCode>Used</InlineCode>,{" "}
              <InlineCode>Reset</InlineCode> and <InlineCode>Policy</InlineCode>
              , plus <InlineCode>Limit</InlineCode> and{" "}
              <InlineCode>Remaining</InlineCode> unless the key is unlimited.
            </li>
            <li>
              A scan started from the web app, and every{" "}
              <InlineCode>/scan/status</InlineCode> read, send none.
            </li>
          </ul>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="handling" title="Handling 429 Responses">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          A 429 body says which limit you hit. Branch on the{" "}
          <InlineCode>code</InlineCode> where there is one, and always on{" "}
          <InlineCode>Retry-After</InlineCode>. These are the bodies the server
          sends, one per limit.
        </p>

        {SAMPLES_429.map((sample) => (
          <Card key={sample.id} className="p-6 border-border/40">
            <h3 className="mb-1 text-base font-semibold">{sample.title}</h3>
            <p className="mb-4 text-sm text-muted-foreground">{sample.when}</p>
            <CodeBlock code={renderSample(sample)} language="http" />
          </Card>
        ))}

        <p className="max-w-[68ch] text-sm text-muted-foreground">
          A wait of hours means a daily counter is spent. Stop the batch and
          resume after the reset: retrying every few seconds against a spent
          quota only makes noise. The samples below wait out a short{" "}
          <InlineCode>Retry-After</InlineCode>, never less than it says, and
          give up on a long one.
        </p>

        <Card className="p-6 border-border/40">
          <h3 className="text-base font-semibold mb-4">
            Retry that honours Retry-After (TypeScript)
          </h3>
          <CodeBlock code={backoffTypeScript(APP_URL)} language="typescript" />
        </Card>

        <Card className="p-6 border-border/40">
          <h3 className="text-base font-semibold mb-4">Python</h3>
          <CodeBlock code={backoffPython(APP_URL)} language="python" />
        </Card>
      </DocsSection>

      <DocsSection id="best-practices" title="Best Practices">
        <Card className="p-6 border-border/40">
          <ol className="flex flex-col gap-4">
            {[
              {
                title: "Check Remaining proactively",
                desc: "Where a response sends X-RateLimit-Remaining, read it after every call and pause early instead of waiting for a 429.",
              },
              {
                title: "Poll status as often as you need",
                desc: "Reading or cancelling a scan costs nothing from either counter, so a short polling interval does not eat your day.",
              },
              {
                title: "Cache results locally",
                desc: "Do not re-scan a target that has not changed. Finding type ids are stable.",
              },
              {
                title: "Spread requests",
                desc: "Distribute scans across the day rather than bursting. A fixed window lets a burst at a boundary through twice, and it is easier to recover from one 429 than from a run of them.",
              },
              {
                title: "Use multiple keys, but know what they split",
                desc: `How many active keys you can hold is per plan: ${plans.map((p) => `${p.plan} ${p.keys.toLowerCase()}`).join(", ")}. Going over is a 400 from the key-creation call. Each key has its own request budget, so splitting a workload across keys buys separate request budgets. It does not multiply your scans: the daily scans, the named limits and the concurrent scans belong to the account, and a second key shares them.`,
              },
              {
                title: "Use the demo endpoint for testing",
                desc: `${apiPath("/demo-scan")} needs no account and is limited per IP to ${CONFIG_DEMO_SCAN_LIMIT} scans per ${CONFIG_DEMO_WINDOW_HOURS} hours.`,
              },
            ].map((item, i) => (
              <li key={i} className="flex gap-3">
                <span className="shrink-0 pt-px font-mono text-xs tabular-nums text-muted-foreground">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <p className="text-sm leading-relaxed">
                  <span className="font-medium text-foreground">
                    {item.title}.
                  </span>{" "}
                  <span className="text-muted-foreground">{item.desc}</span>
                </p>
              </li>
            ))}
          </ol>
        </Card>
      </DocsSection>
    </DocsBody>
  );
}
