import Link from "next/link";
import { ArrowRight } from "lucide-react";

import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";
import { APP_NAME, APP_URL } from "@/lib/config/constants";
import { FROZEN } from "@/lib/api/frozen-paths";
import {
  CONFIG_API_KEY_PREFIX,
  CONFIG_API_SUPPORTED_VERSIONS,
} from "@/lib/config/config-values";
import { apiPath, internalPath } from "@/lib/api/api-path";
import { buildOpenApiSpec } from "@/lib/api/openapi-spec";
import { DocsBody } from "@/components/docs/docs-body";
import { DiffersFromV3 } from "@/components/docs/api-differs-note";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsSection,
  DocsTable,
  DocsUiPath,
  EndpointCard,
  EndpointTable,
  InlineCode,
} from "@/components/docs";
import { DOCS_ANCHOR_OFFSET } from "@/components/docs/docs-prose";
import { API_QUALITY_WEIGHTS } from "@/lib/scanner/api-quality/grade";
import { DocsTocSpy } from "../docs-toc-spy";
import { v3Window } from "./versioning/versioning-data";
import {
  FINDING_CATEGORIES,
  FINDING_EXAMPLE,
  FINDING_FIELDS,
  FINDING_SEVERITIES,
} from "./finding-fields";
import { MOVED_ROWS, STATUS_ROWS } from "./moved-data";
import { buildReference, type OpenApiDocument } from "./reference-data";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/**
 * The cards in page order: starting, following and stopping a scan first.
 * Each keeps the anchor other guides link to, and most are the playground's
 * own slug for the operation, which is what its ?op= link resolves. The
 * table of contents repeats the list (components/docs/toc/api.ts), and a test
 * holds the two together.
 */
const CARD_LAYOUT = [
  { id: "post-scan", operationId: "scan.create" },
  { id: "get-scan-status", operationId: "scan.status" },
  { id: "delete-scan-status", operationId: "scan.cancel" },
  { id: "post-scan-authenticated", operationId: "scan.createAuthenticated" },
  { id: "post-scan-bulk", operationId: "scan.createBulk" },
  { id: "post-scan-crawl", operationId: "scan.createCrawl" },
  { id: "post-scan-crawl-discover", operationId: "scan.discoverCrawl" },
  { id: "post-scan-discover", operationId: "scan.discover" },
  { id: "get-scan-discover-progress", operationId: "scan.discoverProgress" },
  { id: "post-scan-verify", operationId: "scan.verify" },
  { id: "post-scan-verify-batch", operationId: "scan.verifyBatch" },
  { id: "get-scan-reputation", operationId: "scan.reputation" },
  { id: "get-history", operationId: "history.list" },
  { id: "get-history-id", operationId: "history.get" },
  { id: "patch-history-id", operationId: "history.update" },
  { id: "delete-history-id", operationId: "history.delete" },
  { id: "delete-history", operationId: "history.clear" },
  { id: "get-history-id-report", operationId: "history.report" },
  { id: "post-history-summary", operationId: "history.summarize" },
  { id: "get-history-id-compare", operationId: "history.compare" },
  { id: "get-history-id-screenshot", operationId: "history.screenshot" },
  {
    id: "patch-history-id-findings-findingId",
    operationId: "history.updateFinding",
  },
  { id: "post-history-id-share", operationId: "history.share" },
  { id: "delete-history-id-share", operationId: "history.unshare" },
  { id: "post-history-id-tags", operationId: "history.addTag" },
  { id: "delete-history-id-tags-tag", operationId: "history.removeTag" },
  { id: "get-badges", operationId: "badges.list" },
  { id: "post-badges", operationId: "badges.create" },
  { id: "patch-badges-token", operationId: "badges.update" },
  { id: "delete-badges-token", operationId: "badges.revoke" },
  { id: "get-schedules", operationId: "schedules.list" },
  { id: "post-schedules", operationId: "schedules.create" },
  { id: "patch-schedules", operationId: "schedules.update" },
  { id: "delete-schedules", operationId: "schedules.delete" },
  { id: "get-webhooks", operationId: "webhooks.list" },
  { id: "post-webhooks", operationId: "webhooks.create" },
  { id: "patch-webhooks", operationId: "webhooks.update" },
  { id: "delete-webhooks", operationId: "webhooks.delete" },
  { id: "get-webhooks-deliveries", operationId: "webhooks.deliveries" },
  { id: "get-domains", operationId: "domains.list" },
  { id: "post-domains", operationId: "domains.create" },
  { id: "post-domains-verify", operationId: "domains.verify" },
  { id: "get-auth-me", operationId: "auth.me" },
  { id: "get-finding-types", operationId: "findingTypes.list" },
  { id: "get-billing-plan-limits", operationId: "planLimits.list" },
  { id: "post-demo-scan", operationId: "demoScan.create" },
  { id: "get-openapi.json", operationId: "openapi.get" },
  { id: "get-api-health-ready", operationId: "health.ready" },
  { id: "get-api-health", operationId: "apiHealth.get" },
];

