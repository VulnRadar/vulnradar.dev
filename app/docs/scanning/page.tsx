import Link from "next/link";

import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";
import { APP_NAME } from "@/lib/config/constants";
import { apiPath } from "@/lib/api/api-path";
import { COMMON_PORT_COUNT } from "@/lib/scanner/port-scan";
import { NOT_TESTED } from "@/lib/seo/not-tested";
import { MAX_SPEC_TARGETS } from "@/lib/scanner/spec-import";
import { MAX_SCRIPT_FILES } from "@/lib/scanner/script-secrets";
import { SCANNER_UA_PRODUCT } from "@/lib/scanner/user-agent";
import { CONFIG_BULK_SCAN_TIMEOUT_SECONDS } from "@/lib/config/config-values";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsRelated,
  DocsSection,
  DocsSubSection,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const SCAN_MODES = [
  {
    mode: "Quick",
    does: "Scans the one page you enter with every check family you left on. The default.",
    limit: "Scans per day",
  },
  {
    mode: "Deep",
    does: "Crawls the site first and lists the pages it found, and you pick which ones to scan. Only pages you pick are scanned.",
    limit: "Pages one crawl may scan",
  },
  {
    mode: "Bulk",
    does: "Takes a list with one full URL per line and scans each one separately, so each gets its own entry in your history.",
    limit: "URLs per bulk scan",
  },
];

