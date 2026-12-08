import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ExternalLink, Zap } from "lucide-react";
import { FaGithub } from "react-icons/fa";
import {
  APP_NAME,
  APP_URL,
  APP_REPO,
  API_CURRENT_VERSION,
  TOTAL_CHECKS_LABEL,
} from "@/lib/config/constants";
import { apiPath } from "@/lib/api/api-path";
import { PREFIX } from "@/lib/api/route-registry";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import { CRAWL_PAGE_SELECTION_LIMITS } from "@/lib/billing/crawl-page-limits";
import { PLANS } from "@/lib/billing/catalog";
import {
  EXACT_CHECK_COUNT,
  EXACT_LEGACY_CHECK_COUNT,
  EXACT_PAGE_CHECK_COUNT,
} from "@/lib/config/check-stats.generated";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";
import type { TocItem } from "@/components/docs/docs-types";
import { DocsTocSpy } from "../docs-toc-spy";
import {
  DocsHero,
  DocsSection,
  DocsSubSection,
  CodeBlock,
  EndpointTable,
  FieldTable,
  DocsCallout,
  METHOD_COLORS,
  InlineCode,
  DocsTable,
} from "@/components/docs";
import { cn } from "@/lib/ui/utils";
import { LeadingIcon } from "@/components/shared/leading-icon";

// The link-shaped buttons in the Contributing card. A control sits on the
// rounded-md rung of the radius ladder, not the rounded-lg of a card.
const CARD_LINK_CLASS =
  "inline-flex items-center gap-2 px-4 py-2 rounded-md bg-background border border-border text-sm font-medium hover:bg-muted transition-colors";

const tocItems: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "finding-types", label: "Finding Types API" },
  { id: "building-sdks", label: "Building SDKs" },
  { id: "sdk-checklist", label: "SDK Checklist" },
  { id: "development", label: "Development Guide" },
  { id: "prerequisites", label: "Prerequisites" },
  { id: "node-version-policy", label: "Node Version Policy" },
  { id: "quick-start", label: "Quick Start" },
  { id: "scripts", label: "Scripts" },
  { id: "linting", label: "Linting" },
  { id: "typecheck", label: "Type Checking" },
  { id: "commits", label: "Commit Conventions" },
  { id: "pull-requests", label: "Pull Request Process" },
  { id: "structure", label: "Project Structure" },
  { id: "adding-an-api-route", label: "Adding a new API route" },
  { id: "pitfalls", label: "Common Pitfalls" },
  { id: "debugging", label: "Debugging" },
  { id: "contributing", label: "Contributing" },
];

const coreEndpoints = [
  {
    endpoint: "/scan",
    method: "POST",
    description: "Run a security scan on a URL",
  },
  {
    endpoint: "/scan/bulk",
    method: "POST",
    // Same treatment as the crawl row below: the per-plan cap is read from
    // the catalog, not typed out. "up to 100" was the deployment-wide
    // MAX_URLS_BULK ceiling, which is not the limit any free or Core caller
    // actually hits.
    description: `Queue ${PLANS.map((p) => p.limits.bulkScanUrls).join("/")} URLs by plan in one request, then poll each scan id`,
  },
  {
    endpoint: "/scan/crawl",
    method: "POST",
    // Rendered from CRAWL_PAGE_SELECTION_LIMITS rather than typed out: the
    // caps moved from a flat 15 to per-plan values and the hardcoded number
    // was left behind. Reading the table means it cannot drift again.
    description: `Deep-crawl and scan up to ${CRAWL_PAGE_SELECTION_LIMITS.free}/${CRAWL_PAGE_SELECTION_LIMITS.core_supporter}/${CRAWL_PAGE_SELECTION_LIMITS.pro_supporter}/${CRAWL_PAGE_SELECTION_LIMITS.elite_supporter} pages by plan; unlimited when billing is off`,
  },
  {
    endpoint: "/scan/crawl/discover",
    method: "POST",
    description:
      "Discover crawlable URLs, capped by the CRAWL_DISCOVER_MAX_PAGES setting (ships at 500)",
  },
  {
    endpoint: "/scan/discover",
    method: "POST",
    description: "Enumerate subdomains via crt.sh, HackerTarget, etc.",
  },
  {
    endpoint: "/history",
    method: "GET",
    description:
      "List scan history, newest first, paged with ?limit= and ?offset= (read maxLimit and truncated off the response)",
  },
  {
    endpoint: "/history/[id]",
    method: "GET",
    description: "Get full scan details, findings, and response headers",
  },
  {
    endpoint: "/history",
    method: "DELETE",
    description: "Wipe ALL scans for the authenticated user",
  },
  {
    endpoint: "/history/[id]",
    method: "DELETE",
    description: "Delete a single scan (owner only)",
  },
];

const findingTypeFields = [
  {
    field: "id",
    type: "string",
    description: "Unique identifier (e.g., hsts-missing)",
  },
  {
    field: "type",
    type: "string",
    description: "Detection type (e.g., header, content, combined)",
  },
  {
    field: "title",
    type: "string",
    description: "Human-readable title for display",
  },
  {
    field: "category",
    type: "string",
    description: `One of the ${ALL_CATEGORIES.length} categories in lib/scanner/types.ts: ${ALL_CATEGORIES.join(", ")}`,
  },
  {
    field: "severity",
    type: "string",
    description: "critical | high | medium | low | info",
  },
  {
    field: "description",
    type: "string",
    description: "Short human description",
  },
];