const BASE = `${APP_URL}${apiPath("")}`;

/** The sunset banner. Empty until the release sets the dates, and then it says so once. */
function SunsetBanner() {
  const schedule = v3Window();
  if (!schedule.announced || !schedule.sunsetOn) return null;
  return (
    <DocsCallout variant="warning" title="API v3 is being retired">
      <p>
        API v3 still answers, with Deprecation and Sunset headers on the routes
        that moved, and stops on {schedule.sunsetOn}. The permanent URLs are not
        part of that, but their old v3 addresses are:{" "}
        <Link href="/docs/api/versioning#moved" className={LINK}>
          what moved
        </Link>
        . Move to v4 before then:{" "}
        <Link href="/docs/api/migrate-v4" className={LINK}>
          the migration guide
        </Link>{" "}
        lists every difference, and{" "}
        <Link href="/docs/api/versioning" className={LINK}>
          versioning
        </Link>{" "}
        has the dates.
      </p>
    </DocsCallout>
  );
}

export default function APIDocsPage() {
  const doc = buildOpenApiSpec(APP_URL) as unknown as OpenApiDocument;
  const endpoints = buildReference(doc, CARD_LAYOUT);

  return (
    <DocsBody page="api">
      {/* Here, not in app/docs/api/layout.tsx, which also wraps the
          playground. A JSON-LD block is data, not script, so it needs no
          CSP nonce. */}
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Docs", path: "/docs" },
          { name: "API Reference", path: "/docs/api" },
        ]}
      />
      <TechArticleStructuredData
        title="API Reference"
        description="Reference for the supported v4 API: every operation with its request, response and errors, the finding object, status codes and the OpenAPI document."
        path="/docs/api"
      />
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="API Reference"
        description={`The ${endpoints.length} operations ${APP_NAME} supports over HTTP: start a scan, follow it, read history and export a report. Everything the web app calls for itself is internal and is not described here.`}
        stats={[
          { value: "v4", label: "Version on this page" },
          { value: "By plan", label: "Daily quota" },
          { value: "Bearer", label: "Auth method" },
        ]}
      />

      <DocsSection id="overview" title="Overview">
        <div className="max-w-[68ch] space-y-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
          <DocsCallout variant="info" title="What this page covers">
            <p>
              The cards on this page and{" "}
              <Link href={apiPath("/openapi.json")} className={LINK}>
                the OpenAPI document
              </Link>{" "}
              are the supported integrator surface. Every answer links the
              document in a <InlineCode>Link</InlineCode> header with{" "}
              <InlineCode>rel=&quot;service-desc&quot;</InlineCode>. Every other
              route is the web app&apos;s back end: unversioned, unsupported,
              and free to change in any release. The old cards for those routes
              are listed under{" "}
              <a href="#moved-to-internal" className={LINK}>
                Moved to internal
              </a>
              .
            </p>
          </DocsCallout>
          <SunsetBanner />
          <p>
            Every operation lives under <InlineCode>{BASE}</InlineCode>. This
            deployment answers{" "}
            <InlineCode>
              {JSON.stringify(CONFIG_API_SUPPORTED_VERSIONS)}
            </InlineCode>
            , and an additive change to v4 never breaks a client: ignore fields
            you do not know. Coming from v3? See{" "}
            <Link href="/docs/api/migrate-v4" className={LINK}>
              Migrating to v4
            </Link>
            . New here? Start with the{" "}
            <Link href="/docs/api/quickstart" className={LINK}>
              API quickstart
            </Link>
            .
          </p>
          <p>
            Authentication is a Bearer API key prefixed{" "}
            <InlineCode>{CONFIG_API_KEY_PREFIX}</InlineCode>. Quota is counted
            per key, so read{" "}
            <Link href="/docs/rate-limits" className={LINK}>
              Rate Limits
            </Link>{" "}
            before you wire this into CI, and{" "}
            <Link href="/docs/api/errors" className={LINK}>
              API Errors
            </Link>{" "}
            for what to retry.
          </p>
          <p>
            The API sends no CORS headers and answers no preflight request, so
            call it from a server, a script or CI, not from a page on another
            site. A call that carries a key and an{" "}
            <InlineCode>Origin</InlineCode> header from another site is refused
            with <InlineCode>CSRF_REJECTED</InlineCode>.
          </p>
          <p>
            <InlineCode>POST /scan</InlineCode>,{" "}
            <InlineCode>POST /scan/crawl</InlineCode> and{" "}
            <InlineCode>POST /scan/bulk</InlineCode> each spend daily scans, and
            a timeout does not tell you whether the server accepted the call. Do
            not retry them blind: look for the URL in{" "}
            <InlineCode>GET /history</InlineCode> first, and start again only if
            it is not there. Reads and cancels are safe to repeat.
          </p>
        </div>
      </DocsSection>

      <DocsSection id="authentication" title="Authentication">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-10">
          <div className="min-w-0 space-y-3">
            <h3 className="text-base font-medium text-foreground">
              Getting a key
            </h3>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground marker:text-primary">
              <li>Sign in to your {APP_NAME} account.</li>
              <li>
                Go to <DocsUiPath to="profile.developer.apiKeys" />.
              </li>
              <li>
                Click <strong className="text-foreground">Create key</strong>{" "}
                and choose its scopes.
              </li>
              <li>
                Copy the raw key now. Only a SHA-256 digest of it is stored, so
                it cannot be shown to you again.
              </li>
            </ol>
          </div>

          <div className="min-w-0 space-y-4">
            <CodeBlock
              code="Authorization: Bearer YOUR_API_KEY_HERE"
              language="http"
            />
            <DocsCallout variant="warning" title="Keys leak, so rotate them">
              <p>
                Each plan caps how many active keys you can hold. Keep them out
                of version control, and rotate one at{" "}
                <DocsUiPath to="profile.developer.apiKeys" />: the old secret
                stops working at once, and the key keeps its id, name, scopes
                and today&apos;s usage. Rotating, revoking and binding a key to
                a network are done in the app, not over the API.
              </p>
            </DocsCallout>
            <DocsCallout variant="info" title="Scopes">
              <p>
                <InlineCode>scan:write</InlineCode> starts and cancels scans,{" "}
                <InlineCode>scan:read</InlineCode> reads history, status and
                reports, and <InlineCode>scan:delete</InlineCode> deletes scans.{" "}
                <InlineCode>badge:read</InlineCode> lists your badges and{" "}
                <InlineCode>badge:write</InlineCode> makes, changes and turns
                them off, and <InlineCode>schedule:read</InlineCode> and{" "}
                <InlineCode>schedule:write</InlineCode> do the same for
                scheduled scans. <InlineCode>share:write</InlineCode> makes and
                removes share links, and <InlineCode>tag:write</InlineCode> adds
                and removes tags. <InlineCode>finding:write</InlineCode> sets
                what you did about a finding.{" "}
                <InlineCode>domain:read</InlineCode> lists your domains and{" "}
                <InlineCode>domain:write</InlineCode> adds one and checks its
                DNS record. <InlineCode>webhook:read</InlineCode> lists your
                webhooks and what they sent, and{" "}
                <InlineCode>webhook:write</InlineCode> makes, changes and
                deletes them. A new key has only the first two until you tick
                more, and a key you already have never gains one by itself. Each
                card names the one it needs. A call without it is a 403 with{" "}
                <InlineCode>SCOPE_MISSING</InlineCode>. Call{" "}
                <InlineCode>GET /auth/me</InlineCode> to see what a key may do.
              </p>
            </DocsCallout>
          </div>
        </div>
      </DocsSection>

      <DocsSection id="finding-object" title="The finding object">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          A scan&apos;s <InlineCode>findings</InlineCode> are the same objects
          in a status result, a history read, a report and a verify answer. One
          fully populated finding:
        </p>
        <CodeBlock code={FINDING_EXAMPLE} language="json" title="One finding" />
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          The <InlineCode>id</InlineCode> is{" "}
          <InlineCode>&lt;checkId&gt;--&lt;hash&gt;</InlineCode>. The hash
          follows the URL the check ran on, so one check has a different id on
          every page. To get the check id, split on the last{" "}
          <InlineCode>--</InlineCode> and look the part before it up in the list{" "}
          <InlineCode>GET /finding-types</InlineCode> returns. Join and
          deduplicate on the check id, and use the whole id only for one check
          on one URL.
        </p>
        <DocsTable
          caption="Every field of a finding, and when it is present"
          columns={[
            { key: "name", header: "Field", className: "w-[22%] font-mono" },
            { key: "type", header: "Type", className: "w-[20%]" },
            { key: "when", header: "Present", className: "w-[22%]" },
            { key: "description", header: "What it holds" },
          ]}
          data={FINDING_FIELDS.map((field) => ({ ...field }))}
        />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <h3 className="text-base font-medium text-foreground">Severity</h3>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {FINDING_SEVERITIES.map((severity, i) => (
                <span key={severity}>
                  {i > 0 && ", "}
                  <InlineCode>{severity}</InlineCode>
                </span>
              ))}
              , most serious first. A summary counts one of each.
            </p>
          </div>
          <div className="min-w-0 space-y-2">
            <h3 className="text-base font-medium text-foreground">Category</h3>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {FINDING_CATEGORIES.map((category, i) => (
                <span key={category}>
                  {i > 0 && ", "}
                  <InlineCode>{category}</InlineCode>
                </span>
              ))}
              .
            </p>
          </div>
        </div>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          A scan of an API also carries <InlineCode>apiQuality</InlineCode>{" "}
          beside its findings: the API quality report, with a grade of its own
          from A to F, a score out of 100, and one entry for each of its{" "}
          {Object.keys(API_QUALITY_WEIGHTS).length} items with a status, the
          evidence and the fix. It never changes{" "}
          <InlineCode>siteGrade</InlineCode>,{" "}
          <InlineCode>dangerScore</InlineCode>, the badge or a CI gate, and it
          is absent on any target that is not an API. How it is worked out is in{" "}
          <Link href="/docs/results#api-quality" className={LINK}>
            API quality
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="endpoints" title="Endpoints">
        <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-xs text-muted-foreground">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <dt>Base URL</dt>
            <dd>
              <InlineCode className="wrap-anywhere text-foreground">
                {BASE}
              </InlineCode>
            </dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt>Operations</dt>
            <dd className="tabular-nums text-foreground">{endpoints.length}</dd>
          </div>
        </dl>

        <div className="flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">
              Try these calls in your browser
            </h3>
            <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
              The API Playground loads the same document and sends real
              requests: pick an operation, paste a key, and read the live
              answer. Your key stays in the browser and is never stored.
            </p>
          </div>
          <Link
            href="/docs/api/playground"
            className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 sm:self-auto"
          >
            Open the API Playground
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>

        <EndpointTable
          caption="Every operation, with a link to its full reference"
          endpoints={endpoints.map((e) => ({
            method: e.method,
            endpoint: e.path,
            description: e.title,
            href: `#${e.id}`,
          }))}
        />

        <div className="space-y-6">
          {endpoints.map(({ op, ...endpoint }) => (
            <div key={endpoint.id} className="space-y-3">
              <EndpointCard {...endpoint} />
              {op && <DiffersFromV3 op={op} />}
            </div>
          ))}
        </div>
      </DocsSection>

      <DocsSection id="status-codes" title="Status codes">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Every error is the same object:{" "}
          <InlineCode>{"{ error, code, requestId, details? }"}</InlineCode>.
          Branch on <InlineCode>code</InlineCode>, never on the sentence, and
          treat a code you do not know as the generic one for its status. The
          full list is on{" "}
          <Link href="/docs/api/errors" className={LINK}>
            API Errors
          </Link>
          , and the numbers behind each limit are on{" "}
          <Link href="/docs/rate-limits" className={LINK}>
            Rate Limits
          </Link>
          .
        </p>
        <DocsTable
          caption="HTTP status codes the v4 API sends and what each one means"
          columns={[
            { key: "status", header: "Status", className: "font-mono" },
            { key: "meaning", header: "Meaning" },
            { key: "detail", header: "When you see it", className: "w-full" },
          ]}
          data={STATUS_ROWS.map((row) => ({ ...row }))}
        />
      </DocsSection>

      <DocsSection
        id="moved-to-internal"
        title="Moved to internal, unsupported"
      >
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Everything the web app calls for itself, such as sign-in, API keys,
          domains, webhooks, teams, billing and settings, lives under{" "}
          <InlineCode>{internalPath("")}</InlineCode>. Those routes carry no
          contract: they can change shape or disappear in any release without
          notice, and nothing on this page covers them. Do the same things in
          the app, or with an operation above where one exists: badges,
          schedules and domains have their own. If you need another, ask on the
          issue tracker. A link to one of these routes still lands on its line
          below, and the list goes when the internal aliases do.
        </p>
        <ul className="max-w-[80ch] list-none divide-y divide-border/50 border-y border-border/50 pl-0 text-sm">
          {MOVED_ROWS.map((row) => (
            <li
              key={row.id}
              id={row.id}
              className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 ${DOCS_ANCHOR_OFFSET}`}
            >
              <InlineCode>
                {row.method} {row.path}
              </InlineCode>
              <span className="text-muted-foreground">
                The app&apos;s own endpoint.{" "}
                {row.where ? (
                  <>
                    Do it in <DocsUiPath to={row.where} />.
                  </>
                ) : (
                  "Opened from a scan in the app."
                )}
              </span>
            </li>
          ))}
          <li
            id="get-version"
            className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 ${DOCS_ANCHOR_OFFSET}`}
          >
            <InlineCode>GET {FROZEN.VERSION}</InlineCode>
            <span className="text-muted-foreground">
              A permanent URL outside the versions. It is described under{" "}
              <Link href="/docs/self-hosting/upgrades#version" className={LINK}>
                Upgrades
              </Link>
              , because it answers signed-in staff only.
            </span>
          </li>
        </ul>
      </DocsSection>
    </DocsBody>
  );
}
