import Link from "next/link";
import { APP_NAME, APP_URL, APP_VERSION } from "@/lib/config/constants";
import {
  FRAMEWORK_NOTE,
  FRAMEWORKS,
  type FrameworkKey,
} from "@/lib/reports/compliance-mappings";
import { apiPath } from "@/lib/api/api-path";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsHero,
  DocsSection,
  DocsSubSection,
  DocsCallout,
  DocsNextSteps,
  DocsRelated,
  DocsStep,
  DocsSteps,
  DocsTable,
  DocsUiPath,
  CodeBlock,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/**
 * Per-framework prose for the crosswalk table. Keyed by FrameworkKey so
 * adding a framework to FRAMEWORKS is a type error here until this page
 * describes it, rather than a row that silently goes missing.
 */
const FRAMEWORK_REFS: Record<FrameworkKey, string> = {
  pci: "Requirement numbers (e.g. 6.2.4, 4.2.1)",
  soc2: "2017 Common Criteria, CC series (e.g. CC6.1)",
  iso27001: "Annex A controls (e.g. A.8.28)",
  asvs: "Verification chapters V1 to V14 (e.g. V5)",
  hipaa: "45 CFR Part 164 safeguards (e.g. 164.312(e)(1))",
  gdpr: "Security-of-processing articles (e.g. 32(1)(a))",
};

const FRAMEWORK_MEANINGS: Record<FrameworkKey, string> = {
  pci: "The requirements a finding is relevant to, not an assessed pass or fail.",
  soc2: "The Common Criteria a Type II audit would gather evidence against.",
  iso27001:
    "The finding is in scope for that control, not that the control is implemented or broken.",
  asvs: "The verification requirements that cover this class of finding.",
  hipaa:
    "The technical or administrative safeguard a finding touches. An external scan cannot judge policies, BAAs, or physical safeguards.",
  gdpr: "The security obligation a finding touches, not lawful basis or data-subject rights.",
};

/**
 * The formats the report endpoint emits, and this page's own source of
 * truth for them.
 *
 * The hero claimed five and named five, the paragraph above the table said
 * six, and the table below had six rows: one fact written three times on
 * one page, with the wrong copy the first thing a reader saw. The one it
 * left out was csv, which is the format someone comes to this page looking
 * for, because it is the one the others cannot stand in for.
 *
 * Six, not the route's seven: `md` and `markdown` are two names for one
 * generator, so FORMATS in app/api/v4/history/[id]/report/route.ts has an
 * entry this does not. Both numbers on this page now count this array.
 */
const REPORT_FORMATS = [
  {
    format: "sarif",
    contentType: "application/sarif+json",
    whenToUse:
      "Upload to GitHub Code Scanning so findings show up as annotated alerts on the Security tab instead of a report nobody opens.",
  },
  {
    format: "pdf",
    contentType: "application/pdf",
    whenToUse:
      "A branded, self-contained report to hand to a stakeholder or client who will not open a terminal.",
  },
  {
    format: "md",
    contentType: "text/markdown",
    whenToUse:
      "Paste into a pull request, an issue, a wiki, or a chat message. Renders as a readable severity-ordered report.",
  },
  {
    format: "compliance",
    contentType: "text/markdown",
    whenToUse:
      "The control crosswalk below, as a Markdown summary for an auditor or GRC reviewer to prioritise remediation.",
  },
  {
    format: "csv",
    contentType: "text/csv",
    whenToUse:
      "One row per finding for a spreadsheet: finding id, severity, affected target, triage status, CWE, OWASP, CVE, CVSS, KEV, EPSS, plus the prose fields. The finding id is what makes two weeks' exports diffable.",
  },
  {
    format: "json",
    contentType: "application/json",
    whenToUse:
      "The same scan object GET /history/{id} returns (findings, summary, grade, response headers) when you would rather parse it yourself. This is the default.",
  },
];

