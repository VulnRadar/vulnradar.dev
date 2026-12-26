import Link from "next/link";

import { APP_NAME, APP_URL } from "@/lib/config/constants";
import { apiPath } from "@/lib/api/api-path";
import { ERROR_CODES } from "@/lib/api/error-codes";
import { PLANS } from "@/lib/billing/catalog";
import { CRAWL_PAGE_SELECTION_LIMITS } from "@/lib/billing/crawl-page-limits";
import { allCheckDefs, getCategoryCounts } from "@/lib/scanner/registry";
import { ASYNC_CHECKS } from "@/lib/scanner/async-check-catalog";
import { getCheckEmission } from "@/lib/scanner/check-emission";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  CodeBlock,
  DocsHero,
  DocsNextSteps,
  DocsRelated,
  DocsSection,
  DocsTable,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/**
 * The catalogue as GET /finding-types answers it, with the first two checks of
 * the registry as its rows. The route adds the async probes to the count and
 * to the per-category totals, and so does this, so the figures in the example
 * are the figures a client would read.
 */
const ASYNC_CHECK_LIST = Object.values(ASYNC_CHECKS);

const CATEGORY_TOTALS: Record<string, number> = { ...getCategoryCounts() };
for (const check of ASYNC_CHECK_LIST) {
  CATEGORY_TOTALS[check.category] = (CATEGORY_TOTALS[check.category] || 0) + 1;
}

const SAMPLE_ROWS = allCheckDefs.slice(0, 2).map((check) => {
  const emission = getCheckEmission(check.id);
  return {
    id: check.id,
    type: check.type,
    title: check.title,
    category: check.category,
    severity: check.severity,
    description: check.description,
    ...(emission.emitted ? {} : { emitted: false }),
  };
});

const FINDING_TYPES_RESPONSE = JSON.stringify(
  {
    success: true,
    count: allCheckDefs.length + ASYNC_CHECK_LIST.length,
    categories: CATEGORY_TOTALS,
    data: SAMPLE_ROWS,
  },
  null,
  2,
);

const FINDING_TYPE_FIELDS = [
  {
    field: "id",
    type: "string",
    description:
      "The check id, such as hsts-missing. A finding's id is this plus two dashes and a hash.",
  },
  {
    field: "type",
    type: "string",
    description: "How it is detected, such as header, content or combined.",
  },
  { field: "title", type: "string", description: "A title to show a person." },
  {
    field: "category",
    type: "string",
    description: `One of ${Object.keys(CATEGORY_TOTALS).length} categories: ${Object.keys(CATEGORY_TOTALS).join(", ")}.`,
  },
  {
    field: "severity",
    type: "string",
    description: "critical, high, medium, low or info.",
  },
  {
    field: "description",
    type: "string",
    description: "One sentence on what the check looks for.",
  },
  {
    field: "emitted",
    type: "false, when present",
    description:
      "A write-up entry that no scan reports under its own id. emittedAs lists the ids a scan reports for it.",
  },
  {
    field: "idPrefix",
    type: "string, when present",
    description:
      "Live probes only: every finding of this check has an id that starts with this and two dashes.",
  },
];

const ID_EXAMPLE = `hsts-missing--9f2c1a
└── check id ──┘  └ hash ┘`;

const CORE_ENDPOINTS = [
  {
    endpoint: <InlineCode>POST {apiPath("/scan")}</InlineCode>,
    use: "Start a scan. Answers 202 with an id.",
  },
  {
    endpoint: <InlineCode>GET {apiPath("/scan/status/{id}")}</InlineCode>,
    use: "Poll a scan. The finished result is on the completed status. Costs no quota.",
  },
  {
    endpoint: <InlineCode>POST {apiPath("/scan/bulk")}</InlineCode>,
    use: `Queue ${PLANS.map((plan) => plan.limits.bulkScanUrls).join("/")} URLs by plan in one request, then poll each id.`,
  },
  {
    endpoint: <InlineCode>POST {apiPath("/scan/crawl")}</InlineCode>,
    use: `Crawl and scan up to ${CRAWL_PAGE_SELECTION_LIMITS.free}/${CRAWL_PAGE_SELECTION_LIMITS.pro}/${CRAWL_PAGE_SELECTION_LIMITS.team}/${CRAWL_PAGE_SELECTION_LIMITS.business} pages by plan.`,
  },
  {
    endpoint: <InlineCode>GET {apiPath("/history")}</InlineCode>,
    use: "List scans, newest first, paged with limit and offset. Read maxLimit and truncated off the response.",
  },
  {
    endpoint: <InlineCode>GET {apiPath("/history/{id}")}</InlineCode>,
    use: "One scan with its findings and response headers.",
  },
  {
    endpoint: <InlineCode>GET {apiPath("/finding-types")}</InlineCode>,
    use: "The catalogue of checks. No key needed.",
  },
];