/**
 * Counted off SETTINGS_REGISTRY rather than typed out. The prose used to say
 * "239 of the 268 settings"; both halves had drifted, and there is no reason
 * a page that can import the registry should be quoting a snapshot of it.
 */
const SETTINGS_TOTAL = Object.keys(SETTINGS_REGISTRY).length;
const SETTINGS_RUNTIME = Object.values(SETTINGS_REGISTRY).filter(
  (entry) => entry.tier === "runtime",
).length;

const sdkChecklist = [
  "Bearer-token authentication via vr_live_ prefix",
  `Configurable base URL (defaults to APP_URL${apiPath("")})`,
  "Type-safe response models matching the Vulnerability type",
  "Typed exception classes for each HTTP status",
  "Rate-limit handling with exponential backoff",
  "Honors X-RateLimit-Reset, Retry-After, X-RateLimit-Remaining",
  "Configurable timeout per request",
  "Verifies the X-VulnRadar-Signature webhook header (sha256=<hex>, HMAC-SHA256 of the raw body)",
  "Example usage in README",
  "Unit tests with mocked fetch responses",
];

export default function DevelopersPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
      <DocsTocSpy items={tocItems} />
      <DocsHero
        id="top"
        badge="SDK Development"
        title="Developer Documentation"
        description={`Build SDKs, integrations, and tools for ${APP_NAME}: the finding types API, SDK conventions, and the contributor guide for the codebase itself.`}
        stats={[
          { value: TOTAL_CHECKS_LABEL, label: "Detection Checks" },
          { value: "GPL-3.0", label: "License" },
          { value: API_CURRENT_VERSION, label: "API Version" },
        ]}
      />

      <DocsSection id="overview" title="Overview">
        <p className="text-sm text-muted-foreground">
          This page covers two audiences:
        </p>
        <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground mt-3">
          <li>
            <strong className="text-foreground">SDK authors</strong> integrating
            with <InlineCode>{apiPath("/*")}</InlineCode> from another language.
          </li>
          <li>
            <strong className="text-foreground">Contributors</strong> working on
            the {APP_NAME} codebase itself.
          </li>
        </ul>
        <p className="mt-4 text-sm text-muted-foreground">
          Endpoints, request/response shapes, and rate-limit semantics live on
          the{" "}
          <Link
            href="/docs/api"
            className="text-primary underline-offset-2 hover:underline"
          >
            API Reference
          </Link>{" "}
          and{" "}
          <Link
            href="/docs/rate-limits"
            className="text-primary underline-offset-2 hover:underline"
          >
            Rate Limits
          </Link>{" "}
          pages. The rest of this page is the integration manual.
        </p>
        <p className="mt-4 text-sm text-muted-foreground">
          Writing a client library? See{" "}
          <Link
            href="/docs/sdk"
            className="text-primary underline-offset-2 hover:underline"
          >
            Building an SDK
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="finding-types" title="Finding Types API">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The Finding Types endpoint returns the full catalogue of detection
          checks. Use it to display human-readable titles, categorize findings,
          or build SDKs that know every check ID ahead of time.
        </p>

        <Card className="p-6 border-border/40">
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <Badge
              className={cn("border font-mono text-xs", METHOD_COLORS.GET)}
            >
              GET
            </Badge>
            <InlineCode className="text-sm">
              {apiPath("/finding-types")}
            </InlineCode>
            <Badge variant="outline" className="text-xs ml-auto">
              Public
            </Badge>
          </div>

          <div className="space-y-6">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                Request
              </h3>
              <CodeBlock
                code={`curl ${APP_URL}${apiPath("/finding-types")}`}
                language="bash"
              />
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                Response
              </h3>
              {/* count is interpolated from the generated constant. The
                  literal that used to sit here said 695 while the real
                  catalogue had grown past it, and the same page then quoted
                  two more stale numbers in the paragraph below. */}
              <CodeBlock
                code={`{
  "success": true,
  "count": ${EXACT_CHECK_COUNT},
  "data": [
    {
      "id": "hsts-missing",
      "type": "header",
      "title": "HSTS Header Missing",
      "category": "headers",
      "severity": "medium",
      "description": "HTTP Strict Transport Security header is not set."
    },
    {
      "id": "csp-missing",
      "type": "header",
      "title": "Content Security Policy Header Missing",
      "category": "headers",
      "severity": "medium",
      "description": "Content Security Policy header is not set."
    }
  ]
}`}
                language="json"
              />
              <p className="text-xs text-muted-foreground mt-2">
                Backed by{" "}
                <InlineCode>lib/scanner/checks-data/*.json</InlineCode>, one
                file per category, for the {EXACT_LEGACY_CHECK_COUNT} legacy
                checks. Adding one of those means editing the JSON for its
                category and the matching detector in{" "}
                <InlineCode>lib/scanner/checks/</InlineCode>. The other{" "}
                {EXACT_PAGE_CHECK_COUNT} checks live on a newer{" "}
                <InlineCode>PageCheck</InlineCode> architecture under{" "}
                <InlineCode>lib/scanner/checks/page-checks/</InlineCode> with
                metadata declared inline; see{" "}
                <Link
                  href="/docs/architecture#scanner"
                  className="text-primary underline-offset-2 hover:underline"
                >
                  Architecture
                </Link>
                .
              </p>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                Response fields
              </h3>
              <FieldTable fields={findingTypeFields} />
            </div>
          </div>
        </Card>
      </DocsSection>

      <DocsSection id="building-sdks" title="Building SDKs">
        <p className="text-sm text-muted-foreground">
          When building an SDK for {APP_NAME}, follow these guidelines.
        </p>

        <Card className="p-6 border-border/40 space-y-8">
          <div>
            <h4 className="text-sm font-semibold mb-3">1. Authentication</h4>
            <p className="text-sm text-muted-foreground mb-3">
              All authenticated requests require a Bearer token. Keys are
              prefixed <InlineCode>vr_live_</InlineCode>:
            </p>
            <CodeBlock
              code="Authorization: Bearer vr_live_xxxxxxxxxxxxxxxxxxxxxxxx"
              language="http"
            />
          </div>

          <div>
            <h4 className="text-sm font-semibold mb-3">2. Base URL</h4>
            <CodeBlock code={`${APP_URL}${apiPath("")}`} language="text" />
          </div>

          <div>
            <h4 className="text-sm font-semibold mb-3">3. Core endpoints</h4>
            <EndpointTable endpoints={coreEndpoints} />
            <p className="text-xs text-muted-foreground mt-3">
              Full request/response shapes: see{" "}
              <Link
                href="/docs/api"
                className="text-primary underline-offset-2 hover:underline"
              >
                API Reference
              </Link>
              .
            </p>
          </div>

          <div>
            <h4 className="text-sm font-semibold mb-3">4. Error handling</h4>
            <p className="max-w-[68ch] text-sm text-muted-foreground">
              Each non-2xx response includes a JSON body with at minimum an{" "}
              <InlineCode>error</InlineCode> string. Map HTTP status to typed
              exceptions. The API uses 400, 401, 402, 403, 404, 409, 413, 422,
              429, 500, 502 and 503; the{" "}
              <Link
                href="/docs/api#error-handling"
                className="text-primary underline-offset-2 hover:underline"
              >
                API reference
              </Link>{" "}
              says what each one means here. On 429, honour the{" "}
              <InlineCode>Retry-After</InlineCode> header and the{" "}
              <InlineCode>X-RateLimit-Reset</InlineCode> header.
            </p>
          </div>
        </Card>

        <div id="sdk-checklist" className="scroll-mt-24">
          <Card className="p-6 border-border/40 bg-primary/5">
            <h3 className="text-base font-semibold mb-4">SDK Checklist</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-muted-foreground">
              {sdkChecklist.map((item, i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className="w-1.5 h-1.5 rounded-full bg-primary" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <DocsCallout variant="info" title="The Python SDK needs a rebuild">
          <p>
            The <InlineCode>vulnradar</InlineCode> package on PyPI targets the
            retired v2 API and does not work against v3 or v4, so use plain{" "}
            <InlineCode>requests</InlineCode> until it is rebuilt. Source:{" "}
            <a
              href="https://github.com/VulnRadar/Python-SDK"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline-offset-2 hover:underline"
            >
              github.com/VulnRadar/Python-SDK
            </a>
            . Building one in another language? Open an issue on GitHub with a
            link and we will list it here. Requirements: GPL-3.0 compatible
            license, type-safe models, real tests against a live instance.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="development" title="Development Guide">
        <p className="text-sm text-muted-foreground">
          Setup for contributing to {APP_NAME}. Covers local dev, scripts,
          commit conventions, common pitfalls.
        </p>
      </DocsSection>

      <DocsSection id="prerequisites" title="Prerequisites" className="ml-0">
        <DocsCallout
          variant="warning"
          title="Node 22 is required, not just recommended"
        >
          <p>
            The <InlineCode>engines</InlineCode> field in{" "}
            <InlineCode>package.json</InlineCode> is{" "}
            <InlineCode>{`{ "node": ">=22.0.0 <23.0.0" }`}</InlineCode>. There
            is no fallback to Node 20 and no jump to 24 either: the Dockerfile
            builds and runs on <InlineCode>node:22.23.5-alpine</InlineCode>, and
            CI runs the full lint, typecheck, test, and build matrix on Node 22
            only. Match that locally.
          </p>
        </DocsCallout>
        <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground mt-4">
          <li>
            <strong className="text-foreground">Node.js 22 LTS</strong> (the{" "}
            <InlineCode>.nvmrc</InlineCode> at the repo root pins{" "}
            <InlineCode>22.23.5</InlineCode>, the same patch the Dockerfile and
            CI pin)
          </li>
          <li>
            <strong className="text-foreground">npm 10+</strong> (ships with
            Node 22)
          </li>
          <li>
            <strong className="text-foreground">PostgreSQL 14+</strong> (local
            install or via Docker)
          </li>
          <li>
            <strong className="text-foreground">Git</strong>
          </li>
        </ul>
      </DocsSection>

      <DocsSection
        id="node-version-policy"
        title="Node Version Policy"
        className="ml-0"
      >
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          {APP_NAME} targets{" "}
          <strong className="text-foreground">Node.js 22 LTS</strong>{" "}
          exclusively.
          <InlineCode>vitest@5</InlineCode>, the test runner, additionally
          enforces <InlineCode>^22.12.0 || ^24.0.0 || &gt;=26.0.0</InlineCode>{" "}
          in its own <InlineCode>engines</InlineCode> field, which is why an
          odd-numbered release like 21 or 23 fails before a single test runs
          rather than failing with a confusing error partway through. Note that
          its floor is higher than this repo&apos;s own: a Node 22 older than{" "}
          <InlineCode>22.12.0</InlineCode> satisfies{" "}
          <InlineCode>package.json</InlineCode> and still fails vitest, which is
          the one gap worth knowing about before you spend time on it.
        </p>
        <p className="text-sm text-muted-foreground mt-3">
          Confirm your version and switch if needed:
        </p>
        <CodeBlock
          language="bash"
          code={`# nvm / fnm / volta / asdf will all auto-pick this from the repo root
nvm use          # reads .nvmrc (which pins 22.23.5)

# or install + use explicitly
nvm install 22
nvm use 22
node --version  # should print v22.x.x`}
        />
        <DocsCallout variant="warning" title="We will ask you to switch first">
          <p>
            Bug reports filed against Node 20 or earlier get closed with a
            request to reproduce on 22 before we look further. If a real bug
            exists, it reproduces on 22 too, so open it there directly and save
            a round trip.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="quick-start" title="Quick Start" className="ml-0">
        <CodeBlock
          language="bash"
          code={`# 1. Clone
git clone https://github.com/${APP_REPO}.git
cd vulnradar.dev

# 2. Install dependencies
npm ci

# 3. Start a throwaway Postgres (stopping it deletes its data)
docker run --rm -d --name vulnradar-dev-db -p 127.0.0.1:5432:5432 -e POSTGRES_USER=vulnradar -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=vulnradar postgres:16-alpine

# 4. Set up environment, generating the key once
cp .env.example .env
cat >> .env <<EOF
DATABASE_URL=postgresql://vulnradar:dev@localhost:5432/vulnradar
DATABASE_SSL=false
NEXT_PUBLIC_APP_URL=http://localhost:3000
API_KEY_ENCRYPTION_KEY=$(openssl rand -hex 32)
EOF

# 5. Start the dev server (schema auto-creates on first boot)
npm run dev
# → http://localhost:3000`}
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The appended lines override the placeholders from{" "}
          <InlineCode>.env.example</InlineCode>, since the last value of a key
          is the one that counts. If you already run PostgreSQL 14 or newer,
          skip step 3 and point <InlineCode>DATABASE_URL</InlineCode> at it. To
          run the whole stack in containers instead,{" "}
          <InlineCode>
            docker compose -f docker-compose.dev.yml up -d --build
          </InlineCode>{" "}
          builds the image from your checkout. That is a production build with
          no hot reload, and it needs <InlineCode>POSTGRES_PASSWORD</InlineCode>{" "}
          in <InlineCode>.env</InlineCode> as well.
        </p>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The first run auto-initializes the schema via{" "}
          <InlineCode>instrumentation.ts</InlineCode>. Watch for{" "}
          <InlineCode>Database schema verified successfully</InlineCode> in the
          logs. The very first account created on a fresh install is made{" "}
          <InlineCode>super_admin</InlineCode> automatically, so on a new
          instance you just sign up and you already have full access. Only run
          the SQL below to promote a <em>later</em> account, and note it grants{" "}
          <InlineCode>admin</InlineCode>, which is one level below the first
          account. Running it against the first account would demote it, and no
          screen in the product can grant <InlineCode>super_admin</InlineCode>{" "}
          back. Put that later account&apos;s address in place of the
          placeholder.
        </p>
        <CodeBlock
          language="sql"
          code={`UPDATE users SET role = 'admin' WHERE email = '<your-email>';`}
        />
      </DocsSection>

      <DocsSection id="scripts" title="Scripts" className="ml-0">
        <p className="max-w-[68ch] text-muted-foreground mb-3">
          Every npm script and what it does. Defined in{" "}
          <InlineCode>package.json</InlineCode>. Not listed:{" "}
          <InlineCode>predev</InlineCode> and <InlineCode>prebuild</InlineCode>,
          which npm runs for you and which both do the same work as{" "}
          <InlineCode>npm run build:knowledge</InlineCode>.
        </p>
        <DocsTable
          caption="Every npm script and what it does"
          columns={[
            {
              key: "cmd",
              header: "Script",
              className: "font-mono whitespace-nowrap",
            },
            { key: "what", header: "What it does", className: "w-full" },
          ]}
          data={[
            {
              cmd: "npm run dev",
              what: "Start Next.js dev server (HMR) on port 3000",
            },
            {
              cmd: "npm run build",
              what: "Production build (next build)",
            },
            {
              cmd: "npm start",
              what: "Run the production build",
            },
            {
              cmd: "npm run lint",
              what: "Oxlint, then ESLint over the repo (no --fix)",
            },
            {
              cmd: "npm run lint:fix",
              what: "The same two with --fix (auto-fixes where safe)",
            },
            {
              cmd: "npm run typecheck",
              what: "tsc --noEmit, the hard CI gate",
            },
            {
              cmd: "npm run format",
              what: "Prettier --write on every supported file type",
            },
            {
              cmd: "npm run format:check",
              what: "Prettier --check (no writes)",
            },
            {
              cmd: "npm test",
              what: "Vitest single run over tests/, mirrors the source tree",
            },
            {
              cmd: "npm run test:watch",
              what: "Vitest in watch mode",
            },
            {
              cmd: "npm run test:coverage",
              what: "Vitest with v8 coverage (per-file thresholds)",
            },
            {
              cmd: "npm run db:migrate",
              what: "Run scripts/migrate/migrate.mjs (interactive)",
            },
            {
              cmd: "npm run db:migrate:dry-run",
              what: "Same, but only prints the plan",
            },
            {
              cmd: "npm run db:create",
              what: "Run scripts/create-fresh-db/create-fresh-db.mjs (side-by-side DB clone)",
            },
            {
              cmd: "npm run db:create:dry-run",
              what: "Same, but only prints the plan",
            },
            {
              cmd: "npm run db:diagnose",
              what: "Introspect the live schema and report data corruption: FK orphans, columns that will not decrypt, bad enum values, impossible timestamps. Read-only",
            },
            {
              cmd: "npm run db:repair",
              what: "Apply the fixes db:diagnose found. Dry run by default; real writes need --apply --admin-id=<id> and are logged to admin_audit_log",
            },
            {
              cmd: "npm run db:diagnose-2fa",
              what: "Report accounts whose 2FA columns are internally inconsistent. Read-only",
            },
            {
              cmd: "npm run db:repair-2fa",
              what: "Fix only the rows db:diagnose-2fa proved corrupt. It cannot unlock a healthy account",
            },
            {
              cmd: "npm run db:repair-sequences",
              what: "Reset the Postgres identity sequences, which is what causes duplicate-key errors on insert after a restore",
            },
            {
              cmd: "npm run db:privatize-extension-scans",
              what: "Optional one-off: make public scans started with an API key before a cutoff private. A dry run unless you pass --apply",
            },
            {
              cmd: "npm run db:backup",
              what: "Write a full dump. Run this before any upgrade or repair",
            },
            {
              cmd: "npm run db:restore",
              what: "Restore a dump written by db:backup",
            },
            {
              cmd: "npm run build:knowledge",
              what: "Regenerate every AI knowledge file. CI fails the PR if the committed output does not match, so run this after editing docs, changelog, checks, or legal pages",
            },
            {
              cmd: "npm run docs:compile",
              what: "Regenerate lib/ai/docs-knowledge.md only",
            },
            {
              cmd: "npm run changelog:compile",
              what: "Regenerate the changelog knowledge file only",
            },
            {
              cmd: "npm run checks:compile",
              what: "Regenerate the checks knowledge file and lib/config/check-stats.generated.ts",
            },
            {
              cmd: "npm run legal:compile",
              what: "Regenerate the legal knowledge file only",
            },
            {
              cmd: "npm run audit:new",
              what: "Start a new entry in audits/. The other audit:* scripts (add-finding, list, show, close) work the same record",
            },
          ]}
        />
        <DocsSubSection id="tests" title="Tests">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            There are two tiers. The unit tier is{" "}
            <InlineCode>npm test</InlineCode>: it fakes{" "}
            <InlineCode>pg</InlineCode>, needs no database, and is where almost
            everything you write goes. Anything that depends on what Postgres
            actually does goes in the integration tier,{" "}
            <InlineCode>tests/integration</InlineCode>, which{" "}
            <InlineCode>npm test</InlineCode> never touches and which needs a
            real database of its own:
          </p>
          <CodeBlock
            language="bash"
            code={`docker run --rm -d -p 5433:5432 -e POSTGRES_PASSWORD=pw -e POSTGRES_DB=vulnradar_test --name vr-test-db postgres:16.4-alpine

INTEGRATION_DATABASE_URL=postgresql://postgres:pw@127.0.0.1:5433/vulnradar_test npx vitest run --config tests/integration/vitest.config.ts`}
          />
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Point it at a throwaway database: the bootstrap drops and rebuilds
            the public schema. The rest of the rules are in{" "}
            <a
              href={`https://github.com/${APP_REPO}/blob/main/tests/README.md`}
              className="text-primary underline-offset-2 hover:underline"
              target="_blank"
              rel="noopener noreferrer"
            >
              tests/README.md
            </a>
            .
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="linting" title="Linting" className="ml-0">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          <InlineCode>npm run lint</InlineCode> runs Oxlint (
          <InlineCode>.oxlintrc.json</InlineCode>) and then ESLint 10 with flat
          config (<InlineCode>eslint.config.mjs</InlineCode>). Oxlint runs the
          rules its config turns on, and the last block of the ESLint config
          switches those same rules off again, so a rule runs in exactly one of
          them. ESLint runs the rest, including what Oxlint cannot do yet: the
          type-aware promise rules on the auth and billing code, the React
          Compiler readiness rules, and the selector that flags a hardcoded{" "}
          <InlineCode>/api/v&lt;n&gt;</InlineCode> path passed to{" "}
          <InlineCode>fetch</InlineCode>. The config wraps{" "}
          <InlineCode>next/core-web-vitals</InlineCode> for React / Next / TS
          rules. CI runs <InlineCode>npm run lint</InlineCode> and fails on
          errors. Warnings don&apos;t block the build.
        </p>
        <CodeBlock
          language="bash"
          code={`npm run lint        # oxlint, then eslint
npm run lint:fix    # oxlint --fix, then eslint --fix`}
        />
        <p className="text-sm text-muted-foreground mt-3">
          Notable rule settings:
        </p>
        <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
          <li>
            <InlineCode>no-unused-vars</InlineCode> →{" "}
            <InlineCode>warn</InlineCode> in Oxlint (with{" "}
            <InlineCode>^_</InlineCode> underscore convention)
          </li>
          <li>
            <InlineCode>@typescript-eslint/no-explicit-any</InlineCode> →{" "}
            <InlineCode>warn</InlineCode> in ESLint
          </li>
          <li>
            <InlineCode>no-empty</InlineCode> → <InlineCode>error</InlineCode>,
            even for a bare <InlineCode>catch</InlineCode>: a deliberate no-op
            carries a comment saying why
          </li>
          <li>
            <InlineCode>@next/next/no-html-link-for-pages</InlineCode> → off
            (prefer <InlineCode>&lt;Link&gt;</InlineCode>; a plain anchor
            reloads the page rather than navigating in place)
          </li>
          <li>
            <InlineCode>react/no-unescaped-entities</InlineCode> → off (too
            noisy for our content)
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="typecheck" title="Type Checking" className="ml-0">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          <InlineCode>tsc --noEmit</InlineCode> is a hard gate in CI. The build
          also fails on TypeScript errors via Next.js (
          <InlineCode>next.config.mjs</InlineCode> has{" "}
          <InlineCode>typescript.ignoreBuildErrors</InlineCode> unset). All
          merged code must type-check cleanly.
        </p>
      </DocsSection>

      <DocsSection id="commits" title="Commit Conventions" className="ml-0">
        <p className="text-sm text-muted-foreground">
          Conventional Commits format:
        </p>
        <CodeBlock
          language="text"
          code={`<type>(<scope>): <subject>

<body>

<footer>`}
        />
        <DocsTable
          className="mt-4"
          caption="Conventional Commits type prefixes and what each is used for"
          columns={[
            {
              key: "type",
              header: "Type",
              className: "font-mono whitespace-nowrap",
            },
            { key: "what", header: "Used for", className: "w-full" },
          ]}
          data={[
            { type: "feat", what: "New user-facing feature" },
            { type: "fix", what: "Bug fix" },
            {
              type: "chore",
              what: "Maintenance, deps, tooling, no production change",
            },
            { type: "refactor", what: "Code change with no behavior change" },
            { type: "docs", what: "Documentation only" },
            { type: "style", what: "Formatting only (no logic change)" },
            { type: "test", what: "Adding or updating tests" },
            { type: "perf", what: "Performance improvement" },
            { type: "ci", what: "CI/CD changes" },
          ]}
        />
        <p className="text-sm text-muted-foreground mt-4">Examples:</p>
        <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
          <li>
            <InlineCode>feat(scan): add WebSocket CSWSH check</InlineCode>
          </li>
          <li>
            <InlineCode>fix(auth): correct TOTP clock skew handling</InlineCode>
          </li>
          <li>
            <InlineCode>chore(deps): bump next to 15.5.19</InlineCode>
          </li>
          <li>
            <InlineCode>docs: add /docs/architecture page</InlineCode>
          </li>
        </ul>
      </DocsSection>

      <DocsSection
        id="pull-requests"
        title="Pull Request Process"
        className="ml-0"
      >
        <ol className="list-decimal pl-6 space-y-2 text-sm text-muted-foreground">
          <li>
            Branch off <InlineCode>main</InlineCode> (
            <InlineCode>git switch -c fix/short-name</InlineCode>)
          </li>
          <li>Make focused commits (one logical change per commit)</li>
          <li>
            Run what CI runs on every push, in this order, before you push:
            <CodeBlock
              language="bash"
              code={`npm run format:check &&
  npm run lint &&
  npm run typecheck &&
  npm run test:coverage &&
  npm run build:knowledge &&
  git diff --exit-code --ignore-matching-lines='compiled from' -- lib/ai lib/config/check-stats.generated.ts lib/seo/check-page-ids.generated.ts public/docs-search-index.json`}
            />
            CI additionally runs: Integration (needs Postgres), Build, Self-host
            smoke test.
          </li>
          <li>
            Use the PR template (
            <InlineCode>.github/pull_request_template.md</InlineCode>)
          </li>
          <li>Wait for every CI job and the auto-applied labels</li>
          <li>Request review from CODEOWNERS on security-critical paths</li>
          <li>After 1+ approval, squash-merge</li>
        </ol>
      </DocsSection>

      <DocsSection id="structure" title="Project Structure" className="ml-0">
        <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
          <li>
            <InlineCode>app/</InlineCode>: Next.js App Router (file-system
            routing)
          </li>
          <li>
            <InlineCode>components/</InlineCode>: React components
          </li>
          <li>
            <InlineCode>lib/</InlineCode>: Server-side libraries
          </li>
          <li>
            <InlineCode>hooks/</InlineCode>: Custom React hooks
          </li>
          <li>
            <InlineCode>public/</InlineCode>: Static assets
          </li>
          <li>
            <InlineCode>scripts/</InlineCode>: admin and DB scripts (
            <InlineCode>migrate/</InlineCode>,{" "}
            <InlineCode>create-fresh-db/</InlineCode>,{" "}
            <InlineCode>_lib/</InlineCode>)
          </li>
          <li>
            <InlineCode>instrumentation.ts</InlineCode>: Next.js startup hooks
            (schema init + version check)
          </li>
          <li>
            <InlineCode>middleware.ts</InlineCode>: auth middleware
          </li>
          <li>
            <InlineCode>next.config.mjs</InlineCode>,{" "}
            <InlineCode>tailwind.config.mjs</InlineCode>,{" "}
            <InlineCode>eslint.config.mjs</InlineCode>,{" "}
            <InlineCode>vitest.config.ts</InlineCode>,{" "}
            <InlineCode>tsconfig.json</InlineCode>
          </li>
        </ul>
        <p className="text-sm text-muted-foreground mt-4">
          Deeper tour: see the{" "}
          <Link
            href="/docs/architecture"
            className="text-primary underline-offset-2 hover:underline"
          >
            Architecture
          </Link>{" "}
          page.
        </p>
      </DocsSection>

      <DocsSection
        id="adding-an-api-route"
        title="Adding a new API route"
        className="ml-0"
      >
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Every route lives in one of three places, and the first question is
          who will call it. The{" "}
          <Link
            href="/docs/architecture#api"
            className="text-primary underline-offset-2 hover:underline"
          >
            Architecture page
          </Link>{" "}
          explains the spaces; this is the part you do.
        </p>
        <DocsTable
          caption="Where a new route goes"
          columns={[
            { key: "who", header: "Who calls it", className: "w-1/4" },
            { key: "folder", header: "Folder", className: "font-mono" },
            { key: "registry", header: "Registry", className: "w-1/3" },
          ]}
          data={[
            {
              who: "An integrator, the CLI, the extension or a CI job",
              folder: `app${PREFIX.V4}/<resource>/route.ts`,
              registry:
                "A V4_ROUTES row, and each method's name in OP_NAMES. A promise: it is documented, versioned and kept.",
            },
            {
              who: "Only our own pages",
              folder: `app${PREFIX.INTERNAL}/<resource>/route.ts`,
              registry:
                "Nothing, unless it must work without a session (INTERNAL_ANONYMOUS) or during maintenance (INTERNAL_MAINTENANCE). Not documented as an API, and free to change.",
            },
            {
              who: "Somebody else's configuration holds the URL",
              folder: `app${PREFIX.V3}/<path>/route.ts, or app/api/<path>/route.ts for an unversioned one`,
              registry:
                "A PERMALINKS row and a FROZEN entry. It never moves, so this needs the owner's say before it is written.",
            },
          ]}
        />
        <ol className="list-decimal pl-6 space-y-3 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">Copy a neighbour.</strong> Wrap
            the handler with <InlineCode>withErrorHandling</InlineCode>, read
            input with <InlineCode>parseBody</InlineCode> and{" "}
            <InlineCode>Validate</InlineCode>, and pick the rate-limit helper
            from <InlineCode>lib/rate-limiting/</InlineCode>. A v4 handler is
            also wrapped in <InlineCode>versioned(op, handler)</InlineCode> from{" "}
            <InlineCode>lib/api/v4/wrap.ts</InlineCode>.
          </li>
          <li>
            <strong className="text-foreground">
              Add the registry rows from the table.
            </strong>{" "}
            They live in <InlineCode>lib/api/route-registry.ts</InlineCode>, the
            one file the middleware reads. Nothing else keeps a list of paths.
          </li>
          <li>
            <strong className="text-foreground">Never write the path.</strong>{" "}
            Call it from the app through the API map in{" "}
            <InlineCode>lib/config/client-constants.ts</InlineCode>, and from a
            sample or a doc page through <InlineCode>apiPath()</InlineCode>,{" "}
            <InlineCode>internalPath()</InlineCode> or{" "}
            <InlineCode>FROZEN</InlineCode>. A test fails on a path spelled out
            in a source file.
          </li>
          <li>
            <strong className="text-foreground">
              Update the counts the tests pin.
            </strong>{" "}
            <InlineCode>tests/repo/api-tree.test.ts</InlineCode> counts the
            files in each space, and a new file with no registry row it expects
            fails there on purpose.
          </li>
          <li>
            <strong className="text-foreground">
              Say it in the docs, if it is public.
            </strong>{" "}
            A v4 operation gets a card in the API reference and a line in the
            OpenAPI document. An internal route gets none: it is listed as
            internal and unsupported, and that is the point.
          </li>
          <li>
            <strong className="text-foreground">Expect two reviewers.</strong>{" "}
            <InlineCode>.github/CODEOWNERS</InlineCode> asks both owners for any
            change to the registry, the middleware, or the auth, billing and
            webhooks route folders.
          </li>
        </ol>
      </DocsSection>

      <DocsSection id="pitfalls" title="Common Pitfalls" className="ml-0">
        <ol className="list-decimal pl-6 space-y-3 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">
              Editing a value in{" "}
              <InlineCode>lib/config/constants.ts</InlineCode> or{" "}
              <InlineCode>registry.ts</InlineCode>:
            </strong>{" "}
            both derive from <InlineCode>config-values.ts</InlineCode>. Edit{" "}
            <InlineCode>config-values.ts</InlineCode> to move the shipped
            default, or change the value in Admin &rarr; Settings if it is
            runtime tier, which {SETTINGS_RUNTIME} of the {SETTINGS_TOTAL}{" "}
            settings are.
          </li>
          <li>
            <strong className="text-foreground">
              Adding a database table:
            </strong>{" "}
            add the <InlineCode>CREATE TABLE IF NOT EXISTS</InlineCode> to the
            right file under <InlineCode>lib/database/schema/</InlineCode> (the
            canonical source, and the same ordered list{" "}
            <InlineCode>npm run db:create</InlineCode> runs) AND mirror it to{" "}
            <InlineCode>scripts/migrate/versions/_snippets.mjs</InlineCode>. It
            is no longer in <InlineCode>instrumentation.ts</InlineCode>, which
            now only orders the boot phases.
          </li>
          <li>
            <strong className="text-foreground">Adding a new API route:</strong>{" "}
            decide first which URL space it belongs in, because that decides the
            folder and the registry rows. The{" "}
            <a
              href="#adding-an-api-route"
              className="text-primary underline-offset-2 hover:underline"
            >
              checklist above
            </a>{" "}
            has it.
          </li>
          <li>
            <strong className="text-foreground">Adding a docs page:</strong>{" "}
            create <InlineCode>app/docs/&lt;slug&gt;/page.tsx</InlineCode> with
            a <InlineCode>layout.tsx</InlineCode> beside it that sets the
            metadata (copy another docs page&apos;s), then add the page to{" "}
            <InlineCode>DOCS_NAV</InlineCode> in{" "}
            <InlineCode>components/docs/docs-nav.ts</InlineCode>. That one table
            drives the sidebar, the mobile drawer, the previous and next links
            and the sitemap, so a page missing from it has no link from the docs
            and is not in the sitemap. Then run{" "}
            <InlineCode>npm run build:knowledge</InlineCode> and commit the
            regenerated <InlineCode>lib/ai/</InlineCode> files: the assistant
            answers from the docs, and CI fails on a stale diff.
          </li>
          <li>
            <strong className="text-foreground">Adding a new icon:</strong> use{" "}
            <InlineCode>lucide-react</InlineCode> (default) or{" "}
            <InlineCode>react-icons</InlineCode>
            (already installed). Don&apos;t bundle a new icon set.
          </li>
          <li>
            <strong className="text-foreground">Adding a constant:</strong> if
            it&apos;s a deployment tunable, add it to{" "}
            <InlineCode>lib/config/config-values.ts</InlineCode> as a{" "}
            <InlineCode>CONFIG_*</InlineCode>. Avoid magic numbers in route
            handlers. If an admin should be able to change it without a
            redeploy, also add an entry to{" "}
            <InlineCode>lib/config/registry.ts</InlineCode>: a bare constant
            with no registry entry never appears in the admin settings UI.
          </li>
        </ol>
      </DocsSection>

      <DocsSection id="debugging" title="Debugging" className="ml-0">
        <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">Server logs:</strong> stdout
            from <InlineCode>npm run dev</InlineCode> or{" "}
            <InlineCode>docker compose logs -f app</InlineCode>
          </li>
          <li>
            <strong className="text-foreground">Database queries:</strong>{" "}
            temporarily add <InlineCode>console.log</InlineCode> in{" "}
            <InlineCode>lib/database/db-utils.ts</InlineCode> (or any{" "}
            <InlineCode>pool.query</InlineCode> caller)
          </li>
          <li>
            <strong className="text-foreground">Auth issues:</strong> inspect
            the session cookie in browser devtools (name:{" "}
            <InlineCode>__Host-vulnradar_session</InlineCode> over HTTPS,{" "}
            <InlineCode>vulnradar_session</InlineCode> on an install running
            without HTTPS)
          </li>
          <li>
            <strong className="text-foreground">Build issues:</strong> the
            Dockerfile does <strong className="text-foreground">not</strong> use
            Next.js <InlineCode>output: standalone</InlineCode>; it copies{" "}
            <InlineCode>.next</InlineCode> +{" "}
            <InlineCode>node_modules</InlineCode> from the build stage. Comments
            in <InlineCode>next.config.mjs</InlineCode> explain why.
          </li>
          <li>
            <strong className="text-foreground">
              Calling the API from curl or Postman:
            </strong>{" "}
            a mutating request that authenticates with the session cookie has no{" "}
            <InlineCode>Origin</InlineCode> header, so the CSRF check answers
            403. For local work only, set{" "}
            <InlineCode>SECURITY_ALLOW_NON_BROWSER_API=1</InlineCode> in{" "}
            <InlineCode>.env</InlineCode> to skip that check. It does nothing
            when <InlineCode>NODE_ENV</InlineCode> is{" "}
            <InlineCode>production</InlineCode>, and a request that carries a
            Bearer API key does not need it.
          </li>
          <li>
            <strong className="text-foreground">The in-app updater:</strong>{" "}
            Admin &rarr; Operations &rarr; Updater refuses to run when{" "}
            <InlineCode>VULNRADAR_UPDATER_DISABLED=true</InlineCode>, which the
            official Dockerfile sets because an image updates by pulling a new
            tag. A source checkout leaves it unset. The updater also refuses on
            Vercel and when the app directory is not writable by the user the
            process runs as.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="contributing" title="Contributing">
        <Card className="p-6 border-primary/50 bg-primary/5">
          <div className="flex items-start gap-3">
            <LeadingIcon
              icon={Zap}
              size="lg"
              line="base"
              className="text-primary"
            />
            <div>
              <h3 className="text-base font-semibold mb-2">Open source</h3>
              <p className="text-sm text-muted-foreground mb-4">
                {APP_NAME} is GPL-3.0 open source and welcomes contributions:
                bug fixes, new checks, documentation, SDKs, and{" "}
                <a
                  href={`https://github.com/${APP_REPO}/blob/main/lib/i18n/README.md`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline-offset-2 hover:underline"
                >
                  translations
                </a>
                .
              </p>
              <div className="flex flex-wrap gap-3">
                <a
                  href={`https://github.com/${APP_REPO}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={CARD_LINK_CLASS}
                >
                  <FaGithub className="h-4 w-4" />
                  View on GitHub
                  <ExternalLink className="h-3 w-3 opacity-50" />
                </a>
                <a
                  href={`https://github.com/${APP_REPO}/blob/main/CONTRIBUTING.md`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={CARD_LINK_CLASS}
                >
                  Contributing guide
                  <ExternalLink className="h-3 w-3 opacity-50" />
                </a>
              </div>
            </div>
          </div>
        </Card>
      </DocsSection>
    </div>
  );
}
