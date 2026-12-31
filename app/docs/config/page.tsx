import Link from "next/link";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsHero,
  DocsSection,
  DocsSubSection,
  DocsCallout,
  CodeBlock,
  DocsTable,
  InlineCode,
} from "@/components/docs";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";
import {
  SETTINGS_TABS,
  FIELDS_BY_GROUP,
} from "@/components/admin/features/settings-registry-utils";
import { AI_MODEL_CATALOG } from "@/lib/ai/model-catalog";
import { KNOWN_PROVIDER_BASE_URLS } from "@/lib/ai/provider";
import { APP_NAME, TOTAL_CHECKS_LABEL } from "@/lib/config/constants";
import { apiPath, internalPath } from "@/lib/api/api-path";
import { FROZEN } from "@/lib/api/frozen-paths";
import {
  CONFIG_API_CURRENT_VERSION,
  CONFIG_API_SUPPORTED_VERSIONS,
  CONFIG_BILLING_FREE_RETENTION,
  CONFIG_BILLING_PRO_RETENTION,
  CONFIG_BILLING_TEAM_RETENTION,
  CONFIG_BILLING_BUSINESS_RETENTION,
  CONFIG_BILLING_PLAN_CHANGES_EFFECTIVE_DATE,
  CONFIG_CRAWL_SCAN_TIMEOUT_SECONDS,
} from "@/lib/config/config-values";
import { BUILD_TIME_VARIABLES } from "./build-time-variables";
import { SettingsTables, type SettingsGroup } from "./settings-tables";

/** Build-tier keys, counted from the registry rather than restated. The three
 *  numbers in the prose below were hand-written and had no way to notice a new
 *  SOCIAL_* or SEO_* entry landing beside them. */
const BUILD_TIER_KEYS = Object.entries(SETTINGS_REGISTRY)
  .filter(([, def]) => def.tier === "build")
  .map(([key]) => key);
const BUILD_TIER_SOCIAL_COUNT = BUILD_TIER_KEYS.filter((k) =>
  k.startsWith("SOCIAL_"),
).length;
const BUILD_TIER_SEO_COUNT = BUILD_TIER_KEYS.filter((k) =>
  k.startsWith("SEO_"),
).length;

/**
 * The anchor of each generated settings group, one per tab of the admin
 * Settings page. They are written out rather than derived because they are
 * entries in the page's table of contents (components/docs/toc/config.ts), and
 * tests/app/docs/config-page.test.ts fails when a registry group has no row
 * here. The prefix is there because "Rate Limits" would otherwise collide with
 * the Layer 1 #rate-limits section.
 */
const SETTINGS_GROUP_IDS = [
  { id: "settings-operations", group: "Operations" },
  { id: "settings-general", group: "General" },
  { id: "settings-social", group: "Social" },
  { id: "settings-branding", group: "Branding" },
  { id: "settings-seo", group: "SEO" },
  { id: "settings-features", group: "Features" },
  { id: "settings-billing", group: "Billing" },
  { id: "settings-referrals", group: "Referrals" },
  { id: "settings-rate-limits", group: "Rate Limits" },
  { id: "settings-scanning", group: "Scanning" },
  { id: "settings-authentication", group: "Authentication" },
  { id: "settings-ai", group: "AI" },
  { id: "settings-demo", group: "Demo" },
  { id: "settings-advanced", group: "Advanced" },
];

/** What the filter island renders: the registry's rows, one group at a time. */
const SETTINGS_GROUPS: SettingsGroup[] = SETTINGS_GROUP_IDS.map(
  ({ id, group }) => ({
    id,
    title: group,
    rows: (FIELDS_BY_GROUP[group] ?? []).map(([key, def]) => ({
      setting: key,
      label: def.label,
      tier: def.tier === "build" ? "Build" : "Runtime",
      type: def.type,
      default: String(def.default),
      description:
        def.tier === "runtime" ? `${def.help} Env var: ${key}.` : def.help,
    })),
  }),
);

