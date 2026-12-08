import Link from "next/link";
import { APP_NAME, TOTAL_CHECKS_LABEL } from "@/lib/config/constants";
import { STAFF_ROLE_HIERARCHY } from "@/lib/config/client-constants";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import { WEBSOCKET_CHECK_IDS } from "@/lib/scanner/protocols/websocket";
import { FTP_CHECK_IDS } from "@/lib/scanner/protocols/ftp";
import { REQUIRED_EVENTS } from "@/lib/billing/stripe-webhook-events";
// EXACT_CHECK_COUNT is deliberately not imported here. Prose uses
// TOTAL_CHECKS_LABEL; the exact figure belongs only where a number is the
// only valid shape, which on the docs site is the API reference's JSON
// response sample.
import {
  EXACT_LEGACY_CHECK_COUNT,
  EXACT_PAGE_CHECK_COUNT,
  EXACT_CHECK_CATEGORY_COUNT,
} from "@/lib/config/check-stats.generated";
import type { TocItem } from "@/components/docs/docs-types";
import { DocsTocSpy } from "../docs-toc-spy";
import {
  DocsHero,
  DocsSection,
  DocsSubSection,
  DocsCallout,
  CodeBlock,
  DocsTable,
  InlineCode,
} from "@/components/docs";
import { WHERE_THINGS_LIVE } from "./where-things-live";
import { PERMANENT_URL_COLUMNS, PERMANENT_URL_ROWS } from "./permanent-urls";
import { apiPath, internalPath } from "@/lib/api/api-path";
import { FROZEN } from "@/lib/api/frozen-paths";
import { PREFIX } from "@/lib/api/route-registry";
import { API_VERSION_HEADER } from "@/lib/api/versions";

const WHERE_COLUMNS = [
  { key: "dir", header: "Directory", className: "font-mono whitespace-nowrap" },
  // The other two columns never wrap, so on a phone this one would otherwise
  // shrink to its longest word instead of letting the table scroll.
  { key: "what", header: "What is in it", className: "w-full min-w-56" },
  { key: "doc", header: "Written up in", className: "whitespace-nowrap" },
];

const tocItems: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "layout", label: "Where things live" },
  { id: "subsystems", label: "Key Subsystems" },
  { id: "config", label: "Configuration", level: 2 },
  { id: "database", label: "Database", level: 2 },
  { id: "auth", label: "Authentication", level: 2 },
  { id: "scanner", label: "Scanner Engine", level: 2 },
  { id: "api", label: "API Layer", level: 2 },
  { id: "permanent-urls", label: "URLs that never change", level: 2 },
  { id: "billing", label: "Billing", level: 2 },
  { id: "permissions", label: "Permissions", level: 2 },
  { id: "lifecycle", label: "Request Lifecycle" },
  { id: "api-marker", label: "The API marker header", level: 2 },
  { id: "cicd", label: "CI/CD" },
];

