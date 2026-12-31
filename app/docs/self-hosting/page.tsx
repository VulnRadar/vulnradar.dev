import type { ReactNode } from "react";
import Link from "next/link";
import {
  APP_NAME,
  APP_REPO,
  APP_VERSION,
  MIN_SCHEMA_VERSION,
} from "@/lib/config/constants";
import {
  CONFIG_DB_HEALTHCHECK_TIMEOUT_MS,
  CONFIG_SUBDOMAIN_CACHE_TTL_HOURS,
} from "@/lib/config/config-values";
import { internalPath } from "@/lib/api/api-path";
import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsHero,
  DocsSection,
  DocsSubSection,
  DocsCallout,
  CodeBlock,
  DocsNextSteps,
  DocsPrerequisites,
  DocsRelated,
  DocsTable,
  DocsTabs,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

type EgressRow = {
  host: string;
  sent: string;
  blocked: string;
};

type KeyedEgressRow = EgressRow & { needs: string };

/**
 * The server's own outbound calls to fixed hosts, read off the code that makes
 * them (lib/scanner, lib/auth, lib/billing, lib/updater and the signup route).
 * The README links to #network-egress, so a host added to the code and not here
 * is a firewall rule an operator learns about from a failing feature.
 */
const EGRESS_EVERY_SCAN: EgressRow[] = [
  {
    host: "api.osv.dev",
    sent: "The package name and exact version of each client-side library the scanned page loads.",
    blocked:
      "The library check is recorded as not checked on that scan, never as clean.",
  },
  {
    host: "services.nvd.nist.gov",
    sent: "Vendor, product and version of server software the response headers disclosed, as a CPE match string, with a cap on lookups per scan. NVD_API_KEY goes in a header when you set one and raises the rate limit.",
    blocked:
      "That item's CVE status is unknown in the software inventory, not clean.",
  },
  {
    host: "www.cisa.gov",
    sent: "Nothing about the scan. It downloads the Known Exploited Vulnerabilities catalog, and only when a finding names a CVE. The catalog is cached in the database for the CVE_KEV_CACHE_TTL_HOURS setting.",
    blocked:
      "Findings come back without the in-the-wild flag. Nothing is marked as not exploited.",
  },
  {
    host: "api.first.org",
    sent: "The CVE ids the findings name, in one batched EPSS request. Scores are remembered in memory.",
    blocked: "Findings come back without an exploit probability score.",
  },
  {
    host: "dns.google and cloudflare-dns.com",
    sent: "The scanned domain name, asked over HTTPS for A, DNSKEY, DS and NSEC3PARAM records. The DNSSEC checks also ask for a TXT record under a throwaway random label of that domain, and for DANE, TLSA records at the names of up to four of its own mail servers. Both resolvers are asked every time.",
    blocked:
      "If neither answers, the DNSSEC checks report nothing rather than a failure.",
  },
  {
    host: "9.9.9.9 and 1.1.1.1",
    sent: "The scanned hostname, resolved through Quad9 and through a neutral resolver to see whether Quad9's threat feed blocks it. Plain DNS on port 53, not HTTPS.",
    blocked:
      "Quad9 shows as unavailable in the threat intelligence panel, never clean.",
  },
  {
    host: "data.iana.org and the registry it names",
    sent: "For the scam check: IANA's public list of domain registries is fetched with nothing about the site in it. The registry it names for that ending is then sent the site's domain name, to ask when it was registered.",
    blocked: "The domain's age shows as not checked, never as a good sign.",
  },
  {
    host: "urlhaus-api.abuse.ch",
    sent: "The scanned hostname and URLHAUS_AUTH_KEY, in a POST. abuse.ch refuses every request without a free Auth-Key, so with no key set nothing is sent and the panel shows URLhaus as needing a key.",
    blocked:
      "URLhaus shows as unavailable in the threat intelligence panel, never clean.",
  },
  {
    host: "*.s3.amazonaws.com and the regional S3 hosts, storage.googleapis.com, *.blob.core.windows.net",
    sent: "An anonymous listing request for each storage bucket or container the scanned page links to, up to the bucket probe cap. Only the bucket name the page itself names is in it.",
    blocked:
      "The check for publicly listable storage buckets gets no answer for that scan.",
  },
  {
    host: "*.firebaseio.com, *.firebasedatabase.app, firebasestorage.googleapis.com, *.digitaloceanspaces.com, *.wasabisys.com, *.backblazeb2.com, *.linodeobjects.com, *.vultrobjects.com, *.scw.cloud",
    sent: "An anonymous GET of a storage bucket or Firebase database the scanned page itself names, to see whether it is open or no longer exists. At most 5 per scan across these hosts and the S3 and Google Cloud Storage hosts above, and each request stays on the host the page named.",
    blocked:
      "The checks for open Firebase databases, buckets anyone can list on these providers and pages loading code from a deleted bucket get no answer for that scan.",
  },
];

const EGRESS_SUBDOMAIN_SOURCES: { host: string; what: string }[] = [
  { host: "crt.sh", what: "Certificate transparency log search." },
  { host: "api.certspotter.com", what: "Certificate transparency issuances." },
  { host: "api.hackertarget.com", what: "Host search." },
  { host: "api.subdomain.center", what: "Subdomain database." },
  { host: "rapiddns.io", what: "Passive DNS." },
  { host: "otx.alienvault.com", what: "AlienVault OTX passive DNS." },
  {
    host: "jldc.me",
    what: "The Anubis subdomain database. It redirects to jonlu.ca, and the redirect is followed after the destination passes the same private-address check as every other hop, so allow both names.",
  },
  { host: "urlscan.io", what: "Public scan search." },
  { host: "web.archive.org", what: "Wayback Machine URL index." },
];