export default function ScanningDocsPage() {
  return (
    <DocsBody page="scanning">
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Docs", path: "/docs" },
          { name: "Scanning a Site", path: "/docs/scanning" },
        ]}
      />
      <TechArticleStructuredData
        title="Scanning a Site"
        description="Quick, Deep and Bulk scans, what each result panel shows and where its data comes from, scanning behind a login, and importing targets from an API spec."
        path="/docs/scanning"
      />
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Scanning a Site"
        description={`What the scan form does before you press Scan and what comes back after. The form sits at the top of the dashboard: paste a domain, a URL or an IPv4 address, pick a mode, and turn on anything extra. ${APP_NAME} reads the target from the outside, so there is no agent to install.`}
        stats={[
          { value: String(SCAN_MODES.length), label: "Scan modes" },
          {
            value: String(COMMON_PORT_COUNT),
            label: "Ports in the optional sweep",
          },
          {
            value: String(MAX_SPEC_TARGETS),
            label: "Targets from one API spec",
          },
        ]}
      />

      <DocsRelated
        app={<DocsUiPath to="scanner" />}
        api={
          <Link href="/docs/api#post-scan" className={LINK}>
            Create a Scan
          </Link>
        }
        settings={
          <Link href="/docs/config#scanning" className={LINK}>
            Scanning settings
          </Link>
        }
      />

      <DocsSection id="modes" title="Quick, Deep and Bulk">
        <DocsTable
          caption="The three scan modes, what each one does, and the plan limit that applies"
          columns={[
            { key: "mode", header: "Mode" },
            { key: "does", header: "What it does", className: "w-full" },
            { key: "limit", header: "Plan limit" },
          ]}
          data={SCAN_MODES}
        />
        <p>
          The numbers for each limit are on{" "}
          <Link href="/docs/billing#plans" className={LINK}>
            Plans and Billing
          </Link>
          . Every URL in a Deep or Bulk scan uses the same engine as a Quick
          scan. If a scan fails or comes back empty, start with{" "}
          <Link href="/docs/troubleshooting" className={LINK}>
            Troubleshooting Scans
          </Link>
          ; once you have findings,{" "}
          <Link href="/docs/triage" className={LINK}>
            Fixing and tracking findings
          </Link>{" "}
          is what happens next.
        </p>
        <p>
          DNS, TLS, email and reputation belong to a host, not to a page, so a
          Deep scan checks them once. Those findings and the site grade are on
          the crawl&apos;s own result, which merges what every page turned up.
          The pages are in your history too, each marked as page checks only and
          without a grade. While the crawl runs, the first page to finish shows
          its findings and the other pages show where they stand.
        </p>
      </DocsSection>

      <DocsSection id="bulk" title="Bulk scanning">
        <p>
          A schedule repeats one URL over time. A bulk scan is the other axis:
          many URLs, once. On the Bulk tab, paste a list with one full URL per
          line, or <InlineCode>POST {apiPath("/scan/bulk")}</InlineCode> with an
          array. Either way you get a scan id per URL back immediately and the
          batch drains in the background. The Bulk tab lists every URL as
          waiting, being scanned or done, and each result opens as soon as it is
          ready. You can also close the tab and read the results from your
          history later.
        </p>

        <DocsSubSection id="bulk-size" title="How many URLs">
          <p>
            The cap per batch is a plan limit, listed alongside the others on{" "}
            <Link href="/docs/billing#plans" className={LINK}>
              Plans and Billing
            </Link>
            . Going over it is refused outright rather than silently truncated,
            so you always know which URLs were accepted. How often you may
            submit a batch is capped separately, per account, on{" "}
            <Link href="/docs/rate-limits" className={LINK}>
              Rate Limits
            </Link>
            .
          </p>
        </DocsSubSection>

        <DocsSubSection id="bulk-each-url" title="What happens to each URL">
          <ul>
            <li>
              Every URL is validated and checked against the blocklist{" "}
              <strong className="text-foreground">before</strong> it is charged
              a scan, so an unscannable URL in the middle of your list costs you
              nothing and does not stop the rest of the batch. Each URL that is
              queued counts as one scan against today&apos;s quota.
            </li>
            <li>
              Each accepted URL gets its own scan and its own entry in the
              response, marked either queued with an id or refused with a
              reason. Read the response rather than assuming the whole list went
              through.
            </li>
            <li>
              URLs run{" "}
              <strong className="text-foreground">one at a time</strong>,
              deliberately: a batch of 100 must not become 100 simultaneous
              scans. Each one runs the same checks and the same watchdog as a
              single scan of that URL, and lands in your history the same way.
            </li>
            <li>
              The whole batch has its own time budget,{" "}
              {CONFIG_BULK_SCAN_TIMEOUT_SECONDS} seconds by default. URLs that
              never started when it runs out are marked failed rather than left
              pending, and you get one summary email for the batch instead of
              one per URL.
            </li>
          </ul>
        </DocsSubSection>

        <DocsCallout variant="info" title="Bulk plus scheduled">
          <p>
            The two compose: bulk-scan a list once to find out which of your
            sites need attention, then put a{" "}
            <Link href="/docs/scheduled-scans" className={LINK}>
              schedule
            </Link>{" "}
            on the handful that matter. A schedule per site is far cheaper on
            quota than re-submitting a large batch every day.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="options" title="Options on the scan form">
        <ul>
          <li>
            <strong className="text-foreground">Check families</strong> narrow
            what runs. All of them are on by default, and the report says how
            many checks ran, so a narrowed scan is visible as one.
          </li>
          <li>
            <strong className="text-foreground">Target type</strong> starts on
            Auto-detect, which reads the first answer and decides whether it is
            a website, an API, a mail-only domain or another kind. A sure
            answer, or a type you pick, changes what runs and sets aside the
            checks that mean nothing for it, such as framing headers on a JSON
            API. Pick one only when you know what you deployed. It is not
            offered for Bulk, or for a Quick scan that signs in first.{" "}
            <Link href="/docs/results#target-type" className={LINK}>
              What each type changes
            </Link>
            .
          </li>
          <li>
            <strong className="text-foreground">Active probing</strong> sends
            real requests that write to the target, so it is off by default and
            needs a{" "}
            <Link href="/docs/sharing#domain-owner-controls" className={LINK}>
              verified domain
            </Link>{" "}
            and the server to serve your{" "}
            <Link href="/docs/sharing#server-token" className={LINK}>
              token file
            </Link>
            .
          </li>
          <li>
            <strong className="text-foreground">Scan common ports</strong>{" "}
            sweeps {COMMON_PORT_COUNT} well-known ports. It also needs a
            verified domain and the server&apos;s token file, and only runs on
            Quick and Deep.
          </li>
          <li>
            <strong className="text-foreground">Capture page screenshot</strong>{" "}
            opens a real browser once and uses your live-browser minutes. Quick
            and Deep only.
          </li>
          <li>
            <strong className="text-foreground">Keep this scan private</strong>{" "}
            overrides your account default for this scan. Left off on a public
            account, the findings go to the public{" "}
            <Link href="/docs/sharing#who-can-see" className={LINK}>
              host page
            </Link>
            . A scan with a login attached is the exception: the switch starts
            on and stays on until you turn it off yourself.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="panels" title="What the result panels show">
        <p>
          The findings list is the report. The panels around it are the evidence
          about the host, and a panel with nothing to show does not appear.
        </p>
        <DocsTable
          caption="Each result panel, what it shows, and where its data comes from"
          columns={[
            { key: "panel", header: "Panel" },
            { key: "shows", header: "What it shows" },
            {
              key: "source",
              header: "Where it comes from",
              className: "w-[45%]",
            },
          ]}
          data={[
            {
              panel: "Summary",
              shows:
                "The rating, risk score, severity counts and engine confidence",
              source:
                "Worked out from this scan's own findings and how many checks completed.",
            },
            {
              panel: "Screenshot",
              shows: "An image of the page",
              source: "A real browser session, only when you asked for one.",
            },
            {
              panel: "Response headers",
              shows: "The headers the page answered with",
              source: "The scan's page fetch.",
            },
            {
              panel: "DNS records",
              shows: "The records published for the host",
              source: "DNS lookups made during the scan.",
            },
            {
              panel: "Ports",
              shows: "Which services answered, and any version they gave away",
              source: `The optional TCP sweep of ${COMMON_PORT_COUNT} ports.`,
            },
            {
              panel: "Threat intelligence",
              shows: "What each reputation source said about the host",
              source:
                "Third-party reputation lookups during the scan. A source that could not be reached is shown as unavailable, never as clean.",
            },
            {
              panel: "Software inventory",
              shows:
                "Server, framework, CDN, analytics and client libraries, with known CVEs per version",
              source:
                "Fingerprints in the response, matched against OSV.dev and the NVD and enriched with CISA KEV and FIRST.org EPSS.",
            },
            {
              panel: "Subdomains",
              shows: "Hostnames found under the domain",
              source: "A separate discovery run over passive public sources.",
            },
            {
              panel: "Look this up elsewhere",
              shows: "Links to third-party analysis services",
              source:
                "Nothing is fetched or stored. Each one is a link your own browser follows.",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="authentication" title="Scanning behind a login">
        <p>
          Open <strong className="text-foreground">Sign in first</strong> on the
          scan form to scan a page as a logged-in user. Login details are used
          for that one scan and never stored: the form clears them the moment
          you submit. The result can include what only a logged-in user sees, so
          a signed-in scan is private unless you make that one scan public: the
          account default does not apply. The form turns on{" "}
          <strong className="text-foreground">Keep this scan private</strong>{" "}
          when you add a login, and you turn it off yourself only if you mean to
          publish the result. Through the API, the signed-in scan route stays
          private unless the request sends{" "}
          <InlineCode>isPublic: true</InlineCode>.
        </p>
        <DocsTable
          caption="The three ways to sign in and what each needs"
          columns={[
            { key: "method", header: "Method" },
            { key: "what", header: "What you give it", className: "w-full" },
            { key: "verified", header: "Verified domain" },
          ]}
          data={[
            {
              method: "Form login",
              what: "A username and password, which the scanner submits to the target's own login page. The page has to come from the server that serves your token file, at the address that served it.",
              verified: "Required, plus the token file",
            },
            {
              method: "Header / token",
              what: "One request header, such as Authorization, sent with every request.",
              verified: "Not required",
            },
            {
              method: "Cookie",
              what: "One or more session cookies you copied from a signed-in browser.",
              verified: "Not required",
            },
          ]}
        />
        <p>
          A form login sends your password to whatever server the name points
          at, so owning the DNS is not enough: the server serves your{" "}
          <Link href="/docs/sharing#server-token" className={LINK}>
            token file
          </Link>
          , and the login goes to the address that served it.
        </p>
        <p>
          A signed-in Quick scan does not take a screenshot or sweep ports,
          because the authenticated scan path has neither.
        </p>
      </DocsSection>

      <DocsSection id="spec-import" title="Importing targets from an API spec">
        <p>
          On the Bulk tab,{" "}
          <strong className="text-foreground">Import spec</strong> reads an
          OpenAPI 3, Swagger 2 or Postman collection and adds the URLs it
          declares to your list. They are merged in, so you can import more than
          one spec or add URLs by hand, and you still press Scan yourself.
        </p>
        <ul>
          <li>
            The file must be JSON and at most 5 MB. Convert a YAML spec first.
          </li>
          <li>
            One spec yields at most {MAX_SPEC_TARGETS} targets, after removing
            duplicates.
          </li>
          <li>
            It needs at least one absolute <InlineCode>http(s)</InlineCode>{" "}
            server or base URL. A spec with only relative paths has nothing to
            scan.
          </li>
          <li>
            A templated path like <InlineCode>/users/{"{id}"}</InlineCode> is
            filled from the parameter&apos;s own example, default or enum value.
            If the spec declares none, that path is dropped rather than guessed.
          </li>
        </ul>
        <DocsCallout variant="info" title="The Bulk limit still applies">
          <p>
            Imported URLs land in the same list as ones you typed, so your
            plan&apos;s URLs per bulk scan is the real ceiling on how many run.
            Trim the list if an import takes you over it.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="robots" title="Keeping pages out of a scan">
        <p>
          When {APP_NAME} crawls a site for a multi-page scan, its crawler
          identifies itself as <InlineCode>{APP_NAME}</InlineCode> and reads{" "}
          <InlineCode>/robots.txt</InlineCode> before discovering pages. To keep
          specific paths out of a {APP_NAME} scan, add a group that names{" "}
          <InlineCode>{APP_NAME}</InlineCode> with{" "}
          <InlineCode>Disallow</InlineCode> rules:
        </p>
        <CodeBlock
          language="text"
          filename="robots.txt"
          code={`User-agent: ${APP_NAME}\nDisallow: /checks\nDisallow: /generated/`}
        />
        <p>
          Only a group that names <InlineCode>{APP_NAME}</InlineCode>{" "}
          specifically is honored. A blanket{" "}
          <InlineCode>User-agent: *</InlineCode> rule does not fence the scanner
          out, so a site&rsquo;s general bot policy never quietly narrows a
          security scan you asked for. Rules are matched as standard robots.txt
          path prefixes.
        </p>
        <p>
          This affects page discovery only. Search engines follow their own{" "}
          <InlineCode>*</InlineCode> rules, so anything you disallow for{" "}
          {APP_NAME} stays fully indexable for them. And a URL you enter
          directly is always scanned, robots.txt or not: the rule shapes what
          the crawler wanders into, not what you deliberately point it at.
        </p>
        <p>
          To refuse requests outright instead, see{" "}
          <Link href="/docs/scanning/blocking" className={LINK}>
            Blocking {APP_NAME}
          </Link>
          : the exact User-Agent, firewall rules and the hosted block.
        </p>
      </DocsSection>

      <DocsSection
        id="sends-and-refuses"
        title="What the scanner sends and refuses"
      >
        <p>
          Anyone pointing a scanner at a site, yours or someone else&apos;s,
          should be able to tell what it will do. This is the short version; the
          failure messages themselves are on{" "}
          <Link href="/docs/troubleshooting#blocked" className={LINK}>
            Troubleshooting Scans
          </Link>
          .
        </p>

        <DocsSubSection id="sends" title="What it sends">
          <ul>
            <li>
              A Quick scan reads: the page, the TLS handshake, the DNS records,
              and a short list of well-known paths such as{" "}
              <InlineCode>/robots.txt</InlineCode> and files that should never
              be public. Nothing a normal scan sends writes to your site.
            </li>
            <li>
              It also reads the script files the page loads from its own host,
              up to {MAX_SCRIPT_FILES} for each page, and looks for keys that
              should never reach a browser. The finding names the file. Scripts
              from other hosts are not read.
            </li>
            <li>
              Every HTTP request carries a User-Agent that contains{" "}
              <InlineCode>{SCANNER_UA_PRODUCT}</InlineCode>, so one match rule
              covers all of it. The crawler adds{" "}
              <InlineCode>(Crawler)</InlineCode>. The two steps that run in a
              hosted browser, the screenshot and a form login, send that
              browser&apos;s own User-Agent, and the port sweep opens raw TCP
              connections and sends none. The{" "}
              <Link
                href="/docs/troubleshooting#recognising-traffic"
                className={LINK}
              >
                full table
              </Link>{" "}
              lists each one.
            </li>
            <li>
              Active probes are the exception to read-only: they send canary
              payloads at a form or an endpoint. They are off unless you turn
              them on, and they need a verified domain and the server&apos;s
              token file.
            </li>
            <li>
              Contact and comment forms really get submitted: up to 6 test
              messages per form in each scan.
            </li>
            <li>
              A User-Agent proves nothing, because anyone can send one. The
              hosted service does not publish its scan addresses, so there is no
              allowlist to build; filter your logs on the token instead, or use
              the rules on{" "}
              <Link href="/docs/scanning/blocking" className={LINK}>
                Blocking {APP_NAME}
              </Link>
              .
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="refuses" title="What it refuses">
          <DocsTable
            caption="What the scanner refuses to scan, why, and what to do about it"
            columns={[
              { key: "target", header: "Refused" },
              { key: "why", header: "Why", className: "w-[45%]" },
              { key: "action", header: "What to do" },
            ]}
            data={[
              {
                target:
                  "Private, loopback and link-local addresses, cloud metadata, localhost, and names under .local, .internal or .lan",
                why: "Without this, anyone could use the service to probe its own infrastructure and your network. It is not configurable on the hosted service.",
                action:
                  "Scan a public hostname, or self-host inside the network.",
              },
              {
                target: "A public name whose DNS answer is a private address",
                why: "The name is checked after it resolves, not only as typed. The connection then goes to the address that was checked, so a second lookup that answers differently (DNS rebinding) cannot redirect it.",
                action: "Fix the record, or scan the public name.",
              },
              {
                target: "A redirect onto an internal address",
                why: "Every redirect hop is checked again, so a public URL cannot send the scanner somewhere it would have refused to go directly.",
                action: "Scan the page the redirect lands on, if it is public.",
              },
              {
                target: "A domain that staff or its verified owner blocked",
                why: "The owner of a domain has a say over who scans it, and staff can block hosts outright.",
                action: (
                  <>
                    Owners lift their own block on the domain&apos;s page, see{" "}
                    <Link
                      href="/docs/sharing#domain-owner-controls"
                      className={LINK}
                    >
                      site-owner controls
                    </Link>
                    . A staff block goes through a support ticket.
                  </>
                ),
              },
              {
                target:
                  "Active probes and the port sweep on a domain you have not verified",
                why: "Both send traffic a site owner may not want. They are refused outright with a 403, not quietly turned into a passive scan.",
                action: (
                  <>
                    Verify the domain on the{" "}
                    <DocsUiPath to="profile.developer.domains" /> page first, or
                    scan without them.
                  </>
                ),
              },
            ]}
          />
          <p>
            A target refused before the scan starts comes back at once and costs
            no daily quota. Your own robots.txt does not refuse a scan: a URL
            you enter directly is always scanned, as{" "}
            <a href="#robots" className={LINK}>
              above
            </a>
            .
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="not-tested" title={`What ${APP_NAME} does not test`}>
        <p>
          A scan is a fast first pass, not a penetration test. It reads what the
          target serves and, when you switch the active probes on, sends a small
          set of canary requests. Everything below is outside that, so cover it
          another way.
        </p>
        <ul>
          {NOT_TESTED.map((item) => (
            <li key={item.name}>
              <strong className="text-foreground">{item.name}.</strong>{" "}
              {item.fact}
            </li>
          ))}
        </ul>
        <p>
          How the tool compares with ones that do these, and where it is the
          weaker pick, is on{" "}
          <Link href="/alternatives" className={LINK}>
            the comparison page
          </Link>
          . The active probes and their limits are in the{" "}
          <Link href="/docs/checks" className={LINK}>
            list of checks
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/triage",
              label: "Fixing and tracking findings",
              reason: "Decide what to do about each finding, and track it.",
            },
            {
              href: "/docs/scheduled-scans",
              label: "Scheduled Scans",
              reason: "Run the same scan on a schedule and hear about changes.",
            },
            {
              href: "/docs/troubleshooting",
              label: "Troubleshooting Scans",
              reason: "Every failure message, with its cause and fix.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