/** Every status the error registry can answer with, in order. */
const ERROR_STATUSES = [
  ...new Set(Object.values(ERROR_CODES).flatMap((spec) => spec.statuses)),
].sort((a, b) => a - b);

const SDK_CHECKLIST = [
  "Sends the key as a Bearer token. Keys start with vr_live_",
  `Takes the base URL as an option, defaulting to ${APP_URL}${apiPath("")}`,
  "Models the response types, with the finding type as the API sends it",
  "Raises a typed error for each error code, and treats an unknown code as the generic one for its status",
  "Backs off on a 429 and a 503 by exactly the Retry-After header",
  "Reads X-RateLimit-Remaining and X-RateLimit-Reset on scan calls made with a key",
  "Sets a timeout on every request, and stops polling at the scan timeout",
  "Treats a 200 with status failed as a failed scan, not a success",
  "Verifies the X-VulnRadar-Signature header on a webhook, in constant time, on the raw body",
  "Has an example in its README and tests that run against mocked responses",
];

const PYTHON_EXAMPLE = `from vulnradar import VulnRadar

client = VulnRadar(api_key="vr_live_...")
result = client.scan("https://example.com")

for finding in result.findings:
    print(finding.severity.value, finding.title)`;

export default function SdkDocsPage() {
  return (
    <DocsBody page="sdk">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Building an SDK"
        description={`Write a client library for the ${APP_NAME} API in the language your team uses. This page has the parts a client has to get right: the catalogue of checks, the finding id, errors and polling.`}
      />

      <DocsRelated
        api={
          <>
            <Link href="/docs/api" className={LINK}>
              API reference
            </Link>{" "}
            and{" "}
            <Link href="/docs/api/errors" className={LINK}>
              API Errors
            </Link>
          </>
        }
      />

      <DocsSection id="overview" title="Overview">
        <p>
          An SDK is a thin client over <InlineCode>{apiPath("/*")}</InlineCode>:
          it signs requests, waits for scans and turns errors into something
          typed. Endpoints, request bodies and responses are in the{" "}
          <Link href="/docs/api" className={LINK}>
            API reference
          </Link>
          , and the limits are on{" "}
          <Link href="/docs/rate-limits" className={LINK}>
            Rate Limits
          </Link>
          . Writing a script rather than a library? The{" "}
          <Link href="/docs/api/quickstart" className={LINK}>
            API quickstart
          </Link>{" "}
          is shorter.
        </p>
      </DocsSection>

      <DocsSection id="finding-types" title="Finding types">
        <p>
          The catalogue lists every check, so an SDK can show a human title,
          group by category or know each id before a scan runs. It needs no key.
        </p>
        <CodeBlock
          code={`curl ${APP_URL}${apiPath("/finding-types")}`}
          language="bash"
          title="Request"
        />
        <CodeBlock
          code={FINDING_TYPES_RESPONSE}
          language="json"
          title="Response (first two rows of the catalogue)"
        />
        <DocsTable
          caption="The fields of one row of the finding types response"
          columns={[
            { key: "field", header: "Field", className: "w-[20%]" },
            { key: "type", header: "Type", className: "w-[20%]" },
            { key: "description", header: "Meaning" },
          ]}
          data={FINDING_TYPE_FIELDS}
        />
        <p>
          <InlineCode>count</InlineCode> is the number of rows and{" "}
          <InlineCode>categories</InlineCode> the rows in each category. The
          rows come from the scanner&apos;s registry; see{" "}
          <Link href="/docs/architecture#scanner" className={LINK}>
            Architecture
          </Link>{" "}
          for where a check is defined.
        </p>
      </DocsSection>

      <DocsSection id="finding-ids" title="Finding ids">
        <p>
          A finding in a scan has an id of the form{" "}
          <InlineCode>&lt;checkId&gt;--&lt;hash&gt;</InlineCode>. The hash
          follows the scanned URL, so the same check on the same URL gives the
          same id on every scan, and the same check on another URL gives another
          one.
        </p>
        <CodeBlock code={ID_EXAMPLE} language="text" />
        <ul>
          <li>
            To look a finding up in the catalogue, join on the part before the
            last <InlineCode>--</InlineCode>. That part is a row&apos;s{" "}
            <InlineCode>id</InlineCode>, or for a live probe its{" "}
            <InlineCode>idPrefix</InlineCode>.
          </li>
          <li>
            To track a finding across scans, use the whole id. It is the key to
            deduplicate on and the one SARIF carries as the rule id.
          </li>
          <li>
            A scan id is a different thing: 32 hex characters, never a number.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="building-sdks" title="Building an SDK">
        <DocsTable
          caption="The calls an SDK is built around"
          columns={[
            { key: "endpoint", header: "Call", className: "w-[44%]" },
            { key: "use", header: "What it does" },
          ]}
          data={CORE_ENDPOINTS}
        />
        <p>
          A scan is two calls, and a client library should hide that. Start it,
          then poll the status every 2 to 5 seconds until it is{" "}
          <InlineCode>completed</InlineCode> or <InlineCode>failed</InlineCode>.
          A failed scan is a 200 whose status says so, with the reason in{" "}
          <InlineCode>errorMessage</InlineCode>.
        </p>
        <p>
          Every request carries the key as{" "}
          <InlineCode>Authorization: Bearer vr_live_...</InlineCode>. A failed
          call answers with{" "}
          <InlineCode>{`{ error, code, requestId }`}</InlineCode>. Raise a typed
          error from the <InlineCode>code</InlineCode>, never from the message,
          and map a code you do not know to the generic one for its status. The
          statuses in use are {ERROR_STATUSES.join(", ")}, and the codes are
          listed on{" "}
          <Link href="/docs/api/errors" className={LINK}>
            API Errors
          </Link>
          . On a 429 or 503, wait the <InlineCode>Retry-After</InlineCode>.
        </p>
      </DocsSection>

      <DocsSection id="sdk-checklist" title="SDK checklist">
        <ul>
          {SDK_CHECKLIST.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </DocsSection>

      <DocsSection id="python" title="The Python package">
        <p>
          The <InlineCode>vulnradar</InlineCode> package on PyPI is our own
          client. It needs Python 3.11 or newer and a server on {APP_NAME} 4.0
          or later.
        </p>
        <CodeBlock code="pip install vulnradar" language="bash" />
        <CodeBlock code={PYTHON_EXAMPLE} language="python" />
        <p>
          Without <InlineCode>api_key</InlineCode> it reads the key from{" "}
          <InlineCode>VULNRADAR_TOKEN</InlineCode>. For your own server, pass{" "}
          <InlineCode>base_url</InlineCode>, ending in{" "}
          <InlineCode>{apiPath("")}</InlineCode>. A server still on 3.9 needs
          the older release:{" "}
          <InlineCode>pip install &quot;vulnradar&lt;4&quot;</InlineCode>.
          Everything else it does is in the README at{" "}
          <a
            href="https://github.com/VulnRadar/Python-SDK"
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
          >
            github.com/VulnRadar/Python-SDK
          </a>
          .
        </p>
        <p>
          Built one in another language? Open an issue on GitHub with a link and
          it can be listed here. It needs a GPL-3.0 compatible license, typed
          models, and tests that run against a live instance.
        </p>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/api",
              label: "API Reference",
              reason: "Request and response shapes for every endpoint.",
            },
            {
              href: "/docs/webhooks",
              label: "Webhooks",
              reason: "Verify a delivery in the library you are writing.",
            },
            {
              href: "/docs/rate-limits",
              label: "Rate Limits",
              reason: "The numbers behind each 429.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