const EGRESS_KEY_GATED: KeyedEgressRow[] = [
  {
    host: "webrisk.googleapis.com",
    needs: "WEB_RISK_API_KEY",
    sent: "The full scanned URL, path and query included, with the key.",
    blocked:
      "Google Web Risk shows as unavailable in the threat intelligence panel, never clean. With no key it is left out of that panel entirely.",
  },
  {
    host: "api.browserbase.com, and the debugging socket host it returns",
    needs: "BROWSERBASE_API_KEY and BROWSERBASE_PROJECT_ID",
    sent: "Session create and release calls with your project id, then the URL to open, sent over the debugging socket BrowserBase returns. Used by the View Page button, the opt-in scan screenshot and the browser sign-in of an authenticated scan.",
    blocked:
      "Those three fail. A scan without a screenshot or a browser sign-in does not use it.",
  },
  {
    host: "The AI endpoint",
    needs: "AI_BASE_URL or AI_PROVIDER, AI_MODEL, AI_API_KEY",
    sent: "What each feature works on: chat messages with the knowledge and scan data loaded for them, the finding being verified, the scan being summarized. Also whatever provider a user sets in their own AI settings.",
    blocked:
      "Chat, finding verification and audit summaries fail or are skipped. Scans do not depend on them.",
  },
  {
    host: "api.stripe.com",
    needs: "STRIPE_SECRET_KEY, with billing enabled",
    sent: "Customer, checkout, billing portal and subscription calls, which carry the account's email, name and chosen plan.",
    blocked:
      "Checkout and the other billing actions that call Stripe fail until it is reachable.",
  },
  {
    host: "challenges.cloudflare.com",
    needs: "TURNSTILE_SECRET_KEY and NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    sent: "The visitor's Turnstile token, your secret and the visitor's IP address, at signup, on the contact forms, in the link check, with a scam report and when a support ticket is created.",
    blocked:
      "Those forms cannot be submitted, because the check cannot pass without an answer from Cloudflare.",
  },
  {
    host: "discord.com",
    needs:
      "DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET; DISCORD_BOT_TOKEN and DISCORD_GUILD_ID for joining your server and badge roles",
    sent: "The OAuth code exchange, the user lookup and, with the bot token, the requests that add a user to your server when they ask for it and that give or take off the roles of their badges.",
    blocked:
      "Discord sign-in and Profile, Connections, Discord fail with an OAuth error. Password sign-in is unaffected.",
  },
  {
    host: "github.com and api.github.com",
    needs: "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET",
    sent: "The OAuth code exchange, the user and email lookups, and the repository API calls for the code scan, made with the user's own token.",
    blocked:
      "GitHub sign-in, linking and the repository scanner fail. Password sign-in is unaffected.",
  },
];

/** One troubleshooting row. The fix can hold a link to the section that fixes it. */
type TroubleshootingRow = {
  symptom: string;
  cause: string;
  fix: ReactNode;
};

function SectionLink({
  anchor,
  children,
}: {
  anchor: string;
  children: ReactNode;
}) {
  return (
    <a href={`#${anchor}`} className={LINK}>
      {children}
    </a>
  );
}

/**
 * First-run symptoms only. What goes wrong behind a proxy, with mail or with
 * Stripe is on /docs/self-hosting/production.
 */
const TROUBLESHOOTING_ROWS: TroubleshootingRow[] = [
  {
    symptom: "Container restarts after Schema version lines",
    cause: "DATABASE_URL or DATABASE_SSL wrong, or Postgres not healthy",
    fix: (
      <>
        <InlineCode>docker compose logs postgres</InlineCode>. On a
        provider&rsquo;s database, see{" "}
        <SectionLink anchor="managed-postgres">
          Using a managed PostgreSQL
        </SectionLink>
        .
      </>
    ),
  },
  {
    symptom: "Schema version mismatch on startup",
    cause: "The database is older than this build requires",
    fix: (
      <>
        <InlineCode>
          docker compose run --rm app node scripts/migrate/migrate.mjs
        </InlineCode>
        . Step 4 of{" "}
        <Link href="/docs/self-hosting/upgrades#upgrade" className={LINK}>
          Upgrade
        </Link>
        .
      </>
    ),
  },
  {
    symptom: "API_KEY_ENCRYPTION_KEY invalid",
    cause: "Not 64 hex chars, or unset",
    fix: (
      <>
        Generate one with <InlineCode>openssl rand -hex 32</InlineCode>, then{" "}
        <SectionLink anchor="env">Create .env</SectionLink>.
      </>
    ),
  },
  {
    symptom: "Build fails: TypeScript errors in lib/config",
    cause:
      "Renamed or removed a CONFIG_* constant that registry.ts or constants.ts still imports by name",
    fix: (
      <>
        Run <InlineCode>npm run typecheck</InlineCode>; the error points at the
        exact import site.{" "}
        <SectionLink anchor="clone">Clone and Configure</SectionLink> lists the
        constants to edit.
      </>
    ),
  },
  {
    symptom: "Cannot log in: Please verify your email",
    cause:
      "SMTP was set when the account was created, and the verification mail never arrived",
    fix: (
      <>
        One UPDATE statement fixes it, see{" "}
        <Link
          href="/docs/self-hosting/production#troubleshooting"
          className={LINK}
        >
          Going to production, Troubleshooting
        </Link>
        . Then fix or comment out the SMTP lines, see{" "}
        <SectionLink anchor="env">Create .env</SectionLink>.
      </>
    ),
  },
  {
    symptom: "Login succeeds but 2FA code never arrives",
    cause: "SMTP not configured",
    fix: (
      <>
        Set the SMTP lines, see{" "}
        <Link href="/docs/self-hosting/production#email" className={LINK}>
          Email (SMTP)
        </Link>
        . If you are already locked out, clear 2FA from the database, see{" "}
        <SectionLink anchor="locked-out">
          Locked out of your own instance
        </SectionLink>
        . <InlineCode>{internalPath("/auth/2fa/disable")}</InlineCode> needs a
        completed login and cannot help here.
      </>
    ),
  },
];

function TroubleshootingTable() {
  return (
    <DocsTable
      caption="First-run symptoms, their likely cause, and the fix"
      columns={[
        { key: "symptom", header: "Symptom" },
        { key: "cause", header: "Likely cause" },
        { key: "fix", header: "Fix" },
      ]}
      data={TROUBLESHOOTING_ROWS}
    />
  );
}

