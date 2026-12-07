import Link from "next/link";

import {
  API_CURRENT_VERSION,
  APP_NAME,
  ROUTES,
  TOTAL_CHECKS_LABEL,
} from "@/lib/config/constants";
import { EXACT_CHECK_CATEGORY_COUNT } from "@/lib/config/check-stats.generated";
import { COMMON_PORT_COUNT } from "@/lib/scanner/port-scan";
import { DocsTocSpy } from "../docs-toc-spy";
import { categoryRows } from "./checks-data";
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
    <div className="space-y-12 sm:space-y-16">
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
          <Link href="/docs/developers#finding-types" className={LINK}>
            finding types endpoint
          </Link>{" "}
          for anyone building an SDK.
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
          one aggregated finding that lists its CVE ids.
        </p>
      </DocsSection>
    </div>
  );
}