export default function ConfigPage() {
  return (
    <DocsBody page="config">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Configuration"
        description={`${APP_NAME} uses a two-layer config model: non-secret tunables live in TypeScript source, secrets live in your environment. Here's how it all fits together.`}
      />

      <DocsSection id="overview" title="Overview">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          {APP_NAME} has a two-layer configuration model designed to keep
          secrets out of source code while making non-secret deployment settings
          easy to customize for self-hosters.
        </p>
        <DocsTable
          caption="Where each kind of value lives and how to change it"
          columns={[
            { key: "kind", header: "Kind of value" },
            { key: "change", header: "How to change it" },
          ]}
          data={[
            {
              kind: "Build tier: app name, branding, SEO",
              change:
                "Edit lib/config/config-values.ts or set the NEXT_PUBLIC_* build arg, then rebuild.",
            },
            {
              kind: "Runtime tier: rate limits, feature flags, billing, timeouts",
              change:
                "Admin > Settings, or a bare-key env var such as RATE_LIMIT_LOGIN_ATTEMPTS=10. The database value wins.",
            },
            {
              kind: "The deployment's own URL",
              change:
                "NEXT_PUBLIC_APP_URL or APP_URL in .env, then recreate the container. No rebuild.",
            },
            {
              kind: "Secrets: database URL, encryption keys, SMTP, OAuth, Stripe secret key",
              change: ".env",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="quick-reference" title="Quick Reference">
        <DocsTable
          columns={[
            { key: "what", header: "What you want to change" },
            { key: "where", header: "Where" },
            { key: "build", header: "Needs a source build" },
          ]}
          data={[
            {
              what: "App name, emails, branding, SEO",
              where:
                "lib/config/config-values.ts (or the NEXT_PUBLIC_* env var named in the field's help), then rebuild. Saving these in Admin -> Settings records the value but does not change what the app renders.",
              build: "Yes",
            },
            {
              what: "Your own domain",
              where:
                ".env as NEXT_PUBLIC_APP_URL (or APP_URL), then docker compose up -d app, or restart the server.",
              build: "No",
            },
            {
              what: "Who operates the instance, the DMCA agent, the hosting credit",
              where:
                ".env as OPERATOR_NAME and the names beside it, then docker compose up -d app, or restart the server.",
              build: "No",
            },
            {
              what: "Rate limits, feature flags, billing plans, retention",
              where:
                "Admin -> Settings (takes effect within ~30s, no restart). Falls back to lib/config/config-values.ts.",
              build: "No",
            },
            {
              what: "Database URL, API encryption key, Stripe secret keys",
              where: ".env (or docker-compose.yml env)",
              build: "No",
            },
            {
              what: "SMTP credentials, Discord OAuth",
              where: ".env",
              build: "No",
            },
            {
              what: "Turnstile",
              where:
                ".env as NEXT_PUBLIC_TURNSTILE_SITE_KEY, then docker compose build app or npm run build.",
              build: "Yes",
            },
            {
              what: "Stripe checkout",
              where:
                ".env as NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY, then docker compose build app or npm run build.",
              build: "Yes",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="architecture" title="Architecture">
        <CodeBlock
          language="text"
          code={`lib/config/
├── config-values.ts        ← SOURCE OF TRUTH (raw CONFIG_* constants)
├── registry.ts             ← SETTINGS_REGISTRY: type, bounds, admin tab, tier
├── runtime-config.ts       ← Resolver for runtime-tier keys:
│                             database ?? environment ?? default
├── constants.ts            ← Re-exports + derived route/error maps
├── client-constants.ts     ← Client-safe subset (no server-only values)
├── env.ts                  ← Zod validation of required env vars at boot
├── brand.ts                ← Logo, colours, and other branding derivations
├── check-stats.generated.ts← Generated check counts (npm run checks:compile)
└── public-paths.ts         ← Middleware public-path allowlist`}
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          <strong className="text-foreground">Single source of truth:</strong>{" "}
          <InlineCode>lib/config/config-values.ts</InlineCode> exports raw{" "}
          <InlineCode>CONFIG_*</InlineCode> constants.{" "}
          <InlineCode>registry.ts</InlineCode> classifies each one into a{" "}
          <strong className="text-foreground">runtime</strong> or{" "}
          <strong className="text-foreground">build</strong> tier. A runtime key
          is read through <InlineCode>runtime-config.ts</InlineCode> on every
          use, which resolves it as database <InlineCode>??</InlineCode>{" "}
          environment <InlineCode>??</InlineCode> shipped default. A build key
          is compiled in: the running app reads the{" "}
          <InlineCode>CONFIG_*</InlineCode> constant (or its{" "}
          <InlineCode>NEXT_PUBLIC_*</InlineCode> env override) and never looks
          at the database row at all. Everything else (derived objects, route
          maps, client-safe subsets) is built from that. Edit{" "}
          <InlineCode>config-values.ts</InlineCode> to change any shipped
          default; use the admin Settings tab to change a <em>runtime-tier</em>{" "}
          value on a running deployment.
        </p>
      </DocsSection>

      <DocsSection id="layer-1" title="Layer 1: Static App Config">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Edit <InlineCode>lib/config/config-values.ts</InlineCode> to change
          the shipped default for any of these. What that edit costs you depends
          on the setting&rsquo;s tier. General, Social, Branding, and SEO values
          are build tier: editing the constant (or the{" "}
          <InlineCode>NEXT_PUBLIC_*</InlineCode> env var named in the
          field&rsquo;s help text) and rebuilding is the{" "}
          <strong className="text-foreground">only</strong> way to change them.
          Most of the rest (rate limits, feature flags, billing, scan timeouts,
          auth windows, and more) are runtime tier and can also be overridden
          without touching source, from the{" "}
          <a
            href="#admin-settings"
            className="text-primary underline-offset-2 hover:underline"
          >
            Admin Settings Page
          </a>{" "}
          below.
        </p>

        <DocsSubSection id="app-metadata" title="App metadata">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_APP_NAME</InlineCode>: Display name (default:{" "}
              <InlineCode>VulnRadar</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_APP_SLUG</InlineCode>: URL-safe slug
            </li>
            <li>
              <InlineCode>CONFIG_APP_VERSION</InlineCode>: Public version string
            </li>
            <li>
              <InlineCode>CONFIG_MIN_SCHEMA_VERSION</InlineCode>: minimum schema
              version this app accepts (default: <InlineCode>3.0.0</InlineCode>
              ). The app refuses to start if{" "}
              <InlineCode>vulnradar_schema_meta.schema_version</InlineCode> is
              lower.
            </li>
            <li>
              <InlineCode>CONFIG_ENGINE_VERSION</InlineCode>: Detection engine
              version
            </li>
            <li>
              <InlineCode>CONFIG_TOTAL_CHECKS_LABEL</InlineCode>: Marketing
              badge (current: <InlineCode>{TOTAL_CHECKS_LABEL}</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_APP_URL</InlineCode>: Public URL
            </li>
            <li>
              <InlineCode>CONFIG_APP_REPO</InlineCode>: GitHub{" "}
              <InlineCode>owner/repo</InlineCode>
            </li>
            <li>
              <InlineCode>CONFIG_APP_DESCRIPTION</InlineCode>
            </li>
            <li>
              <InlineCode>CONFIG_DISCORD_INVITE_URL</InlineCode>: Optional
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="emails" title="Emails">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_SUPPORT_EMAIL</InlineCode>
            </li>
            <li>
              <InlineCode>CONFIG_LEGAL_EMAIL</InlineCode>
            </li>
            <li>
              <InlineCode>CONFIG_SECURITY_EMAIL</InlineCode>: used in{" "}
              <InlineCode>security.txt</InlineCode>
            </li>
            <li>
              <InlineCode>CONFIG_ENTERPRISE_EMAIL</InlineCode>
            </li>
            <li>
              <InlineCode>CONFIG_NOREPLY_EMAIL</InlineCode>: sender for
              transactional email
            </li>
            <li>
              <InlineCode>CONFIG_TERMS_UPDATED_AT</InlineCode>: ISO date; bumped
              when terms change. API-key creation refuses keys from users who
              have not accepted this date.
            </li>
            <li>
              <InlineCode>CONFIG_TERMS_REVISED_AT</InlineCode>: ISO date shown
              as the terms&apos; last-updated date. Signed-in users who accepted
              before it get a one-time notice, with{" "}
              <InlineCode>CONFIG_TERMS_REVISION_SUMMARY</InlineCode> as its
              text. Nobody has to re-accept.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="branding" title="Branding">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_LOGO_URL</InlineCode>: Path under{" "}
              <InlineCode>/public</InlineCode>
            </li>
            <li>
              <InlineCode>CONFIG_PRIMARY_COLOR</InlineCode>: Hex color
              (informational; the actual brand color is set via the{" "}
              <InlineCode>--primary</InlineCode> CSS variable in{" "}
              <InlineCode>app/globals.css</InlineCode>)
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="cookies" title="Cookies">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_SESSION_COOKIE_NAME</InlineCode>,{" "}
              <InlineCode>CONFIG_SESSION_MAX_AGE_DAYS</InlineCode>. Over HTTPS
              the session cookie gets the <InlineCode>__Host-</InlineCode>{" "}
              prefix in front of this name, so a browser accepts it only from
              this exact site
            </li>
            <li>
              <InlineCode>CONFIG_VERSION_COOKIE_NAME</InlineCode>,{" "}
              <InlineCode>CONFIG_VERSION_COOKIE_MAX_AGE_DAYS</InlineCode>
            </li>
            <li>
              <InlineCode>CONFIG_DEVICE_TRUST_COOKIE_NAME</InlineCode>,{" "}
              <InlineCode>CONFIG_DEVICE_TRUST_MAX_AGE_DAYS</InlineCode>
            </li>
            <li>
              <InlineCode>CONFIG_2FA_PENDING_COOKIE_NAME</InlineCode>,{" "}
              <InlineCode>CONFIG_2FA_PENDING_MAX_AGE_SECONDS</InlineCode>
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="auth-timeouts" title="Authentication timeouts">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_SESSION_TIMEOUT_DAYS</InlineCode> (default:{" "}
              <InlineCode>7</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_PASSWORD_RESET_HOURS</InlineCode> (default:{" "}
              <InlineCode>1</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_EMAIL_VERIFICATION_HOURS</InlineCode> (default:{" "}
              <InlineCode>24</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_DEVICE_TRUST_DAYS</InlineCode> (default:{" "}
              <InlineCode>30</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_TOTP_VALIDITY_SECONDS</InlineCode> (default:{" "}
              <InlineCode>30</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_CLEANUP_INTERVAL_MS</InlineCode> (default:{" "}
              <InlineCode>86400000</InlineCode> = 24h): at most once per
              interval, a request that reads the session also sweeps expired
              sessions in the background. The cheap one of the two cleanups.
            </li>
            <li>
              <InlineCode>CONFIG_DB_CLEANUP_INTERVAL_MS</InlineCode> (default:{" "}
              <InlineCode>300000</InlineCode> = 5 minutes): how often the
              periodic database cleanup pass runs, which deletes expired tokens,
              old sessions, stale caches and rows past their retention window.
              It is also the cadence the admin health overview expects from the
              pass, so the timer and the overview move together. Retention
              windows are settings you can change in the admin panel; the
              cadence is not.
            </li>
          </ul>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Both are compiled constants with no admin-panel field and no
            environment override: edit <InlineCode>config-values.ts</InlineCode>{" "}
            and rebuild.
          </p>
        </DocsSubSection>

        <DocsSubSection id="rate-limits" title="Rate limits">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Every limit is a runtime setting. Attempts, windows and defaults are
            in the generated{" "}
            <a
              href="#settings-rate-limits"
              className="text-primary underline-offset-2 hover:underline"
            >
              Rate Limits group
            </a>{" "}
            further down, so there is no second copy here to go stale. Each
            shipped default is the key with a <InlineCode>CONFIG_</InlineCode>{" "}
            prefix, such as{" "}
            <InlineCode>CONFIG_RATE_LIMIT_LOGIN_ATTEMPTS</InlineCode>, and every
            window is in minutes.
          </p>
        </DocsSubSection>

        <DocsSubSection id="scanning" title="Scanning">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_MAX_URL_LENGTH</InlineCode> (default:{" "}
              <InlineCode>2048</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_MAX_URLS_BULK</InlineCode> (default:{" "}
              <InlineCode>100</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_SCAN_TIMEOUT_SECONDS</InlineCode> (default:{" "}
              <InlineCode>300</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_BULK_SCAN_TIMEOUT_SECONDS</InlineCode>{" "}
              (default: <InlineCode>1800</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_CRAWL_SCAN_TIMEOUT_SECONDS</InlineCode>{" "}
              (default:{" "}
              <InlineCode>{CONFIG_CRAWL_SCAN_TIMEOUT_SECONDS}</InlineCode>
              ): a crawl runs under its own, larger budget than a single URL.
            </li>
            <li>
              <InlineCode>CONFIG_DEFAULT_SEVERITY_THRESHOLD</InlineCode>{" "}
              (default: <InlineCode>low</InlineCode>)
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="api" title="API">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_API_KEY_PREFIX</InlineCode> (default:{" "}
              <InlineCode>vr_live_</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_DEFAULT_API_KEY_DAILY_LIMIT</InlineCode>{" "}
              (default: <InlineCode>50</InlineCode>): applied when creating a
              new key. A per-key limit override takes precedence over it
            </li>
            <li>
              <InlineCode>CONFIG_API_CURRENT_VERSION</InlineCode> (default:{" "}
              <InlineCode>{CONFIG_API_CURRENT_VERSION}</InlineCode>): the public
              version this server advertises. Documentation samples and default
              base URLs are built from it
            </li>
            <li>
              <InlineCode>CONFIG_API_SUPPORTED_VERSIONS</InlineCode> (default:{" "}
              <InlineCode>
                {JSON.stringify(CONFIG_API_SUPPORTED_VERSIONS)}
              </InlineCode>
              ): the versions the router answers. A version that is not listed
              gets a 404 that names it, so listing one early cannot make an
              unfinished version reachable
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="demo-mode" title="Demo mode">
          <p className="text-sm text-muted-foreground">
            The <InlineCode>/demo</InlineCode> page lets unauthenticated
            visitors run scans. Rate-limited per IP.
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_DEMO_SCAN_LIMIT</InlineCode> (default:{" "}
              <InlineCode>5</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_DEMO_WINDOW_HOURS</InlineCode> (default:{" "}
              <InlineCode>12</InlineCode>)
            </li>
          </ul>
          <p className="text-sm text-muted-foreground">
            Disable demo mode entirely with{" "}
            <InlineCode>CONFIG_FEATURE_DEMO_MODE = false</InlineCode>.
          </p>
        </DocsSubSection>

        <DocsSubSection id="db-constraints" title="DB constraints">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_MAX_EMAIL_LENGTH</InlineCode> (default:{" "}
              <InlineCode>255</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_MAX_NAME_LENGTH</InlineCode> (default:{" "}
              <InlineCode>255</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_MAX_DESCRIPTION_LENGTH</InlineCode> (default:{" "}
              <InlineCode>1000</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_MAX_TEAM_NAME_LENGTH</InlineCode> (default:{" "}
              <InlineCode>255</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_MAX_TAGS_PER_SCAN</InlineCode> (default:{" "}
              <InlineCode>10</InlineCode>)
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="pagination" title="Pagination">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_PAGINATION_DEFAULT_PAGE_SIZE</InlineCode>{" "}
              (default: <InlineCode>20</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_PAGINATION_MAX_PAGE_SIZE</InlineCode> (default:{" "}
              <InlineCode>100</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_PAGINATION_DEFAULT_PAGE</InlineCode> (default:{" "}
              <InlineCode>1</InlineCode>)
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="feature-flags" title="Feature flags">
          <DocsTable
            columns={[
              { key: "constant", header: "Constant" },
              { key: "default", header: "Default" },
              { key: "what", header: "Toggles" },
            ]}
            data={[
              {
                constant: "CONFIG_FEATURE_DEMO_MODE",
                default: "true",
                what: `/demo page and ${apiPath("/demo-scan")}`,
              },
              {
                constant: "CONFIG_FEATURE_TEAMS",
                default: "true",
                what: "Team creation + membership",
              },
              {
                constant: "CONFIG_FEATURE_API_KEYS",
                default: "true",
                what: "Bearer-key generation",
              },
              {
                constant: "CONFIG_FEATURE_WEBHOOKS",
                default: "true",
                what: "Scan-complete webhooks",
              },
              {
                constant: "CONFIG_FEATURE_SCHEDULED_SCANS",
                default: "true",
                what: `Scheduled ${internalPath("/schedules")}`,
              },
              {
                constant: "CONFIG_FEATURE_BULK_SCANS",
                default: "true",
                what: `POST ${apiPath("/scan/bulk")}`,
              },
              {
                constant: "CONFIG_FEATURE_PDF_REPORTS",
                default: "true",
                what: "PDF export of findings",
              },
              {
                constant: "CONFIG_FEATURE_EMAIL_NOTIFICATIONS",
                default: "true",
                what: "Email delivery for scan-complete + notifications",
              },
            ]}
          />
        </DocsSubSection>

        <DocsSubSection id="billing" title="Billing">
          <p className="text-sm text-muted-foreground">
            Plan catalogs (limits per plan) live in{" "}
            <InlineCode>lib/billing/catalog.ts</InlineCode>. The values below
            only configure the upper bounds and the retention window.
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>CONFIG_BILLING_ENABLED</InlineCode> (default:{" "}
              <InlineCode>true</InlineCode>). Set to{" "}
              <InlineCode>false</InlineCode> to give every user unlimited scans
              (or <InlineCode>CONFIG_BILLING_UNLIMITED_MODE_LIMIT</InlineCode>{" "}
              if set).
            </li>
            <li>
              <InlineCode>CONFIG_BILLING_FREE_LIMIT</InlineCode> (default:{" "}
              <InlineCode>20</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_BILLING_PRO_LIMIT</InlineCode> (default:{" "}
              <InlineCode>200</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_BILLING_TEAM_LIMIT</InlineCode> (default:{" "}
              <InlineCode>750</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_BILLING_BUSINESS_LIMIT</InlineCode> (default:{" "}
              <InlineCode>2000</InlineCode>)
            </li>
            <li>
              <InlineCode>CONFIG_BILLING_FREE_RETENTION</InlineCode> (
              {CONFIG_BILLING_FREE_RETENTION}),{" "}
              <InlineCode>CONFIG_BILLING_PRO_RETENTION</InlineCode> (
              {CONFIG_BILLING_PRO_RETENTION}),{" "}
              <InlineCode>CONFIG_BILLING_TEAM_RETENTION</InlineCode> (
              {CONFIG_BILLING_TEAM_RETENTION}),{" "}
              <InlineCode>CONFIG_BILLING_BUSINESS_RETENTION</InlineCode> (
              {CONFIG_BILLING_BUSINESS_RETENTION}): scan-history retention in
              days per plan, about 6 months, 2, 3 and 7 years. It is only
              enforced from{" "}
              <InlineCode>BILLING_PLAN_CHANGES_EFFECTIVE_DATE</InlineCode> (
              {CONFIG_BILLING_PLAN_CHANGES_EFFECTIVE_DATE} as shipped), and
              never with billing off, so a self-hosted instance keeps every
              scan.
            </li>
            <li>
              <InlineCode>CONFIG_BILLING_UNLIMITED_MODE_LIMIT</InlineCode>{" "}
              (default: <InlineCode>-1</InlineCode>). Used only when{" "}
              <InlineCode>CONFIG_BILLING_ENABLED = false</InlineCode>.
            </li>
          </ul>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="admin-settings" title="Admin Settings Page">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          {Object.keys(SETTINGS_REGISTRY).length} of the values above also have
          a row in the <InlineCode>system_settings</InlineCode> database table
          and a control on <InlineCode>/admin</InlineCode>
          &rsquo;s Settings tab, sign in as an admin to reach it. The tab list
          there ({SETTINGS_TABS.join(", ")}) and every field on it is generated
          from the same registry that generates the reference tables below, so
          the two cannot drift apart. Read the next subsection before you rely
          on a value you saved there: a control existing on that page does not
          mean the running app reads it.
        </p>

        <DocsSubSection title="Runtime vs. build tier">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Every setting on the page is one of two tiers:
          </p>
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">Runtime</strong>: read through{" "}
              <InlineCode>lib/config/runtime-config.ts</InlineCode> on every
              use. Rate limits, feature flags, billing limits, scan timeouts,
              auth windows, AI budgets, and the rest of the request-time values.
              Saving one applies to that server process immediately and to every
              other running instance within the cache TTL.
            </li>
            <li>
              <strong className="text-foreground">Build</strong>: the{" "}
              {BUILD_TIER_KEYS.length} fields in the General, Social, Branding
              and SEO groups (app name, slug, description, app URL, repo, logo,
              colours, footer text, the {BUILD_TIER_SOCIAL_COUNT}{" "}
              <InlineCode>SOCIAL_*</InlineCode> account URLs, the{" "}
              {BUILD_TIER_SEO_COUNT} <InlineCode>SEO_*</InlineCode> keys) plus a
              couple of client-side limits. These are compiled into the app: the
              running app uses the <InlineCode>CONFIG_*</InlineCode> constant or
              its <InlineCode>NEXT_PUBLIC_*</InlineCode> environment override
              (the exceptions are the two search-engine verification tokens,
              whose server-only variables are read on each request, and the app
              URL, which the server reads when it starts: no rebuild for
              either), and nothing reads the database for them. The Settings
              page shows them read-only, naming the constant (and the variable,
              where there is one) to change, and the admin API refuses to save
              one.
            </li>
          </ul>
          <DocsCallout
            variant="warning"
            title="A rebuild does not pick up a saved build-tier value"
          >
            <p>
              This page used to say build-tier changes &ldquo;show up after the
              next build and deploy&rdquo;. That is false and it is worth being
              blunt about, because it is the kind of thing an operator only
              finds out after a deploy that changed nothing. No build step reads{" "}
              <InlineCode>system_settings</InlineCode>:{" "}
              <InlineCode>prebuild</InlineCode> only compiles the knowledge
              files, and <InlineCode>next build</InlineCode> compiles the
              literals in <InlineCode>lib/config/config-values.ts</InlineCode>.
              So a rebuild reads the source constant again and the saved row
              stays ignored, forever. To change a build-tier value for real,
              edit <InlineCode>config-values.ts</InlineCode> (or set the{" "}
              <InlineCode>NEXT_PUBLIC_*</InlineCode> variable named in that
              field&rsquo;s help text) and rebuild.
            </p>
            <p>
              <InlineCode>APP_URL</InlineCode> is the single exception.{" "}
              <InlineCode>serverAppUrl()</InlineCode> in{" "}
              <InlineCode>lib/config/server-app-url.ts</InlineCode> reads the
              saved row live, then the <InlineCode>APP_URL</InlineCode> and{" "}
              <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> environment variables
              as the running container sees them. It builds the OAuth{" "}
              <InlineCode>redirect_uri</InlineCode> for the GitHub and Discord
              sign-in and connect routes and staff SSO, so an edit there takes
              effect for those with no rebuild. Only the super admin can save
              it, and only as an https origin with no path, query or credentials
              (http is accepted for localhost and 127.0.0.1).
            </p>
            <p>
              Links that carry a token never read the saved row: the links in
              password-reset, verification, and signup emails, staff and team
              invites, and every unsubscribe link.{" "}
              <InlineCode>secretLinkAppUrl()</InlineCode> builds them from the{" "}
              <InlineCode>APP_URL</InlineCode> and{" "}
              <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> environment variables
              alone, then <InlineCode>CONFIG_APP_URL</InlineCode>, so an admin
              cannot point them at a domain they control.
            </p>
            <p>
              Everything else that prints the URL (pages, canonical tags, social
              cards, <InlineCode>sitemap.xml</InlineCode>,{" "}
              <InlineCode>robots.txt</InlineCode>,{" "}
              <InlineCode>llms.txt</InlineCode>, the OpenAPI document, reports
              and the links in other emails) uses the same two variables, in the
              same order, as the server had them when it started. Then come the
              value the build had and <InlineCode>CONFIG_APP_URL</InlineCode>.
              So when the build and the running container disagree, the
              container wins. A saved row does not reach any of these.
            </p>
          </DocsCallout>
          <DocsCallout
            variant="warning"
            title="Set the URL in the container's environment"
          >
            <p>
              The published image is built with{" "}
              <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> empty and takes your
              URL when it starts. No image copies its build value into the
              running container&rsquo;s environment: if one did, a container
              started with no URL would quietly use whatever the image was built
              with. So a pulled image and one you built yourself both need{" "}
              <InlineCode>APP_URL</InlineCode> or{" "}
              <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> set when the
              container starts. Both compose files pass{" "}
              <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> from{" "}
              <InlineCode>.env</InlineCode>. With a plain{" "}
              <InlineCode>docker run</InlineCode> or a Kubernetes manifest, set
              one of them yourself. Without either, the server stops at boot and
              names the setting.
            </p>
          </DocsCallout>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            A build-tier registry entry is therefore a reference record of a
            compiled value. If a value has to be admin-editable, it needs a{" "}
            <InlineCode>getSetting()</InlineCode> reader and a{" "}
            <InlineCode>runtime</InlineCode> tier, not a build-tier row.
            <InlineCode>APP_URL</InlineCode> is the one build-tier key the panel
            still saves, for the OAuth redirects described above, and only the
            super admin can save it.
          </p>
        </DocsSubSection>

        <DocsSubSection title="Resolution order and propagation">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            For a <strong className="text-foreground">runtime-tier</strong> key:
          </p>
          <CodeBlock
            language="text"
            code={`resolve(key) = database value  ??  environment override  ??  shipped default`}
          />
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            The database wins because that is the layer the admin panel edits.
            An environment variable of the same name comes next, so a container
            can pin a value without a database write. The shipped{" "}
            <InlineCode>CONFIG_*</InlineCode> constant is the last resort, which
            is why a fresh install with an empty{" "}
            <InlineCode>system_settings</InlineCode> table behaves exactly as it
            does today.
          </p>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            That environment variable is the bare registry key, with no{" "}
            <InlineCode>CONFIG_</InlineCode> or{" "}
            <InlineCode>NEXT_PUBLIC_</InlineCode> prefix:{" "}
            <InlineCode>RATE_LIMIT_LOGIN_ATTEMPTS=10</InlineCode> in{" "}
            <InlineCode>.env</InlineCode> applies until someone saves a value in
            Admin &gt; Settings, and from then on the database value wins. Each
            runtime row in the tables below names its variable.
          </p>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            This chain does <strong className="text-foreground">not</strong>{" "}
            apply to build-tier keys. Nothing calls the resolver for them, so
            the first term is inert: they are the compiled constant, or its{" "}
            <InlineCode>NEXT_PUBLIC_*</InlineCode> environment override (except{" "}
            <InlineCode>GOOGLE_SITE_VERIFICATION</InlineCode> and{" "}
            <InlineCode>BING_SITE_VERIFICATION</InlineCode>, which the running
            server reads on each request, and{" "}
            <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> and the{" "}
            <InlineCode>OPERATOR_*</InlineCode>, <InlineCode>DMCA_*</InlineCode>{" "}
            and <InlineCode>HOSTING_PROVIDER_*</InlineCode> names, which it
            reads when it starts), and nothing else. The one place the chain
            does run for a build key is <InlineCode>serverAppUrl()</InlineCode>{" "}
            reading <InlineCode>APP_URL</InlineCode> for OAuth redirects,
            described above.
          </p>
          <DocsCallout variant="info" title="~30 second propagation">
            The resolver caches the whole table for 30 seconds so a value read
            on every request (like a rate limit) does not hit Postgres every
            time. The admin who makes a change sees it immediately (the write
            clears that process&rsquo;s cache); every other running instance
            picks it up the next time its own 30 second cache expires.
            Build-tier keys have no propagation story at all: they change when
            you ship a new build.
          </DocsCallout>
        </DocsSubSection>

        <DocsSubSection title="Reset to default">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            A field whose saved value differs from the shipped default shows a{" "}
            <InlineCode>Customized</InlineCode> badge. Saving exactly the
            default removes the saved value, unless an environment variable sets
            another one: the saved value then stays, because it is what
            overrides the variable. Anything saved has a reset control next to
            it. Reset <strong className="text-foreground">deletes</strong> the
            database row rather than writing today&rsquo;s default value back
            into it. If a later release ships a different default for that
            setting, an instance that reset to default picks up the new default
            automatically on upgrade; an instance that still has an explicit
            override does not, on purpose.
          </p>
        </DocsSubSection>

        <DocsSubSection title="Super admin only">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Five settings can be saved or reset by the super admin alone.{" "}
            <InlineCode>APP_URL</InlineCode> decides where every sign-in and
            connect flow returns to.{" "}
            <InlineCode>STAFF_OIDC_ISSUER_URL</InlineCode>,{" "}
            <InlineCode>STAFF_OIDC_CLIENT_ID</InlineCode> and{" "}
            <InlineCode>STAFF_OIDC_CLIENT_SECRET</InlineCode> decide which
            identity provider staff SSO trusts, and whoever picks the provider
            decides which staff account its ID tokens sign into, the super
            admin&rsquo;s included.{" "}
            <InlineCode>STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED</InlineCode>{" "}
            decides whether staff SSO trusts an ID token that has no{" "}
            <InlineCode>email_verified</InlineCode> claim, which Microsoft Entra
            ID leaves out unless you configure it; a token that says false is
            refused either way. Any other admin who tries gets a 403, and the
            attempt is written to the audit log like every change.
          </p>
        </DocsSubSection>

        <DocsSubSection title="Export">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            The Export button downloads every setting that currently has a
            database override as JSON, useful for support requests (&ldquo;what
            has this instance customized&rdquo;) and for cloning a configuration
            into a second environment.
          </p>
        </DocsSubSection>

        <SettingsTables groups={SETTINGS_GROUPS} />
      </DocsSection>

      <DocsSection
        id="build-time-variables"
        title="Build-time vs runtime variables"
      >
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Next.js copies every <InlineCode>NEXT_PUBLIC_*</InlineCode> value into
          the compiled code while it builds, so these are the variables where
          editing <InlineCode>.env</InlineCode> and recreating the container
          changes nothing in the browser. Everything else in{" "}
          <InlineCode>.env</InlineCode> is read when the process starts, and{" "}
          <InlineCode>docker compose up -d app</InlineCode> picks it up.
        </p>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> and{" "}
          <InlineCode>NEXT_PUBLIC_SUPPORT_EMAIL</InlineCode> are the exceptions:
          the server reads them again when it starts and hands the value to the
          browser with each page, so they need a restart and no build. The
          published image is built with every one of these empty, so Turnstile
          and Stripe checkout need a source build from a checkout. A Docker
          build does not see <InlineCode>.env</InlineCode> as a file: only the
          names <InlineCode>docker-compose.yml</InlineCode> lists under{" "}
          <InlineCode>build.args</InlineCode> reach it, and the table says which
          those are.
        </p>
        <DocsTable
          caption="NEXT_PUBLIC variables, what each sets and what applies a change"
          columns={[
            { key: "name", header: "Variable", className: "font-mono" },
            { key: "sets", header: "What it sets" },
            { key: "apply", header: "Needs" },
          ]}
          data={BUILD_TIME_VARIABLES.map((v) => ({ ...v }))}
        />
      </DocsSection>

      <DocsSection id="layer-2" title="Layer 2: Runtime Secrets">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          All secrets live in <InlineCode>.env</InlineCode> (or in{" "}
          <InlineCode>docker-compose.yml</InlineCode> as the{" "}
          <InlineCode>environment</InlineCode> block). Runtime validation is
          performed by <InlineCode>lib/config/env.ts</InlineCode> using Zod and
          called from <InlineCode>instrumentation.ts</InlineCode> at server
          startup. A missing or malformed required variable crashes the process
          before it accepts any requests.
        </p>

        <DocsSubSection id="required" title="Required">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>DATABASE_URL</InlineCode>: PostgreSQL connection
              string
            </li>
            <li>
              <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode>: exactly 64 hex
              chars (32 bytes). Used to encrypt two-factor seeds, Discord and
              GitHub tokens, users&rsquo; AI provider keys, webhook signing
              secrets and addresses, the secret admin settings and the stored
              copy of each data export with AES-256-GCM, and backups too while{" "}
              <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode> is unset. API keys
              are stored as a one-way digest and do not depend on it. Replacing
              it is a rotation, described under Key rotation below.
            </li>
            <li>
              <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> or{" "}
              <InlineCode>APP_URL</InlineCode>: public URL of the deployment,
              and one of the two has to be set. It is also the address OAuth
              redirect URIs are built from, see{" "}
              <a
                href="#oauth-redirect-uris"
                className="text-primary underline-offset-2 hover:underline"
              >
                OAuth redirect URIs
              </a>
              .
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="auth" title="Auth">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>AUTH_SECRET</InlineCode>: the HMAC key for OAuth state
              tokens and the stored digests of password reset and email
              verification tokens and of emailed sign-in, step-up and billing
              codes. Falls back to{" "}
              <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> if unset. Rotating
              it, or setting it where the fallback was in use, invalidates every
              unexpired reset and verification link and every emailed code not
              yet used.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="key-rotation" title="Key rotation (optional)">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>PREVIOUS_API_KEY_ENCRYPTION_KEY</InlineCode>: the old
              value of <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode>, set only
              during a rotation, in the same 64-hex-character shape. Reads try
              the current key and fall back to this one; writes always use the
              current key. Anything else logs an error and is ignored. Remove it
              once{" "}
              <InlineCode>
                node scripts/maintenance/db-rotate-key.mjs
              </InlineCode>{" "}
              reports that it is safe to, and leave it unset otherwise.
            </li>
          </ul>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Values do not move to the new key on their own.{" "}
            <InlineCode>node scripts/maintenance/db-rotate-key.mjs</InlineCode>{" "}
            re-encrypts every one still on the old key (a dry run first, then{" "}
            <InlineCode>--apply</InlineCode>), and says when nothing is left on
            it. API keys are not affected, because they are stored as a one-way
            digest rather than encrypted. The order of steps, what to check, and
            the repair command to avoid are in{" "}
            <a
              href="/docs/self-hosting/upgrades#key-rotation"
              className="text-primary underline-offset-2 hover:underline"
            >
              Backups and upgrades, Rotating the encryption key
            </a>
            .
          </p>
        </DocsSubSection>

        <DocsSubSection id="database" title="Database">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>DATABASE_SSL</InlineCode>:{" "}
              <InlineCode>true</InlineCode> to require SSL with a verified
              certificate. The app and the db scripts then ignore any TLS
              setting in <InlineCode>DATABASE_URL</InlineCode>, including{" "}
              <InlineCode>sslmode=disable</InlineCode>, and a URL that sets{" "}
              <InlineCode>sslcert</InlineCode> or{" "}
              <InlineCode>sslkey</InlineCode> is refused at startup.
            </li>
            <li>
              <InlineCode>DATABASE_SSL_CA</InlineCode>: CA cert contents (when
              SSL is on and the CA is not in the system trust store)
            </li>
            <li>
              <InlineCode>DATABASE_SSL_REQUIRED</InlineCode>:{" "}
              <InlineCode>true</InlineCode> to refuse to start in production
              when <InlineCode>DATABASE_URL</InlineCode> reaches a remote
              database without TLS, that is with neither{" "}
              <InlineCode>DATABASE_SSL=true</InlineCode> nor{" "}
              <InlineCode>sslmode=require</InlineCode>,{" "}
              <InlineCode>verify-ca</InlineCode> or{" "}
              <InlineCode>verify-full</InlineCode> in the URL. Unset, the app
              logs a warning at startup and shows it on the admin System Health
              overview. A socket, localhost or a single-label name such as the
              compose service <InlineCode>postgres</InlineCode> counts as local.
              The db scripts follow it too, on the connection they open: they
              warn in production and, when it is <InlineCode>true</InlineCode>,
              refuse whatever <InlineCode>NODE_ENV</InlineCode> is, so a source
              install that leaves it unset is covered. Any value other than{" "}
              <InlineCode>true</InlineCode> or <InlineCode>false</InlineCode> is
              refused.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="proxy" title="Reverse proxy">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>TRUSTED_PROXY_CIDR</InlineCode>: comma-separated CIDRs
              used when reading <InlineCode>X-Forwarded-For</InlineCode> for
              client-IP. The client is the rightmost hop outside these ranges;
              left unset, it is simply the rightmost hop. Example:{" "}
              <InlineCode>
                10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8
              </InlineCode>
            </li>
            <li>
              The same list decides who may set{" "}
              <InlineCode>X-Forwarded-For</InlineCode> at all. A request from a
              peer outside it has the header replaced with that peer&rsquo;s own
              address, so an exposed port cannot be told a forged client IP.
              Left unset the list is <InlineCode>127.0.0.0/8</InlineCode>,{" "}
              <InlineCode>::1/128</InlineCode>,{" "}
              <InlineCode>172.16.0.0/12</InlineCode> and{" "}
              <InlineCode>192.168.0.0/16</InlineCode>. A value you set replaces
              those ranges, except loopback, which is always believed.
            </li>
            <li>
              Upgrading from 3.x: a proxy that connects from outside those
              ranges, such as a Kubernetes ingress on{" "}
              <InlineCode>10.x</InlineCode> or a CDN connecting straight to the
              app, has to be listed. Until it is, every visitor is recorded as
              the proxy&rsquo;s own address and shares one rate-limit bucket.
              The app logs the address it is ignoring and shows it under System
              Health.{" "}
              <Link
                href="/docs/self-hosting/production#client-ips"
                className="text-primary underline-offset-2 hover:underline"
              >
                Check that it is yours
              </Link>{" "}
              before you add it.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="smtp" title="Email (SMTP)">
          <p>
            The mail relay behind password reset, email verification, emailed
            codes and webhook lifecycle emails. Turning it on changes how
            sign-up works, so read{" "}
            <a
              href="/docs/self-hosting/production#email"
              className="text-primary underline-offset-2 hover:underline"
            >
              Going to production, Email
            </a>{" "}
            before you set it.
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>SMTP_HOST</InlineCode>,{" "}
              <InlineCode>SMTP_PORT</InlineCode> (default 587),{" "}
              <InlineCode>SMTP_USER</InlineCode>,{" "}
              <InlineCode>SMTP_PASS</InlineCode>,{" "}
              <InlineCode>SMTP_FROM</InlineCode>
            </li>
            <li>
              <InlineCode>SMTP_EHLO_NAME</InlineCode> (optional): the name the
              server gives when it greets the relay. Left unset it is the host
              of your app URL. Without either, Node uses the machine hostname,
              and inside Docker that is a container id with no dot, which it
              replaces with <InlineCode>[127.0.0.1]</InlineCode>. Spam scoring
              reads that greeting, so set this to the name your sending IP
              resolves to if it is not your app URL&apos;s host.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="stripe" title="Stripe (billing)">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>STRIPE_SECRET_KEY</InlineCode>
            </li>
            <li>
              <InlineCode>STRIPE_PUBLISHABLE_KEY</InlineCode>
            </li>
            <li>
              <InlineCode>NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY</InlineCode>
            </li>
            <li>
              <InlineCode>STRIPE_WEBHOOK_SECRET</InlineCode>: the
              endpoint&rsquo;s Signing secret, read from Developers &gt;
              Webhooks in the Stripe dashboard. The app never shows it, not even
              when it creates the endpoint
            </li>
          </ul>
          <p>
            If Stripe keys are unset, billing endpoints return 503. Registering
            the webhook and the events it needs are in{" "}
            <a
              href="/docs/self-hosting/production#stripe"
              className="text-primary underline-offset-2 hover:underline"
            >
              Going to production, Stripe billing
            </a>
            .
          </p>
        </DocsSubSection>

        <DocsSubSection id="oauth" title="Discord OAuth">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>DISCORD_CLIENT_ID</InlineCode>,{" "}
              <InlineCode>DISCORD_CLIENT_SECRET</InlineCode>: required for both
              Discord flows. Signing in or up with Discord goes through{" "}
              <InlineCode>{internalPath("/auth/oauth/discord")}</InlineCode>,
              and Profile, Connections, Discord goes through{" "}
              <InlineCode>{internalPath("/auth/discord")}</InlineCode>. One
              Discord application serves both, with both redirect URIs
              registered.
            </li>
            <li>
              <InlineCode>DISCORD_BOT_TOKEN</InlineCode>,{" "}
              <InlineCode>DISCORD_GUILD_ID</InlineCode>: optional. If both are
              set, Profile, Connections, Discord offers a button to join your
              server and a switch that shows a person&apos;s badges as roles
              there. Nobody is added to the server without agreeing to it.
            </li>
          </ul>
          <p className="text-sm text-muted-foreground">
            For the switch, create one role in your server for each badge you
            want to show, with the badge&apos;s name: Beta Tester, Early
            Supporter, Contributor, Bug Hunter, Verified, Premium and Referral
            Partner. The Founder badge uses a role called Founding Member. A
            badge without a role is left out.
          </p>
          <p className="text-sm text-muted-foreground">
            The bot needs the Create Invite permission to add people and Manage
            Roles to give roles, and its own role has to sit above the badge
            roles in the server&apos;s list. A role that can manage, moderate,
            kick, ban or mention everyone is ignored, so a badge never hands out
            power. The bot only takes off roles it added itself.
          </p>
        </DocsSubSection>

        <DocsSubSection id="google-github" title="GitHub sign-in">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>GITHUB_CLIENT_ID</InlineCode>,{" "}
              <InlineCode>GITHUB_CLIENT_SECRET</InlineCode>: enable GitHub
              sign-in and the GitHub repository scanner (connecting a repo to
              scan its source). Without them, both are off.
            </li>
          </ul>
          <p className="text-sm text-muted-foreground">
            Both providers (GitHub, Discord) sign in through{" "}
            <InlineCode>{internalPath("/auth/oauth/[provider]")}</InlineCode>;
            each button appears only when its client id and secret are present.
          </p>
        </DocsSubSection>

        <DocsSubSection id="oauth-redirect-uris" title="OAuth redirect URIs">
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            GitHub and Discord compare the <InlineCode>redirect_uri</InlineCode>{" "}
            this app sends with the list you registered, as an exact string. A
            missing or different one fails on the provider&rsquo;s page with a
            redirect mismatch, not with an error from this app. Register these,
            each prefixed with your app URL:
          </p>
          <DocsTable
            caption="The redirect URI each sign-in flow needs registered"
            columns={[
              { key: "flow", header: "Flow" },
              {
                key: "uri",
                header: "Register this URI",
                className: "font-mono",
              },
              { key: "note", header: "Notes", className: "w-1/3" },
            ]}
            data={[
              {
                flow: "GitHub: sign-in, sign-up, linking, repository connect",
                uri: FROZEN.OAUTH_CALLBACK("github"),
                note: "One URI for all four. The repository scanner's connect flow returns through the sign-in callback and is told apart by its signed state.",
              },
              {
                flow: "Discord sign-in and sign-up",
                uri: FROZEN.OAUTH_CALLBACK("discord"),
                note: "Creates an account on first use.",
              },
              {
                flow: "Discord, Profile, Connections",
                uri: FROZEN.DISCORD_CALLBACK,
                note: "Attaches Discord to an account that already exists. Register this one in the same Discord application as the line above; leaving either out breaks just that flow.",
              },
              {
                flow: "Staff SSO (OIDC)",
                uri: FROZEN.STAFF_OIDC_CALLBACK,
                note: "Registered with your own identity provider, not the three above. See Administration, Staff SSO.",
              },
            ]}
          />
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            These paths do not move. They are registered in consoles outside
            this codebase, so a release that changes how the API is laid out
            leaves them where they are.
          </p>
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            <strong className="text-foreground">
              What &ldquo;your app URL&rdquo; is.
            </strong>{" "}
            For every flow above the app builds the address in this order: the{" "}
            <InlineCode>APP_URL</InlineCode> row in Admin, Settings if one is
            saved, then the <InlineCode>APP_URL</InlineCode> or{" "}
            <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> environment variable,
            then the origin of the request it is answering. The shipped{" "}
            <InlineCode>CONFIG_APP_URL</InlineCode> is not consulted, on
            purpose: redirecting a misconfigured deployment to a domain it does
            not own is worse than trusting the request. The result has to match
            what you registered exactly, scheme, host and port, with no trailing
            slash.
          </p>
          <DocsCallout
            variant="warning"
            title="Behind a proxy, set NEXT_PUBLIC_APP_URL"
          >
            <p>
              With nothing saved and the variable unset, the address falls back
              to the request&rsquo;s own origin, which behind a reverse proxy
              can be an internal address, or the right host over plain HTTP
              because that is how the proxy talks to the app. The provider then
              sees a redirect URI you never registered. Set{" "}
              <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> to the public address
              and the problem goes away. A value saved for{" "}
              <InlineCode>APP_URL</InlineCode> in the admin panel overrides it,
              so check there too if the address you registered is not the one
              the provider reports.
            </p>
          </DocsCallout>
        </DocsSubSection>

        <DocsSubSection
          id="ipv4-capture"
          title="IPv4 session capture (optional)"
        >
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>NEXT_PUBLIC_IPV4_ECHO_URL</InlineCode>: an IPv4-only
              host that echoes back the IP it sees. When set, a dual-stack
              sign-in over IPv6 also captures a usable IPv4 for the session and
              device list. Leave it unset to disable. The host must resolve over
              IPv4 only (a DNS-only A record, no AAAA and not proxied), or it
              cannot force the browser onto IPv4.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection
          id="database-pool"
          title="Database pool tuning (optional)"
        >
          <p className="text-sm text-muted-foreground">
            Read straight from the environment (not the admin settings) when the
            pool is constructed, so a change needs a process restart. Sensible
            defaults ship; override only if you have measured a need:
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>DATABASE_POOL_MAX</InlineCode>,{" "}
              <InlineCode>DATABASE_POOL_MIN</InlineCode>: pool size bounds.
            </li>
            <li>
              <InlineCode>DATABASE_IDLE_TIMEOUT_MS</InlineCode>,{" "}
              <InlineCode>DATABASE_CONNECTION_TIMEOUT_MS</InlineCode>: idle and
              connect timeouts.
            </li>
            <li>
              <InlineCode>DATABASE_STATEMENT_TIMEOUT_MS</InlineCode>,{" "}
              <InlineCode>DATABASE_QUERY_TIMEOUT_MS</InlineCode>: server-side
              and client-side query time limits.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="turnstile" title="Cloudflare Turnstile">
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>TURNSTILE_SECRET_KEY</InlineCode>
            </li>
            <li>
              <InlineCode>NEXT_PUBLIC_TURNSTILE_SITE_KEY</InlineCode>
            </li>
          </ul>
          <p className="text-sm text-muted-foreground">
            Turnstile is auto-enabled when the site key is present. It protects
            the five write endpoints that verify a token: signup, the contact
            form, the link check and scam reports, which need no account, and
            support ticket creation, which does. Password reset is not one of
            them; that flow is defended by{" "}
            <InlineCode>RATE_LIMIT_FORGOT_PASSWORD_*</InlineCode> per IP and per
            email address instead.
          </p>
        </DocsSubSection>

        <DocsSubSection
          id="threat-reputation"
          title="Threat reputation & CVE intelligence"
        >
          <p className="text-sm text-muted-foreground">
            The reputation check and the software-inventory CVE correlation are
            all optional. Web Risk is skipped when its key is unset, URLhaus is
            still asked without one and may refuse the request, and no source
            ever reports a clean result it could not actually verify (a missing
            key or error reads as unavailable, not clean). The fixed hosts the
            server calls are listed, with what is sent and what happens when
            each is blocked, under{" "}
            <a
              href="/docs/self-hosting#network-egress"
              className="text-primary underline-offset-2 hover:underline"
            >
              Self-Hosting, Network egress
            </a>
            .
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>WEB_RISK_API_KEY</InlineCode>: Google Web Risk
              (malware, phishing, unwanted-software listings). Enable the Web
              Risk API in Google Cloud and create a key.
            </li>
            <li>
              <InlineCode>URLHAUS_AUTH_KEY</InlineCode>: URLhaus (abuse.ch) host
              lookup. abuse.ch now requires a free Auth-Key: register at{" "}
              <InlineCode>auth.abuse.ch</InlineCode>.
            </li>
            <li>
              <strong className="text-foreground">Quad9</strong>: a third
              reputation source that needs no key. Quad9 (9.9.9.9) is a security
              DNS resolver; the scan resolves the host through Quad9 and a
              neutral resolver and flags the host when Quad9 blocks it via its
              threat feed. Nothing to configure.
            </li>
            <li>
              <InlineCode>NVD_API_KEY</InlineCode>: optional. The software
              inventory correlates detected versions to CVEs via OSV.dev and the
              NVD REST API. NVD works keyless at a low rate limit; a free key
              from <InlineCode>nvd.nist.gov/developers</InlineCode> raises it.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection
          id="browserbase"
          title="BrowserBase (live browser sessions)"
        >
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>BROWSERBASE_API_KEY</InlineCode>
            </li>
            <li>
              <InlineCode>BROWSERBASE_PROJECT_ID</InlineCode>
            </li>
          </ul>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Optional. When both are set, the &ldquo;View Page&rdquo; button on
            scan results opens a remote BrowserBase session in a popup. Each
            session is hard-clamped to 360 seconds (6 minutes). The popup
            auto-ends the session when it closes, so no history is retained
            server-side. See{" "}
            <a
              href="/docs/scanning#panels"
              className="text-primary hover:underline"
            >
              Scanning, What the result panels show
            </a>
            .
          </p>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Two independent limits apply on top of the per-session cap: a
            monthly minute allowance per plan (top-ups are available in Profile
            &gt; Billing once it runs out), and an account-wide concurrency cap
            on how many sessions can be open at once across every user combined,
            matching this deployment&rsquo;s actual BrowserBase plan. A request
            that arrives at the concurrency cap queues automatically (paid plans
            admitted ahead of free) instead of failing outright.
          </p>
        </DocsSubSection>

        <DocsSubSection id="ai-provider" title="AI Provider (optional)">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            AI features (chat, finding verification, audit summaries) work
            against any OpenAI-compatible endpoint or Anthropic&rsquo;s native
            API, resolved in <InlineCode>lib/ai/provider.ts</InlineCode>.
            Without any of these set, AI features stay off.
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>AI_BASE_URL</InlineCode>: full base URL of an
              OpenAI-compatible or Anthropic endpoint, e.g.{" "}
              <InlineCode>https://api.anthropic.com/v1</InlineCode> or a local{" "}
              <InlineCode>http://localhost:11434/v1</InlineCode> for Ollama.
              Takes precedence over <InlineCode>AI_PROVIDER</InlineCode>.
            </li>
            <li>
              <InlineCode>AI_PROVIDER</InlineCode>: shorthand for a known
              provider instead of a full URL. The accepted values are the keys
              of <InlineCode>KNOWN_PROVIDER_BASE_URLS</InlineCode> in{" "}
              <InlineCode>lib/ai/provider.ts</InlineCode>, rendered here so the
              two cannot drift:{" "}
              {Object.keys(KNOWN_PROVIDER_BASE_URLS).map((provider, i, all) => (
                <span key={provider}>
                  <InlineCode>{provider}</InlineCode>
                  {i < all.length - 1 ? ", " : ""}
                </span>
              ))}
              . Ignored if <InlineCode>AI_BASE_URL</InlineCode> is set.
            </li>
            <li>
              <InlineCode>AI_MODEL</InlineCode>: model id to call. The admin
              panel has the same setting on the AI tab of System Settings, with
              the provider&rsquo;s models to pick from. A model saved there wins
              over this variable and applies without a restart. With neither
              set, <InlineCode>resolveAiDefaultModel()</InlineCode> picks a
              reasonable default per provider (e.g.{" "}
              <InlineCode>llama3.2</InlineCode> for Ollama).
            </li>
            <li>
              <InlineCode>AI_API_KEY</InlineCode>: API key for the resolved
              endpoint. Not needed for a local endpoint that does not require
              one.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="disable-csp" title="Debug: DISABLE_CSP=1">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Set <InlineCode>DISABLE_CSP=1</InlineCode> in{" "}
            <InlineCode>.env.local</InlineCode> to ship the app{" "}
            <strong className="text-foreground">without</strong> any CSP, COOP,
            CORP, X-Frame-Options, or Permissions-Policy headers. Use this when
            debugging a third-party embed (BrowserBase, Turnstile, embedded
            videos, etc.) and you want to confirm whether CSP is the blocker.{" "}
            <strong className="text-foreground">
              Never set this in production.
            </strong>{" "}
            With <InlineCode>NODE_ENV=production</InlineCode> the server refuses
            to start with it set.
          </p>
        </DocsSubSection>

        <DocsSubSection id="operations-env" title="Operations and debug flags">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Environment variables with no admin-panel field, because they have
            to work when the panel cannot, or because they are about how the
            process is deployed rather than how it behaves.
          </p>
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              <InlineCode>MAINTENANCE_MODE</InlineCode>: exactly{" "}
              <InlineCode>true</InlineCode>, nothing else (
              <InlineCode>1</InlineCode> is ignored, so the two ways of turning
              it on agree). The break-glass form of the Maintenance mode switch
              in Admin, Settings, Operations, for when the database is down and
              the panel is unreachable. Every path answers 503 except the health
              endpoint, <InlineCode>security.txt</InlineCode>,{" "}
              <InlineCode>robots.txt</InlineCode>, the web manifest,{" "}
              <InlineCode>/login</InlineCode>, <InlineCode>/admin</InlineCode>,
              the auth and admin APIs and the static files those pages need. It
              cannot tell staff from anyone else, so unlike the panel switch it
              503s every other page for staff too. See{" "}
              <a
                href="/docs/administration#incident-switches"
                className="text-primary underline-offset-2 hover:underline"
              >
                Administration, Incident switches
              </a>
              .
            </li>
            <li>
              <InlineCode>ALLOW_INSECURE_HTTP</InlineCode>: exactly{" "}
              <InlineCode>1</InlineCode>, for a deployment that terminates no
              TLS at all. It stops the redirect of plain-HTTP requests to HTTPS,
              the HSTS header and the CSP{" "}
              <InlineCode>upgrade-insecure-requests</InlineCode> directive, and
              it lets the session cookie travel without the Secure flag, so
              traffic and sessions are unencrypted. Allowed in production,
              because such a deployment cannot be served otherwise; set it only
              on a network you trust. The health endpoint is never redirected
              either way.
            </li>
            <li>
              <InlineCode>AVATAR_STORAGE_DIR</InlineCode>: where older
              self-hosted builds kept uploaded avatars as files (default{" "}
              <InlineCode>./data/avatars</InlineCode>). Avatars are stored in
              the database now, so nothing writes there and a database backup
              already holds them. Only the boot backfill reads the directory, to
              import leftover files into the database. Leave it unset unless
              yours are somewhere else.
            </li>
            <li>
              <InlineCode>API_V3_SUNSET_ENFORCE</InlineCode>: exactly{" "}
              <InlineCode>true</InlineCode>, nothing else, and off unless you
              set it. API v3 stays reachable through its aliases for six months
              after the 4.0.0 release, each answer carrying{" "}
              <InlineCode>Deprecation</InlineCode>,{" "}
              <InlineCode>Sunset</InlineCode> and <InlineCode>Link</InlineCode>{" "}
              headers that name the date and the v4 successor. With this
              variable set, a v3 call to a public operation answers{" "}
              <InlineCode>410</InlineCode> with{" "}
              <InlineCode>API_VERSION_SUNSET</InlineCode> during the scheduled
              brownout windows before the Sunset date and for good after it, so
              a client you control finds out early. Without it nothing is ever
              switched off, whatever the date: a self-hosted instance keeps
              answering v3 until you decide otherwise. The routes that moved to
              the internal space and the permanent URLs are never retired. The
              old v3 addresses of the permanent URLs are: change what an outside
              system holds first, as the{" "}
              <Link
                href="/docs/self-hosting/upgrades#moved-addresses"
                className="text-primary underline-offset-2 hover:underline"
              >
                upgrade guide
              </Link>{" "}
              describes. Set it in the environment and restart, the same as{" "}
              <InlineCode>MAINTENANCE_MODE</InlineCode>.
            </li>
            <li>
              <InlineCode>SECURITY_ALLOW_NON_BROWSER_API</InlineCode>: exactly{" "}
              <InlineCode>1</InlineCode>, development only. It skips the CSRF
              Origin check on mutating API requests so curl or Postman can call
              the cookie-authenticated routes without an Origin header. The
              middleware honours it only outside production; with{" "}
              <InlineCode>NODE_ENV=production</InlineCode> it is ignored and the
              check stays on. It does not touch authentication.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection
          id="contact-overrides"
          title="Contact / support overrides"
        >
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              The support address: set it under Admin &gt; Settings. A saved
              value is used everywhere, on pages and in email, with no restart
              or rebuild. Without one, <InlineCode>SUPPORT_EMAIL</InlineCode>{" "}
              and then <InlineCode>NEXT_PUBLIC_SUPPORT_EMAIL</InlineCode> are
              read, and then <InlineCode>CONFIG_SUPPORT_EMAIL</InlineCode>,
              which is vulnradar.dev&rsquo;s. Set your own: the staff alerts for
              contact messages and support tickets go to this address, and any
              other host sends no alert until it is set. The messages are in the
              admin panel either way.
            </li>
            <li>
              <InlineCode>LEGAL_EMAIL</InlineCode> and{" "}
              <InlineCode>SECURITY_EMAIL</InlineCode>: the addresses on the
              legal pages, on <InlineCode>/security</InlineCode> and in{" "}
              <InlineCode>security.txt</InlineCode>, also editable under Admin
              &gt; Settings. The ones that ship are vulnradar.dev&rsquo;s, and
              any other host treats them as not set: those pages then link the
              contact page, and <InlineCode>security.txt</InlineCode> lists only
              that.
            </li>
            <li>
              <InlineCode>CONTACT_EMAIL</InlineCode>: parsed and validated by{" "}
              <InlineCode>lib/config/env.ts</InlineCode> but{" "}
              <strong className="text-foreground">read by nothing</strong>.
              Setting it changes no behaviour. This entry used to be paired with{" "}
              <InlineCode>SUPPORT_EMAIL</InlineCode> as if both worked, which
              made the no-op look like a bug. The contact form delivers to the
              support address; set that instead. The variable is still accepted
              so an existing <InlineCode>.env</InlineCode> or compose file does
              not fail validation.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="operator" title="Who operates this instance">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            The footer, the legal pages, receipts and the structured data name
            whoever runs the server. All of these ship empty: the pages then say
            &ldquo;the operator of this instance&rdquo;, receipts carry no
            billed-by line, and the DMCA page names no agent. The server reads
            them when it starts, so a pulled image needs no rebuild. The legal
            pages that ship are a starting point; have your own terms.
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>OPERATOR_NAME</InlineCode>: legal name of the person
              or company. <InlineCode>OPERATOR_TRADE_NAME</InlineCode> is the
              name it does business as, and{" "}
              <InlineCode>OPERATOR_DESCRIPTION</InlineCode> what it is, as it
              reads after the name.
            </li>
            <li>
              <InlineCode>OPERATOR_ADDRESS</InlineCode>: postal address, on the
              legal pages only. One line, with <InlineCode> | </InlineCode>{" "}
              between the lines of the address.
            </li>
            <li>
              <InlineCode>OPERATOR_GOVERNING_STATE</InlineCode>: the US state
              whose law and courts the terms name. Leave it empty outside the
              US, and the terms name none.
            </li>
            <li>
              <InlineCode>DMCA_AGENT_NAME</InlineCode> and{" "}
              <InlineCode>DMCA_AGENT_EMAIL</InlineCode>: the designated agent,
              shown when both are set, with{" "}
              <InlineCode>DMCA_AGENT_ADDRESS</InlineCode> and{" "}
              <InlineCode>DMCA_AGENT_PHONE</InlineCode>. Without one, copyright
              notices go to the <InlineCode>LEGAL_EMAIL</InlineCode> setting, or
              to the contact page while you have set none. Set{" "}
              <InlineCode>DMCA_DIRECTORY_NAMES</InlineCode> only once the agent
              is registered with the U.S. Copyright Office: it makes the page
              say so, under those alternate names.
            </li>
            <li>
              <InlineCode>HOSTING_PROVIDER_NAME</InlineCode> and{" "}
              <InlineCode>HOSTING_PROVIDER_URL</InlineCode>: the footer&rsquo;s
              &ldquo;Hosted by&rdquo; credit. It shows when the name is set and
              the URL is absolute https.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="backups" title="Database backups">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            All optional. Read by the built-in backup/restore scripts (
            <InlineCode>node scripts/backup-db.mjs</InlineCode> /{" "}
            <InlineCode>node scripts/restore-db.mjs</InlineCode>) and the{" "}
            <InlineCode>/admin</InlineCode> Backup button. They use{" "}
            <InlineCode>pg_dump</InlineCode> when the{" "}
            <InlineCode>postgresql-client</InlineCode> package is on PATH and a
            built-in dumper when it is not. See{" "}
            <a
              href="/docs/self-hosting/upgrades#backups"
              className="text-primary hover:underline"
            >
              Backups, upgrades and rollback
            </a>
            .
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>BACKUP_DIR</InlineCode>: directory backups are written
              to. Default <InlineCode>./backups</InlineCode>. On a container
              this must be a persistent/mounted volume or backups are lost on
              rebuild.
            </li>
            <li>
              <InlineCode>BACKUP_RETENTION_DAYS</InlineCode>: prune local
              backups older than this after a successful run. Default{" "}
              <InlineCode>14</InlineCode>; <InlineCode>0</InlineCode> keeps
              everything.
            </li>
            <li>
              <InlineCode>MIGRATION_BACKUP_RETENTION_DAYS</InlineCode>: the same
              rule for the dumps{" "}
              <InlineCode>node scripts/migrate/migrate.mjs</InlineCode> takes by
              itself before it changes the schema, which are kept apart from the
              scheduled backups and pruned on their own clock. Default{" "}
              <InlineCode>90</InlineCode>; <InlineCode>0</InlineCode> keeps
              everything.
            </li>
            <li>
              <InlineCode>SKIP_UPDATE_BACKUP</InlineCode>: set to{" "}
              <InlineCode>true</InlineCode> to update without the backup that
              the in-app updater and the first start of a new version take
              first. Not set by default, and only for when you already hold a
              backup.
            </li>
            <li>
              <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode>: 64-hex-char
              AES-256 key. Falls back to{" "}
              <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> when unset, so
              backups are encrypted by default and off-site copies are still
              sent. A separate key is recommended: the fallback also locks the
              saved off-site target passwords, so one leaked key would open
              both, and a separate key stops a key rotation from deciding
              whether older backups can be restored. Restore uses the same
              resolution, and still tries the fallback after a separate key is
              set, for the backups made before it.
            </li>
            <li>
              <InlineCode>BACKUP_OFFSITE_UPLOAD_URL</InlineCode>: presigned PUT
              URL (S3/R2/B2 or any receiver). When set, the finished backup is
              uploaded there after the local write. It receives exactly one
              object per backup, because a presigned URL authorizes only one:
              the IV and auth tag travel inside the encrypted file.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="docker-only" title="Docker-only">
          <p className="text-sm text-muted-foreground">
            Read by <InlineCode>docker-compose.yml</InlineCode>; not used by the
            app itself.
          </p>
          <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
            <li>
              <InlineCode>POSTGRES_USER</InlineCode>,{" "}
              <InlineCode>POSTGRES_PASSWORD</InlineCode>,{" "}
              <InlineCode>POSTGRES_DB</InlineCode>
            </li>
            <li>
              <InlineCode>APP_PORT</InlineCode> (default 3000): the host port
              the app is published on.
            </li>
            <li>
              <InlineCode>HOST_BIND</InlineCode> (default{" "}
              <InlineCode>127.0.0.1</InlineCode>): the interface that port binds
              to. The compose file assumes a reverse proxy on the same host; set{" "}
              <InlineCode>0.0.0.0</InlineCode> to publish on every interface and
              firewall it yourself. It is also passed into the container, where
              the app reads it to decide whether plain HTTP is safe on localhost
              and whether to warn at boot that the port looks exposed.
            </li>
          </ul>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Under compose, <InlineCode>DATABASE_URL</InlineCode> and{" "}
            <InlineCode>DATABASE_SSL</InlineCode> in{" "}
            <InlineCode>.env</InlineCode> are not used: the compose file builds
            the URL for its bundled Postgres from the three variables above and
            sets it on the app service, which takes precedence. To point a
            compose deployment at a managed database, see{" "}
            <a
              href="/docs/self-hosting#managed-postgres"
              className="text-primary hover:underline"
            >
              Self-Hosting to Using a managed PostgreSQL
            </a>
            .
          </p>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            An older <InlineCode>.env</InlineCode> may still carry{" "}
            <InlineCode>DB_PORT</InlineCode>. Nothing reads it:{" "}
            <InlineCode>docker-compose.yml</InlineCode> publishes no host port
            for Postgres at all, so the database is reachable only from inside
            the compose network at <InlineCode>postgres:5432</InlineCode>.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="ai-models" title="AI Providers & Models">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Real context-window and max-output-token limits per model, for every
          provider currently in <InlineCode>lib/ai/model-catalog.ts</InlineCode>
          . Numbers come straight from each provider&rsquo;s own published
          specs. &ldquo;Not verified&rdquo; means the provider does not publish
          that number, not that the model has no limit. The list is a selection:
          an account can use any other model of the same provider by its ID.
          Maintainers check it against the providers&rsquo; live model lists
          with <InlineCode>npm run check:ai-models</InlineCode>.
        </p>

        <DocsTable
          caption="Context window and max output tokens per AI model, from lib/ai/model-catalog.ts"
          columns={[
            { key: "provider", header: "Provider" },
            { key: "model", header: "Model" },
            { key: "context", header: "Context window" },
            { key: "maxOutput", header: "Max output tokens" },
            { key: "notes", header: "Notes", className: "w-full" },
          ]}
          data={AI_MODEL_CATALOG.flatMap((provider) =>
            provider.models.map((model) => ({
              provider: provider.name,
              model: model.label,
              context: model.contextWindow
                ? model.contextWindow.toLocaleString()
                : "not verified",
              maxOutput: model.maxOutputTokens
                ? model.maxOutputTokens.toLocaleString()
                : "not verified",
              notes:
                [
                  model.supportsThinking ? "Supports extended thinking." : "",
                  model.note ?? "",
                ]
                  .filter(Boolean)
                  .join(" ") || "-",
            })),
          )}
        />

        <DocsCallout variant="warning" title="AI features need real context">
          <p>
            Verifying findings or summarizing a full scan means loading a lot of
            scan output into the prompt. As a floor, look for a model with
            around <strong className="text-foreground">300,000 tokens</strong>{" "}
            of context. A small local model such as Ollama&rsquo;s default{" "}
            <InlineCode>llama3.2</InlineCode> has nowhere near that: it will
            degrade or break outright as more context gets loaded. See{" "}
            <a
              href="/docs/self-hosting/production#ai"
              className="text-primary underline-offset-2 hover:underline"
            >
              Going to production, AI providers
            </a>{" "}
            before pointing AI features at a local model.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="validation" title="Validation">
        <p className="text-sm text-muted-foreground">
          The config system has four validation gates, each catching a different
          class of mistake:
        </p>
        <ol className="list-decimal pl-6 space-y-2 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">Build time:</strong>{" "}
            <InlineCode>npm run typecheck</InlineCode>.{" "}
            <InlineCode>lib/config/registry.ts</InlineCode> and{" "}
            <InlineCode>lib/config/constants.ts</InlineCode> import each{" "}
            <InlineCode>CONFIG_*</InlineCode> constant by name, so renaming or
            removing one fails typecheck at its import site.
          </li>
          <li>
            <strong className="text-foreground">Write time:</strong>{" "}
            <InlineCode>validateSettingValue</InlineCode> builds a Zod schema
            from each registry entry&rsquo;s type and bounds and runs every
            admin-submitted value through it before the row is written. An
            out-of-range rate limit, a malformed URL, or the string{" "}
            <InlineCode>&quot;false&quot;</InlineCode> for a boolean is rejected
            rather than stored.
          </li>
          <li>
            <strong className="text-foreground">Server startup:</strong>{" "}
            <InlineCode>lib/config/env.ts</InlineCode> validates every required
            environment variable with Zod. A missing or malformed value throws
            before any request is served.
          </li>
          <li>
            <strong className="text-foreground">
              Server startup, before the first request:
            </strong>{" "}
            <InlineCode>instrumentation.ts</InlineCode> reads{" "}
            <InlineCode>vulnradar_schema_meta</InlineCode> and refuses to start
            if <InlineCode>schema_version</InlineCode> is below{" "}
            <InlineCode>CONFIG_MIN_SCHEMA_VERSION</InlineCode>. This runs in the
            same <InlineCode>register()</InlineCode> pass as the env validation
            above, ahead of any table creation, so a database too old to serve
            is caught at boot rather than on whatever request reaches it first.
          </li>
        </ol>
      </DocsSection>
    </DocsBody>
  );
}
