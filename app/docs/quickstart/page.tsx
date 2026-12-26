import Link from "next/link";

import { APP_URL, DEMO_SCAN_LIMIT, ROUTES } from "@/lib/config/constants";
import { CONFIG_DEMO_WINDOW_HOURS } from "@/lib/config/config-values";
import { apiPath } from "@/lib/api/api-path";
import { PLANS } from "@/lib/billing/catalog";
import { DocsBody } from "@/components/docs/docs-body";
import { DocsPublicByDefault } from "@/components/docs/docs-public-by-default";
import { DocsTocSpy } from "../docs-toc-spy";
import {
  CodeBlock,
  DocsHero,
  DocsNextSteps,
  DocsPlanValue,
  DocsPrerequisites,
  DocsRelated,
  DocsSection,
  DocsStep,
  DocsSteps,
  DocsTable,
  DocsTabs,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const FREE = PLANS.find((plan) => plan.id === "free")!.limits;

/** The id is 32 characters, never a number: a client that parses one breaks. */
const SCAN_ID = "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f";

const START_CURL = `curl -X POST "${APP_URL}${apiPath("/scan")}" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "example.com"}'`;

const START_RESPONSE = `{
  "id": "${SCAN_ID}",
  "status": "pending",
  "quota": {
    "scans": {
      "limit": ${FREE.dailyScans},
      "used": 1,
      "remaining": ${FREE.dailyScans - 1},
      "resetsAt": "2026-12-08T00:00:00.000Z"
    },
    "requests": { "limit": ${FREE.apiRequestsPerDay}, "used": 1, "remaining": ${FREE.apiRequestsPerDay - 1}, "resetsAt": "2026-12-08T09:30:00.000Z" }
  }
}`;

const POLL_CURL = `curl "${APP_URL}${apiPath(`/scan/status/${SCAN_ID}`)}" \\
  -H "Authorization: Bearer YOUR_API_KEY"`;

const COMPLETED_RESPONSE = `{
  "id": "${SCAN_ID}",
  "status": "completed",
  "result": {
    "url": "https://example.com",
    "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
    "findings": [
      {
        "id": "hsts-missing--9f2c1a",
        "title": "Missing HTTP Strict Transport Security (HSTS)",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
        "fixSteps": ["..."]
      }
    ]
  }
}`;

const InApp = (
  <DocsSteps>
    <DocsStep title="Open the scanner">
      <p>
        Signed in, it is <DocsUiPath to="scanner" />. Without an account, open
        the{" "}
        <Link href={ROUTES.DEMO} className={LINK}>
          demo page
        </Link>
        : it runs the same engine, {DEMO_SCAN_LIMIT} scans per connection. You
        should see a box labelled Domain, URL, or IPv4 address.
      </p>
    </DocsStep>
    <DocsStep title="Paste a URL and press Scan">
      <p>
        A bare domain such as <InlineCode>example.com</InlineCode> is enough.
        Leave the mode on Quick, which scans the one page you entered with every
        check family switched on. Press Scan (Scan it on the demo page). The
        form says <InlineCode>Scanning &lt;host&gt;</InlineCode> while it runs.
      </p>
    </DocsStep>
    <DocsStep title="Wait for the result">
      <p>
        A Quick scan typically finishes in under a minute. The result replaces
        the form and opens with the verdict, the danger score and the grade, and
        the findings underneath, grouped by severity with the worst first.
      </p>
    </DocsStep>
    <DocsStep title="Open the top finding">
      <p>
        Open the first one in the list. It shows its severity, the evidence the
        scanner saw on your site, why it matters, and fix steps with a snippet
        you can copy.
      </p>
    </DocsStep>
  </DocsSteps>
);

const WithApi = (
  <DocsSteps>
    <DocsStep title="Create a key">
      <p>
        Open <DocsUiPath to="profile.developer.apiKeys" />, name the key after
        where it will live, and press Create key. The key is shown once, so copy
        it now. Each plan holds a set number of active keys:{" "}
        <DocsPlanValue plan="free" limit="apiKeys" /> on Free. A wrong or
        revoked key answers 401, which{" "}
        <Link href="/docs/api/errors" className={LINK}>
          API Errors
        </Link>{" "}
        lists.
      </p>
    </DocsStep>
    <DocsStep title="Start the scan">
      <p>
        POST the target to <InlineCode>{apiPath("/scan")}</InlineCode> with the
        key as a Bearer token. A bare hostname works. The answer is a 202 that
        comes straight back with a 32 character <InlineCode>id</InlineCode> and
        the status <InlineCode>pending</InlineCode>, and the scan carries on in
        the background.
      </p>
      <CodeBlock code={START_CURL} language="bash" title="Request" />
      <CodeBlock code={START_RESPONSE} title="Response, 202 Accepted" />
    </DocsStep>
    <DocsStep title="Poll until it finishes">
      <p>
        GET <InlineCode>{apiPath("/scan/status/<id>")}</InlineCode> with the
        same key every 2 to 5 seconds. Polling costs nothing from your daily
        scans or the key&apos;s request budget. Stop when{" "}
        <InlineCode>status</InlineCode> is <InlineCode>completed</InlineCode> or{" "}
        <InlineCode>failed</InlineCode>.
      </p>
      <CodeBlock code={POLL_CURL} language="bash" title="Request" />
    </DocsStep>
    <DocsStep title="Read one finding">
      <p>
        A completed response carries <InlineCode>result</InlineCode>. Each entry
        in <InlineCode>result.findings</InlineCode> has a stable id, a severity,
        the evidence that triggered it, and fix steps. The same check against
        the same URL always gives the same id.
      </p>
      <CodeBlock code={COMPLETED_RESPONSE} title="Response (trimmed)" />
    </DocsStep>
  </DocsSteps>
);

const PROBLEM_ROWS = [
  {
    symptom: "It is refused before it starts, or ends as failed straight away",
    fix: (
      <>
        The target is private, local or blocked. Scan a public hostname. The
        reasons are under{" "}
        <Link href="/docs/troubleshooting#blocked" className={LINK}>
          Targets we refuse to scan
        </Link>
        .
      </>
    ),
  },
  {
    symptom: "You get a 429, or the daily limit message",
    fix: (
      <>
        On an account, you have used the day&apos;s scans, which reset at 00:00
        UTC. On the demo page the limit is {DEMO_SCAN_LIMIT} scans per{" "}
        {CONFIG_DEMO_WINDOW_HOURS} hours per connection, and the message says
        when to try again. A scan that started and then failed still counts, and{" "}
        <Link href="/docs/troubleshooting#quota" className={LINK}>
          Does a failed scan cost quota
        </Link>{" "}
        says which outcomes are charged.
      </>
    ),
  },
  {
    symptom:
      "The scan finishes with no findings, or says some checks did not run",
    fix: (
      <>
        A clean result is not always a clean site. See{" "}
        <Link href="/docs/troubleshooting#zero-findings" className={LINK}>
          A scan with no findings
        </Link>{" "}
        and{" "}
        <Link href="/docs/troubleshooting#incomplete" className={LINK}>
          Partial results
        </Link>
        .
      </>
    ),
  },
];

export default function QuickstartDocsPage() {
  return (
    <DocsBody page="quickstart">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Run your first scan"
        description="By the end you will have a finished scan and its top finding open in front of you. Do it in the browser, or with the API if you want to script it."
      />

      <DocsRelated
        app={<DocsUiPath to="scanner" />}
        api={
          <Link href="/docs/api" className={LINK}>
            API reference
          </Link>
        }
      />

      <DocsSection id="before" title="Before you start">
        <DocsPrerequisites
          time="About five minutes."
          need="A site you are allowed to scan. The API path also needs an account and a key."
          costs={
            <>
              One Quick scan is one scan from your day&apos;s allowance (
              <DocsPlanValue plan="free" limit="dailyScans" /> a day on Free,
              resetting at 00:00 UTC). Demo scans and status polls cost none.
            </>
          }
        />
        <DocsPublicByDefault />
      </DocsSection>

      <DocsSection id="steps" title="Steps">
        <DocsTabs
          group="first-scan"
          label="Run your first scan in the app or with the API"
          tabs={[
            { id: "app", label: "In the app", content: InApp },
            { id: "api", label: "With the API", content: WithApi },
          ]}
        />
      </DocsSection>

      <DocsSection id="check" title="Check it worked">
        <p>
          In the app, the result page shows a verdict, a danger score from 0 to
          10 and a letter grade, with a findings list under them. Through the
          API, the status response reads <InlineCode>completed</InlineCode> and{" "}
          <InlineCode>result.findings</InlineCode> holds one entry per problem.
          An empty list means the checks that ran found nothing, not that every
          check ran.
        </p>
      </DocsSection>

      <DocsSection id="problems" title="If it did not work">
        <DocsTable
          caption="The three likeliest first-scan failures, and where each is explained"
          columns={[
            { key: "symptom", header: "What you see", className: "w-[40%]" },
            { key: "fix", header: "What to do" },
          ]}
          data={PROBLEM_ROWS}
        />
      </DocsSection>

      <DocsSection id="what-you-see" title="What you are looking at">
        <p>
          Each finding has a{" "}
          <Link href="/docs/results#severity" className={LINK}>
            severity
          </Link>
          , from critical down to info, set by the check that found it. The
          whole scan gets a{" "}
          <Link href="/docs/results#verdict" className={LINK}>
            verdict
          </Link>
          : safe, caution or unsafe. The{" "}
          <Link href="/docs/results#danger-score" className={LINK}>
            danger score
          </Link>{" "}
          puts a number on how far into that verdict the scan sits.
        </p>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/results",
              label: "How a scan is scored",
              reason: "What the verdict, danger score and grade are made of.",
            },
            {
              href: "/docs/scanning",
              label: "Scanning a Site",
              reason:
                "Deep, bulk, signed-in and port scans, and what each costs.",
            },
            {
              href: "/docs/triage",
              label: "Fixing and tracking findings",
              reason: "Mark findings fixed or false, and see what changed.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
