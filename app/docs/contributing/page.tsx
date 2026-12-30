import Link from "next/link";
import { APP_NAME, APP_REPO } from "@/lib/config/constants";
import { apiPath } from "@/lib/api/api-path";
import { FROZEN } from "@/lib/api/frozen-paths";
import { PREFIX } from "@/lib/api/route-registry";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsPrerequisites,
  DocsRelated,
  DocsSection,
  DocsStep,
  DocsSteps,
  DocsSubSection,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/**
 * Counted off SETTINGS_REGISTRY rather than typed out: a page that can import
 * the registry has no reason to quote a snapshot of it.
 */
const SETTINGS_TOTAL = Object.keys(SETTINGS_REGISTRY).length;
const SETTINGS_RUNTIME = Object.values(SETTINGS_REGISTRY).filter(
  (entry) => entry.tier === "runtime",
).length;

/**
 * The jobs of .github/workflows/ci.yml, by their `name:`. The matrix legs of
 * the scan gate Action report through the one job below them, which is the name
 * a branch ruleset can require. tests/app/docs/contributing-guide.test.ts reads
 * the workflow and fails when this list and it disagree.
 */
const CI_JOBS = [
  {
    job: "Lint",
    what: "Oxlint, then ESLint, then a Prettier check, and a guard that the lockfile still carries every platform's native bindings.",
  },
  {
    job: "Typecheck",
    what: "tsc --noEmit, an npm audit at high, that CI's Node matches the published image, and that the generated knowledge files are up to date.",
  },
  {
    job: "Test",
    what: "The unit tier under vitest, with the coverage thresholds.",
  },
  {
    job: "Integration",
    what: "The integration tier against a real PostgreSQL, and a real psql importing the JavaScript dump.",
  },
  {
    job: "Build",
    what: "next build, that the middleware still compiles for the Edge runtime, and that no server secret reached the client bundle.",
  },
  {
    job: "Self-host smoke test",
    what: "Builds the image, boots the documented compose quick start on an empty database, and self-scans every published route.",
  },
  {
    job: "Golden replay (3.9.1 against this commit)",
    what: "Manual runs only: 3.9.1 and this commit answer the same requests through the v3 aliases, and every field a 3.9.1 client reads must still be there.",
  },
  {
    job: "Scan gate action",
    what: "The GitHub Action on Linux, macOS and Windows against a stand-in API on loopback.",
  },
  {
    job: "Dependency review",
    what: "Pull requests only: a dependency the change adds with a high or critical advisory.",
  },
  {
    job: "Secret scan",
    what: "gitleaks over the commits the change adds, with the matches redacted.",
  },
  {
    job: "Workflow and Dockerfile lint",
    what: "actionlint with shellcheck, zizmor and hadolint.",
  },
];

const SCRIPT_ROWS = [
  {
    cmd: "npm run dev",
    what: "Start Next.js dev server (HMR) on port 3000",
  },
  { cmd: "npm run build", what: "Production build (next build)" },
  {
    cmd: "npm start",
    what: "Run the production build through server.mjs, the same process the image runs",
  },
  {
    cmd: "npm run lint",
    what: "Oxlint, then ESLint over the repo (no --fix)",
  },
  {
    cmd: "npm run lint:fix",
    what: "The same two with --fix (auto-fixes where safe)",
  },
  { cmd: "npm run typecheck", what: "tsc --noEmit, the hard CI gate" },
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
  { cmd: "npm run test:watch", what: "Vitest in watch mode" },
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
    cmd: "npm run db:rotate-key",
    what: "Re-encrypt every value still on PREVIOUS_API_KEY_ENCRYPTION_KEY under the current key. Dry run by default, --apply writes",
  },
  {
    cmd: "npm run db:privatize-extension-scans",
    what: "Optional one-off: make public scans started with an API key before a cutoff private. A dry run unless you pass --apply",
  },
  {
    cmd: "npm run db:mask-saved-secrets",
    what: "One-off: blank the passwords and tokens that findings saved before 4.2.8 still quote. A dry run that prints counts only, unless you pass --apply",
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
    cmd: "npm run docs:last-modified",
    what: "Rewrite the last-updated dates the docs pages show, from git history. Needs a full clone, and is run after a page lands, not as part of the build",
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
    cmd: "npm run features:compile",
    what: "Regenerate the inventory of user-facing pages the assistant reads",
  },
  {
    cmd: "npm run knowledge:index",
    what: "Rebuild the search index over the knowledge files, lib/ai/knowledge-index.json",
  },
  {
    cmd: "npm run i18n:catalog",
    what: "Rewrite the static list of translation files, lib/i18n/messages/catalog.ts. CI checks it is current",
  },
  {
    cmd: "npm run corpus:report",
    what: "Run the scanner over the saved example pages and print what each check found, right and wrong",
  },
  {
    cmd: "npm run eval:verify",
    what: "Run the AI verification eval against the endpoint in .env.local. It spends real tokens, one call per case",
  },
  {
    cmd: "npm run check:ai-models",
    what: "Compare the AI model list with what each provider serves now. OpenRouter needs no key, the others are checked when their key is in the environment",
  },
  {
    cmd: "npm run audit:new",
    what: "Start a new entry in audits/. The other audit:* scripts (add-finding, list, show, close) work the same record",
  },
];