export default function ArchitecturePage() {
  return (
    <div className="space-y-12 sm:space-y-16">
      <DocsTocSpy items={tocItems} />
      <DocsHero
        id="top"
        badge="Internals"
        title="Architecture"
        description={`A tour of the ${APP_NAME} codebase: how the pieces fit together, where config lives, and how a request flows from browser to database.`}
      />

      <DocsSection id="overview" title="Overview">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          {APP_NAME} is a{" "}
          <strong className="text-foreground">Next.js 16 App Router</strong>{" "}
          application with a single-process deployment. The runtime stack is
          deliberately small: one Next.js process + one PostgreSQL database. No
          Redis, no message broker, no separate API server. Everything you need
          to understand lives in this repository.
        </p>
        <DocsCallout variant="info" title="Single source of truth">
          Almost every tunable lives in{" "}
          <InlineCode>lib/config/config-values.ts</InlineCode>. The rest of the
          config system is built from those constants. Edit there, not in random
          files.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="layout" title="Where things live">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          The top-level directories, then the folders inside{" "}
          <InlineCode>lib/</InlineCode> and <InlineCode>components/</InlineCode>
          , each with the page or file that covers it. At the root,{" "}
          <InlineCode>instrumentation.ts</InlineCode> is the Next.js startup
          hook that applies the schema, <InlineCode>middleware.ts</InlineCode>{" "}
          runs in front of every request except static files, and{" "}
          <InlineCode>docker-compose.dev.yml</InlineCode> builds the image from
          your checkout where <InlineCode>docker-compose.yml</InlineCode> pulls
          the published one.
        </p>
        <DocsTable
          caption="Top-level directories"
          columns={WHERE_COLUMNS}
          data={WHERE_THINGS_LIVE.top}
        />
        <DocsSubSection id="layout-lib" title="Inside lib/">
          <DocsTable
            caption="Directories under lib"
            columns={WHERE_COLUMNS}
            data={WHERE_THINGS_LIVE.lib}
          />
        </DocsSubSection>
        <DocsSubSection id="layout-components" title="Inside components/">
          <DocsTable
            caption="Directories under components"
            columns={WHERE_COLUMNS}
            data={WHERE_THINGS_LIVE.components}
          />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="subsystems" title="Key Subsystems">
        <DocsSubSection id="config" title="1. Configuration">
          <p className="text-sm text-muted-foreground">
            See the{" "}
            <Link
              href="/docs/config"
              className="text-primary underline-offset-2 hover:underline"
            >
              Configuration
            </Link>{" "}
            page for full details. Flow:
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>lib/config/config-values.ts</InlineCode>: raw{" "}
              <InlineCode>CONFIG_*</InlineCode> constants.{" "}
              <strong className="text-foreground">Edit this file.</strong>
            </li>
            <li>
              <InlineCode>lib/config/registry.ts</InlineCode>:{" "}
              <InlineCode>SETTINGS_REGISTRY</InlineCode> classifies each
              constant (type, bounds, admin tab, runtime or build tier). It
              drives the admin settings UI at <InlineCode>/admin</InlineCode>{" "}
              and the resolver below
            </li>
            <li>
              <InlineCode>lib/config/runtime-config.ts</InlineCode>: the
              resolver. Database value <InlineCode>??</InlineCode> environment
              override <InlineCode>??</InlineCode> shipped default, behind a 30
              second in-process cache that a save invalidates
            </li>
            <li>
              <InlineCode>lib/config/env.ts</InlineCode>: Zod validation of the
              required environment variables at boot
            </li>
            <li>
              <InlineCode>lib/config/constants.ts</InlineCode>: re-exports +
              derived maps (<InlineCode>RATE_LIMITS</InlineCode>,{" "}
              <InlineCode>BILLING_PLAN_LIMITS</InlineCode>,{" "}
              <InlineCode>ROUTES</InlineCode>, <InlineCode>API</InlineCode>)
            </li>
            <li>
              <InlineCode>lib/config/client-constants.ts</InlineCode>:
              client-safe subset (no server-only secrets). A client component
              imports this one, never <InlineCode>constants.ts</InlineCode>:
              that is its server-side superset and reads non-public environment
              variables, which a client import would carry into the browser
              bundle. A test fails on a client file that imports it
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="database" title="2. Database">
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">Driver:</strong>{" "}
              <InlineCode>pg</InlineCode> (the{" "}
              <InlineCode>@neondatabase/serverless</InlineCode> dependency is
              installed but the app uses node-postgres via{" "}
              <InlineCode>lib/database/db.ts</InlineCode>)
            </li>
            <li>
              <strong className="text-foreground">Pool:</strong> single instance
              in <InlineCode>lib/database/db.ts</InlineCode> (max 10, 5s connect
              timeout, <InlineCode>DATABASE_SSL</InlineCode>/
              <InlineCode>DATABASE_SSL_CA</InlineCode> respected)
            </li>
            <li>
              <strong className="text-foreground">Schema:</strong> every{" "}
              <InlineCode>CREATE</InlineCode> / <InlineCode>ALTER</InlineCode> /{" "}
              <InlineCode>DROP</InlineCode> lives in{" "}
              <InlineCode>lib/database/schema/</InlineCode> as one ordered list
              of steps (<InlineCode>01-core</InlineCode>,{" "}
              <InlineCode>02-features</InlineCode>,{" "}
              <InlineCode>03-integrations</InlineCode>,{" "}
              <InlineCode>04-constraints</InlineCode>,{" "}
              <InlineCode>seeds</InlineCode>), applied at boot by{" "}
              <InlineCode>lib/database/boot/apply-boot-schema.ts</InlineCode>{" "}
              and by <InlineCode>npm run db:create</InlineCode>, so a database
              built either way gets the same tables and constraints
            </li>
            <li>
              <strong className="text-foreground">Schema version gate:</strong>{" "}
              <InlineCode>instrumentation.ts</InlineCode> reads the{" "}
              <InlineCode>vulnradar_schema_meta</InlineCode> row and refuses to
              start if <InlineCode>schema_version</InlineCode> &lt;{" "}
              <InlineCode>CONFIG_MIN_SCHEMA_VERSION</InlineCode>
            </li>
            <li>
              <strong className="text-foreground">Migration:</strong>{" "}
              <InlineCode>npm run db:migrate</InlineCode> runs{" "}
              <InlineCode>scripts/migrate/migrate.mjs</InlineCode> (interactive,
              with <InlineCode>--dry-run</InlineCode>)
            </li>
            <li>
              <strong className="text-foreground">Side-by-side clone:</strong>{" "}
              <InlineCode>npm run db:create</InlineCode> runs{" "}
              <InlineCode>
                scripts/create-fresh-db/create-fresh-db.mjs
              </InlineCode>
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="auth" title="3. Authentication">
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">Sessions:</strong> DB-backed
              (table <InlineCode>sessions</InlineCode>
              ), cookie value is a 64-hex random id, httpOnly + sameSite=lax +
              7-day TTL. See <InlineCode>lib/auth/auth.ts</InlineCode>.
            </li>
            <li>
              <strong className="text-foreground">Password hashing:</strong>{" "}
              <InlineCode>node:crypto</InlineCode> scrypt (N=131072, r=8, p=1,
              16-byte salt, 64-byte derived key). Format:{" "}
              <InlineCode>N:r:p:saltHex:hashHex</InlineCode>.
            </li>
            <li>
              <strong className="text-foreground">2FA:</strong> hand-rolled TOTP
              (RFC 6238, SHA-1, 6 digits, 30s step, ±1 window) in{" "}
              <InlineCode>lib/auth/totp.ts</InlineCode>. Backup codes (8 per
              user, hashed via scrypt). Email 2FA alternative in{" "}
              <InlineCode>lib/email/email.ts</InlineCode>.
            </li>
            <li>
              <strong className="text-foreground">
                Password reset / email verify:
              </strong>{" "}
              32-byte hex tokens stored as{" "}
              <InlineCode>sha256(token)</InlineCode> in their respective tables;
              lifetimes are{" "}
              <InlineCode>CONFIG_PASSWORD_RESET_HOURS=1</InlineCode> and{" "}
              <InlineCode>CONFIG_EMAIL_VERIFICATION_HOURS=24</InlineCode>.
            </li>
            <li>
              <strong className="text-foreground">Device trust:</strong>{" "}
              per-device 256-bit random token in{" "}
              <InlineCode>device_trust</InlineCode>; 30-day cookie. See{" "}
              <InlineCode>lib/auth/device-trust.ts</InlineCode>.
            </li>
            <li>
              <strong className="text-foreground">Discord OAuth:</strong>{" "}
              HMAC-signed state with{" "}
              <InlineCode>AUTH_SECRET || API_KEY_ENCRYPTION_KEY</InlineCode>,
              1-minute TTL, tighter than the 5 minutes the general OAuth flow
              allows because it assumes an already-signed-in user re-approving a
              link. Two actions: <InlineCode>?action=connect</InlineCode> (a
              POST with the current password, which links an existing account)
              and <InlineCode>?action=login</InlineCode> (a navigation that
              signs in via Discord).
            </li>
            <li>
              <strong className="text-foreground">API auth:</strong> Bearer API
              keys with prefix <InlineCode>vr_live_</InlineCode>; encrypted at
              rest with AES-256-GCM via{" "}
              <InlineCode>lib/auth/crypto.ts</InlineCode> using{" "}
              <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> (64 hex chars).
            </li>
            <li>
              <strong className="text-foreground">IP binding:</strong> optional,
              off by default, admin-configurable. Sessions can be bound to the
              subnet they started on (default /24 IPv4, /48 IPv6); a mismatch
              deletes the session and asks for login again. API keys can be
              bound the same way with stricter default prefixes (/32 IPv4, /128
              IPv6, i.e. exact match). See{" "}
              <Link
                href="/docs/config"
                className="text-primary underline-offset-2 hover:underline"
              >
                Configuration
              </Link>
              .
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="scanner" title="4. Scanner Engine">
          <p className="text-sm text-muted-foreground">
            The detection engine is split across per-category files:
          </p>
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              <InlineCode>lib/scanner/checks/*.ts</InlineCode>: 13 synchronous
              per-category detector modules (headers, ssl, content, cookies,
              configuration, information-disclosure, code, api,
              secrets-extended, vibe-code, client-side, supply-chain,
              host-validation). Each exports{" "}
              <InlineCode>detectors: Record&lt;id, EvidenceFn&gt;</InlineCode>{" "}
              where <InlineCode>EvidenceFn</InlineCode> returns{" "}
              <InlineCode>string | null</InlineCode>. tls, dns, and email run
              separately as async modules (see below) because they need a live
              socket rather than a fixed response body.
            </li>
            <li>
              <InlineCode>lib/scanner/checks-data/*.json</InlineCode>:
              human-readable metadata (title, description, severity, category,
              fix steps, code examples) for every legacy detector.{" "}
              {EXACT_LEGACY_CHECK_COUNT} entries across the per-category files;
              the live count is always{" "}
              <InlineCode>GET {apiPath("/finding-types")}</InlineCode>.
            </li>
            <li>
              <InlineCode>lib/scanner/checks/page-checks/</InlineCode>:{" "}
              {EXACT_PAGE_CHECK_COUNT} checks on a newer{" "}
              <InlineCode>PageCheck</InlineCode> architecture that run against a
              real parsed page instead of a flat-string regex.{" "}
              <InlineCode>lib/scanner/page-context.ts</InlineCode> builds a{" "}
              <InlineCode>PageContext</InlineCode> once per scan (parsed forms,
              scripts with resolved origins, CSP directives with
              fallback-to-default-src semantics, parsed cookies, deduped
              third-party origins), and{" "}
              <InlineCode>lib/scanner/engine.ts</InlineCode> (
              <InlineCode>runSyncChecks</InlineCode>) runs both the legacy
              detectors and every applicable page check against it in one pass.
              Findings from either source carry a 0-100{" "}
              <InlineCode>confidence</InlineCode> score keyed to the detection
              method and a verbatim <InlineCode>evidence</InlineCode> excerpt,
              and a dedupe pass folds duplicate findings from different checks
              into one survivor. These checks fold into the existing{" "}
              {EXACT_CHECK_CATEGORY_COUNT} categories rather than adding a new
              one; combined with the legacy set, the engine now runs{" "}
              {TOTAL_CHECKS_LABEL} checks.
            </li>
            <li>
              <InlineCode>lib/scanner/auth/</InlineCode>: ephemeral
              authenticated scanning for{" "}
              <InlineCode>POST {apiPath("/scan/authenticated")}</InlineCode>.
              Credentials travel in that one request and are never persisted;
              form-based login opens a real, ephemeral BrowserBase browser
              session over CDP to render and submit the login page, and detects
              Cloudflare/CAPTCHA bot-protection walls instead of treating them
              as a failed login. This endpoint scans a single page synchronously
              (no crawl) using the legacy detector set; it does not yet run the
              page-checks above.
            </li>
            <li>
              <InlineCode>lib/scanner/scan-jobs.ts</InlineCode>: background scan
              jobs. <InlineCode>POST {apiPath("/scan")}</InlineCode> and{" "}
              <InlineCode>POST {apiPath("/scan/crawl")}</InlineCode> insert a{" "}
              <InlineCode>scan_history</InlineCode> row and return{" "}
              <InlineCode>{`{ id, status: "pending", quota }`}</InlineCode>{" "}
              immediately; the scan itself runs detached from that request (safe
              because this is a single persistent Node process, not a serverless
              function), reporting real per-category progress to the row as it
              goes. <InlineCode>GET {apiPath("/scan/status/[id]")}</InlineCode>{" "}
              is polled for status, progress, and the final result; a watchdog
              timer force-fails a job that runs past its time budget.
            </li>
            <li>
              <InlineCode>lib/scanner/async-checks.ts</InlineCode>:
              network-dependent checks run in parallel: DNS (SPF, DMARC, DKIM,
              DNSSEC via Google + Cloudflare DoH), TLS handshake (self-signed /
              expired / weak protocol), live-fetch (robots.txt sensitive paths,
              security.txt presence)
            </li>
            <li>
              <InlineCode>lib/scanner/protocols/</InlineCode>: protocol-specific
              warnings: <InlineCode>https.ts</InlineCode>,{" "}
              <InlineCode>websocket.ts</InlineCode> (
              {WEBSOCKET_CHECK_IDS.length} check IDs),{" "}
              <InlineCode>ftp.ts</InlineCode> ({FTP_CHECK_IDS.length} check
              IDs), <InlineCode>banner.ts</InlineCode> (TCP banner-grab used by
              the port sweep below)
            </li>
            <li>
              <InlineCode>lib/scanner/safe-fetch.ts</InlineCode>: SSRF
              protection: blocks private IP ranges, localhost,
              .local/.internal/.lan hostnames; 15s default fetch timeout
            </li>
            <li>
              <InlineCode>lib/scanner/access-rules.ts</InlineCode>: IP/URL
              blacklist + whitelist from the{" "}
              <InlineCode>access_rules</InlineCode> table
            </li>
            <li>
              <InlineCode>lib/scanner/safety-rating.ts</InlineCode>: maps
              findings to <InlineCode>safe</InlineCode> /{" "}
              <InlineCode>caution</InlineCode> / <InlineCode>unsafe</InlineCode>{" "}
              for badges
            </li>
          </ul>
          {/* Rendered from ALL_CATEGORIES rather than typed out. The hand-
              written copy said "16 total" and listed 16, having missed
              `reputation` and `active-probes` when they were added, while
              EXACT_CHECK_CATEGORY_COUNT two paragraphs above already said 18.
              A page cannot contradict itself about the same list twice if
              only one of the two is written by hand. */}
          <p className="text-sm text-muted-foreground">
            Categories (<InlineCode>lib/scanner/types.ts</InlineCode>): the{" "}
            <InlineCode>Category</InlineCode> union has{" "}
            {ALL_CATEGORIES.length + 1} members. {ALL_CATEGORIES.length} of them
            are in <InlineCode>ALL_CATEGORIES</InlineCode> and run by default:{" "}
            {ALL_CATEGORIES.map((category, i) => (
              <span key={category}>
                {i > 0 && ", "}
                <InlineCode>{category}</InlineCode>
              </span>
            ))}
            . The remaining one, <InlineCode>active-probes</InlineCode>, is
            deliberately left out of that list because it writes to the target,
            so it runs only when a request names it explicitly. Severities:{" "}
            <InlineCode>info</InlineCode>, <InlineCode>low</InlineCode>,{" "}
            <InlineCode>medium</InlineCode>, <InlineCode>high</InlineCode>,{" "}
            <InlineCode>critical</InlineCode>.
          </p>
          <p className="text-sm text-muted-foreground">
            The port and service sweep (
            <InlineCode>lib/scanner/port-scan.ts</InlineCode>) probes a curated
            set of well-known ports on the target host with bounded concurrency,
            a short per-port connect timeout, and an overall deadline, never a
            full 65535 sweep. Each open port is reported with the service
            usually found there and whatever banner it volunteered;{" "}
            <InlineCode>lib/scanner/protocols/banner.ts</InlineCode> holds the
            per-protocol greetings and port allowlists used to read those
            banners and report version disclosure. It is opt-in per scan with{" "}
            <InlineCode>{`"portScan": true`}</InlineCode> and gated on the same
            verified-domain check as active probing. The earlier per-service{" "}
            <InlineCode>{`"probes": ["ssh:2222"]`}</InlineCode> array no longer
            exists: it was collapsed into that single boolean.
          </p>
        </DocsSubSection>

        <DocsSubSection id="api" title="5. API Layer">
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            Everything under <InlineCode>/api</InlineCode> belongs to one of
            four URL spaces, and the space decides who may depend on the route,
            what credential it takes and how long it has to keep its shape. The
            route registry (<InlineCode>lib/api/route-registry.ts</InlineCode>)
            is the one list of which path is in which space; the middleware
            reads it and nothing else keeps a copy.
          </p>
          <DocsTable
            caption="The four URL spaces under /api"
            columns={[
              {
                key: "space",
                header: "Space",
                className: "font-mono whitespace-nowrap",
              },
              { key: "files", header: "Files", className: "font-mono" },
              {
                key: "promise",
                header: "What it promises",
                className: "w-1/3",
              },
              { key: "credential", header: "Credential" },
            ]}
            data={[
              {
                space: PREFIX.V4,
                files: `app${PREFIX.V4}/`,
                promise:
                  "The public contract: the operations an integrator, the CLI, the extension or a CI job may depend on. A change that breaks a caller needs a new version.",
                credential:
                  "An API key as a Bearer token, or the session cookie.",
              },
              {
                space: PREFIX.INTERNAL,
                files: `app${PREFIX.INTERNAL}/`,
                promise:
                  "The web app's own routes. Internal, unsupported: they can change or disappear in any release, and nothing outside this repository should call them.",
                credential:
                  "The session cookie only. The Authorization header is removed before the handler runs.",
              },
              {
                space: "Permanent URLs",
                files: "one file at each URL",
                promise:
                  "Addresses that other people hold. They never move, whatever the API version is.",
                credential: "Whatever the route needs, as before.",
              },
              {
                space: PREFIX.V3,
                files: "no files of its own",
                promise:
                  "The previous public version. Each old URL is an alias that the middleware rewrites to its v4 or internal route and answers in the v3 shape, with Deprecation, Sunset and Link headers once the retirement date is set. An instance that sets API_V3_SUNSET_ENFORCE answers 410 after the Sunset date; without it nothing is ever switched off.",
                credential: "Same as the route it points at.",
              },
            ]}
          />
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            The first two spaces are the ones you write code in. A new route
            that a third party should call goes under{" "}
            <InlineCode>app/api/v4/</InlineCode> and gets a row in{" "}
            <InlineCode>V4_ROUTES</InlineCode>; a route that only our own pages
            call goes under <InlineCode>app/api/internal/</InlineCode> and needs
            no row. The{" "}
            <Link
              href="/docs/developers#adding-an-api-route"
              className="text-primary underline-offset-2 hover:underline"
            >
              developer guide
            </Link>{" "}
            has the full checklist.
          </p>
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            A route handler typically:
          </p>
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              In the public space, is wrapped in{" "}
              <InlineCode>versioned(op, handler)</InlineCode> (
              <InlineCode>lib/api/v4/wrap.ts</InlineCode>), which reads the
              marker header described under Request Lifecycle, so one handler
              answers both its v4 URL and the v3 alias of it
            </li>
            <li>
              Wraps the body in a try/catch via the{" "}
              <InlineCode>withErrorHandling</InlineCode> helper (
              <InlineCode>lib/api/api-utils.ts</InlineCode>)
            </li>
            <li>
              Authenticates via <InlineCode>getSession()</InlineCode> (cookie)
              or <InlineCode>validateApiKey()</InlineCode> (Bearer)
            </li>
            <li>
              Reads the JSON body with <InlineCode>parseBody</InlineCode>, which
              enforces the size cap, then checks the fields with the{" "}
              <InlineCode>Validate</InlineCode> helpers. Zod is the exception
              rather than the rule: it validates the environment (
              <InlineCode>lib/config/env.ts</InlineCode>), the settings
              registry, the AI chat tool arguments, and the request bodies of{" "}
              <InlineCode>scan/authenticated</InlineCode>,{" "}
              <InlineCode>scan/feedback</InlineCode> and{" "}
              <InlineCode>scan/remediation</InlineCode>
            </li>
            <li>
              Applies a rate limit via <InlineCode>checkRateLimit</InlineCode> (
              <InlineCode>lib/rate-limiting/rate-limit.ts</InlineCode>) and/or a
              daily quota via <InlineCode>checkAndRecordRequest</InlineCode> (
              <InlineCode>lib/rate-limiting/daily-limits.ts</InlineCode>)
            </li>
            <li>
              Returns through <InlineCode>ApiResponse.success</InlineCode> or{" "}
              <InlineCode>ApiResponse.error</InlineCode> (or a named helper such
              as <InlineCode>ApiResponse.notFound</InlineCode>), whose error
              body is <InlineCode>{`{ error, status }`}</InlineCode>
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="permanent-urls" title="URLs that never change">
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            {PERMANENT_URL_ROWS.length} URLs are registered, saved or printed
            somewhere this repository cannot reach, so each stays a file at
            exactly its address. The <InlineCode>v3</InlineCode> inside most of
            them is history, not a version: they do not follow{" "}
            <InlineCode>API_VERSION</InlineCode> and they are not retired with
            API v3. Their paths are spelled once in{" "}
            <InlineCode>lib/api/frozen-paths.ts</InlineCode>, and a new one
            needs an owner decision, because it is a promise.
          </p>
          <DocsTable
            caption="URLs that never move, and who holds each"
            columns={PERMANENT_URL_COLUMNS}
            data={PERMANENT_URL_ROWS}
          />
        </DocsSubSection>

        <DocsSubSection id="billing" title="6. Billing">
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              Plans are defined once in{" "}
              <InlineCode>lib/billing/catalog.ts</InlineCode>:{" "}
              <InlineCode>free</InlineCode>,{" "}
              <InlineCode>core_supporter</InlineCode>,{" "}
              <InlineCode>pro_supporter</InlineCode>,{" "}
              <InlineCode>elite_supporter</InlineCode>. Each paid plan
              auto-generates monthly + yearly variants (yearly is 20% off).
            </li>
            <li>
              Stripe products are auto-created on first call to{" "}
              <InlineCode>
                GET {internalPath("/stripe/setup-products")}
              </InlineCode>
              ; webhooks via{" "}
              <InlineCode>
                GET {internalPath("/stripe/setup-webhook")}
              </InlineCode>
            </li>
            <li>
              Subscription state lives on the <InlineCode>users</InlineCode>{" "}
              row: <InlineCode>plan</InlineCode>,{" "}
              <InlineCode>stripe_customer_id</InlineCode>,{" "}
              <InlineCode>stripe_subscription_id</InlineCode>,{" "}
              <InlineCode>subscription_status</InlineCode>,{" "}
              <InlineCode>current_period_end</InlineCode>,{" "}
              <InlineCode>cancel_at_period_end</InlineCode>
            </li>
            <li>
              Webhook handler:{" "}
              <InlineCode>app{FROZEN.STRIPE_WEBHOOK}/route.ts</InlineCode> acts
              on the events in <InlineCode>REQUIRED_EVENTS</InlineCode> (
              <InlineCode>lib/billing/stripe-webhook-events.ts</InlineCode>),
              rendered here from that list:{" "}
              {REQUIRED_EVENTS.map((event, i) => (
                <span key={event}>
                  <InlineCode>{event}</InlineCode>
                  {i < REQUIRED_EVENTS.length - 1 ? ", " : ""}
                </span>
              ))}
            </li>
            <li>
              Plan limits and retention windows are in{" "}
              <InlineCode>lib/config/config-values.ts</InlineCode> under{" "}
              <InlineCode>CONFIG_BILLING_*</InlineCode>. Disable billing
              entirely with{" "}
              <InlineCode>CONFIG_BILLING_ENABLED = false</InlineCode>.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="permissions" title="7. Permissions">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Nine roles, defined as <InlineCode>STAFF_ROLE_HIERARCHY</InlineCode>{" "}
            in <InlineCode>lib/config/client-constants.ts</InlineCode>. The
            numbers below are read from that table, not typed out here:
          </p>
          <CodeBlock
            language="text"
            code={Object.entries(STAFF_ROLE_HIERARCHY)
              .map(([role, level]) => `${role.padEnd(17)} ${level}`)
              .join("\n")}
          />
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            The gaps of 10 leave room to insert a role without renumbering, and
            every comparison goes through a named key rather than a literal. Two
            things the shape does not show on its own:
          </p>
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">
                The four roles at level 20 are lateral specialists, not a rung.
              </strong>{" "}
              <InlineCode>billing</InlineCode>,{" "}
              <InlineCode>security_analyst</InlineCode>,{" "}
              <InlineCode>content_manager</InlineCode> and{" "}
              <InlineCode>ops</InlineCode> sit at the same level and differ by
              which permissions they hold, not by seniority. Level alone never
              decides access: the permission check does.
            </li>
            <li>
              <strong className="text-foreground">
                <InlineCode>super_admin</InlineCode> is bootstrap-only.
              </strong>{" "}
              It is assigned to the first account created on a fresh install (
              <InlineCode>lib/auth/auth.ts</InlineCode>) and by the 5.5.0 to
              5.6.0 migration. No UI or API path can grant it:{" "}
              <InlineCode>app{internalPath("/admin")}/route.ts</InlineCode>{" "}
              filters it out of the assignable roles before validating a{" "}
              <InlineCode>set_role</InlineCode> request.
            </li>
          </ul>
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground mt-3">
            <li>
              <InlineCode>lib/auth/permissions-client.ts</InlineCode>: the
              permission model itself (
              <InlineCode>STAFF_PERMISSIONS</InlineCode>,{" "}
              <InlineCode>hasStaffPermission</InlineCode>,{" "}
              <InlineCode>canManageRole</InlineCode>,{" "}
              <InlineCode>getRoleLevel</InlineCode>,{" "}
              <InlineCode>hasGodMode</InlineCode>). Client-safe, and the server
              imports the same module, so there is no second copy to drift.
            </li>
            <li>
              <InlineCode>lib/auth/authorization.ts</InlineCode>: route-handler
              helpers: <InlineCode>requireStaff()</InlineCode>,{" "}
              <InlineCode>requireAdmin()</InlineCode>,{" "}
              <InlineCode>requirePermission()</InlineCode>,{" "}
              <InlineCode>verifyOwnership(resource, id)</InlineCode>,{" "}
              <InlineCode>verifyTeamMembership()</InlineCode>,{" "}
              <InlineCode>logAuditAction()</InlineCode>
            </li>
          </ul>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="lifecycle" title="Request Lifecycle">
        <CodeBlock
          language="text"
          code={`Browser / client
  │
  ▼
middleware.ts (the order matters: each step can answer and stop)
  1. Mint a request id, expire a stale unprefixed session cookie
  2. Classify the path with lib/api/route-registry.ts:
     page, ${PREFIX.V4}, ${PREFIX.INTERNAL}, permalink, v3 alias,
     unsupported version. An alias is judged as the route it points at
  3. Refuse an API path hidden behind escaped slashes (404)
  4. Plain HTTP behind a proxy: redirect a page, answer 403 to an API write
  5. Set the trusted request headers (nonce, request id, pathname, and the
     API marker below); drop Authorization outside the public space
  6. Maintenance mode, then the request-body size cap (413)
  7. Redirects for retired URLs
  8. v3 retirement: 410 only where API_V3_SUNSET_ENFORCE is "true"
  9. CSRF: Origin and Sec-Fetch-Site check on every API write
  10. Pages: public path passes, otherwise a session cookie or /login.
      API: an anonymous route passes, so does a Bearer key in the public
      space or a session cookie; anything else is 401
  11. Pass through (a v3 alias is rewritten to its target, and gets its
      Deprecation, Sunset and Link headers), plus the security headers
  │
  ▼
Route handler (app/api/<space>/<resource>/route.ts)
  1. withErrorHandling wrapper
  2. Auth check (getSession OR validateApiKey)
  3. Rate limit check (lib/rate-limiting/rate-limit.ts)
  4. Daily quota check (lib/rate-limiting/daily-limits.ts, API-key + session)
  5. Input parsing and validation (parseBody + Validate)
  6. Authorization (requireStaff / requireAdmin / verifyOwnership)
  7. Business logic
  8. Database query (lib/database/db.ts)
  9. ApiResponse.success(...) / ApiResponse.error(...)
  │
  ▼
instrumentation.ts (server startup only)
  - Validate env, install error-log capture
  - Read vulnradar_schema_meta; refuse to start if version < required
  - Take a boot advisory lock, then, inside it:
      apply-boot-schema applies lib/database/schema/ -> backfills
      -> cleanup + workers -> safety nets. A failure in any of them
      exits rather than serving traffic against a half-built database.`}
        />
        <DocsSubSection id="api-marker" title="The API marker header">
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            Step 5 sets <InlineCode>{API_VERSION_HEADER}</InlineCode> on every
            API request, overwriting whatever the client sent, and deletes it on
            every page request. Its value is <InlineCode>v4</InlineCode> for a
            direct public call, <InlineCode>v3</InlineCode> for a v3 alias of a
            public operation, <InlineCode>internal</InlineCode> for the app's
            own routes and <InlineCode>permalink</InlineCode> for the URLs that
            never move. A handler reads it through{" "}
            <InlineCode>apiVersionOf()</InlineCode> to choose the <em>shape</em>{" "}
            of its answer, which is how one handler serves both the v4 URL and
            the v3 alias of it. With no marker it falls back to the URL and
            fails closed: anything under <InlineCode>{PREFIX.V4}</InlineCode>{" "}
            projects as v4.
          </p>
          <DocsCallout variant="warning" title="Shape only">
            The marker never decides who may do something. No authorisation,
            scope, quota, terms or rate-limit check may read it, because a gate
            that depends on the version is a gate one version does not have.{" "}
            <InlineCode>tests/repo/api-registry-invariants.test.ts</InlineCode>{" "}
            enforces that by file.
          </DocsCallout>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="cicd" title="CI/CD Pipeline">
        <CodeBlock
          language="text"
          code={`On push to main / PR (.github/workflows/ci.yml)
  ├── Lint (Oxlint, then ESLint 10 with the flat config in eslint.config.mjs, then prettier --check)
  ├── Typecheck (tsc --noEmit, npm audit, the build:knowledge diff)
  ├── Test (vitest run --coverage)
  ├── Integration (tests/integration against a real PostgreSQL)
  ├── Build (next build)
  ├── Self-host smoke test (builds the image, boots it on an empty database, self-scans every published route)
  ├── Scan gate action (runs .github/actions/scan-gate on Linux, macOS and Windows against a stand-in API on loopback)
  ├── Dependency review (pull requests only: a dependency the change adds with a high or critical advisory)
  ├── Secret scan (gitleaks over the commits the change adds, redacted)
  └── Workflow and Dockerfile lint (actionlint with shellcheck, zizmor and hadolint)

On tag v*
  └── Docker publish (ghcr.io/${`<owner>`}/${`<repo>`})

On PR
  ├── ARM64 image (pull requests that change the image, and weekly: builds and boots it on an ARM runner)
  ├── Label
  └── Dependabot → auto-merge patch only

Scheduled
  ├── Stale bot (daily)
  └── GHCR cleanup (Mondays)`}
        />
        <p className="text-sm text-muted-foreground">
          Every job that needs Node reads the version from{" "}
          <InlineCode>.nvmrc</InlineCode>, the same patch the published image is
          built on. See <InlineCode>.github/workflows/</InlineCode>.
        </p>
      </DocsSection>
    </div>
  );
}