export default function ReportsDocsPage() {
  return (
    <DocsBody page="reports">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Reports and exports"
        description={`Every completed scan can be pulled back out as SARIF, PDF, Markdown, CSV, raw JSON, or a compliance crosswalk. One endpoint, one query param, the same auth as the scan itself. Point it at CI to gate a build, hand a PDF to a stakeholder, or generate an auditor-facing control summary from the same findings.`}
        stats={[
          {
            value: String(REPORT_FORMATS.length),
            label: "Export formats",
          },
          {
            value: String(FRAMEWORKS.length),
            label: "Compliance frameworks",
          },
          { value: "scan:read", label: "API key scope" },
        ]}
      />

      <DocsRelated
        app={
          <>
            Scan actions menu on a scan from <DocsUiPath to="history" />
          </>
        }
        api={
          <Link href="/docs/api#get-history-id-report" className={LINK}>
            Export a Scan Report
          </Link>
        }
        settings={
          <Link href="/docs/config#feature-flags" className={LINK}>
            Feature flags (PDF reports)
          </Link>
        }
      />

      <DocsSection id="overview" title="Overview">
        <p>
          {APP_NAME} stores each scan once and renders reports from it on
          demand. There is no separate &quot;report&quot; object to create or
          poll: if you can open a scan, you can export it in any of the formats
          below, from the app or over the API with the same scan id.
        </p>
      </DocsSection>

      <DocsSection id="export" title="Export a report">
        <DocsSteps>
          <DocsStep title="Open a finished scan">
            <p>
              Go to <DocsUiPath to="history" /> and open the scan, or stay on
              the result right after a scan finishes.
            </p>
          </DocsStep>
          <DocsStep title="Open Scan actions and pick a format">
            <p>
              The Scan actions menu lists one entry per format: Export as JSON,
              Export as CSV, Export as PDF, Export as SARIF (GitHub Code
              Scanning) and Export as Markdown. The file downloads when the menu
              entry stops saying Exporting. The PDF entry is missing when an
              operator has switched PDF reports off.
            </p>
          </DocsStep>
          <DocsStep title="For an auditor, export the compliance crosswalk">
            <p>
              Export compliance crosswalk (Markdown) lists each finding against
              the controls it touches. Read{" "}
              <a href="#caveats" className={LINK}>
                what the crosswalk is not
              </a>{" "}
              before you hand it to anyone: it is a map for prioritising work,
              not an audit.
            </p>
          </DocsStep>
          <DocsStep title="Check what is in it">
            <p>
              Findings you marked a false positive are left out, so the export
              matches the dashboard. What that mark does, and how it differs
              from accepted risk and won&apos;t fix, is on{" "}
              <Link href="/docs/triage#false-positives" className={LINK}>
                Fixing and tracking findings
              </Link>
              . To publish a report for a whole host instead of one scan, see{" "}
              <Link href="/docs/sharing#host-reports" className={LINK}>
                per-host reports
              </Link>
              .
            </p>
          </DocsStep>
        </DocsSteps>
      </DocsSection>

      <DocsSection id="endpoint" title="Get a report from the API">
        <p>
          One GET, authenticated exactly like{" "}
          <InlineCode>GET /history/{"{id}"}</InlineCode>, under{" "}
          <InlineCode>
            {APP_URL}
            {apiPath("/")}
          </InlineCode>
          . The <InlineCode>format</InlineCode> query parameter selects the
          generator, and the response is a file download rather than a JSON
          envelope, so pipe it to a file. The parameters, errors and a sample
          response are on its card in the{" "}
          <Link href="/docs/api#get-history-id-report" className={LINK}>
            API reference
          </Link>
          .
        </p>
        <p>
          Two switches change what the file holds.{" "}
          <InlineCode>includeSuppressed=true</InlineCode> brings back findings
          you marked a false positive (see{" "}
          <Link href="/docs/triage#false-positives" className={LINK}>
            Fixing and tracking findings
          </Link>
          ), and <InlineCode>applyTriage=true</InlineCode> turns accepted-risk
          and won&apos;t-fix findings into SARIF suppressions. Both are off by
          default so a CI gate never changes without you asking.
        </p>
      </DocsSection>

      <DocsSection id="formats" title="Report formats">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          {REPORT_FORMATS.length} outputs off the one endpoint.{" "}
          <InlineCode>md</InlineCode> and <InlineCode>markdown</InlineCode> are
          the same generator under two names; everything else is distinct.
        </p>

        <DocsTable
          caption="Report formats, their content types, and when to reach for each"
          columns={[
            { key: "format", header: "format", className: "font-mono" },
            {
              key: "contentType",
              header: "Content-Type",
              className: "font-mono",
            },
            { key: "whenToUse", header: "When to use it", className: "w-full" },
          ]}
          data={REPORT_FORMATS}
        />
      </DocsSection>

      <DocsSection id="access" title="Access control">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          The report inherits the scan&apos;s access model, so there is nothing
          new to authorise. A caller who can read the scan can pull any format
          of its report; a caller who cannot gets the same{" "}
          <InlineCode>404</InlineCode> the scan itself returns.
        </p>

        <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">
              Two ways to authenticate:
            </strong>{" "}
            a Bearer API key that holds the <InlineCode>scan:read</InlineCode>{" "}
            scope, or the session cookie the web app already has. A key without{" "}
            <InlineCode>scan:read</InlineCode> gets <InlineCode>403</InlineCode>
            .
          </li>
          <li>
            <strong className="text-foreground">Owner or team read:</strong> the
            scan&apos;s owner always has access. A teammate has access when the
            team&apos;s resource-access check grants read on that scan. Anyone
            else, including a valid key on an unrelated account, gets{" "}
            <InlineCode>404</InlineCode>, not <InlineCode>403</InlineCode>, so
            the endpoint never confirms a scan exists to someone who cannot see
            it.
          </li>
          <li>
            <strong className="text-foreground">
              Remediation status is private:
            </strong>{" "}
            the owner&apos;s report attaches cross-rescan remediation state to
            each finding (fixed, still open, and so on). A team-read viewer sees
            the stored findings as they were captured, without that private
            layer.
          </li>
          <li>
            <strong className="text-foreground">Both paths are metered:</strong>{" "}
            a key request counts against that key&apos;s daily rate limit and is
            recorded as usage, so a <InlineCode>429</InlineCode> there means the
            key is out of quota for the day. A session request is not free
            either: it draws on a separate per-user report-export bucket and
            gets its own <InlineCode>429</InlineCode> with a{" "}
            <InlineCode>Retry-After</InlineCode> when you exhaust it. Every
            format is generated synchronously over the whole findings array, so
            an unmetered session path was a way to pin the process.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="sarif" title="SARIF and CI">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          SARIF is the format worth wiring up first. The export is SARIF 2.1.0,
          the JSON schema GitHub Code Scanning consumes natively. Critical and
          high map to <InlineCode>level: error</InlineCode>, medium to{" "}
          <InlineCode>warning</InlineCode>, low and info to{" "}
          <InlineCode>note</InlineCode>.
        </p>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Each result&apos;s <InlineCode>ruleId</InlineCode> and{" "}
          <InlineCode>partialFingerprints.vulnradarFindingId</InlineCode> are
          equal to the finding id: the check id, two dashes, and a short hash of
          the scanned URL. The check id is the part before the double dash, and
          it has its own page in the{" "}
          <Link
            href="/checks"
            className="text-primary underline-offset-2 hover:underline"
          >
            check catalogue
          </Link>
          . Re-running the scan updates the same alert instead of opening a
          duplicate, and the same check on another URL is a separate alert. To
          filter by check, match the <InlineCode>ruleId</InlineCode> prefix, for
          example <InlineCode>hsts-missing--</InlineCode>.
        </p>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          <InlineCode>security-severity</InlineCode> is a CVSS 3.1 base score
          from a representative vector for the finding&apos;s severity, category
          and detection method, not a per-instance assessment.
        </p>

        <DocsSubSection title="What a result looks like">
          <CodeBlock
            code={`// format=sarif  ->  Content-Type: application/sarif+json
{
  "$schema": "https://.../sarif-schema-2.1.0.json",
  "version": "2.1.0",
  "runs": [
    {
      "tool": {
        "driver": {
          "name": "${APP_NAME}",
          "version": "${APP_VERSION}",
          "rules": [ /* one entry per finding id (check id plus a hash of the scanned URL) */ ]
        }
      },
      "results": [
        {
          "ruleId": "hsts-missing--9f2c1a",
          "level": "warning",
          "message": { "text": "HSTS header missing. Evidence: ..." },
          "partialFingerprints": { "vulnradarFindingId": "hsts-missing--9f2c1a" },
          "properties": { "severity": "medium", "category": "headers" }
        }
      ]
    }
  ]
}`}
            language="json"
          />
        </DocsSubSection>

        <DocsSubSection title="Upload it to GitHub Code Scanning">
          <p>
            The upload step, with the Action or with the CLI, lives with the
            rest of the pipeline on{" "}
            <Link href="/docs/ci#sarif" className={LINK}>
              CI gating
            </Link>
            . Any other CI can fetch the same file with the call below and hand
            it to <InlineCode>upload-sarif</InlineCode>.
          </p>
        </DocsSubSection>

        <DocsSubSection title="Without the Action: fetch it with curl">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Any other CI can pull the same file, and{" "}
            <InlineCode>upload-sarif</InlineCode> takes it from there.
          </p>
          <CodeBlock
            code={`curl -sS "${APP_URL}${apiPath("/history/SCAN_ID/report")}?format=sarif" \\
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \\
  -o vulnradar.sarif`}
            language="bash"
          />
          <DocsCallout
            variant="info"
            title="You need a completed scan id first"
          >
            <p>
              This endpoint reports on a scan that already ran. Start one with{" "}
              <InlineCode>POST /scan</InlineCode>, poll{" "}
              <InlineCode>GET /scan/status/{"{id}"}</InlineCode> until it is{" "}
              <InlineCode>completed</InlineCode>, then put its 32 character id
              where the samples say SCAN_ID. See the{" "}
              <Link
                href="/docs/api"
                className="text-primary underline-offset-2 hover:underline"
              >
                API reference
              </Link>{" "}
              for the scan and polling flow.
            </p>
          </DocsCallout>
        </DocsSubSection>

        <DocsSubSection title="Import into DefectDojo or Faraday">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            The same SARIF file imports into the two open-source vulnerability
            managers without any {APP_NAME}-specific plumbing. DefectDojo parses
            it under the built-in <InlineCode>SARIF</InlineCode> scan type, so
            findings land beside whatever else you already aggregate there.
            Point <InlineCode>DD_URL</InlineCode> at your instance and use an
            API v2 token.
          </p>
          <CodeBlock
            code={`curl -sS "${APP_URL}${apiPath("/history/SCAN_ID/report")}?format=sarif" \\
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \\
  -o vulnradar.sarif

curl -sS -X POST "$DD_URL/api/v2/import-scan/" \\
  -H "Authorization: Token $DD_TOKEN" \\
  -F "scan_type=SARIF" \\
  -F "engagement=$DD_ENGAGEMENT_ID" \\
  -F "file=@vulnradar.sarif"`}
            language="bash"
          />
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Faraday reads SARIF too, through{" "}
            <InlineCode>faraday-cli</InlineCode>:{" "}
            <InlineCode>
              faraday-cli tool report vulnradar.sarif --plugin-id sarif
            </InlineCode>
            . Use <InlineCode>--workspace</InlineCode> to pick the target
            workspace.
          </p>
          <DocsCallout variant="info" title="Re-imports deduplicate">
            <p>
              Both tools key on the SARIF{" "}
              <InlineCode>partialFingerprints</InlineCode> described above, so
              importing a later scan of the same target updates the existing
              findings and closes the ones that are gone, rather than piling up
              duplicates. Import on a schedule and the manager shows the trend
              on its own.
            </p>
          </DocsCallout>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="compliance" title="Compliance crosswalk">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          The <InlineCode>compliance</InlineCode> format expresses each finding
          as the framework controls it touches, so an engineer or a GRC reviewer
          can see &quot;these findings are relevant to PCI requirement
          6.2.4&quot; without hand-mapping every result. The output is Markdown:
          a disclaimer, an overview, one section per framework grouped by
          control, an explicit list of findings that did not map to anything,
          and a short note on how the mapping is derived. Every format, this one
          included, is free on every plan.
        </p>

        <DocsSubSection title="Frameworks covered">
          {/* Names and count come from FRAMEWORKS, the same array the report
              generator loops over to build its sections, so this table cannot
              list a framework the report does not emit (or miss one it does).
              The example references stay hand-written: they are illustrative,
              not the full control catalog. */}
          <DocsTable
            caption="Compliance frameworks in the crosswalk and what a mapping to each means"
            columns={[
              { key: "framework", header: "Framework" },
              { key: "refs", header: "References", className: "w-[38%]" },
              {
                key: "meaning",
                header: "What a mapping means",
                className: "w-full",
              },
            ]}
            data={FRAMEWORKS.map((framework) => ({
              framework: framework.name,
              refs: FRAMEWORK_REFS[framework.key],
              meaning: `${FRAMEWORK_MEANINGS[framework.key]} ${FRAMEWORK_NOTE}`,
            }))}
          />
        </DocsSubSection>

        <DocsSubSection title="How a finding resolves to controls">
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            Every finding is routed through its OWASP Top 10 (2021) category
            first, then to the controls each framework uses to govern that class
            of weakness. That routing is the vetted backbone; the frameworks all
            hang off it. The OWASP Top 10 routing carries the same note as every
            framework: {FRAMEWORK_NOTE}
          </p>
          <ol className="list-decimal pl-6 space-y-2 text-sm leading-relaxed text-muted-foreground marker:text-primary">
            <li>
              If the check tagged the finding with an OWASP category, that tag
              is used.
            </li>
            <li>
              Its CWE id, if present, is run through a CWE to OWASP crosswalk.
              Both the tag and the CWE can contribute, and the resulting
              categories are deduplicated.
            </li>
            <li>
              Only if neither yields a category does a coarse scanner-category
              fallback apply (for example <InlineCode>headers</InlineCode> and{" "}
              <InlineCode>cookies</InlineCode> to A05 Security
              Misconfiguration).
            </li>
            <li>
              Each resolved OWASP category expands to its PCI, SOC 2, ISO 27001,
              ASVS, HIPAA, and GDPR control references, deduplicated across
              every category the finding matched.
            </li>
          </ol>
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            A finding that resolves to no category is not dropped: it lands in
            the report&apos;s{" "}
            <strong className="text-foreground">Unmapped findings</strong>{" "}
            section. DNS, email, and reputation findings live there by design,
            because those classes do not map cleanly onto these web-application
            frameworks and force-fitting them would be dishonest.
          </p>
        </DocsSubSection>

        <DocsSubSection title="Fetch the compliance report">
          <CodeBlock
            code={`curl -sS "${APP_URL}${apiPath("/history/SCAN_ID/report")}?format=compliance" \\
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \\
  -o vulnradar-compliance.md`}
            language="bash"
          />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="caveats" title="What the crosswalk is not">
        <DocsCallout
          variant="warning"
          title="Guidance, not a compliance determination"
        >
          <p>
            The crosswalk is indicative. It points an engineer or a reviewer at
            the requirements a finding is relevant to; it does not make a site
            compliant and it is not an audit, certification, or attestation. The
            report says exactly this in a disclaimer at the top of its output.
          </p>
        </DocsCallout>
        <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
          <li>
            A scan observes a target from the outside. It cannot see your
            policies, processes, evidence, or audit scope, and those are what a
            real assessment evaluates.
          </li>
          <li>
            A mapping to a control means a finding is in scope for it, never
            that the control passed or failed.
          </li>
          <li>
            Certification or attestation has to come from a qualified assessor:
            a PCI QSA, a licensed CPA firm for SOC 2, or an accredited ISO 27001
            certification body.
          </li>
          <li>
            HIPAA and GDPR mappings only reach the technical safeguard and
            security-of-processing parts of those regimes, never their policy,
            process, or data-subject-rights scope.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/ci",
              label: "CI gating",
              reason: "Fail a build on findings and upload the SARIF file.",
            },
            {
              href: "/docs/triage",
              label: "Fixing and tracking findings",
              reason: "Mark false positives so they stay out of every export.",
            },
            {
              href: "/docs/sharing",
              label: "Sharing and public pages",
              reason: "Send someone a link instead of a file.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