export default function ContributingPage() {
  return (
    <DocsBody page="contributing">
      <DocsTocSpy />
      <DocsHero
        title="Contributing"
        description={`Run ${APP_NAME} from source with a throwaway database, then learn the scripts, the two test tiers and the checks a pull request has to pass.`}
      />

      <DocsRelated
        app={
          <>
            Your own checkout, at <InlineCode>http://localhost:3000</InlineCode>
          </>
        }
        api={
          <>
            <Link href="/docs/api/quickstart" className={LINK}>
              API quickstart
            </Link>{" "}
            for the calls you make in step 6.
          </>
        }
        settings={
          <>
            <InlineCode>DATABASE_URL</InlineCode>,{" "}
            <InlineCode>DATABASE_SSL</InlineCode> and{" "}
            <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode>, in{" "}
            <Link href="/docs/config#required" className={LINK}>
              Configuration
            </Link>
          </>
        }
      />

      <DocsSection id="before" title="Before you start">
        <DocsPrerequisites
          time="About ten minutes, most of it npm ci."
          need={
            <>
              Node.js 22 LTS, npm 10 or newer, git, and either Docker (for the
              throwaway database in step 3) or a PostgreSQL 14+ you already run.
            </>
          }
          costs="Nothing. You do not need an account on the hosted service."
        />
        <DocsCallout
          variant="warning"
          title="Node 22 is required, not just recommended"
        >
          <p>
            The <InlineCode>engines</InlineCode> field in{" "}
            <InlineCode>package.json</InlineCode> is{" "}
            <InlineCode>{`{ "node": ">=22.0.0 <23.0.0" }`}</InlineCode>. There
            is no fallback to Node 20 and no jump to 24 either: the Dockerfile
            builds and runs on <InlineCode>node:22.24.0-alpine</InlineCode>, and
            CI runs the full lint, typecheck, test, and build matrix on Node 22
            only. Match that locally. Building from source also needs a platform
            Next.js ships a native compiler for: Linux on x64 or arm64 (glibc or
            musl), macOS, or Windows on x64 or arm64. Anywhere else the build
            stops with an error that names the{" "}
            <InlineCode>--webpack</InlineCode> flag.
          </p>
        </DocsCallout>

        <DocsSubSection id="node-version-policy" title="Node version policy">
          <p>
            {APP_NAME} targets{" "}
            <strong className="text-foreground">Node.js 22 LTS</strong>{" "}
            exclusively. <InlineCode>vitest@5</InlineCode>, the test runner,
            additionally enforces{" "}
            <InlineCode>^22.12.0 || ^24.0.0 || &gt;=26.0.0</InlineCode> in its
            own <InlineCode>engines</InlineCode> field, which is why an
            odd-numbered release like 21 or 23 fails before a single test runs
            rather than failing with a confusing error partway through. Note
            that its floor is higher than this repo&apos;s own: a Node 22 older
            than <InlineCode>22.12.0</InlineCode> satisfies{" "}
            <InlineCode>package.json</InlineCode> and still fails vitest, which
            is the one gap worth knowing about before you spend time on it. The{" "}
            <InlineCode>.nvmrc</InlineCode> at the repo root pins{" "}
            <InlineCode>22.24.0</InlineCode>, the same patch the Dockerfile and
            CI pin.
          </p>
          <CodeBlock
            language="bash"
            shell="host"
            code={`# nvm / fnm / volta / asdf will all auto-pick this from the repo root
nvm use          # reads .nvmrc

# or install + use explicitly
nvm install 22
nvm use 22
node --version  # should print v22.x.x`}
          />
          <p>
            Bug reports filed against Node 20 or earlier get closed with a
            request to reproduce on 22 before we look further. If a real bug
            exists, it reproduces on 22 too, so open it there directly and save
            a round trip.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="run-from-source" title="Run it from source">
        <DocsSteps>
          <DocsStep title="Clone the repository" id="clone">
            <CodeBlock
              language="bash"
              shell="host"
              code={`git clone https://github.com/${APP_REPO}.git
cd vulnradar.dev`}
            />
            <p>
              The folder <InlineCode>vulnradar.dev</InlineCode> now holds the
              code at the tip of <InlineCode>main</InlineCode>.
            </p>
          </DocsStep>

          <DocsStep title="Install dependencies" id="install">
            <CodeBlock language="bash" shell="host" code="npm ci" />
            <p>
              <InlineCode>.npmrc</InlineCode> sets{" "}
              <InlineCode>engine-strict=true</InlineCode>, so an install under a
              Node outside <InlineCode>engines</InlineCode> fails instead of
              warning. Use npm, not pnpm or yarn: this repo&apos;s{" "}
              <InlineCode>node_modules</InlineCode> layout and lockfile assume
              npm. It holds no install-script allow-list: npm has no such
              mechanism, and the Docker build installs with{" "}
              <InlineCode>--ignore-scripts</InlineCode> because nothing in the
              production tree needs one (sharp and the Next SWC binaries ship
              prebuilt as optional dependencies).
            </p>
          </DocsStep>

          <DocsStep title="Start a database" id="database">
            <CodeBlock
              language="bash"
              shell="host"
              code={`# A throwaway Postgres: stopping it deletes its data.
docker run --rm -d --name vulnradar-dev-db -p 127.0.0.1:5432:5432 -e POSTGRES_USER=vulnradar -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=vulnradar postgres:16-alpine`}
            />
            <p>
              The user is <InlineCode>vulnradar</InlineCode> and it owns the
              database <InlineCode>vulnradar</InlineCode>, which is what step 4
              points at. Already run PostgreSQL 14 or newer? Skip the container
              and make the user the database&apos;s owner rather than granting
              it privileges on the database. Since PostgreSQL 15 nobody but the
              owner may create tables in the <InlineCode>public</InlineCode>{" "}
              schema, and{" "}
              <InlineCode>GRANT ALL PRIVILEGES ON DATABASE</InlineCode> does not
              change that, so {APP_NAME} would stop at its first{" "}
              <InlineCode>CREATE TABLE</InlineCode> with &quot;permission denied
              for schema public&quot;.
            </p>
            <CodeBlock
              language="sql"
              code={`CREATE USER vulnradar WITH PASSWORD '<a-password>';
CREATE DATABASE vulnradar OWNER vulnradar;`}
              title="In psql, as the Postgres superuser"
            />
          </DocsStep>

          <DocsStep title="Write .env" id="env">
            <CodeBlock
              language="bash"
              shell="host"
              code={`cp .env.example .env
cat >> .env <<EOF
DATABASE_URL=postgresql://vulnradar:dev@localhost:5432/vulnradar
DATABASE_SSL=false
NEXT_PUBLIC_APP_URL=http://localhost:3000
API_KEY_ENCRYPTION_KEY=$(openssl rand -hex 32)
EOF`}
            />
            <p>
              The appended lines override the placeholders from{" "}
              <InlineCode>.env.example</InlineCode>, since the last value of a
              key is the one that counts. The key is generated by the shell
              here: a <InlineCode>.env</InlineCode> file does not run{" "}
              <InlineCode>$(...)</InlineCode> itself. Next.js also loads{" "}
              <InlineCode>.env.local</InlineCode>, with higher precedence than{" "}
              <InlineCode>.env</InlineCode>, for overrides that should stay on
              your machine. Both are git-ignored; never commit either. Every
              other variable is in{" "}
              <Link href="/docs/config" className={LINK}>
                Configuration
              </Link>
              .
            </p>
          </DocsStep>

          <DocsStep title="Run it" id="run">
            <CodeBlock language="bash" shell="host" code="npm run dev" />
            <p>
              The app is at <InlineCode>http://localhost:3000</InlineCode>. The
              first run creates the schema through{" "}
              <InlineCode>instrumentation.ts</InlineCode>: look for{" "}
              <InlineCode>Database schema verified successfully</InlineCode> in
              the output. Nothing to migrate by hand on an empty database. To
              run the whole stack in containers instead,{" "}
              <InlineCode>
                docker compose -f docker-compose.dev.yml up -d --build
              </InlineCode>{" "}
              builds the image from your checkout. That is a production build
              with no hot reload, and it needs{" "}
              <InlineCode>POSTGRES_PASSWORD</InlineCode> in{" "}
              <InlineCode>.env</InlineCode> as well.
            </p>
            <p>
              <InlineCode>npm run build</InlineCode> then{" "}
              <InlineCode>npm start</InlineCode> runs the production build the
              way the image does, and listens on port 3000 by default. With no
              TLS in front of it, set{" "}
              <InlineCode>ALLOW_INSECURE_HTTP=1</InlineCode> in{" "}
              <InlineCode>.env</InlineCode>: otherwise every request redirects
              to an https port nothing listens on. Trusted networks only, since
              traffic and the session cookie are unencrypted while it is set.
            </p>
          </DocsStep>

          <DocsStep title="Verify it" id="verify">
            <p>
              Open <InlineCode>http://localhost:3000</InlineCode> and sign up at{" "}
              <InlineCode>/signup</InlineCode>. The first account on a fresh
              instance becomes <InlineCode>super_admin</InlineCode>, so you
              already have full access. Then make a key at{" "}
              <DocsUiPath to="profile.developer.apiKeys" />: type a name, keep
              the scan scopes ticked, click Create key. The key is shown once.
            </p>
            <CodeBlock
              language="bash"
              shell="host"
              code={`# Your own instance: http://localhost:3000, or your NEXT_PUBLIC_APP_URL.
curl -X POST "http://localhost:3000${apiPath("/scan")}" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"https://example.com"}'

# Answers 202 with { "id": "...", "status": "pending", "quota": {...} }. Poll it, using that 32 character id:
curl "http://localhost:3000${apiPath("/scan/status/SCAN_ID")}" \\
  -H "Authorization: Bearer YOUR_API_KEY"`}
            />
            <p>
              Repeat the poll until the response says{" "}
              <InlineCode>status: completed</InlineCode>. The result comes back
              in the same response. The health check answers without a login:{" "}
              <InlineCode>
                curl -i http://localhost:3000{FROZEN.HEALTH}
              </InlineCode>{" "}
              is <InlineCode>200</InlineCode> when the database answered and its
              schema is current, and the fields are described under{" "}
              <Link href="/docs/self-hosting#health" className={LINK}>
                Self-Hosting, Health check
              </Link>
              .
            </p>
          </DocsStep>
        </DocsSteps>

        <DocsSubSection id="promote" title="Promote a later account">
          <p>
            The first account is already <InlineCode>super_admin</InlineCode>,
            so there is nothing to run for it. This statement promotes a{" "}
            <em>later</em> account to <InlineCode>admin</InlineCode>, one level
            lower. Run against the first account it demotes it, and no screen in
            the product can grant <InlineCode>super_admin</InlineCode> back. Put
            that later account&apos;s address where the placeholder is.
          </p>
          <CodeBlock
            language="bash"
            shell="host"
            code={`docker exec vulnradar-dev-db psql -U vulnradar -d vulnradar -c \\
  "UPDATE users SET role = 'admin' WHERE email = '<your-email>'"`}
          />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="development" title="Working in the codebase">
        <DocsSubSection id="scripts" title="Scripts">
          <p>
            Every npm script and what it does, defined in{" "}
            <InlineCode>package.json</InlineCode>. Not listed:{" "}
            <InlineCode>predev</InlineCode> and{" "}
            <InlineCode>prebuild</InlineCode>, which npm runs for you and which
            both do the same work as{" "}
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
            data={SCRIPT_ROWS}
          />
        </DocsSubSection>

        <DocsSubSection id="tests" title="Tests">
          <p>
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
            shell="host"
            code={`docker run --rm -d -p 5433:5432 -e POSTGRES_PASSWORD=pw -e POSTGRES_DB=vulnradar_test --name vr-test-db postgres:16.4-alpine

INTEGRATION_DATABASE_URL=postgresql://postgres:pw@127.0.0.1:5433/vulnradar_test npx vitest run --config tests/integration/vitest.config.ts`}
          />
          <p>
            Point it at a throwaway database: the bootstrap drops and rebuilds
            the public schema. The rest of the rules are in{" "}
            <a
              href={`https://github.com/${APP_REPO}/blob/main/tests/README.md`}
              className={LINK}
              target="_blank"
              rel="noopener noreferrer"
            >
              tests/README.md
            </a>
            .
          </p>
        </DocsSubSection>

        <DocsSubSection id="linting" title="Linting">
          <p>
            <InlineCode>npm run lint</InlineCode> runs Oxlint (
            <InlineCode>.oxlintrc.json</InlineCode>) and then ESLint 10 with
            flat config (<InlineCode>eslint.config.mjs</InlineCode>). Oxlint
            runs the rules its config turns on, and the last block of the ESLint
            config switches those same rules off again, so a rule runs in
            exactly one of them. ESLint runs the rest, including what Oxlint
            cannot do yet: the type-aware promise rules on the auth and billing
            code, the React Compiler readiness rules, and the selector that
            flags a hardcoded <InlineCode>/api/v&lt;n&gt;</InlineCode> path
            passed to <InlineCode>fetch</InlineCode>. The config wraps{" "}
            <InlineCode>next/core-web-vitals</InlineCode> for React, Next and
            TypeScript rules. CI runs <InlineCode>npm run lint</InlineCode> and
            fails on errors.
          </p>
          <CodeBlock
            language="bash"
            shell="host"
            code={`npm run lint        # oxlint, then eslint
npm run lint:fix    # oxlint --fix, then eslint --fix`}
          />
          <p>Notable rule settings:</p>
          <ul>
            <li>
              <InlineCode>no-unused-vars</InlineCode> is{" "}
              <InlineCode>warn</InlineCode> in Oxlint (with the{" "}
              <InlineCode>^_</InlineCode> underscore convention)
            </li>
            <li>
              <InlineCode>@typescript-eslint/no-explicit-any</InlineCode> is{" "}
              <InlineCode>warn</InlineCode> in ESLint
            </li>
            <li>
              <InlineCode>no-empty</InlineCode> is{" "}
              <InlineCode>error</InlineCode>, even for a bare{" "}
              <InlineCode>catch</InlineCode>: a deliberate no-op carries a
              comment saying why
            </li>
            <li>
              <InlineCode>@next/next/no-html-link-for-pages</InlineCode> is off
              (prefer <InlineCode>&lt;Link&gt;</InlineCode>; a plain anchor
              reloads the page rather than navigating in place)
            </li>
            <li>
              <InlineCode>react/no-unescaped-entities</InlineCode> is off (too
              noisy for our content)
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="typecheck" title="Type checking">
          <p>
            <InlineCode>tsc --noEmit</InlineCode> is a hard gate in CI. The
            build also fails on TypeScript errors via Next.js (
            <InlineCode>next.config.mjs</InlineCode> has{" "}
            <InlineCode>typescript.ignoreBuildErrors</InlineCode> unset). All
            merged code must type-check cleanly.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="ci" title="Before you push, and what CI runs">
        <p>Run what CI runs on every push, in this order, before you push:</p>
        <CodeBlock
          language="bash"
          shell="host"
          code={`npm run format:check &&
  npm run lint &&
  npm run typecheck &&
  npm run test:coverage &&
  npm run build:knowledge &&
  git diff --exit-code --ignore-matching-lines='compiled from' -- lib/ai lib/config/check-stats.generated.ts lib/seo/check-page-ids.generated.ts lib/seo/checks-last-modified.generated.json public/docs-search-index.json`}
        />
        <p>
          The last two lines are the generated-knowledge check: the assistant
          answers from the docs, the changelog and the check catalogue, so a
          change to any of them has to arrive with the regenerated files. The
          jobs below are all of CI. Node comes from{" "}
          <InlineCode>.nvmrc</InlineCode> in every job that needs it, the same
          patch the published image is built on.
        </p>
        <DocsTable
          caption="The jobs of .github/workflows/ci.yml and what each one checks"
          columns={[
            { key: "job", header: "Job", className: "whitespace-nowrap" },
            { key: "what", header: "What it checks", className: "w-full" },
          ]}
          data={CI_JOBS}
        />
        <p>
          Besides CI, version tags publish the image to GHCR, pull requests get
          labels, Dependabot pull requests auto-merge patch only, and a stale
          bot and a registry cleanup run on a schedule. All of it is under{" "}
          <InlineCode>.github/workflows/</InlineCode>.
        </p>
      </DocsSection>

      <DocsSection id="commits" title="Commit conventions">
        <p>Conventional Commits format:</p>
        <CodeBlock
          language="text"
          code={`<type>(<scope>): <subject>

<body>

<footer>`}
        />
        <DocsTable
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
        <p>Examples:</p>
        <ul>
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

      <DocsSection id="pull-requests" title="Pull request process">
        <ol>
          <li>
            Branch off <InlineCode>main</InlineCode> (
            <InlineCode>git switch -c fix/short-name</InlineCode>).
          </li>
          <li>Make focused commits, one logical change per commit.</li>
          <li>
            Run the checks in{" "}
            <a href="#ci" className={LINK}>
              Before you push
            </a>
            . CI runs the same list, and more.
          </li>
          <li>
            Use the PR template (
            <InlineCode>.github/pull_request_template.md</InlineCode>).
          </li>
          <li>Wait for every CI job and the auto-applied labels.</li>
          <li>Request review from CODEOWNERS on security-critical paths.</li>
          <li>After one approval or more, squash-merge.</li>
        </ol>
      </DocsSection>

      <DocsSection id="structure" title="Project structure">
        <ul>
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
            (schema init and version check)
          </li>
          <li>
            <InlineCode>middleware.ts</InlineCode>: auth middleware
          </li>
          <li>
            <InlineCode>server.mjs</InlineCode>: the process{" "}
            <InlineCode>npm start</InlineCode> runs, in front of Next
          </li>
          <li>
            <InlineCode>next.config.mjs</InlineCode>,{" "}
            <InlineCode>tailwind.config.mjs</InlineCode>,{" "}
            <InlineCode>eslint.config.mjs</InlineCode>,{" "}
            <InlineCode>vitest.config.ts</InlineCode>,{" "}
            <InlineCode>tsconfig.json</InlineCode>
          </li>
        </ul>
        <p>
          Deeper tour: see the{" "}
          <Link href="/docs/architecture" className={LINK}>
            Architecture
          </Link>{" "}
          page. Adding a detection check? The steps are in{" "}
          <a href="#adding-a-check" className={LINK}>
            Adding a check
          </a>
          , and how a check is registered and run is under{" "}
          <Link href="/docs/architecture#scanner" className={LINK}>
            Architecture, Scanner Engine
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="adding-an-api-route" title="Adding a new API route">
        <p>
          Every route lives in one of three places, and the first question is
          who will call it. The{" "}
          <Link href="/docs/architecture#api" className={LINK}>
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
              folder: `app/api/<path>/route.ts, never under ${PREFIX.V3} or another version`,
              registry:
                "A PERMALINKS row and a FROZEN entry. It never moves, so this needs the owner's say before it is written.",
            },
          ]}
        />
        <ol>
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

      <DocsSection id="adding-a-check" title="Adding a check">
        <p>
          A passive check reads what a scan already fetched and says what it
          proves. It is declared in one file, with its metadata beside its
          detection, and it does not merge without a case that fires it and a
          case that must leave it quiet.
        </p>
        <ol>
          <li>
            <strong className="text-foreground">Pick a pack.</strong> A pack is
            one file under <InlineCode>lib/scanner/packs/</InlineCode>, named
            for what its checks look at (<InlineCode>csp-depth</InlineCode>,{" "}
            <InlineCode>exposed-vcs-config</InlineCode>,{" "}
            <InlineCode>takeover-proof</InlineCode> and so on). It exports the
            lists its checks go in: <InlineCode>pageChecks</InlineCode>,{" "}
            <InlineCode>tlsChecks</InlineCode>,{" "}
            <InlineCode>dnsChecks</InlineCode>,{" "}
            <InlineCode>pathProbes</InlineCode> and{" "}
            <InlineCode>referenced</InlineCode>. The shapes are in{" "}
            <InlineCode>lib/scanner/packs/types.ts</InlineCode>, and{" "}
            <InlineCode>lib/scanner/packs/index.ts</InlineCode> loads every pack
            and fails at import on an id that appears twice. If no pack fits,
            open an issue before adding a new pack file.
          </li>
          <li>
            <strong className="text-foreground">
              Declare the check with its evidence class.
            </strong>{" "}
            The metadata (id, title, category, severity, description, risk,
            explanation, fix steps, code examples, references, CWE and OWASP)
            and the detection live in the same object. The ID is permanent: it
            is diffed between scans and gated in CI, so it never changes once
            shipped. A pack check also names its{" "}
            <InlineCode>evidenceClass</InlineCode>, and the class sets how
            confident the finding may be.
          </li>
        </ol>
        <DocsTable
          caption="The four evidence classes in lib/scanner/evidence-class.ts"
          columns={[
            {
              key: "class",
              header: "Class",
              className: "font-mono whitespace-nowrap",
            },
            {
              key: "use",
              header: "Use it when the scanner",
              className: "w-full",
            },
          ]}
          data={[
            {
              class: "proof",
              use: "retrieved the problem itself: a Git ref file, a credential in a provider's own prefixed format, a redirect to its own canary.",
            },
            {
              class: "observed",
              use: "read a fact straight off the response or a record: a header, a cookie attribute, a TLS parameter, a DNS record.",
            },
            {
              class: "inferred",
              use: "matched a pattern that usually means the problem but can match harmless code, such as a regular expression over HTML or script.",
            },
            {
              class: "heuristic",
              use: "has a weak signal. Prefer not to ship these.",
            },
          ]}
        />
        <p>
          Choose the class by what the evidence is, not by how sure you feel. A
          check cannot set a confidence outside its class&apos;s range, and a
          check that can only guess from a body pattern is{" "}
          <InlineCode>inferred</InlineCode> however clean the pattern looks. The
          class also decides how the finding is presented, so claiming{" "}
          <InlineCode>proof</InlineCode> for a guess is the mistake a reviewer
          looks for first.
        </p>
        <ol start={3}>
          <li>
            <strong className="text-foreground">
              Add a true-positive and a look-alike.
            </strong>{" "}
            Both go in{" "}
            <InlineCode>
              tests/fixtures/scanner-corpus/&lt;group&gt;/&lt;case&gt;/
            </InlineCode>{" "}
            as a stored response with an <InlineCode>expect.json</InlineCode>.
            The true positive is the real thing and names your check in{" "}
            <InlineCode>mustFire</InlineCode>. The look-alike only resembles it
            (the same string quoted in a blog post, a documented example key, a
            single-page app answering every path with its index page) and names
            your check in <InlineCode>mustNotFire</InlineCode>, or{" "}
            <InlineCode>&quot;*&quot;</InlineCode> for nothing above info. The
            look-alike is the one that earns the check its place, so write it
            first and make it hard. Path probes and DNS checks add{" "}
            <InlineCode>probes.json</InlineCode> or{" "}
            <InlineCode>dns.json</InlineCode> to the case, and a path check is
            judged against the soft-404 baseline the same way a scan judges it.
            The file formats are in{" "}
            <InlineCode>tests/fixtures/scanner-corpus/README.md</InlineCode>.
          </li>
          <li>
            <strong className="text-foreground">
              Keep every fixture honest.
            </strong>{" "}
            A case is synthetic, or recorded from a site this project runs.
            Never fetch one from somebody else&apos;s site, for the test or to
            make the fixture. Anything shaped like a secret must be fake, and
            the case&apos;s <InlineCode>comment</InlineCode> says why: a
            documentation placeholder, a published test value, or a random
            string that belongs to no account. Name the case for what it shows,
            never for a site.
          </li>
          <li>
            <strong className="text-foreground">Run the corpus.</strong>
          </li>
        </ol>
        <CodeBlock
          language="bash"
          shell="host"
          code={`npx vitest run tests/lib/scanner/corpus tests/repo/check-fixture-coverage.test.ts`}
        />
        <p>
          The first runs every check over every stored case, and the second is
          the coverage rule. When a case is missing, it prints one line per
          check:
        </p>
        <CodeBlock
          language="text"
          code={`your-check-id needs a true-positive case naming it in mustFire and a look-alike case naming it (or "*") in mustNotFire: add a case under tests/fixtures/scanner-corpus/<group>/<case>/ (see its README.md)`}
        />
        <p>
          It names only the half that is missing. Do not add your id to{" "}
          <InlineCode>legacy-uncovered.json</InlineCode>: that list holds the
          checks that predate the rule, and it only shrinks. If your check fires
          on a look-alike you wrote, fix the check. Only an existing check with
          a false positive goes in <InlineCode>known-fp.json</InlineCode> (or{" "}
          <InlineCode>known-fp-probes.json</InlineCode> for a check that sends
          requests), with a note saying why the finding is wrong, and an entry
          that stops firing fails until it is removed.
        </p>
        <DocsCallout variant="info" title="Active probes are a different kind">
          <p>
            Everything above is passive: it reads responses the scan already
            has, or a path from the pack probe list fetched with GET or HEAD. An{" "}
            <em>active probe</em> sends its own payload to the target (a canary
            in a form field, a crafted parameter), so it is opt-in, files its
            findings under the <InlineCode>active-probes</InlineCode> category
            and runs only when a scan asks for it by name, on a target whose
            domain the user has verified. A pack check can never use that
            category. A new probe goes in{" "}
            <InlineCode>lib/scanner/active-probes/</InlineCode>, follows the
            contract at the top of its <InlineCode>shared.ts</InlineCode>, is
            listed in{" "}
            <InlineCode>lib/scanner/active-probe-catalog.ts</InlineCode> and is
            proposed in an issue before it is written, because it is the only
            kind of check that puts a request on somebody else&apos;s site that
            the user did not make.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="adding-a-docs-page" title="Adding a docs page">
        <ol>
          <li>
            Create <InlineCode>app/docs/&lt;slug&gt;/page.tsx</InlineCode> and a{" "}
            <InlineCode>layout.tsx</InlineCode> beside it that sets the metadata
            and the structured data (copy another docs page&apos;s).
          </li>
          <li>
            Add its table of contents as{" "}
            <InlineCode>components/docs/toc/&lt;slug&gt;.ts</InlineCode>: one
            entry for each element on the page that has an id, in page order. A
            test fails on an entry the page does not have.
          </li>
          <li>
            Add the page to <InlineCode>DOCS_NAV</InlineCode> in{" "}
            <InlineCode>components/docs/docs-nav.ts</InlineCode>, with its{" "}
            <InlineCode>template</InlineCode>, <InlineCode>source</InlineCode>{" "}
            and <InlineCode>toc</InlineCode>. That one table drives the sidebar,
            the mobile drawer, the previous and next links, search and the
            sitemap, so a page missing from it has no link from the docs and is
            not in the sitemap.
          </li>
          <li>
            Moving or retiring a page? Add a row to{" "}
            <InlineCode>lib/docs/redirects.mjs</InlineCode> so the old address
            answers 308, and a row to{" "}
            <InlineCode>lib/docs/moved-anchors.ts</InlineCode> for each section
            that went elsewhere, since a hash never reaches the server.
          </li>
          <li>
            Run <InlineCode>npm run build:knowledge</InlineCode> and commit the
            regenerated files: the assistant answers from the docs, and CI fails
            on a stale diff.
          </li>
        </ol>
      </DocsSection>

      <DocsSection id="pitfalls" title="Common pitfalls">
        <ol>
          <li>
            <strong className="text-foreground">
              Editing a value in{" "}
              <InlineCode>lib/config/constants.ts</InlineCode> or{" "}
              <InlineCode>registry.ts</InlineCode>:
            </strong>{" "}
            both derive from <InlineCode>config-values.ts</InlineCode>. Edit{" "}
            <InlineCode>config-values.ts</InlineCode> to move the shipped
            default, or change the value in Admin, Settings if it is runtime
            tier, which {SETTINGS_RUNTIME} of the {SETTINGS_TOTAL} settings are.
          </li>
          <li>
            <strong className="text-foreground">
              Adding a database table:
            </strong>{" "}
            add the <InlineCode>CREATE TABLE IF NOT EXISTS</InlineCode> to the
            right file under <InlineCode>lib/database/schema/</InlineCode> (the
            canonical source, and the same ordered list{" "}
            <InlineCode>npm run db:create</InlineCode> runs) and mirror it to{" "}
            <InlineCode>scripts/migrate/versions/_snippets.mjs</InlineCode>.{" "}
            <InlineCode>instrumentation.ts</InlineCode> only orders the boot
            phases.
          </li>
          <li>
            <strong className="text-foreground">Adding a new API route:</strong>{" "}
            decide first which URL space it belongs in, because that decides the
            folder and the registry rows. The{" "}
            <a href="#adding-an-api-route" className={LINK}>
              checklist above
            </a>{" "}
            has it.
          </li>
          <li>
            <strong className="text-foreground">Adding a new icon:</strong> use{" "}
            <InlineCode>lucide-react</InlineCode> (default) or{" "}
            <InlineCode>react-icons</InlineCode> (already installed). Do not
            bundle a new icon set.
          </li>
          <li>
            <strong className="text-foreground">Adding a constant:</strong> if
            it is a deployment tunable, add it to{" "}
            <InlineCode>lib/config/config-values.ts</InlineCode> as a{" "}
            <InlineCode>CONFIG_*</InlineCode>. Avoid magic numbers in route
            handlers. If an admin should be able to change it without a
            redeploy, also add an entry to{" "}
            <InlineCode>lib/config/registry.ts</InlineCode>: a bare constant
            with no registry entry never appears in the admin settings UI.
          </li>
        </ol>
      </DocsSection>

      <DocsSection id="debugging" title="Debugging">
        <ul>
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
            <InlineCode>.next</InlineCode> and{" "}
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
            Admin, Operations, Updater refuses to run when{" "}
            <InlineCode>VULNRADAR_UPDATER_DISABLED=true</InlineCode>, which the
            official Dockerfile sets because an image updates by pulling a new
            tag. A source checkout leaves it unset. The updater also refuses
            when the app directory is not writable by the user the process runs
            as.
          </li>
        </ul>

        <DocsSubSection id="troubleshooting" title="When it will not start">
          <DocsTable
            caption="Symptoms of a local run, what causes them and what to do"
            columns={[
              { key: "symptom", header: "Symptom" },
              { key: "cause", header: "Likely cause" },
              { key: "fix", header: "Fix", className: "w-1/2" },
            ]}
            data={[
              {
                symptom: "ECONNREFUSED 127.0.0.1:5432",
                cause: "Postgres is not running",
                fix: "docker ps should list vulnradar-dev-db. A system install: sudo systemctl start postgresql.",
              },
              {
                symptom: 'password authentication failed for user "vulnradar"',
                cause:
                  "The password in DATABASE_URL is not the one the database was created with",
                fix: "Use the password from step 3, or set it again with ALTER USER vulnradar WITH PASSWORD '<a-password>'. A container's POSTGRES_PASSWORD is read only when its volume is first created.",
              },
              {
                symptom: "EADDRINUSE: address already in use :::3000",
                cause: "Something else holds port 3000",
                fix: "Find it with lsof -i :3000, or start on another port with npm run dev -- -p 3001.",
              },
              {
                symptom: "Cannot find module 'next'",
                cause: "A stale or half-finished install",
                fix: "rm -rf node_modules .next, then npm ci.",
              },
              {
                symptom: "SCHEMA VERSION MISMATCH at startup",
                cause: "The database is older than this checkout requires",
                fix: "npm run db:migrate:dry-run to read the plan, then npm run db:migrate. An empty database needs neither.",
              },
              {
                symptom:
                  "API_KEY_ENCRYPTION_KEY must be a 64-character hex string",
                cause: "The key is unset, or not 64 hex characters",
                fix: "openssl rand -hex 32, paste the output into .env, then start it again.",
              },
            ]}
          />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="open-source" title="Open source">
        <p>
          {APP_NAME} is GPL-3.0 open source and welcomes contributions: bug
          fixes, new checks, documentation, SDKs, and{" "}
          <a
            href={`https://github.com/${APP_REPO}/blob/main/lib/i18n/README.md`}
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
          >
            translations
          </a>
          .
        </p>
        <ul>
          <li>
            <a
              href={`https://github.com/${APP_REPO}`}
              target="_blank"
              rel="noopener noreferrer"
              className={LINK}
            >
              The repository on GitHub
            </a>
          </li>
          <li>
            <a
              href={`https://github.com/${APP_REPO}/blob/main/CONTRIBUTING.md`}
              target="_blank"
              rel="noopener noreferrer"
              className={LINK}
            >
              CONTRIBUTING.md
            </a>
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/architecture",
              label: "Architecture",
              reason:
                "How a request becomes a scan, and where each subsystem lives.",
            },
            {
              href: "/docs/config",
              label: "Configuration",
              reason: "Every setting, and which layer it belongs to.",
            },
            {
              href: "/docs/sdk",
              label: "Building an SDK",
              reason:
                "Writing a client library rather than changing the scanner.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