export default function SelfHostingPage() {
  return (
    <DocsBody page="self-hosting">
      {/* Here, not in app/docs/self-hosting/layout.tsx, which also wraps the
          production and upgrades pages. A JSON-LD block is data, not script,
          so it needs no CSP nonce. */}
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Docs", path: "/docs" },
          { name: "Self-Hosting Guide", path: "/docs/self-hosting" },
        ]}
      />
      <TechArticleStructuredData
        title="Self-Hosting Guide"
        description={`Run your own ${APP_NAME} instance under GPL-3.0. Covers the prebuilt image or your own build, environment configuration, the first start and the first admin.`}
        path="/docs/self-hosting"
      />
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Self-Hosting"
        description={`Run ${APP_NAME} on your own server with Docker, from the prebuilt image or your own build, to a first admin and a first scan. TLS, email, backups and upgrades are on the next two pages.`}
      />

      <DocsRelated
        app={
          <>
            <InlineCode>/signup</InlineCode> on your own address, then{" "}
            <InlineCode>/admin</InlineCode>
          </>
        }
        api={
          <>
            Once it runs, the{" "}
            <Link href="/docs/api/quickstart" className={LINK}>
              API quickstart
            </Link>{" "}
            works against your own base URL.
          </>
        }
        settings={
          <>
            <InlineCode>.env</InlineCode> and{" "}
            <InlineCode>lib/config/config-values.ts</InlineCode>, in{" "}
            <Link href="/docs/config" className={LINK}>
              Configuration
            </Link>
          </>
        }
      />

      <DocsSection id="overview" title="Overview">
        <p>
          The fastest path to running {APP_NAME} yourself: one Linux server with
          Docker, from the first command to a signed-in admin. For Kubernetes,
          multi-region, or bare-metal setups, adapt the same steps. What comes
          after a first run has its own pages:{" "}
          <Link href="/docs/self-hosting/production" className={LINK}>
            Going to production
          </Link>{" "}
          for TLS, email, Stripe and hardening, and{" "}
          <Link href="/docs/self-hosting/upgrades" className={LINK}>
            Backups, upgrades and rollback
          </Link>
          .
        </p>
        <DocsPrerequisites
          time="About 30 minutes if you already have Docker and a domain pointed at your server."
          need="A Linux server with Docker and Compose v2, git or curl, and a domain name for the real thing."
          costs="A server of the size under Hardware requirements. Nothing from the product."
        />
      </DocsSection>

      <DocsSection id="image-or-build" title="Prebuilt image or your own build">
        <p>
          The same compose file runs either one, so decide before you start.
          Next.js writes every <InlineCode>NEXT_PUBLIC_*</InlineCode> value into
          the browser bundle when the image is built, and setting one in{" "}
          <InlineCode>.env</InlineCode> afterwards cannot change a bundle that
          already exists. Your URL is the exception: the server reads{" "}
          <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> when it starts.
        </p>
        <DocsTabs
          group="self-host-path"
          label="Install type"
          tabs={[
            {
              id: "image",
              label: "Image",
              content: (
                <>
                  <p>
                    The GHCR image takes your URL when it starts: set{" "}
                    <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> in{" "}
                    <InlineCode>.env</InlineCode> and every page, link preview,
                    email, report and <InlineCode>sitemap.xml</InlineCode> names
                    your domain. What it cannot take is a Turnstile or Stripe
                    publishable key, so Turnstile and Stripe Checkout cannot
                    work on it. In return there is no build on your server, and
                    an upgrade is: edit the tag, pull, migrate, up. Take both
                    files from the release you want to run, then skip to{" "}
                    <a href="#env" className={LINK}>
                      Create .env
                    </a>
                    :
                  </p>
                  <CodeBlock
                    language="bash"
                    shell="host"
                    code={`curl -O https://raw.githubusercontent.com/${APP_REPO}/v${APP_VERSION}/docker-compose.yml
curl -O https://raw.githubusercontent.com/${APP_REPO}/v${APP_VERSION}/.env.example`}
                  />
                  <p>
                    From a release tag, never from <InlineCode>main</InlineCode>
                    . The compose file pins the image to its own version, and on{" "}
                    <InlineCode>main</InlineCode> that version can be one whose
                    image has not been published yet, which fails on{" "}
                    <InlineCode>manifest unknown</InlineCode> before anything
                    starts.
                  </p>
                </>
              ),
            },
            {
              id: "source",
              label: "Source",
              content: (
                <p>
                  Turnstile, Stripe Checkout, a support address or Discord
                  invite in the UI: any <InlineCode>NEXT_PUBLIC_*</InlineCode>{" "}
                  value but the URL needs{" "}
                  <InlineCode>docker compose up -d --build</InlineCode> from a
                  checkout. So do edits to{" "}
                  <InlineCode>lib/config/config-values.ts</InlineCode>. Start at{" "}
                  <a href="#clone" className={LINK}>
                    Clone and Configure
                  </a>
                  .
                </p>
              ),
            },
          ]}
        />
        <p>
          Which build-time values exist, and which a restart picks up, is in the{" "}
          <Link href="/docs/config#build-time-variables" className={LINK}>
            build-time and runtime table
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="hardware" title="Hardware Requirements">
        <DocsTable
          columns={[
            { key: "workload", header: "Workload" },
            { key: "cpu", header: "CPU" },
            { key: "ram", header: "RAM" },
            { key: "disk", header: "Disk" },
          ]}
          data={[
            {
              workload: "Demo / personal use",
              cpu: "1 vCPU",
              ram: "1 GB",
              disk: "20 GB",
            },
            {
              workload: "Small team (10 users)",
              cpu: "2 vCPU",
              ram: "2 GB",
              disk: "50 GB",
            },
            {
              workload: "Public SaaS (100s of users)",
              cpu: "4+ vCPU",
              ram: "8+ GB",
              disk: "200+ GB",
            },
          ]}
        />
        <p>
          <InlineCode>docker-compose.yml</InlineCode> caps the containers: the
          app at 1G of memory and 2 CPUs, Postgres at 512M and 1 CPU. On a
          bigger machine, raise <InlineCode>deploy.resources.limits</InlineCode>{" "}
          in that file or the extra capacity goes unused.
        </p>
        <p>
          The table is for running VulnRadar. Building it from source, with{" "}
          <InlineCode>npm run build</InlineCode> or{" "}
          <InlineCode>docker compose build</InlineCode>, needs more: a build
          peaks at about 4.5 GB of memory, so do it on a machine with 8 GB. On a
          smaller server, pull the prebuilt image, or build it on another
          machine.
        </p>
        <DocsCallout variant="info">
          A managed PostgreSQL (Neon, Supabase, RDS) is recommended over running
          your own DB. See{" "}
          <a
            href="#managed-postgres"
            className="text-primary underline-offset-2 hover:underline"
          >
            Using a managed PostgreSQL
          </a>{" "}
          for the compose setup.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="prerequisites" title="Prerequisites">
        <ul>
          <li>
            Linux server (Ubuntu 22.04+ recommended) or any host with Docker
          </li>
          <li>Docker 24+ and Docker Compose v2</li>
          <li>
            git for your own build, or curl for the prebuilt image, plus{" "}
            <InlineCode>openssl</InlineCode> to generate secrets. Nothing else
            goes on the host: Node and Postgres run in the containers.
          </li>
          <li>A domain name with DNS pointing to the server</li>
          <li>
            (Production) A reverse proxy (Caddy, Traefik, or nginx) for TLS
            termination
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="clone" title="Clone and Configure">
        <CodeBlock
          shell="host"
          language="bash"
          code={`git clone https://github.com/${APP_REPO}.git
cd vulnradar.dev

# Work from the release tag, never main, on a branch of your own.
git switch -c local-config v${APP_VERSION}

# Generate a 32-byte API encryption key (64 hex chars).
# Paste it into API_KEY_ENCRYPTION_KEY in the next step.
openssl rand -hex 32`}
        />
        <p>
          Edit <InlineCode>lib/config/config-values.ts</InlineCode> to set:
        </p>
        <CodeBlock
          language="typescript"
          code={`export const CONFIG_APP_NAME = "YourBrand Scanner";
export const CONFIG_APP_URL = "https://scanner.yourdomain.com";
export const CONFIG_APP_REPO = "yourname/your-repo";
export const CONFIG_DISCORD_INVITE_URL = ""; // optional

export const CONFIG_SUPPORT_EMAIL = "<your support address>";
export const CONFIG_LEGAL_EMAIL = "<your legal address>";
export const CONFIG_SECURITY_EMAIL = "<your security address>";
export const CONFIG_ENTERPRISE_EMAIL = "<your enterprise address>";
export const CONFIG_NOREPLY_EMAIL = "<your no-reply address>";`}
        />
        <p>If you don&apos;t want billing features, set:</p>
        <CodeBlock
          language="typescript"
          code={`export const CONFIG_BILLING_ENABLED = false;`}
        />
        <p>
          Commit the edit. An upgrade rebases this branch onto the next release
          tag, so your settings ride along instead of blocking the update.
        </p>
        <CodeBlock
          shell="host"
          language="bash"
          code={`git add lib/config/config-values.ts
git commit -m "Local configuration"`}
        />
        <p>
          Full reference on the{" "}
          <Link
            href="/docs/config"
            className="text-primary underline-offset-2 hover:underline"
          >
            Configuration
          </Link>{" "}
          page.
        </p>
      </DocsSection>

      <DocsSection id="env" title="Create .env">
        <DocsCallout variant="error" title="HTTPS required">
          <p>
            Put the app behind a reverse proxy (see{" "}
            <Link href="/docs/self-hosting/production#tls" className={LINK}>
              TLS
            </Link>
            ). Cookie flags (<InlineCode>secure</InlineCode>), CSP headers and
            the redirect of plain HTTP all assume HTTPS.
          </p>
        </DocsCallout>
        <CodeBlock shell="host" language="bash" code={`cp .env.example .env`} />
        <p>Fill in real values:</p>
        <CodeBlock
          shell="host"
          language="bash"
          code={`# Required. Generate each secret with: openssl rand -hex 32
POSTGRES_PASSWORD=<output of: openssl rand -hex 32>
API_KEY_ENCRYPTION_KEY=<output of: openssl rand -hex 32>
NEXT_PUBLIC_APP_URL=https://scanner.yourdomain.com

# ALLOW_INSECURE_HTTP=1  # only for a trusted LAN

# Optional: SMTP for transactional email. Leave these commented until you
# have working credentials (see the callout below).
# SMTP_HOST=smtp.yourdomain.com
# SMTP_PORT=587
# SMTP_USER=...
# SMTP_PASS=...
# SMTP_FROM=<an address on your domain>

# Optional: Discord OAuth
# DISCORD_CLIENT_ID=...
# DISCORD_CLIENT_SECRET=...
# DISCORD_BOT_TOKEN=...
# DISCORD_GUILD_ID=...

# Optional: Cloudflare Turnstile. Real keys only: any value in the site key
# puts a captcha on sign-up, and a placeholder's captcha can never pass.
# NEXT_PUBLIC_TURNSTILE_SITE_KEY=...
# TURNSTILE_SECRET_KEY=...

# Optional: Stripe (only if CONFIG_BILLING_ENABLED=true)
# STRIPE_SECRET_KEY=sk_live_...
# STRIPE_PUBLISHABLE_KEY=pk_live_...
# NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_...
# STRIPE_WEBHOOK_SECRET=whsec_...`}
        />
        <DocsCallout variant="warning" title="SMTP on/off changes sign-up">
          <p>
            With <InlineCode>SMTP_HOST</InlineCode>,{" "}
            <InlineCode>SMTP_USER</InlineCode> and{" "}
            <InlineCode>SMTP_PASS</InlineCode> set, the app believes it can send
            mail and every new account has to confirm its address before it can
            sign in. Nothing tests those values, so placeholders count: the mail
            never arrives and login refuses the account with &ldquo;Please
            verify your email before logging in.&rdquo; That includes the first
            account, which is your admin. With them unset, new accounts are
            verified as they are created. Already locked out? See{" "}
            <Link
              href="/docs/self-hosting/production#troubleshooting"
              className={LINK}
            >
              Going to production, Troubleshooting
            </Link>
            .
          </p>
        </DocsCallout>
        <DocsCallout variant="warning" title="No TLS yet?">
          <p>
            Uncomment <InlineCode>ALLOW_INSECURE_HTTP=1</InlineCode> to reach
            the app over plain HTTP. Without it every request redirects to an
            https port nothing is listening on. Traffic and the session cookie
            are then unencrypted, so use it only on a trusted network, and take
            it out once a proxy terminates TLS. Compose publishes the port on
            127.0.0.1 only, so reaching it from another machine also needs{" "}
            <InlineCode>HOST_BIND=0.0.0.0</InlineCode>.
          </p>
        </DocsCallout>
        <p>
          After any later edit to <InlineCode>.env</InlineCode>, apply it with{" "}
          <InlineCode>docker compose up -d app</InlineCode>: restart reuses the
          container&rsquo;s old environment; up -d recreates it with the new
          .env.
        </p>
        <p>
          There is no <InlineCode>DATABASE_URL</InlineCode> to fill in here.
          docker-compose builds it for the bundled Postgres from{" "}
          <InlineCode>POSTGRES_USER</InlineCode>,{" "}
          <InlineCode>POSTGRES_PASSWORD</InlineCode> and{" "}
          <InlineCode>POSTGRES_DB</InlineCode>, and sets it on the app service,
          where it wins over anything in <InlineCode>.env</InlineCode>. The
          password goes into that URL as-is, which is why the example uses hex:
          an <InlineCode>@</InlineCode>, <InlineCode>/</InlineCode> or{" "}
          <InlineCode>:</InlineCode> in it breaks the connection string.
          Postgres only reads <InlineCode>POSTGRES_PASSWORD</InlineCode> the
          first time it initialises its volume, so changing it later does not
          change the database&rsquo;s password; set it before the first{" "}
          <InlineCode>docker compose up</InlineCode>.
        </p>
        <p>
          GitHub and Discord sign-in only work once the provider has this
          instance&rsquo;s callback URL registered, character for character. The
          addresses to register, and how the app decides what its own address is
          behind a proxy, are in{" "}
          <Link
            href="/docs/config#oauth-redirect-uris"
            className="text-primary underline-offset-2 hover:underline"
          >
            Configuration, OAuth redirect URIs
          </Link>
          .
        </p>
        <DocsCallout
          variant="info"
          title="Configured Google sign-in before 4.0?"
        >
          <p>
            Google sign-in was removed in 4.0.{" "}
            <InlineCode>GOOGLE_CLIENT_ID</InlineCode> and{" "}
            <InlineCode>GOOGLE_CLIENT_SECRET</InlineCode> are no longer read:
            the app starts with them set and logs one warning, and you can
            delete them. Accounts that only ever signed in with Google keep
            their scans and settings; when email is configured, each gets one
            email with a link to set a password, and Forgot password on the
            sign-in page sends the same link. Without SMTP nothing is sent, so
            see the{" "}
            <Link
              href="/docs/self-hosting/upgrades#breaking-4-0"
              className={LINK}
            >
              breaking changes
            </Link>{" "}
            before you upgrade. Once nothing else uses it, the OAuth client in
            Google Cloud can be deleted too.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="docker" title="docker-compose">
        <p>
          The default <InlineCode>docker-compose.yml</InlineCode> provisions
          Postgres and the app container, each with a healthcheck, and the app
          waits for Postgres to report healthy before it starts. The app reads{" "}
          <InlineCode>.env</InlineCode> via <InlineCode>env_file</InlineCode>,
          so every variable in that file reaches the container; the values
          compose derives itself, such as the in-network database URL, are set
          on the service and take precedence.
        </p>
        <DocsCallout variant="info">
          Lock the file down (<InlineCode>chmod 600 .env</InlineCode>, outside
          any web root); the app reads plain environment variables only.
        </DocsCallout>

        <DocsSubSection
          id="managed-postgres"
          title="Using a managed PostgreSQL"
        >
          <p>
            Because compose sets <InlineCode>DATABASE_URL</InlineCode> itself,
            putting your provider&rsquo;s URL in <InlineCode>.env</InlineCode>{" "}
            does nothing on its own: the app keeps talking to the bundled
            database. The repository ships{" "}
            <InlineCode>docker-compose.managed-db.yml</InlineCode> for this. It
            hands the app your <InlineCode>DATABASE_URL</InlineCode>, turns SSL
            on by default, and moves the bundled Postgres behind a profile so it
            does not start. Add to <InlineCode>.env</InlineCode>:
          </p>
          <CodeBlock
            shell="host"
            language="bash"
            code={`DATABASE_URL=postgresql://user:password@your-db-host:5432/vulnradar
DATABASE_SSL=true
# DATABASE_SSL_CA="-----BEGIN CERTIFICATE-----\\n...\\n-----END CERTIFICATE-----"

# Compose reads this from .env, so every command below uses both files.
COMPOSE_FILE=docker-compose.yml:docker-compose.managed-db.yml`}
          />
          <p>
            With <InlineCode>DATABASE_SSL=true</InlineCode> the app and the db
            scripts verify the certificate and ignore any TLS setting in the
            URL, such as <InlineCode>sslmode</InlineCode>. A URL that sets{" "}
            <InlineCode>sslcert</InlineCode> or <InlineCode>sslkey</InlineCode>{" "}
            is refused at startup. On a source install the database commands
            read <InlineCode>.env.local</InlineCode> and then{" "}
            <InlineCode>.env</InlineCode>, and a variable already set in the
            shell wins over both. Keep the <InlineCode>POSTGRES_*</InlineCode>{" "}
            lines from <InlineCode>.env.example</InlineCode>, since the base
            file still names them. This needs Docker Compose 2.24 or newer.
            Check what compose will actually run with{" "}
            <InlineCode>docker compose config --services</InlineCode>, which
            should list <InlineCode>app</InlineCode> and not{" "}
            <InlineCode>postgres</InlineCode>.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="start" title="Start the Stack">
        <DocsTabs
          group="self-host-path"
          label="Install type"
          tabs={[
            {
              id: "image",
              label: "Image",
              content: (
                <CodeBlock
                  language="bash"
                  shell="host"
                  code={`docker compose up -d
docker compose logs -f app   # watch startup`}
                />
              ),
            },
            {
              id: "source",
              label: "Source",
              content: (
                <CodeBlock
                  language="bash"
                  shell="host"
                  code={`# From the checkout, so your edits are built in
docker compose up -d --build
docker compose logs -f app   # watch startup`}
                />
              ),
            },
          ]}
        />
        <p>
          <InlineCode>--build</InlineCode> matters on a source checkout. The
          compose file names both the published image and a build context, and
          when both are present a plain{" "}
          <InlineCode>docker compose up</InlineCode> pulls the published image
          rather than building yours. That image was built from upstream&rsquo;s{" "}
          <InlineCode>config-values.ts</InlineCode> with no{" "}
          <InlineCode>NEXT_PUBLIC_*</InlineCode> values, so the edits from the
          previous steps would silently not be there.
        </p>
        <p>
          On boot, <InlineCode>instrumentation.ts</InlineCode> checks the schema
          version, then calls <InlineCode>apply-boot-schema</InlineCode> (
          <InlineCode>lib/database/boot/apply-boot-schema.ts</InlineCode>),
          which runs the idempotent{" "}
          <InlineCode>CREATE ... IF NOT EXISTS</InlineCode> statements in{" "}
          <InlineCode>lib/database/schema/</InlineCode> for every table. On an
          empty database the version check stamps the{" "}
          <InlineCode>vulnradar_schema_meta</InlineCode> row first, at schema v
          {MIN_SCHEMA_VERSION}. A database that has tables but no recorded
          version is not touched: the app prints a SCHEMA VERSION NOT SET box
          and exits, and{" "}
          <InlineCode>node scripts/migrate/migrate.mjs</InlineCode> is what
          records one. Look for{" "}
          <InlineCode>Database schema verified successfully</InlineCode> in the
          logs.
        </p>

        <DocsSubSection id="health" title="Health check">
          <p>
            <InlineCode>GET {FROZEN.HEALTH}</InlineCode> answers one question:
            can this process serve traffic right now. It needs no credentials.
            The image&rsquo;s HEALTHCHECK and the compose healthcheck both call
            it, and it is the address to give a load balancer. Anything but a
            200 means take the instance out of rotation. Before 4.0.0 it was{" "}
            <InlineCode>{V3_ADDRESSES.HEALTH}</InlineCode>, which still answers
            until API v3 retires: move a probe you wrote yourself.{" "}
            <InlineCode>{FROZEN.API_HEALTH}</InlineCode> is a different thing,
            the API versions for installed clients, rate limited and cached, so
            never point a probe at it.
          </p>
          <CodeBlock
            shell="host"
            language="bash"
            code={`curl -i http://127.0.0.1:3000${FROZEN.HEALTH}`}
          />
          <CodeBlock
            language="json"
            code={`{
  "status": "ok",
  "version": "${APP_VERSION}",
  "uptime_s": 86412,
  "database": {
    "connected": true,
    "latency_ms": 4,
    "schema_version": "${MIN_SCHEMA_VERSION}",
    "schema_required": "${MIN_SCHEMA_VERSION}",
    "schema_ok": true,
    "missing_tables": [],
    "pool": { "total": 2, "idle": 2, "waiting": 0, "max": 10 }
  }
}`}
          />
          <DocsTable
            caption="What each health status means"
            columns={[
              { key: "status", header: "status" },
              { key: "http", header: "HTTP" },
              { key: "meaning", header: "Meaning" },
            ]}
            data={[
              {
                status: "ok",
                http: "200",
                meaning: `The database answered, its schema is at least v${MIN_SCHEMA_VERSION} and every required table exists.`,
              },
              {
                status: "degraded",
                http: "503",
                meaning:
                  "The database answered, but its schema is older than this build needs or a required table is missing (named in database.missing_tables). Run node scripts/migrate/migrate.mjs.",
              },
              {
                status: "unhealthy",
                http: "503",
                meaning: `The database probe timed out after ${CONFIG_DB_HEALTHCHECK_TIMEOUT_MS / 1000} seconds or failed outright. database.connected is false. The driver's error text is logged, not returned.`,
              },
            ]}
          />
          <p>
            A probe must never read a healthy deployment as down, so two things
            that gate everything else skip this endpoint. Maintenance mode does
            not cover it, whether you switched it on in the admin panel or with
            the <InlineCode>MAINTENANCE_MODE</InlineCode> environment variable,
            so an orchestrator does not restart the container in a loop for as
            long as maintenance lasts. And the redirect of plain-HTTP requests
            to HTTPS does not apply, because a probe connects directly over HTTP
            and a redirect to a TLS port nothing listens on would fail every
            check. The answer is never cached; the response carries{" "}
            <InlineCode>Cache-Control: no-store</InlineCode>.
          </p>
          <DocsCallout variant="info" title="/api/version is not a probe">
            <p>
              It asks GitHub for the newest release and caches the answer for an
              hour, and it never touches the database. It answers 200 with the
              database up, down or half migrated, so it cannot tell you whether
              the app works. Use <InlineCode>{FROZEN.HEALTH}</InlineCode> for
              anything that restarts or reroutes.
            </p>
          </DocsCallout>
        </DocsSubSection>

        <DocsSubSection id="api-v3-sunset" title="Retiring API v3 (optional)">
          <p>
            The move to API v4 keeps every v3 URL answering for six calendar
            months after the release, so your own scripts and CI jobs have time
            to move. During that window each v3 answer carries{" "}
            <InlineCode>Deprecation</InlineCode>,{" "}
            <InlineCode>Sunset</InlineCode> and <InlineCode>Link</InlineCode>{" "}
            headers that name the date and the v4 address to use instead.
          </p>
          <p>
            Nothing on your instance is switched off unless you ask for it. Set{" "}
            <InlineCode>API_V3_SUNSET_ENFORCE=true</InlineCode> in{" "}
            <InlineCode>.env</InlineCode> and run{" "}
            <InlineCode>docker compose up -d app</InlineCode>, and a v3 call to
            a public operation answers <InlineCode>410</InlineCode> in the short
            brownout windows before the Sunset date and for good after it. Leave
            it out and v3 keeps answering. Either way the permanent URLs, such
            as the health check above, never retire. The old v3 addresses they
            had before 4.0.0 do retire with v3: see{" "}
            <Link
              href="/docs/self-hosting/upgrades#moved-addresses"
              className="text-primary underline-offset-2 hover:underline"
            >
              addresses that moved
            </Link>{" "}
            for what to change first.
          </p>
        </DocsSubSection>

        <DocsSubSection id="operations" title="Common operations">
          <DocsTable
            caption="Everyday docker compose commands"
            columns={[
              { key: "task", header: "Task" },
              { key: "command", header: "Command" },
            ]}
            data={[
              { task: "Tail logs", command: "docker compose logs -f app" },
              { task: "Stop (keep data)", command: "docker compose down" },
              {
                task: "Full reset (drop volumes)",
                command: "docker compose down -v",
              },
              {
                task: "Apply a .env change",
                command: "docker compose up -d app",
              },
              {
                task: "Restart only the app (does not reload .env)",
                command: "docker compose restart app",
              },
              {
                task: "Open a psql shell",
                command:
                  "docker compose exec postgres psql -U vulnradar -d vulnradar",
              },
            ]}
          />
          <p>
            Moving to a new version is more than a pull: follow{" "}
            <Link href="/docs/self-hosting/upgrades#upgrade" className={LINK}>
              Upgrade
            </Link>
            . From 3.9, start with{" "}
            <Link
              href="/docs/self-hosting/upgrades#upgrade-3-9"
              className={LINK}
            >
              Upgrading from 3.9 to 4.0
            </Link>
            , which covers the in-place and the side-by-side path and every
            change you have to act on.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="admin" title="First Admin User">
        <p>
          The first account created on a fresh instance is given the{" "}
          <InlineCode>super_admin</InlineCode> role automatically, so signing up
          is all it takes to get an admin account.
        </p>
        <ol>
          <li>
            Visit <InlineCode>https://scanner.yourdomain.com/signup</InlineCode>{" "}
            and create an account. The schema creates itself the first time the
            app boots, with or without Docker, so there is nothing to run first.
            <InlineCode>
              node scripts/create-fresh-db/create-fresh-db.mjs
            </InlineCode>{" "}
            is the side-by-side clone tool, not a first-time setup step.
          </li>
          <li>
            Nothing to run for the first account. Do not run an{" "}
            <InlineCode>UPDATE users SET role = &apos;admin&apos;</InlineCode>{" "}
            against it: <InlineCode>admin</InlineCode> is a lower level than{" "}
            <InlineCode>super_admin</InlineCode>, so that demotes the account,
            and no screen in the product can put it back. A restart can, see the
            note below the list.
            <CodeBlock
              language="sql"
              code={`-- Only for promoting a LATER account, never the first one:
UPDATE users
SET role = 'admin'
WHERE email = '<your-email>';`}
            />
          </li>
          <li>
            Sign out and back in. The <InlineCode>/admin</InlineCode> route is
            now accessible.
          </li>
          <li>
            Open <InlineCode>/admin</InlineCode>, go to Settings, and set your
            rate limits, feature flags, billing limits, and retention windows
            there instead of editing{" "}
            <InlineCode>lib/config/config-values.ts</InlineCode> for anything
            that page covers. Those changes take effect for every running
            instance within about 30 seconds, no rebuild or restart needed.
            <InlineCode>config-values.ts</InlineCode> is still where you edit
            the app name, branding, and SEO metadata, since those are baked into
            the build.
          </li>
          <li>
            Run a first scan. Open <InlineCode>/</InlineCode>, paste a URL you
            are allowed to scan and press Scan: the result opens in the browser.
            The{" "}
            <Link href="/docs/api/quickstart" className={LINK}>
              API quickstart
            </Link>{" "}
            does the same with a key.
          </li>
        </ol>
        <DocsCallout variant="info">
          Full reference on which settings live where:{" "}
          <Link
            href="/docs/config#admin-settings"
            className="text-primary underline-offset-2 hover:underline"
          >
            Configuration → Admin Settings Page
          </Link>
          .
        </DocsCallout>
        <DocsCallout
          variant="warning"
          title="A restart re-promotes the lowest-id verified account"
        >
          <p>
            On every boot, if no account at all holds{" "}
            <InlineCode>super_admin</InlineCode>, the app promotes the account
            with the lowest id that is verified and not disabled, and records it
            in the audit log. That is normally the first one ever registered. If
            no account qualifies, nobody is promoted. It is the way back for a
            first account you demoted by mistake, and it is also why you cannot
            retire the last super admin by editing the role: the next restart
            hands the role to whoever qualifies with the lowest id then. While
            any account holds <InlineCode>super_admin</InlineCode> the check
            does nothing.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="network-egress" title="Network egress">
        <p>
          What your server calls, read off the code that calls it: the fixed
          hosts below, plus the addresses you configure yourself. It is the
          server&rsquo;s traffic only. What a visitor&rsquo;s browser loads is a
          separate list, set by the Content-Security-Policy in{" "}
          <InlineCode>middleware.ts</InlineCode> and never relayed through your
          server. Everything is HTTPS on port 443 unless the row says otherwise.
        </p>
        <p>
          None of these lookups has an off switch. A key-gated one is off until
          you set its key; the rest you stop by blocking the host. Either way
          the scan does not claim a clean result for something it could not look
          up, and the last column says what shows instead.
        </p>

        <DocsSubSection title="On every scan, with no key">
          <p>
            The host-based lookups are skipped when the target is a raw IP
            address or a private hostname. Each call carries its own timeout, so
            a blocked host costs the scan seconds, not a failure.
          </p>
          <DocsTable
            caption="Outbound calls made on a scan, with no key needed"
            columns={[
              { key: "host", header: "Host" },
              { key: "sent", header: "What is sent", className: "w-1/2" },
              { key: "blocked", header: "If it is blocked" },
            ]}
            data={EGRESS_EVERY_SCAN}
          />
        </DocsSubSection>

        <DocsSubSection title="When the subdomain cache is cold">
          <p>
            A scan of a domain whose cached subdomain list is older than{" "}
            {CONFIG_SUBDOMAIN_CACHE_TTL_HOURS} hours (the{" "}
            <InlineCode>SUBDOMAIN_CACHE_TTL_HOURS</InlineCode> setting), and
            every press of Discover on a cold cache, asks these nine free
            sources for the domain&rsquo;s subdomains. Each is sent only the
            registrable domain. The scan does not wait for them: the sweep runs
            in the background, and the next scan of that domain reads the cached
            result and calls none of them. A blocked source contributes no
            hosts. The others and the DNS brute force still run, so you get a
            shorter list, not an error.
          </p>
          <DocsTable
            caption="Passive subdomain sources"
            columns={[
              { key: "host", header: "Host" },
              { key: "what", header: "What it is", className: "w-full" },
            ]}
            data={EGRESS_SUBDOMAIN_SOURCES}
          />
        </DocsSubSection>

        <DocsSubSection title="At password signup">
          <DocsTable
            caption="Outbound calls made when someone signs up"
            columns={[
              { key: "host", header: "Host" },
              { key: "sent", header: "What is sent", className: "w-1/2" },
              { key: "blocked", header: "If it is blocked" },
            ]}
            data={[
              {
                host: "www.gravatar.com",
                sent: "A HEAD request carrying the MD5 hash of the new user's lowercased email, to see whether a Gravatar picture exists. It runs in the background and has no setting.",
                blocked:
                  "Ignored silently. The account simply gets no Gravatar picture.",
              },
            ]}
          />
        </DocsSubSection>

        <DocsSubSection title="Only when you set a key">
          <p>
            Each of these stays idle until the variable in the second column is
            set, so a deployment that sets none of them makes none of these
            calls.
          </p>
          <DocsTable
            caption="Outbound calls that need a key or a client id"
            columns={[
              { key: "host", header: "Host" },
              { key: "needs", header: "Needs" },
              { key: "sent", header: "What is sent", className: "w-1/3" },
              { key: "blocked", header: "If it is blocked" },
            ]}
            data={EGRESS_KEY_GATED}
          />
        </DocsSubSection>

        <DocsSubSection title="Version check and updates">
          <DocsTable
            caption="Outbound calls that check for a newer release"
            columns={[
              { key: "host", header: "Host" },
              { key: "sent", header: "What is sent", className: "w-1/2" },
              { key: "blocked", header: "If it is blocked" },
            ]}
            data={[
              {
                host: "api.github.com",
                sent: `A GET for the latest release of ${APP_REPO}, the repository this build was configured with, so a fork that changes CONFIG_APP_REPO asks about its own. Nothing about your instance is in the request. It is made once at startup (5 second limit), when /api/version is hit (cached for an hour), and when an admin opens the Updater, which also downloads the release files from the URLs that response names.`,
                blocked:
                  "Startup carries on. /api/version answers with status unknown, and the Updater shows no latest version and cannot install one.",
              },
            ]}
          />
        </DocsSubSection>

        <DocsSubSection title="Addresses you choose">
          <p>
            These are not fixed hosts, so no list can name them. Open the ones
            you use.
          </p>
          <ul>
            <li>
              <InlineCode>DATABASE_URL</InlineCode> (Postgres, port 5432 unless
              you changed it) and <InlineCode>SMTP_HOST</InlineCode> with{" "}
              <InlineCode>SMTP_PORT</InlineCode> for your mail relay.
            </li>
            <li>
              <InlineCode>BACKUP_OFFSITE_UPLOAD_URL</InlineCode>, which receives
              each finished backup in a PUT.
            </li>
            <li>
              The admin alert webhook URL setting (Admin, Settings, Advanced),
              which receives a POST for critical system events: Slack and
              Discord URLs get a chat message, and any other URL gets the signed
              JSON body.
            </li>
            <li>
              The Staff SSO issuer URL setting, and the token and key endpoints
              its discovery document names.
            </li>
            <li>
              Your users&rsquo; webhook URLs, which get a POST when a scan
              completes, and the sites they scan, which are fetched by design.
            </li>
          </ul>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="troubleshooting" title="Troubleshooting">
        <TroubleshootingTable />
        <p>
          Behind a proxy, with mail or with Stripe, the symptoms are on{" "}
          <Link
            href="/docs/self-hosting/production#troubleshooting"
            className={LINK}
          >
            Going to production
          </Link>
          . For a scan that fails rather than an install, see{" "}
          <Link href="/docs/troubleshooting" className={LINK}>
            Troubleshooting scans
          </Link>
          .
        </p>

        <DocsSubSection id="locked-out" title="Locked out of your own instance">
          <p>
            The app has no self-service escape from a second factor you cannot
            receive.{" "}
            <InlineCode>POST {internalPath("/auth/2fa/disable")}</InlineCode>{" "}
            calls <InlineCode>getSession()</InlineCode> and 401s without one,
            and an account stopped at the 2FA prompt has no session yet: the
            interim state is a separate signed token, not a session cookie. The
            only recovery is from outside the app, against the database.
          </p>
          <CodeBlock
            shell="host"
            language="bash"
            code={`# Clear the second factor for one account. Run against your database,
# e.g. docker compose exec postgres psql -U vulnradar -d vulnradar
UPDATE users
   SET totp_enabled = false,
       two_factor_method = NULL,
       totp_secret = NULL,
       backup_codes = NULL
 WHERE email = '<your-email>';`}
          />
          <p>
            The user can sign in with their password afterwards and re-enrol.
            Nothing else about the account changes.
          </p>
          <DocsCallout variant="warning" title="db:repair-2fa is not this">
            <p>
              <InlineCode>
                node scripts/maintenance/db-repair-2fa.mjs
              </InlineCode>{" "}
              only touches rows that{" "}
              <InlineCode>
                node scripts/maintenance/db-diagnose-2fa.mjs
              </InlineCode>{" "}
              proves are corrupt, such as{" "}
              <InlineCode>totp_enabled = true</InlineCode> with no secret. A
              healthy row whose email simply cannot be delivered is not corrupt,
              so the repair script will report nothing to do. Use the SQL above.
            </p>
          </DocsCallout>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/self-hosting/production",
              label: "Going to production",
              reason:
                "TLS behind a proxy, email, Stripe, AI providers and the hardening checklist.",
            },
            {
              href: "/docs/self-hosting/upgrades",
              label: "Backups, upgrades and rollback",
              reason:
                "Take a backup you have restored once, before the first upgrade needs it.",
            },
            {
              href: "/docs/config",
              label: "Configuration",
              reason: "Every setting, and which layer it belongs to.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
