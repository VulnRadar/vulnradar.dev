import Link from "next/link";

import {
  API_CURRENT_VERSION,
  APP_NAME,
  ROUTES,
  TOTAL_CHECKS_LABEL,
} from "@/lib/config/constants";
import {
  ACTIVE_PROBE_COUNT,
  EXACT_CHECK_CATEGORY_COUNT,
  EXACT_DETERMINISTIC_CHECK_COUNT,
  EXACT_HEURISTIC_CHECK_COUNT,
} from "@/lib/config/check-stats.generated";
import { CONFIG_SCANNER_ACTIVE_PROBE_SCAN_MAX_REQUESTS } from "@/lib/config/config-values";
import { COMMON_PORT_COUNT } from "@/lib/scanner/port-scan";
import { DocsTocSpy } from "../docs-toc-spy";
import { categoryRows } from "./checks-data";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsHero,
  DocsSection,
  DocsTable,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary";

export default function ChecksDocsPage() {
  return (
    <DocsBody page="checks">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="What VulnRadar checks"
        description={`${APP_NAME} runs the same set of checks on every plan. Here is the set by category, with a count for each. The page for every individual check, with its fix steps, is in the catalogue.`}
        stats={[
          { value: TOTAL_CHECKS_LABEL, label: "Checks" },
          { value: String(EXACT_CHECK_CATEGORY_COUNT), label: "Categories" },
          {
            value: String(COMMON_PORT_COUNT),
            label: "Ports in the optional sweep",
          },
          { value: API_CURRENT_VERSION, label: "API version" },
        ]}
      />

      <p>
        <Link
          href={ROUTES.CHECKS}
          className={`${LINK} -my-1.5 inline-block rounded-sm py-1.5 text-[15px] font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring`}
        >
          Browse every check
        </Link>
      </p>

      <DocsSection id="categories" title="The categories">
        <p>
          Every check has a stable id, so a finding you triage today keeps the
          same id on the next scan and in the API response. The id in the second
          column is also the name you pass in the{" "}
          <InlineCode>scanners</InlineCode> list of a scan request to run only
          that category.
        </p>
        <DocsTable
          caption="Every check category, the id used in a scan request, what it covers, and how many checks it holds"
          columns={[
            { key: "category", header: "Category" },
            { key: "id", header: "Id", className: "font-mono" },
            { key: "covers", header: "What it covers", className: "w-[50%]" },
            { key: "count", header: "Checks", className: "text-right" },
          ]}
          data={categoryRows().map((row) => ({
            category: (
              <Link
                href={`${ROUTES.CHECKS}/category/${row.id}`}
                className={LINK}
              >
                {row.label}
              </Link>
            ),
            id: row.id,
            covers: row.blurb,
            count: String(row.count),
          }))}
        />
        <p>
          The counts are every check the engine runs. The page behind a category
          lists the checks that have a catalogue entry, which can be a few
          fewer. The detection files themselves are described under the{" "}
          <Link href="/docs/architecture#scanner" className={LINK}>
            scanner engine
          </Link>
          , and the full catalogue is served, without authentication, by the{" "}
          <Link href="/docs/sdk#finding-types" className={LINK}>
            finding types endpoint
          </Link>{" "}
          for anyone building an SDK.
        </p>
      </DocsSection>

      <DocsSection
        id="deterministic-heuristic"
        title="Deterministic and heuristic checks"
      >
        <p>
          Of the {TOTAL_CHECKS_LABEL} checks, {EXACT_DETERMINISTIC_CHECK_COUNT}{" "}
          are deterministic and {EXACT_HEURISTIC_CHECK_COUNT} are heuristic. The
          split is counted from the check definitions on every build, so it
          cannot drift from the code.
        </p>
        <p>
          A <strong className="text-foreground">deterministic</strong> check
          stands on a fact the response, a record or a handshake gives directly:
          a header that is missing, a cookie flag, a certificate parameter, a
          DNS record, a file that came back, a canary that reflected. Its
          evidence class is proof or observed. A{" "}
          <strong className="text-foreground">heuristic</strong> check matches a
          pattern that usually means the problem but that harmless content can
          match too, such as a regular expression over the page or a version
          mapped to an advisory. Its evidence class is inferred or heuristic,
          and its finding carries a lower confidence to say so.
        </p>
        <p>
          The class is read in this order: what the check declares, then the
          per-check table in{" "}
          <InlineCode>lib/scanner/evidence-class.ts</InlineCode>, then the
          default for its detection method. A check whose class can change from
          one finding to the next is counted as heuristic, so the deterministic
          number is never inflated.
        </p>
        <p>
          The opt-in active probes number {ACTIVE_PROBE_COUNT}: reflected XSS,
          error-based SQL injection, template injection, command injection, open
          redirect, GraphQL introspection, CORS reflection, dangerous HTTP
          methods, X-Forwarded-Host, path traversal, blind SQL injection (by
          comparison and by timing), header injection, XSS in page parameters,
          injection in JSON requests, and for API scans the API methods check
          (one OPTIONS and one TRACE request) and GraphQL query depth. They need
          a verified domain and judge only the responses to their own requests.
          Path traversal, blind SQL injection, header injection and XSS in page
          parameters send only GET requests, to parameters the page itself
          shows, at most {CONFIG_SCANNER_ACTIVE_PROBE_SCAN_MAX_REQUESTS} in one
          scan; a scan that reaches the limit is marked not complete. The bare{" "}
          <InlineCode>active-probes</InlineCode> selector never starts them:
          name each one. What a scan does not test is listed on{" "}
          <Link href="/docs/scanning#not-tested" className={LINK}>
            Scanning a site
          </Link>
          .
        </p>
        <p>
          Contact and comment forms really get submitted: up to 6 test messages
          per form in each scan.
        </p>
        <p>
          The JSON requests test reads the site&apos;s own scripts and sends
          test text through the requests they make: up to 5 test messages per
          request in each scan, for at most 10 requests a page. It only finds a
          request whose address and field names are written out in the script,
          and it never sends a password field. Real records can be created, so
          run it on a test copy where you can.
        </p>
      </DocsSection>

      <DocsSection id="port-sweep" title="The port sweep">
        <p>
          The port sweep is separate from the categories and opt-in, behind the
          single <InlineCode>portScan</InlineCode> option. It opens a bounded
          TCP connection to each of {COMMON_PORT_COUNT} curated well-known
          ports, reads whatever greeting comes back, and reports which services
          answered and any version they gave away. It does not depend on the URL
          scheme: SSH is probed the same way whether you entered an{" "}
          <InlineCode>https://</InlineCode> address or a bare host. It needs a
          verified domain and runs on Quick and Deep scans; the options are on{" "}
          <Link href="/docs/scanning#options" className={LINK}>
            Scanning a site
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="software-inventory" title="The software inventory">
        <p>
          Beyond the catalogue, every scan fingerprints the software the host
          runs: server, framework, CMS, control panel, CDN, analytics and
          client-side libraries. A confident detection with an exact version is
          matched against known CVEs through OSV.dev and the NVD, enriched with
          CISA KEV and FIRST.org EPSS. A version that names only a major or
          minor release is listed but not looked up. A vulnerable version raises
          one aggregated finding that lists its CVE ids. The lookup covers 66
          products. Python, Ruby and Perl versions are listed only, because an
          operating system fixes them without changing the number.
        </p>
      </DocsSection>
    </DocsBody>
  );
}
