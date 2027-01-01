// CONFIG VALUES - Hardcoded Configuration Values

// These values are the source of truth for application configuration.
// Self-hosters: Modify these values to customize your deployment.

// GENERATED_CHECKS_LABEL comes from check-stats.generated.ts (written by
// scripts/knowledge/compile-checks-knowledge.mjs on every build/dev start, see its
// roundDownForLabel) so the "N+ checks" marketing number can never drift from
// the real, current check count the way a hand-typed "750+" eventually did. It
// is the value the app actually renders. TOTAL_CHECKS_LABEL in
// lib/config/registry.ts is a build-tier entry, which the admin panel shows
// read-only: this generated label is what ships. See the SettingTier doc
// comment in registry.ts.
import { OG_IMAGE_HASH } from "./og-image.generated";
import {
  ACTIVE_PROBE_COUNT,
  EXACT_DETERMINISTIC_CHECK_COUNT,
  EXACT_HEURISTIC_CHECK_COUNT,
  GENERATED_CHECKS_LABEL,
} from "./check-stats.generated";

// App metadata - UPDATE THESE FOR YOUR DEPLOYMENT
export const CONFIG_APP_NAME = "VulnRadar";
export const CONFIG_APP_SLUG = "vulnradar";
/**
 * What the in-app AI assistant calls itself.
 *
 * A module-level literal inside components/ai-chat/chat-widget.tsx until the
 * product tour needed to name it too. Copying it into a second file is how a
 * rename ends up half-applied, and this is a deployment-branding value like
 * the two above it, so it belongs here rather than in a component.
 */
export const CONFIG_AI_BOT_NAME = "Vera";

// Release-owned from here down. The in-app updater merges an operator's edits
// above with the release's edits below line by line, and two changed lines
// that touch are one conflict, so a renamed assistant must not sit directly
// on the version line every release bumps.
export const CONFIG_APP_VERSION = "4.2.26";
// The minimum database schema version this app requires.
// App 3.0.0 requires schema v3.0.0 (ai_conversations + email unsubscribe).
// 3.0.1 made no schema changes. 3.0.2 and 3.1.0 both added tables/columns
// (ai_usage, system_error_logs, scan_tags.source, the Public Scans
// directory's share_publicly_listed flag, and the engine-feedback tables),
// all folded into the same "3.0.0" migration bucket rather than a new
// schema version number, since schema v3.0.0 itself has never shipped to
// any production database yet -- see
// scripts/migrate/versions/2.0.0-to-3.0.0.mjs. Run `npm run db:migrate`
// to upgrade a v2 database before starting.
export const CONFIG_MIN_SCHEMA_VERSION = "3.0.0";

/**
 * Every schema version that has ever existed, oldest first.
 *
 * There are three, and the 3.x line has exactly one: the schema has not
 * changed since 3.0.0. This is the same list scripts/create-fresh-db keys its
 * SCHEMA_SOURCES on, and it is what makes a stored value like "3.5.0"
 * recognisable as wrong: 3.5.0 was an APP version that reached the
 * schema_version column, not a schema that was ever designed.
 */
export const CONFIG_KNOWN_SCHEMA_VERSIONS = ["1.0.0", "2.0.0", "3.0.0"];
// Tracks the scanner's detection logic specifically, independent of the app
// version above -- bumped only when a check's actual behavior changes.
// 3.0.2: fixed 3 false-positive bugs (dangerous-inline-js's overly broad
// Function() pattern, and both that check and the Trusted Types checks
// scanning framework-injected script content -- Next.js RSC streaming
// payloads and Cloudflare's bot-challenge script -- as if it were authored
// code; hardcoded-ip-addresses matching SVG icon path coordinates as IPs).
// 3.0.3: checkDKIM's selector list grew from 7 generic names to ~24,
// covering ProtonMail, Fastmail, Zoho, Mailchimp/Mandrill, SendGrid, and
// Klaviyo's own documented selectors (a domain on any of those previously
// false-flagged as missing DKIM despite having it correctly configured,
// caught scanning our own ProtonMail-hosted domain); and
// checkRobotsTxt's sensitive-path count no longer double-counts the same
// path when it's legitimately repeated across multiple User-agent blocks.
// 3.0.4: server-info no longer flags "Server: cloudflare"/"Server: Vercel"
// (names the CDN in front, not the origin's software or version -- gave an
// attacker nothing a real disclosure would). No new checks or categories
// added in either bump, so both are patch bumps, not minor.
// 3.1.0: two new categories.
// - "reputation" (3 checks): queries Google Web Risk for the scanned URL
//   and flags known malware/phishing/unwanted-software listings. Invisible
//   until WEB_RISK_API_KEY is configured, same pattern as every other
//   optional integration.
// - "active-probes" (1 check): the engine's first genuinely active check --
//   submits a canary value through every discovered form and flags one
//   that reflects it back unescaped (confirmed reflected XSS). Unlike
//   every other category, this one is opt-in only: it never runs from an
//   omitted/empty `scanners` filter, only when named explicitly (see
//   lib/scanner/async-checks.ts's buildBranches), since it writes to the
//   target instead of only reading it.
// 3.2.0: full accuracy audit across every existing check (metadata that
// described a different vulnerability than the detector actually looked
// for, context-blind keyword matches that fired on safe/defensive code or
// documentation, miscalibrated severities) -- 205 findings fixed, and 16
// checks removed outright for having no real backing detector (5 TLS
// cipher-suite checks impossible against Node's TLS stack, plus
// http-no-redirect, which fired regardless of whether the redirect was
// actually correct). Also added ~40 new checks across auth/API, headers,
// information disclosure, supply chain, email/DNS, client-side, secrets,
// and host-validation, each verified in both directions (fires on a real
// vulnerable example, stays silent on a safe/defensive counterexample and
// on documentation/tutorial context) before being shipped.
// 3.2.1: a real-world false-positive hunt against ~1200 third-party sites
// plus VulnRadar's own site (both public and behind login), grouping
// findings by title/host frequency to find systemic patterns at scale
// instead of reviewing case by case. Fixed: exposed-panel probes
// (Jenkins/Consul/MinIO/phpMyAdmin/Adminer/RabbitMQ) matching any SPA's
// catch-all shell response instead of the real panel; Twilio/Mailgun/
// Facebook secret patterns and the Twilio Account SID pattern
// specifically needing a nearby keyword too, since format alone still
// collided with unrelated tokens on large pages; the tagged-template XSS
// detector's unbounded regex spanning across unrelated later code;
// Connection String colliding with Sentry's own dsn= convention;
// safety-rating.ts's exploitable-pattern matcher bucketing every
// hardcoded-secret severity tier (including the deliberately low-risk
// ones) as "actively exploitable"; cookie-domain-no-leading-dot, a
// self-contradicting duplicate of cookie-domain-broad, merged and
// removed (794 checks total); prototype-pollution-client matching the
// standard defensive `= null` guard identically to a real sink; and,
// from scanning our own site specifically: form-method-get-sensitive (a
// React form's missing method attribute never means a real native GET
// submit), oauth-state-missing, bearer-token-exposed, sql-error-in-page
// and its differently-named twin sql-error-exposure, sensitive-endpoints,
// debug-endpoint, nginx/apache/iis-version-404-disclosure, source-code-
// comment, and email-enumeration (several from an unbounded regex
// bridging across unrelated page content -- one specifically from
// stripExampleContent deleting matched regions outright instead of
// replacing them, which could pull two distant, unrelated mentions
// directly adjacent to each other). Also recalibrated: dom-clobbering-
// vulnerable's "config" denylist entry (too generic, matches any docs
// heading anchor), hardcoded-ip-addresses missing the RFC 5737
// documentation ranges, admin-endpoint's evidence text overclaiming
// "publicly accessible" when it only checks URL shape (medium -> low),
// weak-password-policy matching the leading digit of "12" as "under 6",
// vibe-weak-password-policy firing on a login/existing-credential
// field's autocomplete="current-password"/"off" the same as a real
// signup field, and OCSP-stapling-absent / single-DNS-provider
// concentration downgraded from low to info. No new checks or
// categories, so a patch bump.
//
// 3.3.0: active-probes modularized into lib/scanner/active-probes/ (one
// module per probe), with 3 previously-ungated checks (CORS origin
// reflection, dangerous HTTP methods, X-Forwarded-Host injection) moved
// behind the same active-probes opt-in + verified-domain gate
// checkGraphQLIntrospection already had, plus 2 new probes: os-command-
// injection (shell-arithmetic canary) and confirmed-open-redirect
// (only probes a redirect parameter the page already discloses using).
// New supply-chain check osv-vulnerable-library queries OSV.dev live for
// every detected client-side library + version, supplementing the old
// static ~8-library CVE table. Finding confidence is now adaptive: a
// check with a real, statistically meaningful false-positive rate from
// user feedback has its findings' confidence discounted automatically
// (lib/scanner/adaptive-confidence.ts), closing a loop the admin Engine
// Feedback panel's aggregation already computed but never applied. New
// checks and a new engine-wide scoring behavior, so a minor bump.
// 3.3.1: detection-correctness patch -- ReDoS-safe body/tag regexes, cookie
// flag checks matched by attribute token (not whole-header substring), SPF
// lookup-count no longer inflated by a shared regex, DMARC sp= / CSP
// script-src-elem substring collisions fixed, TLS incomplete-chain now
// detected, MTA-STS mode read from the policy file. Scan results change, so a
// patch bump.
// 3.4.0: pages are read the way a browser acts on them. Code-pattern checks
// read stripProse's view (tags, behavioural attributes, authored script) and
// no longer match a vulnerable API named in a page's text; error-page checks
// match the pages' own markup. Checks judge the URL actually fetched after
// redirects, a meta-delivered CSP is read, and duplicate findings merge in
// more families. Two new TLS findings (certificate for the wrong hostname,
// untrusted chain). Fifty-three checks that could never fire leave the
// catalog, and 111 unreachable detectors are deleted. The open redirect probe
// also sends the protocol-relative bypass and resolves Location like a
// browser. Dedupe now runs over the whole scan, async findings included, and
// merges per component; the OSV.dev check reports one finding per library
// version, and the offline library table is an OSV-shaped snapshot with real
// per-advisory ranges and CVSS severities. Scan results and the check count
// change, with new checks, so a minor bump.
// 3.5.0: the same cycle kept going after 3.4.0 was set, and it added checks,
// so the number moved again rather than shipping new detections under the old
// one. New: a CSP nonce reused across two responses, MX records naming hosts
// that do not resolve, and exposed Go pprof, Symfony profiler, anonymous
// Grafana, open Elasticsearch and Jupyter. Changed: a CSP with wildcards in
// two directives reports one finding per directive instead of merging them
// into one that names a single directive; code checks read authored script
// only, so a marker inside a comment no longer hides a script; an OSV.dev
// outage makes the library check incomplete rather than clean; DNSSEC,
// dangling-CNAME and DoH answers are judged on the real response. Eighteen
// detectors that grew with the square of the page are linear, and the TLS
// branch reads one certificate with one handshake. New checks, so a minor
// bump.
// 3.5.1: SPF soft fail is info under an enforcing DMARC policy, config-file-
// leaked reads only the scanned host's links, article paths are not signed-in
// pages, and a crawl decodes its links, skips /cdn-cgi/ and gives the site-wide
// file check time to finish. Scan results change, so a patch bump.
// 3.6.0: three opt-in parameter probes (path traversal, blind SQL injection,
// header injection), a grade held at B by a confirmed high finding or by no
// main security header, and a crawl that names what it left out. New checks,
// so a minor bump.
//
// 3.6.1: the Cloudflare key check finds the prefixed tokens, and the older
// 40-character ones beside their name. Scan results change, so a patch bump.
//
// 3.6.2: the known flaws of a server, language or CMS version are held against
// the version before they count. The database had stopped doing that, and an
// up-to-date site was given flaws from old releases.
//
// 3.9.1: a refused or slow active test is said to be unfinished, a quoted
// database error is no longer an injection, and keys of every provider are
// found in script files. Scan results change, so a patch bump.
//
// 3.9.2: the form tests also fill textareas and send selects, so forms made of
// those are now tested. Scan results change, so a patch bump.
//
// 3.9.3: 134 critical and high checks are held to a page they must report and
// one they must not, and most of them changed for it. Scan results change, so
// a patch bump.
//
// 3.9.4: 70 medium checks got the same two pages as the serious ones, and most
// of them changed for it. Three ratings are lower: an external entity seen in
// SOAP or SVG, and a Twilio key ID. Scan results change, so a patch bump.
//
// 3.9.5: 100 low and info checks got the same two pages, and most of them
// changed for it. Scan results change, so a patch bump.
export const CONFIG_ENGINE_VERSION = "3.12.0";
// The most syndicated sentence in the product: it is the root meta
// description, the OpenGraph and Twitter description, the PWA manifest
// description, all three JSON-LD description fields, and the opening line of
// llms.txt. So it is the sentence that represents VulnRadar in every search
// result, every link unfurl, and every AI answer. It said "instant reports
// with severity ratings, actionable fix guidance, and team collaboration
// tools", which any competitor could have pasted verbatim; it now names the
// three things that are actually distinctive (the check count with its
// deterministic/heuristic split, the response evidence, a finding ID stable
// across runs). Keep it under ~200
// characters: search snippets truncate around 155, so the mechanism has to
// land in the first clause.
// The honest form of the check count: the rounded total and how many of them
// stand on a fact the response proves (deterministic) versus a pattern that
// usually means the problem (heuristic). The rule is in
// scripts/knowledge/check-evidence-split.mjs and the docs page /docs/checks.
export const CONFIG_CHECKS_SPLIT_LABEL = `${GENERATED_CHECKS_LABEL} checks: ${EXACT_DETERMINISTIC_CHECK_COUNT} deterministic, ${EXACT_HEURISTIC_CHECK_COUNT} heuristic`;
export const CONFIG_ACTIVE_PROBE_COUNT = ACTIVE_PROBE_COUNT;
export const CONFIG_APP_DESCRIPTION = `Open-source web vulnerability scanner. Paste a URL, get ${CONFIG_CHECKS_SPLIT_LABEL} back, each with the response evidence, a stable finding ID, and the config line that fixes it.`;
export const CONFIG_TOTAL_CHECKS_LABEL = GENERATED_CHECKS_LABEL;
// Canonical production origin. This is the fallback when NEXT_PUBLIC_APP_URL is
// not set at build time; it flows into every canonical tag, sitemap URL, robots
// host, OG/Twitter URL, and JSON-LD @id. It MUST be the real public apex so a
// build that forgets the env var (or any preview/sandbox deployment that does
// not override it) still self-canonicalizes to the production domain rather
// than pointing search engines and answer engines at a non-production host.
// Self-hosters override this with NEXT_PUBLIC_APP_URL for their own domain.
export const CONFIG_APP_URL = "https://vulnradar.dev";
export const CONFIG_APP_REPO = "VulnRadar/vulnradar.dev";
// The browser extension and the CLI live in repositories of their own. Their
// store listings and the npm package name are unchanged.
export const CONFIG_EXTENSION_REPO = "VulnRadar/vulnradar-extension";
export const CONFIG_CLI_REPO = "VulnRadar/vulnradar-cli";
// The three values below are VulnRadar's OWN community and store listings,
// not empty placeholders. That matters because the structured data
// (components/seo/structured-data.tsx) publishes whichever of them it uses as
// VulnRadar's own, and a published profile URL is an assertion of identity,
// not a link: a fork that
// ships these unchanged tells Google and every answer engine that its
// organisation and VulnRadar's are the same entity, and points its own
// users at someone else's Discord and someone else's extension listing.
// That file's filter(Boolean) only drops a value that IS empty, so it
// guards nothing while these are set.
//
// A fork or rebranded deployment overrides each one with the matching
// NEXT_PUBLIC_* variable (see lib/config/constants.ts and .env.example), or
// edits it here. There is no way to blank one through the environment,
// since an empty variable falls back to these defaults: a fork that has no
// Discord or no store listing sets the constant below to "" instead, which
// makes the filter(Boolean) load-bearing again.
export const CONFIG_DISCORD_INVITE_URL = "https://discord.gg/Y7R6hdGbNe";
export const CONFIG_CHROME_WEB_STORE_URL =
  "https://chromewebstore.google.com/detail/nbmifpplhhejdfokaglpomdnbaifngfj";
// Firefox AMO review passed 2026-08-15 -- see the status section of the
// extension repository's README, updated alongside this.
export const CONFIG_FIREFOX_ADDON_URL =
  "https://addons.mozilla.org/en-US/firefox/addon/vulnradar-website-scanner/";

// SOCIAL ACCOUNTS - UPDATE THESE FOR YOUR DEPLOYMENT
//
// The same identity warning as CONFIG_DISCORD_INVITE_URL above applies to
// every line here, and applies harder: each non-empty value is published in
// the JSON-LD Organization node's `sameAs` array, which is not a link but an
// assertion that the account IS this organisation. A fork that ships these
// unchanged tells Google and every answer engine that its organisation and
// VulnRadar's are the same entity, and sends its own visitors to someone
// else's channel.
//
// One exception: the shipped TikTok and Instagram URLs are not published in
// `sameAs`. Both profiles name vulnradar.dev, but nobody confirmed on
// 2026-11-21 that VulnRadar controls them, and only an account confirmed to be
// VulnRadar's may assert identity. They still render as footer and landing
// links. A deployment that sets its own does publish it, through
// NEXT_PUBLIC_SOCIAL_TIKTOK_URL or NEXT_PUBLIC_SOCIAL_INSTAGRAM_URL or, on
// Docker, by editing the constant below: any URL other than the shipped one
// is published. Once the owner confirms an account, setting that platform's
// `identity` back to true in lib/config/client-constants.ts is the whole change.
//
// Each platform is independently optional and empty is a first-class value:
// an empty string is the whole "off" switch, dropping that platform from the
// footer, from the landing page, and from `sameAs` at once. There is no
// second flag to remember. A deployment overrides one with the matching
// NEXT_PUBLIC_SOCIAL_*_URL variable (see lib/config/client-constants.ts and
// .env.example); an empty variable falls back to the constant below, so
// blanking one that ships non-empty means editing it here.
//
// Discord is not in this list and must not be added to it: it already has
// CONFIG_DISCORD_INVITE_URL above, and the registry in client-constants.ts
// reads that one. Two constants for one link is how a footer ends up
// pointing at a server the structured data does not claim.
//
// Declaration order here is not the render order; SOCIAL_LINKS in
// client-constants.ts owns that.
export const CONFIG_SOCIAL_YOUTUBE_URL = "https://www.youtube.com/@VulnRadar";
export const CONFIG_SOCIAL_TIKTOK_URL = "https://www.tiktok.com/@vulnradar";
export const CONFIG_SOCIAL_INSTAGRAM_URL =
  "https://www.instagram.com/vulnradar/";
export const CONFIG_SOCIAL_X_URL = "https://x.com/vulnradardev";
// Platforms VulnRadar has no account on. They ship empty on purpose: an
// unconfigured platform renders nothing at all rather than a dead icon, so
// this list can grow ahead of the accounts themselves.
export const CONFIG_SOCIAL_MASTODON_URL = "";
export const CONFIG_SOCIAL_BLUESKY_URL = "";
export const CONFIG_SOCIAL_LINKEDIN_URL = "";
export const CONFIG_SOCIAL_REDDIT_URL = "";
// A feed this site publishes, not an account that is this site, which is why
// it is the one entry excluded from `sameAs` (see SOCIAL_PROFILE_URLS in
// client-constants.ts). Still an absolute https URL like the rest.
export const CONFIG_SOCIAL_RSS_URL = "";

// The company whose servers this deployment runs on, credited in the footer as
// "Hosted by". Empty hides the credit, as does a URL that is not absolute
// https. Set per deployment with HOSTING_PROVIDER_NAME and HOSTING_PROVIDER_URL
// on the running server, never here.
export const CONFIG_HOSTING_PROVIDER_NAME = "";
export const CONFIG_HOSTING_PROVIDER_URL = "";

// Who operates this deployment, for the footer, the legal pages and receipts
// (lib/config/operator.ts). All empty on purpose, and they stay empty: this
// source is public, so a value here would name one operator on everybody
// else's server. Set the environment variables of the same names (without
// CONFIG_) on the running server instead. Empty means neutral wording.
// tests/repo/no-operator-details.test.ts holds these to "".
export const CONFIG_OPERATOR_NAME = "";
export const CONFIG_OPERATOR_TRADE_NAME = "";
export const CONFIG_OPERATOR_DESCRIPTION = "";
export const CONFIG_OPERATOR_ADDRESS = "";
export const CONFIG_OPERATOR_GOVERNING_STATE = "";
export const CONFIG_DMCA_AGENT_NAME = "";
export const CONFIG_DMCA_AGENT_ADDRESS = "";
export const CONFIG_DMCA_AGENT_PHONE = "";
export const CONFIG_DMCA_AGENT_EMAIL = "";
export const CONFIG_DMCA_DIRECTORY_NAMES = "";

// Emails - UPDATE THESE FOR YOUR DEPLOYMENT
export const CONFIG_SUPPORT_EMAIL = "support@vulnradar.dev";
export const CONFIG_LEGAL_EMAIL = "legal@vulnradar.dev";
export const CONFIG_SECURITY_EMAIL = "security@vulnradar.dev";
export const CONFIG_ENTERPRISE_EMAIL = "enterprise@vulnradar.dev";
export const CONFIG_NOREPLY_EMAIL = "noreply@vulnradar.dev";
export const CONFIG_TERMS_UPDATED_AT = "2026-08-14";
// The date the Terms and the Acceptable Use Policy show as "last updated", and
// the revision signed-in users are told about once in a dismissible notice.
// Moving it never asks anyone to re-accept: CONFIG_TERMS_UPDATED_AT does that,
// and it also signs out the browser extension until they do.
// The Effective date shown on the Terms and the Privacy Policy, and the date
// the one-time notice compares against. Set it to the release date before
// shipping. A privacy-only edit moves CONFIG_PRIVACY_UPDATED_AT instead.
export const CONFIG_TERMS_REVISED_AT = "2026-12-23";
export const CONFIG_TERMS_REVISION_SUMMARY =
  "We updated the privacy policy and terms. The product, your account, your data and the free plan stay the same.";
// The date the privacy page shows as its "last updated". It is separate from
// CONFIG_TERMS_UPDATED_AT on purpose: that one decides who must re-accept the
// terms (and an extension session is refused with 403 TERMS_ACCEPTANCE_REQUIRED
// until they do), so a privacy-only edit moves this date and leaves the terms
// date alone.
export const CONFIG_PRIVACY_UPDATED_AT = "2026-12-30";
// Short admin-editable note describing what changed, shown in the re-accept
// modal's "what changed" callout alongside CONFIG_TERMS_UPDATED_AT. Empty
// hides that callout entirely.
//
// 2026-08-14: Privacy Policy now discloses staff impersonation and team
// resource sharing; Terms and Acceptable Use now describe API key/rate
// limits and scan technique accurately instead of a stale flat number, and
// Terms' scan-history retention line now matches the Privacy Policy instead
// of contradicting it.
//
// 2026-08-14 (second pass): Privacy Policy also corrected how it described
// TOTP/backup-code storage (TOTP secret is encrypted, backup codes are
// hashed -- the two had been swapped), corrected the Data Storage and
// Security section's blanket "hashed" claim for session tokens (stored as
// the raw token, not a hash) and API keys (encrypted by default, hashed
// only as a fallback with no encryption key configured), fixed a stale
// internal "see Section 3" cross-reference, and added disclosures that were
// missing entirely: GitHub OAuth / repo-based AI code review as a
// third-party integration, and email delivery logs, finding feedback, and
// in-app notifications in the Data Retention list. Set this back to "" on
// the next date bump that doesn't change any actual legal text.
export const CONFIG_TERMS_CHANGE_SUMMARY =
  "We updated the Privacy Policy to accurately describe how session tokens, API keys, and 2FA codes are stored, disclosed staff account-access support, team data sharing, and GitHub repo AI review, and fixed stale technical details in the Terms and Acceptable Use Policy.";

// BRANDING - UPDATE THESE FOR YOUR DEPLOYMENT

export const CONFIG_LOGO_URL = "/favicon.svg";
// Brand blue. Keep in sync with `--primary` in app/globals.css
// (hsl(213 94% 68%)). Used for the PWA theme colour and the browser UI tint.
export const CONFIG_PRIMARY_COLOR = "#60a5fa";
export const CONFIG_BACKGROUND_COLOR_DARK = "#0d1117";

// SEO - UPDATE THESE FOR YOUR DEPLOYMENT
//
// Everything search engines and social cards read is declared here so a
// self-hosted deployment can rebrand without editing page files.

// Short pitch used as the default meta description and OpenGraph description.
export const CONFIG_SEO_TAGLINE = "Web Vulnerability Scanner";

// Terms to rank for. Keep these honest: stuffing unrelated terms is penalised.
export const CONFIG_SEO_KEYWORDS = [
  "vulnerability scanner",
  "web security scanner",
  "website security check",
  "security headers scanner",
  "SSL TLS scanner",
  "open source security scanner",
  "OWASP scanner",
  "API security testing",
  "self-hosted vulnerability scanner",
  "CI security scanning",
  // High-intent commercial queries the scanner genuinely answers.
  "vulnerability assessment",
  "vulnerability assessment pricing",
  "vulnerability management pricing",
  "vulnerability scanning service pricing",
  "api scanner online",
  "online vulnerability scanner",
];

// Social card image, relative to the app root. 1200x630 is the size Twitter,
// LinkedIn, Slack, and Discord all render without cropping. Generated asset:
// OgDefaultCard in app/_og/card.tsx, the same component system the check, host
// and shared-report cards use, rendered by `node scripts/assets/build-og-image.mjs`
// into public/og-image.png and the hash below. SEO_OG_IMAGE in lib/config/registry.ts is a build-tier entry, so an
// admin edit there is stored and never read: this constant is what ships.
// The ?v= is a cache key, not decoration. /og-image.png is a stable path, so
// every cache that keys on the URL kept serving whatever bytes it fetched
// first: the card changed on 31 August and Discord was still showing the old
// one two weeks later. Discord's ~2 hour refresh re-scrapes the link's
// metadata, but the image itself is proxied through media.discordapp.net and
// cached far longer, and Cloudflare caches PNGs at the edge on top of that.
// The hash is the image's own content, regenerated by
// scripts/assets/build-og-image.mjs, so the URL changes exactly when the
// picture does and never otherwise.
export const CONFIG_SEO_OG_IMAGE = `/og-image.png?v=${OG_IMAGE_HASH}`;
export const CONFIG_SEO_OG_IMAGE_WIDTH = 1200;
export const CONFIG_SEO_OG_IMAGE_HEIGHT = 630;
// What the card draws, as one plain sentence for the image's alt text.
// tests/app/_og/site-card.test.ts fails when OgDefaultCard and this sentence
// stop agreeing, so edit both together.
export const CONFIG_SEO_OG_IMAGE_ALT = `${CONFIG_APP_NAME} wordmark and the headline Scan any website for security issues, beside a sample result card for example.com with grade A, the verdict Nothing exploitable found, a findings bar, a risk score of 2 out of 10 and an SSL grade of A+.`;

// Social handles. Leave a value empty to omit that tag entirely.
//
// Empty here is not the same as no tag. lib/config/constants.ts falls back to
// the handle in CONFIG_SOCIAL_X_URL when this is blank, so a deployment with an
// X account gets the attribution line without stating the account twice, and
// one with no X account still publishes nothing rather than an empty tag
// (lib/seo/metadata.ts and app/layout.tsx both drop `twitter:site` when the
// resolved value is empty).
//
// Set this, with the leading @, only to publish a handle that differs from the
// social profile, or via NEXT_PUBLIC_SEO_TWITTER_HANDLE.
export const CONFIG_SEO_TWITTER_HANDLE = "";
export const CONFIG_SEO_GITHUB_URL = `https://github.com/${CONFIG_APP_REPO}`;

// Search Console / Bing / Yandex ownership tokens. Leave empty to skip.
//
// Empty is the correct SHIPPED default whatever the deployment does: a token
// proves ownership of one property, so a fork or a self-hoster publishing
// VulnRadar's token in their own <head> would be claiming a site they do not
// own. Set them per deployment via GOOGLE_SITE_VERIFICATION and
// BING_SITE_VERIFICATION on the running server (read on each request, see
// getSiteVerification() in lib/config/constants.ts; the NEXT_PUBLIC_* names
// still work when baked in at build time), or verify by DNS TXT record
// instead and leave these alone.
export const CONFIG_SEO_GOOGLE_VERIFICATION = "";
export const CONFIG_SEO_BING_VERIFICATION = "";

// Language and region the content targets.
export const CONFIG_SEO_LOCALE = "en_US";
export const CONFIG_SEO_LANGUAGE = "en";

// Organisation details for the JSON-LD Organization node.
// The year of the first commit (2026-02-08) and of release 1.0.0 in the
// changelog. tests/lib/config/config-values.test.ts ties it to the oldest
// changelog entry.
export const CONFIG_SEO_ORG_FOUNDING_YEAR = "2026";
export const CONFIG_SEO_LICENSE = "GPL-3.0";

// COOKIE CONFIGURATION - UPDATE IF NEEDED FOR YOUR DEPLOYMENT

export const CONFIG_SESSION_COOKIE_NAME = "vulnradar_session";
export const CONFIG_SESSION_MAX_AGE_DAYS = 7;

export const CONFIG_VERSION_COOKIE_NAME = "vulnradar_last_seen_version";
export const CONFIG_VERSION_COOKIE_MAX_AGE_DAYS = 365;

export const CONFIG_DEVICE_TRUST_COOKIE_NAME = "vulnradar_device_trusted";
export const CONFIG_DEVICE_TRUST_MAX_AGE_DAYS = 30;

export const CONFIG_2FA_PENDING_COOKIE_NAME = "vulnradar_2fa_pending";
export const CONFIG_2FA_PENDING_MAX_AGE_SECONDS = 300;

// AUTHENTICATION TIMEOUTS - UPDATE IF NEEDED

export const CONFIG_SESSION_TIMEOUT_DAYS = 7;
export const CONFIG_PASSWORD_RESET_HOURS = 1;
export const CONFIG_EMAIL_VERIFICATION_HOURS = 24;
export const CONFIG_DEVICE_TRUST_DAYS = 30;
export const CONFIG_TOTP_VALIDITY_SECONDS = 30;
export const CONFIG_CLEANUP_INTERVAL_MS = 86400000;

// How long an emailed 6-digit 2FA code stays valid, whether it was sent by
// the password login flow, the OAuth login flow, or a manual resend. All
// three write to the same email_2fa_codes table with the same lifetime.
export const CONFIG_EMAIL_2FA_CODE_EXPIRY_MINUTES = 10;

// Minimum wait enforced between emailed 2FA code resend requests
// (app/api/v3/auth/2fa/email-send/route.ts). Guards both the SQL
// freshness check and the reported Retry-After.
export const CONFIG_EMAIL_2FA_RESEND_COOLDOWN_SECONDS = 60;

// OAuth state token lifetimes. NOT admin-configurable (see
// NEVER_CONFIGURABLE in registry.ts): these are anti-replay/anti-CSRF
// windows on the signed OAuth state token, and widening them weakens that
// protection. Read once per sign/verify call from these constants, not from
// the runtime resolver.
//
// How long a Discord-connect state token stays valid (seconds). Tight on
// purpose: this flow assumes an already-signed-in user re-approving a link,
// not a full first-time OAuth handshake.
export const CONFIG_DISCORD_OAUTH_STATE_TTL_SECONDS = 60;
// How long the GitHub/Discord sign-in, sign-up, and account-link
// OAuth state token stays valid (seconds). Longer than the Discord-connect
// window above: this covers a full first-time provider consent screen.
export const CONFIG_OAUTH_STATE_TTL_SECONDS = 5 * 60;
// Maximum allowed future-dated timestamp skew accepted on an incoming OAuth
// state token before it is treated as forged/expired (seconds). Shared by
// both state formats above -- previously hardcoded identically in each
// file.
export const CONFIG_OAUTH_STATE_CLOCK_SKEW_SECONDS = 5 * 60;

// TOTP/2FA login code clock-drift tolerance: accepts the current 30-second
// step plus this many steps before/after. NOT admin-configurable (see
// NEVER_CONFIGURABLE in registry.ts): this is a brute-force/drift tradeoff
// on the second factor itself.
export const CONFIG_TOTP_VERIFY_WINDOW = 1;

// GDPR data export: how often a user can request a fresh export. See
// app/api/v3/data-request/route.ts, which enforces this same number
// server-side; kept here so the profile privacy tab can compute the exact
// cooldown-end timestamp itself right after a download instead of guessing.
export const CONFIG_DATA_EXPORT_COOLDOWN_DAYS = 30;

// Floor enforced on signup and reset alike, so the two flows cannot drift
// apart (they used to: 8 characters at signup, 12 at reset).
export const CONFIG_PASSWORD_MIN_LENGTH = 12;

// How often the periodic database cleanup pass (expired sessions, tokens,
// old scans, stale caches, etc, see lib/database/cleanup.ts) runs.
// Distinct from CONFIG_CLEANUP_INTERVAL_MS above, which only gates the
// much cheaper inline expired-session check inside getSession().
export const CONFIG_DB_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

// How often the scheduled-scans worker (lib/scanner/scheduled-scans-worker.ts)
// polls scheduled_scans for due rows. Short enough that an hourly schedule's
// jitter window (up to 15 min, see schedule-timing.ts) is covered by several
// polling ticks, long enough that idle deployments with no due schedules
// aren't hitting the database every few seconds for nothing.
export const CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS = 2 * 60 * 1000;

// How many due schedules the worker runs concurrently per polling tick.
// Bounds the worst case (a large backlog of overdue schedules, or many
// same-cadence schedules landing in one tick) to a fixed number of
// simultaneous scans instead of firing them all via one big Promise.all --
// the actual crash-prevention mechanism for a thundering herd. A backlog
// larger than this just spreads across more polling ticks instead of all
// running at once.
export const CONFIG_SCHEDULE_WORKER_BATCH_CONCURRENCY = 5;

// Floor for how long a claimed schedule row is "soft-locked" (next_run_at
// pushed forward) while its scan runs, in minutes. NOT admin-configurable
// (see NEVER_CONFIGURABLE in registry.ts). It is only the floor: the worker
// raises it from the live SCAN_TIMEOUT_SECONDS setting at claim time, because
// that setting goes up to an hour and a lock shorter than the scan it covers
// expires mid-run and lets the next polling tick claim and re-run the same
// schedule.
export const CONFIG_SCHEDULE_WORKER_CLAIM_BUFFER_MINUTES = 15;

// How often the stale-scan sweep (lib/scanner/stale-scan-sweep.ts) runs.
// The sweep's own age guard already refuses to touch anything younger than
// twice the longest configured scan budget, so this only decides how promptly
// a row that IS past that guard gets released; 5 minutes matches the periodic
// database cleanup's cadence. NOT admin-configurable (see NEVER_CONFIGURABLE
// in registry.ts): read once when the timer is registered.
export const CONFIG_STALE_SCAN_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

// IP BINDING - UPDATE IF NEEDED
//
// Optionally binds a session or API key to the subnet it was first seen
// on, as a defense against a stolen session cookie or leaked API key
// being replayed from a different network. Comparison is subnet-level,
// not exact IP: mobile carriers, wifi-to-cellular handoffs, and
// corporate NATs routinely rotate the last IPv4 octet mid-session, and a
// strict exact-IP check would sign real users out constantly. A mismatch
// never hard-locks an account -- a session mismatch is treated like an
// expired session (log in again) and an API key mismatch declines only
// that one request without revoking the key -- and the account owner is
// notified either way. See lib/auth/auth.ts and lib/api/api-keys.ts.
//
// Both are off by default. This is a live SaaS with real mobile users as
// well as a self-hostable product marketed for CI use: a browser session
// genuinely does move between networks, and an API key is not
// necessarily the "stable script IP" it sounds like -- a key used from
// GitHub Actions or another shared-runner CI provider gets a different,
// unpredictable IP on every run, not a fixed one. Turning this on is the
// right call for a self-hoster running scans from one fixed server or a
// team that wants session hijacking alerts badly enough to accept some
// re-login prompts; it is not a safe blanket default for every
// deployment.
export const CONFIG_SESSION_IP_BINDING_ENABLED = false;
export const CONFIG_SESSION_IP_BINDING_IPV4_PREFIX = 24;
export const CONFIG_SESSION_IP_BINDING_IPV6_PREFIX = 48;

export const CONFIG_API_KEY_IP_BINDING_ENABLED = false;
// API keys are bound to a narrower subnet than sessions when enabled: a
// script or server that's a good fit for this feature at all usually has
// one address, not a rotating carrier-assigned range, so the tighter
// default is the stronger, still-correct policy for that case.
export const CONFIG_API_KEY_IP_BINDING_IPV4_PREFIX = 32;
export const CONFIG_API_KEY_IP_BINDING_IPV6_PREFIX = 128;

// DATABASE CONNECTION POOL - UPDATE IF NEEDED
//
// Defaults are sized for a single-box self-hosted deployment (the
// `docker compose up` path) against a stock PostgreSQL, which allows 100
// connections in total. Every app process opens its own pool, so the real
// ceiling is CONFIG_DB_POOL_MAX times the number of processes.
//
// Each value can be overridden per deployment without a rebuild. See
// lib/database/db.ts for the environment variable names.

// Maximum simultaneous connections held open by one app process.
// Raise this only after raising PostgreSQL's max_connections to match.
//
// The other per-process ceiling to size a box by is password hashing. The
// published image sets UV_THREADPOOL_SIZE=16 so DNS lookups, file reads and
// zlib are not queued behind a slow scrypt. One scrypt holds about 128 MiB, so
// if every thread hashed at once that would be 16 x 128 MiB = 2 GiB;
// SCRYPT_MAX_CONCURRENT in lib/auth/password-hash.ts holds it at 2 x 128 MiB =
// 256 MiB however large the threadpool is. Raise that limiter only with the
// container's memory limit in mind.
export const CONFIG_DB_POOL_MAX = 10;

// Minimum connections kept warm. 0 lets the pool drain fully when idle,
// which is what a small self-hosted box wants. Set it above 0 on a busy
// deployment to avoid paying TCP plus TLS setup on the first request
// after a quiet period.
export const CONFIG_DB_POOL_MIN = 0;

// How long an idle connection is kept before the pool closes it.
export const CONFIG_DB_IDLE_TIMEOUT_MS = 30000;

// How long a caller waits for a free connection before failing. This is
// the backpressure knob: when the pool is saturated, requests fail here
// with a clear error instead of piling up unbounded.
export const CONFIG_DB_CONNECTION_TIMEOUT_MS = 5000;

// Server-side cap on a single statement. Prevents one slow query from
// occupying a pool slot indefinitely and starving login.
export const CONFIG_DB_STATEMENT_TIMEOUT_MS = 30000;

// Client-side cap on a single query. Kept equal to the statement timeout
// so the driver and the server agree on when to give up.
export const CONFIG_DB_QUERY_TIMEOUT_MS = 30000;

// Budget for the database probe in the readiness endpoint. Deliberately
// short: a health check that hangs is worse than one that reports failure.
export const CONFIG_DB_HEALTHCHECK_TIMEOUT_MS = 3000;

// ADMIN ALERTS
//
// Outbound webhook for critical system events (boot-time schema failures,
// scans orphaned by an unclean shutdown), so an operator finds out without
// having to keep /admin open. Works with Slack/Discord/PagerDuty/any SIEM
// that accepts an incoming webhook -- no vendor-specific integration.
// Leave the URL empty to disable (default: off, no operator has configured
// one yet). See lib/admin/alert-webhook.ts.
export const CONFIG_ADMIN_ALERT_WEBHOOK_URL = "";
export const CONFIG_ADMIN_ALERT_WEBHOOK_SECRET = "";

// Posts this instance's release notes to one Discord channel, once per version,
// after an update (lib/changelog/announce.ts). Empty means off. The ping is
// "everyone", "here" or a role ID, and empty mentions nobody.
export const CONFIG_DISCORD_CHANGELOG_WEBHOOK_URL = "";
export const CONFIG_DISCORD_CHANGELOG_PING = "";

// A staff or admin account without two-factor is refused by every admin
// route (requireStaff/requireAdmin in lib/auth/authorization.ts). On by
// default from 4.0.0: off, one stolen staff password reached impersonation,
// backups and every admin power. An upgrade is what must not lock anyone out
// silently, so the first 4.0.0 boot of a database whose staff include an
// account without two-factor saves an explicit "false" row for it and says so
// in the log (decideStaffTwoFactorDefault in lib/database/boot/backfills.ts).
export const CONFIG_ENFORCE_STAFF_2FA = true;

// When on, an account created from then on starts with
// users.scans_private_by_default = true, so its scans stay off the public
// /host/<hostname> page until the owner turns the account setting off.
// Existing accounts are never changed by this; those whose scans are public
// see ScanPrivacyNotice once on the dashboard. Read at every place that
// inserts a users row: createUser and createOAuthUser in lib/auth/auth.ts,
// and app/api/v3/auth/staff-invite/[token]/route.ts.
export const CONFIG_NEW_ACCOUNT_SCANS_PRIVATE = true;

// Staff SSO: a generic OIDC login path for staff/admin accounts (AUDIT-010,
// admin-feature-gap: "privileged accounts authenticate the same as
// customers, so a self-hosting org can't put admin access behind their own
// IdP"). Deliberately protocol-generic (not a specific vendor SDK) so it
// points at any OIDC-compliant issuer (Okta, Azure AD/Entra ID, Google
// Workspace, Authentik, Keycloak, etc) via that issuer's own discovery
// document, the same way this app already lets an operator point
// AI_PROVIDER at any OpenAI-compatible endpoint rather than hardcoding one
// vendor. All three empty by default -- disabled until an operator
// configures their own IdP. See lib/auth/staff-oidc.ts.
export const CONFIG_STAFF_OIDC_ISSUER_URL = "";
export const CONFIG_STAFF_OIDC_CLIENT_ID = "";
export const CONFIG_STAFF_OIDC_CLIENT_SECRET = "";
// Off: staff SSO trusts an address only when the ID token's email_verified
// claim says so. On lets a provider that never sends the claim in, and still
// refuses one that says false. See lib/auth/staff-oidc.ts.
export const CONFIG_STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED = false;

// RATE LIMITING - UPDATE IF NEEDED

export const CONFIG_RATE_LIMIT_LOGIN_ATTEMPTS = 5;
export const CONFIG_RATE_LIMIT_LOGIN_WINDOW_MINUTES = 15;

export const CONFIG_RATE_LIMIT_SIGNUP_ATTEMPTS = 3;
export const CONFIG_RATE_LIMIT_SIGNUP_WINDOW_MINUTES = 60;

export const CONFIG_RATE_LIMIT_FORGOT_PASSWORD_ATTEMPTS = 3;
export const CONFIG_RATE_LIMIT_FORGOT_PASSWORD_WINDOW_MINUTES = 10;

// The two per-EMAIL counters that sit on top of the per-IP signup and
// forgot-password limits above. These are the buckets that actually stop the
// attack each route's own comment describes: an attacker rotating IPs through
// a residential proxy pool defeats the per-IP limit entirely, but every
// request still lands on the same normalized address here. They were inline
// literals at the two call sites until AUDIT-014#magic-08, which meant an
// operator responding to a signup- or reset-flood could tighten every limiter
// in the admin panel and leave these two at their compiled values.
export const CONFIG_RATE_LIMIT_SIGNUP_EMAIL_ATTEMPTS = 5;
export const CONFIG_RATE_LIMIT_SIGNUP_EMAIL_WINDOW_MINUTES = 60;

export const CONFIG_RATE_LIMIT_FORGOT_PASSWORD_EMAIL_ATTEMPTS = 3;
export const CONFIG_RATE_LIMIT_FORGOT_PASSWORD_EMAIL_WINDOW_MINUTES = 60;

// Per-user caps on domain verification. Adding a domain writes a row and mints
// a verification token; verifying fires a live DNS lookup. Both are cheap
// individually and unbounded without a gate. These numbers are the ones the
// API docs quote, so they have to be editable for the docs to stay true.
export const CONFIG_RATE_LIMIT_DOMAIN_ADD_ATTEMPTS = 20;
export const CONFIG_RATE_LIMIT_DOMAIN_ADD_WINDOW_MINUTES = 60;

export const CONFIG_RATE_LIMIT_DOMAIN_VERIFY_ATTEMPTS = 30;
export const CONFIG_RATE_LIMIT_DOMAIN_VERIFY_WINDOW_MINUTES = 60;

export const CONFIG_RATE_LIMIT_API_REQUESTS = 100;
export const CONFIG_RATE_LIMIT_API_WINDOW_MINUTES = 60;

export const CONFIG_RATE_LIMIT_SCAN_REQUESTS = 100;
export const CONFIG_RATE_LIMIT_SCAN_WINDOW_MINUTES = 60;

export const CONFIG_RATE_LIMIT_BULK_SCAN_REQUESTS = 10;
export const CONFIG_RATE_LIMIT_BULK_SCAN_WINDOW_MINUTES = 60;

// Scans of one server address per hour, across every account and demo
// visitor (lib/rate-limiting/target-limits.ts). The tight per-address budget
// there (120 an hour) is per account, because unrelated sites share CDN
// anycast addresses; this is the total ceiling over all of them, so many
// accounts each pointing a few names at one server still meet a limit. Sized
// so a shared Cloudflare, Fastly or CloudFront address never reaches it at
// today's volume.
export const CONFIG_TARGET_ADDRESS_SCANS_PER_HOUR = 2000;

// Per-user cap on BrowserBase session creation. BrowserBase is a paid
// metered service, so without this a compromised session cookie can rack
// up real cost.
export const CONFIG_RATE_LIMIT_BROWSER_SESSION_ATTEMPTS = 20;
export const CONFIG_RATE_LIMIT_BROWSER_SESSION_WINDOW_MINUTES = 60;

// Per-user cap on AI support chat requests, to prevent cost amplification.
export const CONFIG_RATE_LIMIT_AI_CHAT_ATTEMPTS = 60;
export const CONFIG_RATE_LIMIT_AI_CHAT_WINDOW_MINUTES = 60;

// Per-admin cap on admin PATCH re-auth attempts, to prevent brute-forcing
// the admin password through the re-auth gate.
export const CONFIG_RATE_LIMIT_ADMIN_REAUTH_ATTEMPTS = 10;
export const CONFIG_RATE_LIMIT_ADMIN_REAUTH_WINDOW_MINUTES = 15;

// Per-user cap on billing verification code attempts. 6-digit codes have
// 900k combinations; without this gate an attacker with a stolen session
// cookie could brute-force the code in its validity window.
export const CONFIG_RATE_LIMIT_BILLING_VERIFY_ATTEMPTS = 5;
export const CONFIG_RATE_LIMIT_BILLING_VERIFY_WINDOW_MINUTES = 5;

// Per-user cap on team invite sends, to prevent email spam via a
// compromised or malicious team-owner account.
export const CONFIG_RATE_LIMIT_TEAM_INVITE_ATTEMPTS = 20;
export const CONFIG_RATE_LIMIT_TEAM_INVITE_WINDOW_MINUTES = 60;

// Per-user cap on AI finding-verification requests (POST /api/v3/scan/verify
// and POST /api/v3/scan/verify-batch share this one bucket -- both run the
// same per-finding AI verification pipeline, so a caller can't double their
// effective quota by hitting the two routes separately). Tighter than
// CONFIG_RATE_LIMIT_AI_CHAT_ATTEMPTS even though it fires far less often
// (once per scan review, not once per message): a single request here fans
// out into one AI call per finding, so its worst-case cost per request is
// much higher than one chat message.
export const CONFIG_RATE_LIMIT_AI_VERIFY_ATTEMPTS = 20;
export const CONFIG_RATE_LIMIT_AI_VERIFY_WINDOW_MINUTES = 60;

// Per-user cap on AI scan-summary generation (POST
// /api/v3/history/[id]/summary). A cached summary short-circuits before this
// gate is even checked (see the route), so this only bounds genuine
// generate/regenerate calls, not repeat views of an existing summary.
export const CONFIG_RATE_LIMIT_AI_SUMMARY_ATTEMPTS = 20;
export const CONFIG_RATE_LIMIT_AI_SUMMARY_WINDOW_MINUTES = 60;

// Per-user cap on scan tag add/remove calls (POST /api/v3/scan/tags). No
// external cost like AI or email, but still an unbounded write against a
// user's own scan history without a gate -- generous enough that normal
// tagging never hits it.
export const CONFIG_RATE_LIMIT_SCAN_TAGS_ATTEMPTS = 60;
export const CONFIG_RATE_LIMIT_SCAN_TAGS_WINDOW_MINUTES = 60;

// Per-IP cap on GET /api/v3/public-scans -- unauthenticated by design (it's
// a public directory), which means it's also unauthenticated by design for
// an attacker: no session/API-key gate to fall back on, so this is the only
// throttle standing between it and a paginated-query amplification target.
// Generous enough that a real visitor paging through the directory never
// hits it.
export const CONFIG_RATE_LIMIT_PUBLIC_SCANS_ATTEMPTS = 60;
export const CONFIG_RATE_LIMIT_PUBLIC_SCANS_WINDOW_MINUTES = 1;

// Per-userId cap on 2FA/TOTP verification attempts (POST
// /api/v3/auth/2fa/verify), the brute-force throttle on 6-digit codes.
export const CONFIG_RATE_LIMIT_2FA_VERIFY_ATTEMPTS = 5;
export const CONFIG_RATE_LIMIT_2FA_VERIFY_WINDOW_MINUTES = 5;

// Per-user cap on opening support tickets (POST /api/v3/support-tickets).
// Every new ticket emails staff, so without its own bucket one account could
// fill the support inbox and the staff mailbox in a minute. Five an hour is
// more than a real person with a real problem opens.
export const CONFIG_RATE_LIMIT_SUPPORT_TICKET_CREATE_ATTEMPTS = 5;
export const CONFIG_RATE_LIMIT_SUPPORT_TICKET_CREATE_WINDOW_MINUTES = 60;

// Per-user cap on a ticket owner closing and reopening their own tickets
// (PATCH /api/v3/support-tickets/[id]). A reopen notifies staff, so a
// close/reopen loop was an email loop.
export const CONFIG_RATE_LIMIT_SUPPORT_TICKET_STATUS_ATTEMPTS = 20;
export const CONFIG_RATE_LIMIT_SUPPORT_TICKET_STATUS_WINDOW_MINUTES = 60;

// Per-IP cap on the contact forms. They used the general API bucket (100 an
// hour), which is two orders of magnitude more mail than a person sends
// through a contact form, from a route that needs no account at all.
export const CONFIG_RATE_LIMIT_CONTACT_FORM_ATTEMPTS = 5;
export const CONFIG_RATE_LIMIT_CONTACT_FORM_WINDOW_MINUTES = 60;

// Per-user cap on host reputation lookups (GET /api/v3/scan/reputation). The
// browser extension asks once per site visited, so it needs far more room than
// the general API bucket without being unlimited.
export const CONFIG_RATE_LIMIT_REPUTATION_REQUESTS = 600;
export const CONFIG_RATE_LIMIT_REPUTATION_WINDOW_MINUTES = 60;

// Per-API-key cap on GET /auth/me. The endpoint is the extension's identity
// check and does not spend the key's budget, so this is what stops a leaked
// key from turning it into a free stream of quota queries. The extension is
// nowhere near this: it asks on popup open and service-worker start.
export const CONFIG_RATE_LIMIT_AUTH_ME_REQUESTS = 60;
export const CONFIG_RATE_LIMIT_AUTH_ME_WINDOW_MINUTES = 1;

// SCANNING CONFIGURATION - UPDATE IF NEEDED

export const CONFIG_MAX_URL_LENGTH = 2048;
// Checked before the plan's own bulkScanUrls, so never below the largest one
// (tests/lib/billing/plan-limits-drift.test.ts).
export const CONFIG_MAX_URLS_BULK = 250;
export const CONFIG_SCAN_TIMEOUT_SECONDS = 300;
export const CONFIG_BULK_SCAN_TIMEOUT_SECONDS = 1800;
// Watchdog ceiling for a background crawl scan job (discovery + up to
// MAX_PAGES pages, each with its own ~15s fetch and ~15s async-check
// budget). Longer than CONFIG_SCAN_TIMEOUT_SECONDS because it covers many
// pages, shorter than CONFIG_BULK_SCAN_TIMEOUT_SECONDS because a crawl is
// bounded to one site rather than up to CONFIG_MAX_URLS_BULK arbitrary URLs.
export const CONFIG_CRAWL_SCAN_TIMEOUT_SECONDS = 900;
// Suggested interval for a client polling GET /api/v3/scan/status/:id.
// Not enforced server-side; exported so a UI consuming the endpoint has one
// source of truth instead of a hardcoded number in a component.
export const CONFIG_SCAN_STATUS_POLL_INTERVAL_MS = 2000;
export const CONFIG_DEFAULT_SEVERITY_THRESHOLD = "low";

// Abort timeout for the primary target-page fetch in every scan route that
// runs outside the shared execute-scan pipeline (demo scan, bulk scan,
// authenticated scan). lib/scanner/safe-fetch.ts's own default covers the
// main POST /api/v3/scan and /scan/crawl pipeline separately.
export const CONFIG_SCAN_FETCH_TIMEOUT_MS = 15000;
// Promise.race ceiling for the async-checks layer (DNS/TLS/reputation etc)
// in those same three routes -- a check that hasn't finished by this point
// is dropped from the result rather than delaying the response further.
export const CONFIG_SCAN_ASYNC_CHECKS_TIMEOUT_MS = 15000;
// Bytes read from the scanned page's response body before body-based checks
// run, in demo/bulk/authenticated scanning.
export const CONFIG_SCAN_RESPONSE_BODY_MAX_BYTES = 1 * 1024 * 1024;

// SCANNER ENGINE CONFIGURATION - UPDATE IF NEEDED
//
// Tunables for the core scan-execution and discovery pipelines
// (lib/scanner/*). Distinct from the request-shape limits above.

// How long a discovered-subdomain result (crt.sh/hackertarget/
// subdomain.center/rapiddns) is cached before a fresh lookup runs. Shared by
// the write side (app/api/v3/scan/discover/route.ts), the read-only lookup
// used by the shared-scan view (lib/scanner/subdomain-cache.ts), and the
// cleanup job's housekeeping delete (lib/database/cleanup.ts) -- all three
// read/write the same subdomain_cache table and must agree on the window.
export const CONFIG_SUBDOMAIN_CACHE_TTL_HOURS = 4;
// Simultaneous HEAD-request reachability checks fired per batch while
// probing discovered subdomains.
export const CONFIG_SUBDOMAIN_DISCOVERY_HTTP_CONCURRENCY = 25;

// Network behaviour of the curated TCP port sweep (lib/scanner/port-scan.ts).
// Every one of these was an inline literal until AUDIT-014#magic-12, which
// left the two knobs a self-hoster most needs untunable: 1500 ms is aggressive
// for a target a continent away (a filtered port on a slow path reports as
// closed rather than as unknown), and 24 simultaneous connects across the
// curated list is exactly the shape an IDS flags as a port sweep. Someone
// scanning their own estate through a firewall they do not control needs to be
// able to slow this down without editing the scanner.
//
// Worst case (every curated port filtered and silent) is
// ceil(ports / CONCURRENCY) waves * CONNECT_TIMEOUT_MS, which must stay
// comfortably under OVERALL_DEADLINE_MS. Lowering concurrency or raising the
// connect timeout without also raising the deadline just means the sweep is
// cut short and reports fewer ports; it can never fail a scan.
export const CONFIG_PORT_SCAN_CONCURRENCY = 24;
export const CONFIG_PORT_SCAN_CONNECT_TIMEOUT_MS = 1500;
// After a successful connect (the port is open), how long to wait for a banner
// before closing. Short so a chatty service is captured without holding the
// socket open.
export const CONFIG_PORT_SCAN_BANNER_READ_WINDOW_MS = 400;
export const CONFIG_PORT_SCAN_OVERALL_DEADLINE_MS = 12_000;
// Bytes of volunteered banner kept per open port. The sweep never writes to
// the target, so this only bounds what a chatty service can push at us.
export const CONFIG_PORT_SCAN_MAX_BANNER_BYTES = 256;
// How long the owner-only refresh route reuses the last sweep for a host
// instead of re-scanning. NOT admin-configurable (see NEVER_CONFIGURABLE in
// registry.ts): components/scanner/port-scan-panel.tsx hardcodes the same
// window to render "available to refresh in Xm", and that panel is client-side
// with no access to the settings resolver, so a runtime edit here would leave
// the button promising a fresh sweep the server would answer from cache.
export const CONFIG_PORT_SCAN_CACHE_TTL_MS = 5 * 60 * 1000;

// Caps for the link-following crawl-discovery endpoint (POST
// /api/v3/scan/crawl/discover), distinct from the main crawl-scan job below.
// How many pages the picker may FIND and list. Kept generous (not the per-plan
// selection cap) because sitemap URLs are listed cheaply, not fetched, and the
// link crawl bounds its own fetch budget internally
// (lib/scanner/crawl-discovery.ts). What a user may actually SELECT to scan is
// the smaller per-plan cap in lib/billing/crawl-page-limits.ts.
export const CONFIG_CRAWL_DISCOVER_MAX_PAGES = 500;
export const CONFIG_CRAWL_DISCOVER_FETCH_TIMEOUT_MS = 8000;
export const CONFIG_CRAWL_DISCOVER_BODY_MAX_BYTES = 512 * 1024;

// Caps for an actual crawl scan job (lib/scanner/execute-crawl-scan.ts, the
// background job body for POST /api/v3/scan/crawl). A hard ceiling only: the
// binding per-user governor is the plan's page-selection cap
// (lib/billing/crawl-page-limits.ts), which executeCrawlScan min()s against
// this, plus the daily quota and CRAWL_SCAN_TIMEOUT_SECONDS.
export const CONFIG_CRAWL_SCAN_MAX_PAGES = 500;
export const CONFIG_CRAWL_PAGE_FETCH_TIMEOUT_MS = 8000;

// Bytes read from a page's response body before content-based checks run,
// shared by the single-URL and crawl scan pipelines
// (lib/scanner/execute-scan.ts, lib/scanner/execute-crawl-scan.ts).
export const CONFIG_SCANNER_MAX_RESPONSE_BODY_BYTES = 1 * 1024 * 1024;

// Ceiling for one top-level branch (DNS, TLS, or live-fetch) of the async
// checks layer (lib/scanner/async-checks.ts). A branch that hasn't
// finished by this point is reported as incomplete rather than blocking the
// others.
export const CONFIG_SCANNER_ASYNC_BRANCH_TIMEOUT_MS = 12000;

// How long the CISA Known Exploited Vulnerabilities catalog is cached
// (in-memory and DB-backed) before a fresh fetch runs. The feed itself
// updates roughly daily, so several hours of staleness is fine.
export const CONFIG_CVE_KEV_CACHE_TTL_HOURS = 12;

// Distinct S3/GCS/Azure bucket hostnames actively probed for public listing
// per scan. A site referencing more buckets than this only gets the first
// N checked.
export const CONFIG_SCANNER_BUCKET_PROBE_MAX_CANDIDATES = 5;

// Timeout for outbound calls to third-party threat-intel services: the CISA
// KEV feed, the FIRST.org EPSS API, and the Google Web Risk reputation
// lookup.
export const CONFIG_SCANNER_THREAT_INTEL_API_TIMEOUT_MS = 5000;

// Due schedules claimed per polling tick by the scheduled-scans worker
// (lib/scanner/scheduled-scans-worker.ts). A backlog larger than this just
// spreads across additional ticks rather than all being claimed at once.
export const CONFIG_SCHEDULE_WORKER_CLAIM_LIMIT = 200;

// Row cap on the main scan-history list endpoint (GET /api/v3/history),
// independent of CONFIG_PAGINATION_MAX_PAGE_SIZE, which this route doesn't
// use.
export const CONFIG_HISTORY_LIST_MAX_ROWS = 100;

// Client-enforced cap on how many URLs may be pasted into the bulk-scan
// form (components/scanner/scan-form.tsx). Deliberately kept independent of
// the server-enforced CONFIG_MAX_URLS_BULK: this form fans out one request
// per URL, so it needs its own, typically lower, ceiling.
export const CONFIG_BULK_SCAN_CLIENT_URL_LIMIT = 10;

// Discovered forms given a canary-reflection submission per scan by each
// form-submitting probe in lib/scanner/active-probes/. NOT admin-configurable
// (see NEVER_CONFIGURABLE in registry.ts): these are the only checks that
// submit real writes to the target, and raising it directly increases live
// traffic sent to someone else's site.
export const CONFIG_SCANNER_ACTIVE_PROBE_MAX_FORMS = 10;

// Requests the GET-parameter probes (lib/scanner/active-probes/context.ts) may
// send: one probe on one page, and all of them together in one scan, a crawl's
// pages included. NOT admin-configurable, for the reason above.
export const CONFIG_SCANNER_ACTIVE_PROBE_MAX_REQUESTS = 40;
export const CONFIG_SCANNER_ACTIVE_PROBE_SCAN_MAX_REQUESTS = 300;

// SCORING THRESHOLDS - UPDATE IF NEEDED
//
// The tier boundaries of the two user-visible scoring engines: the
// safe/caution/unsafe verdict (lib/scanner/safety-rating.ts) and the SSL
// letter grade (lib/scanner/ssl-grade.ts). Both were bare inline comparisons
// until AUDIT-014#magic-07, which meant an operator running against a fleet
// where five missing hardening headers is normal had no way to stop every host
// reading "caution" short of forking the scanner.
//
// NOT admin-configurable (see NEVER_CONFIGURABLE in registry.ts). Editing them
// here and rebuilding is the supported path, and the reason is not laziness:
// getSafetyRating runs in the BROWSER as well as on the server (it is imported
// by components/scanner/scan-summary.tsx, components/shares/*, and
// components/badge/badge-types.ts, which recompute the verdict from a scan's
// stored findings), so a value only the server could resolve would have the
// scan page and the badge/PDF/public-scans list disagreeing about the same
// scan. The SSL cutoffs are server-side only, but the resulting letter is
// stamped into every stored result, so retuning them at runtime would silently
// put historical grades on a different scale from new ones.
//
// The weights each finding contributes (SEVERITY_WEIGHTS, the exploitable/
// hardening multipliers, the confidence blend) stay as named constants in
// safety-rating.ts: they describe how the engine reasons, not where an
// operator's bar sits.

// A weighted count of critical EXPLOITABLE findings at or above this makes a
// site "unsafe". 1 means a single unverified critical is enough; AI-verified
// false positives contribute less than 1 each, so several discounted criticals
// can still add up to it.
export const CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT = 1;
// Weighted count of HIGH exploitable findings that makes a site "unsafe".
export const CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT = 2;
// Weighted count of MEDIUM exploitable findings that drops a site to
// "caution".
export const CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT = 3;
// Weighted count of high/critical HARDENING findings (missing headers and
// other defensive gaps, never evidence of an active vulnerability) that drops
// a site to "caution". This is the one to raise on a fleet where a few missing
// headers are normal and expected.
export const CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT = 5;

// Minimum 0-100 TLS score for each letter. A score below the D floor is an F.
// Ordered strictly descending; computeSslGrade takes the first one the score
// clears.
export const CONFIG_SSL_GRADE_A_PLUS_MIN_SCORE = 95;
export const CONFIG_SSL_GRADE_A_MIN_SCORE = 80;
export const CONFIG_SSL_GRADE_B_MIN_SCORE = 65;
export const CONFIG_SSL_GRADE_C_MIN_SCORE = 50;
export const CONFIG_SSL_GRADE_D_MIN_SCORE = 35;

// API CONFIGURATION

export const CONFIG_API_KEY_PREFIX = "vr_live_";
export const CONFIG_DEFAULT_API_KEY_DAILY_LIMIT = 50;
// The single source of truth for the versioned API path. Everything else
// derives from it rather than spelling "v3" out again: client-constants.ts
// re-exports it as API_VERSION and builds every entry of the API route map
// from that, and the two exports below feed the docs and the API reference
// display. They used to be unconnected copies of the same fact, so bumping
// the version that builds every API path left the docs still reading "v3".
//
// The direction of this dependency was inverted deliberately
// (AUDIT-012#fe-15). API_VERSION used to be declared in client-constants.ts
// and imported here, which was fine only while client-constants.ts imported
// nothing. It now reads the CONFIG_* values in this file like every other
// constants module does, so declaring the literal here is what keeps the two
// from forming an import cycle.
export const CONFIG_API_VERSION = "v4";
export const CONFIG_API_CURRENT_VERSION = CONFIG_API_VERSION;
// A literal, not derived from CONFIG_API_VERSION: when the advertised version
// moves on, the older one is still served, so the two stop being the same
// fact. A version is listed here only once its routes exist and its contract
// is complete; the router answers an unlisted /api/v<n> with a 404 that says so.
export const CONFIG_API_SUPPORTED_VERSIONS: readonly string[] = ["v3", "v4"];
// Where the web app's own routes live. Not a contract: they may change in any
// release. lib/api/route-registry.ts spells the same prefix (it imports
// nothing, so that middleware's edge bundle stays small) and a test keeps the
// two equal.
export const CONFIG_API_INTERNAL_PREFIX = "/api/internal";
// The retirement calendar for API v3, read at the edge, which cannot reach the
// settings table, so these are constants and not settings. An empty
// DEPRECATED_AT keeps every Deprecation, Sunset and Link header off. SUNSET is DEPRECATED_AT plus
// six calendar months, computed with addCalendarMonths in
// lib/api/deprecation.ts rather than typed by hand (that is 181 to 184 days,
// so a day count would be wrong). Brownouts are the short windows in the last
// 45 days before it; whether an instance answers 410 in them, or after the
// Sunset, is the API_V3_SUNSET_ENFORCE environment switch, off by default.
export const CONFIG_API_V3_DEPRECATED_AT: string = "2026-12-24T00:00:00.000Z";
export const CONFIG_API_V3_SUNSET: string = "2027-06-24T00:00:00.000Z";
export const CONFIG_API_V3_BROWNOUTS: readonly { from: string; to: string }[] =
  [];

// CONFIG_AI_MODEL: the instance's own AI model. Empty means AI_MODEL from the
//   environment, then the provider's default (lib/ai/instance-model.ts).
export const CONFIG_AI_MODEL: string = "";

// AI CHAT CONFIGURATION
//
// CONFIG_AI_CHAT_MAX_TOKENS: budget for one assistant reply. Reasoning
//   models (MiniMax-M2.x, DeepSeek-R1, QwQ) spend tokens inside a <think>
//   block, and Anthropic/Gemini's native "thinking" params (see
//   lib/ai/reasoning.ts) spend tokens on a separate thinking budget, both
//   before the model writes the visible answer -- too small a cap here
//   truncates the answer, not just the reasoning. 8192 clears the
//   documented output ceiling of every provider this app talks to natively
//   (MiniMax M3.1 Flash tops out at 512K output, but a support-chat reply has no
//   business running that long) while leaving real headroom over the old
//   4096 for a model that reasons first.
export const CONFIG_AI_CHAT_MAX_TOKENS = 8192;
// 90 days matches the retention window promised in the privacy policy
// ("AI chat history: 90 days, then automatically deleted" --
// app/legal/privacy/page.tsx). The shipped default has to agree with that
// public promise since lib/database/cleanup.ts enforces this exact setting.
export const CONFIG_AI_CHAT_HISTORY_DAYS = 90;
export const CONFIG_AI_CHAT_MAX_INPUT_LENGTH = 2000;
// Whether the support chat lets the model call tools (look up the user's own
// scans, checks and account) or falls back to retrieval, where matching
// knowledge is pasted into the prompt instead. "auto" trusts the model
// catalog's supportsTools for the configured model; "on" and "off" override
// it for a model the catalog gets wrong or does not list.
export const CONFIG_AI_CHAT_TOOLS = "auto";

// AI VERIFICATION (deep scan) CONFIGURATION
// CONFIG_AI_VERIFY_MAX_TOKENS: budget for each per-finding AI call.
//   Reasoning models (DeepSeek-R1, MiniMax-M2, QwQ, o1) consume tokens inside
//   their <think> block before writing the answer, and Anthropic's native
//   `thinking` param (lib/ai/reasoning.ts) reserves up to half of this
//   budget for its own thinking block -- set this high enough that the
//   model finishes thinking AND still emits the JSON afterward. Raised from
//   1500, then from 3000: a finding whose evidence requires cross-checking
//   two headers against each other (e.g. an enforced CSP vs. its
//   report-only sibling for a Trusted Types directive) measurably needs
//   more of the thinking budget than a single-header presence check, and at
//   3000 the visible one-sentence JSON answer was getting cut off mid-word
//   after thinking ran long, landing as a real, reproduced truncation bug,
//   not just a hypothetical. Non-reasoning models only need ~100 tokens for
//   the tiny JSON output, but extra headroom is harmless.
export const CONFIG_AI_VERIFY_MAX_TOKENS = 6000;

// How much longer an AI call is allowed to take when the model will reason
// before answering, as a multiple of that surface's configured timeout.
//
// Every AI timeout in this app was one fixed number tuned against a fast,
// non-reasoning model, because that is what the managed deployment ran. A
// reasoning model spends most of its wall clock before the first visible
// token, so those ceilings cut it off mid-thought, and each surface then
// fails quietly in its own way: a finding lands as "no verdict" rather than
// "uncertain", a scan summary is dropped, a tag suggestion never appears.
// Nothing errors. The only symptom is output that got thinner after someone
// changed the model, which is close to undiagnosable from the outside.
//
// A multiplier rather than a second set of absolute values, so the
// fast-model numbers stay the numbers an operator tuned and the reasoning
// allowance moves with them. 3 was picked against the surface with the least
// headroom: auto-tagging at 12s becomes 36s, which is a realistic floor for
// a thinking model on a small prompt. Verification goes 60s to 180s, and
// summaries 40s to 120s.
export const CONFIG_AI_REASONING_TIMEOUT_MULTIPLIER = 3;
// Per-finding HTTP timeout (ms): how long to wait for the AI API to respond.
// Raised from 40_000: a scan with 50+ findings routinely hit this ceiling on
// a slower or reasoning-model provider, silently dropping the finding to
// "no verdict" instead of "uncertain" (see callVerify's catch block in
// lib/ai/verify-findings.ts) well before CONFIG_AI_VERIFY_TOTAL_TIMEOUT_MS
// below was anywhere close to running out. CONFIG_AI_VERIFY_TOTAL_TIMEOUT_MS
// is raised proportionally alongside this so the worst-case chunk math still
// covers a large scan.
export const CONFIG_AI_VERIFY_CALL_TIMEOUT_MS = 60_000;
// How long to wait for the initial HTTP probe of the target site (ms).
export const CONFIG_AI_VERIFY_PROBE_TIMEOUT_MS = 8_000;
// Findings are verified in chunks of this many concurrent AI calls rather
// than firing every finding at once. Bounds how many simultaneous
// connections a single scan opens against the provider (avoiding
// rate-limit 429 storms on large scans) and keeps each chunk's own runtime
// predictable against CONFIG_AI_VERIFY_TOTAL_TIMEOUT_MS below.
//
// Raised from 5: at 5, the numbers below simply didn't support finishing a
// realistic large scan (this product markets "310+" checks, so a complex
// real-world site's finding count can run past 100). 10 keeps rate-limit
// exposure in the same ballpark -- still nowhere near "every finding at
// once" -- while roughly doubling throughput per round. Deliberately not
// pushed past ~10-15: that's the point where fan-out starts looking like
// the unbounded-Promise.race version this chunking replaced.
export const CONFIG_AI_VERIFY_CHUNK_SIZE = 10;
// Raised from 600_000 when the per-call ceiling stopped being one number.
// CONFIG_AI_REASONING_TIMEOUT_MULTIPLIER means a thinking model's calls get
// 180_000 rather than 60_000, and leaving this budget alone would have
// SHRUNK worst-case coverage from 10 chunks to 3, the same mistake the
// previous raise of this constant was written to avoid.
//
// Worst case on a FAST model (every call in every chunk hangs for the full
// 60s ceiling, i.e. a provider outage): floor(900_000 / 60_000) = 15 full
// chunks before the deadline check trips, plus the chunk in flight when it
// does, so up to 16 x 10 = 160 findings attempted over a bounded ~960s.
//
// Worst case on a REASONING model (180s ceiling): 5 full chunks plus the one
// in flight, so ~60 findings. That is deliberately not the same coverage,
// and it is the right trade: the ceiling is what an unresponsive provider
// costs, while what fills this budget in practice is typical latency, and a
// thinking model's typical latency is nowhere near its ceiling. Verdicts are
// persisted after every chunk, so a scan that runs out of budget keeps every
// verdict it already earned rather than discarding the batch.
//
// This is an on-demand, user-triggered action (the "Verify with AI" scan
// action), not part of the main scan request, so a multi-minute budget is
// acceptable UX the same way CONFIG_SCAN_TIMEOUT_SECONDS/
// CONFIG_CRAWL_SCAN_TIMEOUT_SECONDS already accept minutes for a scan the
// user explicitly asked for and is watching a progress state for.
//
// Note: the /api/v3/scan/verify and /api/v3/scan/verify-batch routes each
// also have their own `maxDuration` (now 1140s: this budget, plus the probe
// timeout, plus one reasoning-length call's worth of overrun, plus slack).
// The order route maxDuration > this value must hold, or the platform kills
// the request before this deadline fires cleanly.
//
// And note the hop this file cannot see: a reverse proxy in front of the app
// has its own read timeout, and nginx's default proxy_read_timeout is 60
// SECONDS. These routes answer with a single JSON body at the end rather
// than streaming, so a proxy left at the default cuts every verification
// longer than a minute regardless of what is configured here.
export const CONFIG_AI_VERIFY_TOTAL_TIMEOUT_MS = 900_000;

// Hard cap on findings[] accepted by one call to POST /api/v3/scan/verify-batch.
// Unlike /api/v3/scan/verify (which only ever processes findings already
// stored on one of the caller's own scans), verify-batch takes an arbitrary
// caller-supplied findings array -- with no cap, any authenticated caller
// (including a free-tier API key) could force unbounded AI spend in a single
// request. 50 findings / 10-per-chunk (CONFIG_AI_VERIFY_CHUNK_SIZE) = 5
// chunks, which finishes in a small fraction of
// CONFIG_AI_VERIFY_TOTAL_TIMEOUT_MS even in a slow-provider worst case.
//
// This is a spend cap, NOT a statement about how many findings a real scan
// produces. It used to read "comfortably above a realistic scan's finding
// count", which contradicted CONFIG_AI_VERIFY_CHUNK_SIZE's own comment forty
// lines up ("can run past 100") and is simply not true: a real 57-finding
// scan is what prompted the chunk and timeout raises above. Nothing
// truncates at this number -- app/api/v3/scan/verify-batch/route.ts answers
// 400 with the limit in the message, and the in-app "Verify with AI" action
// goes through /api/v3/scan/verify, which is not capped here at all because
// it only ever reads findings already stored on the caller's own scan.
// Raise this if the API surface should accept larger batches; do not raise
// it on the assumption that scans stay under it.
export const CONFIG_AI_VERIFY_BATCH_MAX_FINDINGS = 50;

// Characters of the live-probed page body sent to the AI verifier for
// cross-checking body-content findings (mixed-content, inline styles,
// third-party scripts, autocomplete attributes). Raised from 8192: that was
// rarely enough to reach past a real page's <head>, so the verifier
// routinely couldn't see the markup it was asked to confirm.
export const CONFIG_AI_VERIFY_PROBE_BODY_SNIPPET_CHARS = 24576;

// AI SCAN SUMMARY CONFIGURATION (lib/ai/scan-summary.ts, POST
// /api/v3/history/[id]/summary)
//
// CONFIG_AI_SUMMARY_MAX_TOKENS: budget for the one-shot "3 to 5 sentence"
//   scan summary call. Same physics as CONFIG_AI_CHAT_MAX_TOKENS and
//   CONFIG_AI_VERIFY_MAX_TOKENS above: reasoning models (MiniMax-M2.x,
//   DeepSeek-R1, QwQ) spend tokens inside a <think> block, and Anthropic's
//   native `thinking` param (lib/ai/reasoning.ts) reserves up to half of
//   this budget for its own thinking block, both before the model writes
//   the visible summary -- too small a cap here truncates the prose itself,
//   not just the reasoning that preceded it. Raised from a hardcoded 400,
//   which left a reasoning model with almost nothing to answer with once
//   thinking ran (resolveAnthropicThinkingBudget(400) doesn't even clear
//   the 1024-token floor to request native thinking at all, and a
//   provider using inline <think> tags has no such floor -- it can spend
//   the entire 400 tokens thinking and leave zero for the answer).
//   Matched to CONFIG_AI_VERIFY_MAX_TOKENS rather than derived from
//   scratch: that constant was raised from 3000 to 6000 after the exact
//   same failure mode (a short visible answer -- there, one sentence of
//   JSON; here, one paragraph of prose) was measurably cut off mid-word by
//   thinking eating too much of a smaller budget. A summary's "3 to 5
//   sentences" is the same order of magnitude as verify's one-sentence
//   JSON reason field, so the number that already proved sufficient there
//   is a safer starting point than guessing a smaller one for this call.
export const CONFIG_AI_SUMMARY_MAX_TOKENS = 6000;

// CONFIG_AI_SUMMARY_CALL_TIMEOUT_MS: how long to wait for the AI provider on
//   the single scan-summary call above. Matched to
//   CONFIG_AI_VERIFY_CALL_TIMEOUT_MS (40s) rather than kept at the old
//   hardcoded 12s: that 12s value was sized for the original 400-token
//   budget, and was never raised alongside it when the budget above went to
//   6000 -- a reasoning model given 15x more room to think and write
//   routinely needs more than 12s, so the summary call started aborting
//   ("This operation was aborted") and POST /api/v3/history/[id]/summary
//   returning 502 far more often than before, even though nothing about the
//   AI provider itself had changed.
export const CONFIG_AI_SUMMARY_CALL_TIMEOUT_MS = 40_000;

// Highest-severity findings included in the scan-summary prompt, so a scan
// with hundreds of findings still produces a small prompt.
export const CONFIG_AI_SUMMARY_TOP_FINDINGS_LIMIT = 6;
// Character-length backstop on the cleaned summary text, a second,
// independent ceiling after the token budget above in case a model ignores
// the "3 to 5 sentences" instruction and writes at length anyway.
export const CONFIG_AI_SUMMARY_MAX_OUTPUT_CHARS = 4000;

// AI AUTO-TAG SUGGESTION CONFIGURATION (lib/ai/auto-tag-suggest.ts). Fires
// for a scan whose findings matched none of lib/tags/auto-tags.ts's
// hardcoded rules. Short and cheap by design -- this must never become a
// slow background job that piles up.
export const CONFIG_AI_AUTOTAG_CALL_TIMEOUT_MS = 12_000;
export const CONFIG_AI_AUTOTAG_MAX_TOKENS = 120;
export const CONFIG_AI_AUTOTAG_TOP_FINDINGS_LIMIT = 15;
// At most this many AI-suggested tags saved per scan. Tied to the "1 to 2
// tags" instruction in the model's system prompt, so raising this alone
// only changes the ceiling on what's kept, not model behavior.
export const CONFIG_AI_AUTOTAG_MAX_SUGGESTIONS = 2;

// CHECK RESEARCH (lib/check-research, Admin > Check research). The instance's
// own AI drafts version checks from public advisories. These tokens are the
// server's spend, metered in check_research_runs and never against an
// account. 0 hours means research only runs when an admin starts it; when on,
// the worker treats anything under 6 hours as 6 (lib/check-research/worker.ts),
// since the advisory databases change on a daily cadence.
export const CONFIG_CHECK_RESEARCH_INTERVAL_HOURS = 0;
export const CONFIG_CHECK_RESEARCH_DAILY_TOKEN_CAP = 200_000;
export const CONFIG_CHECK_RESEARCH_MAX_ADVISORIES_PER_RUN = 300;
export const CONFIG_CHECK_RESEARCH_MAX_DRAFTS_PER_RUN = 10;
// The worker wakes this often to see whether a scheduled run is due.
export const CONFIG_CHECK_RESEARCH_TICK_INTERVAL_MS = 60 * 60 * 1000;

// UNIFIED AI USAGE (lib/billing/ai-usage.ts): fixed-window token tracking
// shared across AI chat (app/api/v3/ai/chat), AI finding verification
// (lib/ai/verify-findings.ts), and AI scan summaries
// (lib/ai/scan-summary.ts). GitHub repo AI code review resets on this
// exact same window (see CONFIG_BILLING_*_GITHUB_REVIEW_TOKENS_PER_WINDOW
// below), just through its own separate table/cap sized much larger per
// call, since one review call covers a whole repo instead of one chat/
// verify/summary call.
//
// A FIXED window, not the rolling window VulnRadar's own hosted AI
// provider uses (MiniMax's Token Plan quota is a 5-hour rolling window
// plus a weekly window -- platform.minimax.io/docs/guides/rate-limits).
// Fixed is much simpler to implement and reason about correctly than a
// rolling window, while staying the same cadence order-of-magnitude as
// the underlying provider.
export const CONFIG_AI_USAGE_WINDOW_HOURS = 5;

// Per-plan AI token budgets for the fixed window above. AI chat, AI
// finding verification, and AI scan summaries had ZERO plan-based gating
// before this -- only a flat per-hour request-count rate limit applied
// equally to every plan regardless of tier (see RATE_LIMITS.aiChat/
// aiVerify/aiSummary in lib/rate-limiting/rate-limit.ts, which still
// apply independently of this token cap). These are starting defaults
// sized so no existing free-tier user regresses to zero, not a final
// product decision -- tune via the admin Settings UI like every other
// Billing group value here. Like githubReviewTokensPerWindow, Business
// still gets a real finite number rather than -1 (unlimited): VulnRadar's
// AI usage runs through subsidized/free-tier provider capacity here too,
// so the same "no tier is ever an unbounded budget" reasoning applies.
export const CONFIG_BILLING_FREE_AI_TOKENS_PER_WINDOW = 80_000;
export const CONFIG_BILLING_PRO_AI_TOKENS_PER_WINDOW = 2_000_000;
export const CONFIG_BILLING_TEAM_AI_TOKENS_PER_WINDOW = 8_000_000;
export const CONFIG_BILLING_BUSINESS_AI_TOKENS_PER_WINDOW = 16_000_000;

// GitHub repo AI code review (lib/ai/review-source.ts). Separate from the
// AI_VERIFY_* settings above: verify sends one small finding + a live HTTP
// probe per call, a code review sends whole file contents, so the token
// budget per call needs to be much larger.
//
// Hard per-run ceiling on the prompt input one review sends, counted at one
// token per UTF-8 byte (lib/ai/review-source.ts), the same worst case the
// reservation uses. This applies regardless of plan or remaining allowance,
// and regardless of whether the user is using VulnRadar's own AI or their own
// key -- it is a blunt guard against a single run pushing an enormous repo
// through the model and ballooning cost or latency. The review stops at the
// batch that would cross it and reports aiReviewStoppedAtRunCap with its
// coverage, rather than refusing the scan, and skips and lists a file over it
// on its own (aiReviewCoverage.filesSkippedOverRunCap); the pattern scan still
// covers every file within the file caps. The one refusal is on a plan with
// no GitHub review of its own: when no file fits under this at all, its trial
// or credits have nothing to pay for, so the scan route answers 403.
export const CONFIG_GITHUB_REVIEW_MAX_TOKENS_PER_RUN = 300_000;

// Per-batch HTTP timeout for each AI code-review call in runGithubAiReview
// (lib/ai/review-source.ts).
export const CONFIG_GITHUB_REVIEW_CALL_TIMEOUT_MS = 60_000;
// Output token budget for each individual GitHub-review AI call, distinct
// from CONFIG_GITHUB_REVIEW_MAX_TOKENS_PER_RUN above, which only bounds
// total estimated input tokens for the whole run.
export const CONFIG_GITHUB_REVIEW_MAX_TOKENS_PER_CALL = 4000;
// Rough char budget per AI call: how many source-file characters get
// grouped into one review call before starting a new batch.
export const CONFIG_GITHUB_REVIEW_PER_CALL_CHAR_BUDGET = 40_000;

// GITHUB REPO SCAN CAPS (lib/scanner/github-repo-scan.ts,
// lib/github/repo-filter.ts). Bounds cost/abuse on the file tree fetched
// from GitHub for both the pattern-based secrets scan and the AI review
// pass -- independent of the token ceiling above, which only bounds the AI
// call itself.
export const CONFIG_GITHUB_REVIEW_MAX_FILES = 300;
export const CONFIG_GITHUB_REVIEW_MAX_TOTAL_BYTES = 5_000_000;
export const CONFIG_GITHUB_REVIEW_MAX_FILE_BYTES = 300_000;

// BROWSERBASE CONFIGURATION (live browser session viewer)
//
// To enable BrowserBase:
//   1. Create a project at https://www.browserbase.com
//   2. Set BROWSERBASE_API_KEY + BROWSERBASE_PROJECT_ID in .env
//   3. Restart the server. If unset, the View Page button hides.
//
// Tunables:
//   CONFIG_BROWSERBASE_MAX_TTL_SECONDS = 360 (6 min hard cap: the user
//     budget is 5 minutes and the extra 60 seconds absorbs session boot
//     and viewer page load, so the person still gets their full five).
//     This block used to say 300 while the line below set 360, which is
//     the number an operator reads first and the one that was wrong.

export const CONFIG_BROWSERBASE_MAX_TTL_SECONDS = 360;
export const CONFIG_BROWSERBASE_DEFAULT_TTL_SECONDS = 360;

// The resolution the remote browser is created at: POST /api/v3/browser/sessions
// sends it as browserSettings.viewport, and app/browser/[id]/page.tsx sizes its
// embed frame to the same ratio. Those two have to agree. Browserbase's live
// viewer fits the remote screen inside whatever box we give it, so a frame with
// a different aspect ratio gets black bands down two of its sides, which is
// what the viewer looked like while this number lived only in the API route.
export const CONFIG_BROWSERBASE_VIEWPORT_WIDTH = 1920;
export const CONFIG_BROWSERBASE_VIEWPORT_HEIGHT = 1080;

// How often the browser session viewer page (app/browser/[id]/page.tsx)
// polls GET /api/v3/browser/sessions/logs for new network/console log lines.
// The logs come from an in-memory CDP capture buffer (network-capture.ts), so
// a tight interval is cheap -- it reads local state, it does not hit Browserbase
// every tick. 3s keeps the panel feeling live without spamming the REST fallback.
export const CONFIG_BROWSERBASE_LOGS_POLL_INTERVAL_MS = 3_000;

// Live-browser sessions run against VulnRadar's own Browserbase account,
// which itself has a real concurrency ceiling (how many sessions the
// account can run AT ONCE, independent of any single user's monthly
// minute allowance) -- set this to match that account's actual plan.
// lib/browserbase/concurrency-queue.ts enforces it across every user
// combined and queues a request that arrives while at capacity instead of
// failing it outright.
export const CONFIG_BROWSERBASE_MAX_CONCURRENT_SESSIONS = 25;
// How long a session-creation request waits in the queue for a slot to
// free before giving up and returning 503 to the caller.
export const CONFIG_BROWSERBASE_QUEUE_MAX_WAIT_MS = 30_000;

// AUTHENTICATED SCANNING CONFIGURATION - UPDATE IF NEEDED
//
// Authenticated scanning is fully ephemeral: a caller supplies login material
// directly in a single scan request (POST /api/v3/scan/authenticated), it is
// used once, in memory, for that one request, and it is never written to a
// table, a log line, or an audit record, not even transiently. There is no
// credential vault. Set CONFIG_SCAN_AUTH_ENABLED to false to remove the
// feature from a deployment entirely.

export const CONFIG_SCAN_AUTH_ENABLED = true;

// Input caps. MAX_SECRET_LENGTH applies to each individual secret value
// (password, header value, cookie value) in the request body.
export const CONFIG_SCAN_AUTH_MAX_SECRET_LENGTH = 4096;
export const CONFIG_SCAN_AUTH_MAX_COOKIES = 20;

// Timeout for the verification fetch that proves a login worked.
export const CONFIG_SCAN_AUTH_VERIFY_TIMEOUT_MS = 10_000;

// Maximum bytes read from a verification page fetched over plain HTTP
// (header/cookie auth, and the post-login verify step for every auth type).
export const CONFIG_SCAN_AUTH_MAX_LOGIN_BODY_BYTES = 512 * 1024;

// Cookies whose lifetime the jar will honour at most, in seconds. A target that
// hands out a one-year cookie, or a browser session that picked one up, still
// only gets held for the length of a scan.
export const CONFIG_SCAN_AUTH_MAX_COOKIE_AGE_SECONDS = 3600;

// Minimum byte difference between the anonymous and authenticated fetch of the
// verification page before the difference counts as evidence the login worked.
export const CONFIG_SCAN_AUTH_BASELINE_DIFF_BYTES = 256;

// BROWSER-DRIVEN LOGIN (form auth only) - form-based authenticated scanning
// opens a real BrowserBase session so a JS-rendered login form gets a chance
// to render before the scanner looks for it. See lib/scanner/auth/browser-login.ts.

// How long to wait for the login page's `load` event before giving up.
export const CONFIG_SCAN_AUTH_BROWSER_NAV_TIMEOUT_MS = 20_000;

// After `load` fires, how long the page must go without a new network
// request before it counts as "fully settled" (catches a client-rendered
// form that appears after an XHR call following the initial load).
export const CONFIG_SCAN_AUTH_BROWSER_SETTLE_MS = 1_500;

// Hard ceiling on the whole "wait for the page to load" step, load event
// plus settle window included.
export const CONFIG_SCAN_AUTH_BROWSER_MAX_WAIT_MS = 25_000;

// BrowserBase session TTL for the login handshake. Short: the browser is
// only open long enough to render the login page and read its cookies.
export const CONFIG_SCAN_AUTH_BROWSER_SESSION_TIMEOUT_SECONDS = 90;

// Characters of rendered HTML captured from the browser for form detection
// and post-submit verification. Mirrors MAX_LOGIN_BODY_BYTES's purpose for
// the plain-HTTP path.
export const CONFIG_SCAN_AUTH_BROWSER_MAX_HTML_CHARS = 500_000;

// PAGE SCREENSHOT (opt-in) - an optional above-the-fold capture of the
// scanned page, taken through the same BrowserBase infrastructure the
// browser-driven login uses (see lib/scanner/page-screenshot.ts). Every
// value here is a hard bound: a screenshot is best-effort and must never
// slow or fail the scan, so a stuck capture is abandoned rather than waited
// on. Kept as compiled constants (not admin registry settings) because a
// capture is already gated behind the metered live-browser minute allowance.

// Viewport the remote browser renders at for the capture. 16:10 above-the-fold.
export const CONFIG_SCAN_SCREENSHOT_VIEWPORT_WIDTH = 1280;
export const CONFIG_SCAN_SCREENSHOT_VIEWPORT_HEIGHT = 800;

// How long to wait for the page's `load` event before capturing anyway.
export const CONFIG_SCAN_SCREENSHOT_NAV_TIMEOUT_MS = 15_000;

// After `load` (or the nav timeout), a short settle so late paint/layout
// finishes before the frame is grabbed.
export const CONFIG_SCAN_SCREENSHOT_SETTLE_MS = 1_200;

// Hard wall-clock ceiling on the whole capture (session open, navigate,
// settle, grab). Past this the capture is abandoned and returns null.
//
// Derived from its own parts rather than written as a flat 30_000, which
// was six seconds of slack nobody could account for and, since the capture
// is awaited inline, six extra seconds a user could be made to wait past
// the whole rest of the scan. The budget is now exactly the navigation
// timeout, plus the settle, plus 8s for the remote session to boot, so
// changing either of the two above moves this with them instead of
// silently eating into the session-boot allowance.
export const CONFIG_SCAN_SCREENSHOT_MAX_WAIT_MS =
  CONFIG_SCAN_SCREENSHOT_NAV_TIMEOUT_MS +
  CONFIG_SCAN_SCREENSHOT_SETTLE_MS +
  8_000;

// BrowserBase session TTL for one capture. Short: the browser is only open
// long enough to render one page and read one frame.
export const CONFIG_SCAN_SCREENSHOT_SESSION_TIMEOUT_SECONDS = 45;

// JPEG quality (0-100) for the captured frame. 70 keeps a page thumbnail
// legible while holding the stored bytes to tens/low-hundreds of KB.
export const CONFIG_SCAN_SCREENSHOT_JPEG_QUALITY = 70;

// Upper bound on the stored image. A frame larger than this is discarded
// rather than persisted -- a sanity cap, not an expected size.
export const CONFIG_SCAN_SCREENSHOT_MAX_BYTES = 5 * 1024 * 1024;

// DEMO MODE CONFIGURATION - UPDATE IF NEEDED

export const CONFIG_DEMO_SCAN_LIMIT = 5;
export const CONFIG_DEMO_WINDOW_HOURS = 12;

// DATABASE CONSTRAINTS - UPDATE IF NEEDED

export const CONFIG_MAX_EMAIL_LENGTH = 255;
export const CONFIG_MAX_NAME_LENGTH = 255;
export const CONFIG_MAX_DESCRIPTION_LENGTH = 1000;
export const CONFIG_MAX_TEAM_NAME_LENGTH = 255;
export const CONFIG_MAX_TAGS_PER_SCAN = 10;
export const CONFIG_MAX_TAG_LENGTH = 30;

// How long a team invite link stays usable before it must be resent.
export const CONFIG_TEAM_INVITE_EXPIRY_DAYS = 7;

// ENGINE FEEDBACK CONFIGURATION - noise thresholds for the admin "Engine
// Feedback" panel (Admin > System > Engine Feedback), which aggregates
// scan_finding_feedback (per-check false-positive rate) and
// auto_tag_dismissals (per-auto-tag-rule dismissal rate). Both signals
// share the same two knobs: a rate a check/rule must clear, and a minimum
// sample size so one grumpy user on one scan can't flag a check. Reporting
// only for auto-tag dismissals -- a human decides what to do with a
// flagged rule. For check accuracy, these same two knobs ALSO gate
// lib/scanner/adaptive-confidence.ts (see ADAPTIVE_CONFIDENCE_ENABLED
// below): a check only ever gets its findings' confidence discounted once
// it's already crossed the exact threshold that would flag it here.
export const CONFIG_ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT = 20;
export const CONFIG_ENGINE_FEEDBACK_MIN_SAMPLE_SIZE = 5;

// Automatically discounts a finding's confidence when its check has a
// real, statistically meaningful false-positive rate from user feedback
// (same flagged-check signal the admin Engine Feedback panel already
// surfaces, see lib/scanner/adaptive-confidence.ts). On by default: a
// confidence score that never learns from real-world feedback is just a
// static guess forever.
export const CONFIG_ADAPTIVE_CONFIDENCE_ENABLED = true;

// PAGINATION DEFAULTS

export const CONFIG_PAGINATION_DEFAULT_PAGE_SIZE = 20;
export const CONFIG_PAGINATION_MAX_PAGE_SIZE = 100;
export const CONFIG_PAGINATION_DEFAULT_PAGE = 1;

// MISC LIMITS - UPDATE IF NEEDED

// How long a CDN or browser caches the embeddable SVG scan-status badge
// before re-fetching (app/api/badge/[token]/route.ts, which caps it at 300
// so a badge edit shows within five minutes).
export const CONFIG_BADGE_CACHE_MAX_AGE_SECONDS = 300;

// Hard cap on contact-form and landing-page-contact message length.
export const CONFIG_CONTACT_MESSAGE_MAX_LENGTH = 5000;

// Row cap for both the "Recent Scans" and "Top Vulnerabilities" dashboard
// widgets (GET /api/v3/dashboard).
export const CONFIG_DASHBOARD_WIDGET_LIMIT = 6;

// Largest source image the profile page lets into its crop dialog
// (components/profile/tabs/profile-general-tab.tsx). The dialog re-encodes it
// to 256x256, and what the server stores has its own, much smaller cap in
// lib/uploads/avatar.ts.
export const CONFIG_MAX_AVATAR_UPLOAD_BYTES = 5 * 1024 * 1024;

// NOTIFICATION BELL CONFIGURATION - UPDATE IF NEEDED
//
// How often the header bell polls for new notifications (both site-wide
// admin_notifications and the per-user inbox in user_notifications, e.g.
// team invites). Only a visible tab polls, and it catches up at once when it
// is shown again, so half a minute is close to live for two small queries.
export const CONFIG_NOTIFICATION_POLL_INTERVAL_MS = 30 * 1000;

// How long a dismissed admin_notifications broadcast stays dismissed when
// the notification itself does not set its own dismiss_duration_hours.
// Only the fallback: a notification with an explicit duration always uses
// that instead. Used by the "bell" type in components/shared/notification-
// center.tsx; the "banner"/"modal"/"toast" types in components/shared/
// site-notifications.tsx have their own, shorter fallback below.
export const CONFIG_NOTIFICATION_DEFAULT_DISMISS_DAYS = 365;

// OPERATIONAL CONTROLS - the four switches an operator reaches for during an
// incident. Distinct from the FEATURE_* flags below: those decide which
// product features a deployment ships, these decide whether the service is
// currently open for business. All four default to false, so a fresh install
// and every existing deployment behave exactly as before.
//
// Each switch has a companion message shown to the people it affects.
// Empty means "use the built-in wording"; a value replaces it, so an
// operator can say "back at 09:00 UTC" instead of leaving users guessing.
//
// MAINTENANCE_MODE is also readable from the environment as
// MAINTENANCE_MODE=true (the resolver's env fallback, see
// lib/config/runtime-config.ts). That is the break-glass form: it is the only
// one that still works when the database is down, which is exactly the
// situation where a maintenance page is needed and no admin panel is
// reachable to set one. middleware.ts reads the same variable directly.
export const CONFIG_MAINTENANCE_MODE = false;
export const CONFIG_MAINTENANCE_MESSAGE = "";
export const CONFIG_PAUSE_SIGNUPS = false;
export const CONFIG_PAUSE_SIGNUPS_MESSAGE = "";
export const CONFIG_PAUSE_LOGINS = false;
export const CONFIG_PAUSE_LOGINS_MESSAGE = "";
export const CONFIG_PAUSE_SCANNING = false;
export const CONFIG_PAUSE_SCANNING_MESSAGE = "";

// FEATURE FLAGS - UPDATE IF NEEDED FOR YOUR DEPLOYMENT

export const CONFIG_FEATURE_DEMO_MODE = true;
export const CONFIG_FEATURE_TEAMS = true;
export const CONFIG_FEATURE_API_KEYS = true;
export const CONFIG_FEATURE_WEBHOOKS = true;
export const CONFIG_FEATURE_SCHEDULED_SCANS = true;
export const CONFIG_FEATURE_BULK_SCANS = true;
export const CONFIG_FEATURE_PDF_REPORTS = true;
export const CONFIG_FEATURE_EMAIL_NOTIFICATIONS = true;
// Domain ownership verification (lib/domains/) and, downstream of it,
// intrusive active-probing scans against a verified domain. Kill switch
// only -- unlike the flags above, turning this off does not remove the
// underlying safety requirement, it removes the ability to satisfy it, so
// disabling it should also be treated as disabling active-probes entirely
// (see app/api/v3/scan/route.ts's enforcement).
export const CONFIG_FEATURE_DOMAIN_VERIFICATION = true;

// Periodic re-verification of already-verified domains (lib/domains/
// reverify-worker.ts). Without this, a domain verified once keeps
// standing active-probes permission forever, even after it changes hands
// (sold, expired, DNS repointed) -- the original account's scan
// permission for it never expires or gets re-checked. On by default,
// unlike scheduled backups above: this is a safety mechanism, not an
// opt-in convenience feature.
export const CONFIG_DOMAIN_REVERIFY_ENABLED = true;
// How often the worker tick itself runs, picking up whatever domains are
// due. Frequent enough to catch a stale domain reasonably promptly
// relative to the staleness window below, without hammering DNS
// constantly.
export const CONFIG_DOMAIN_REVERIFY_TICK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h
// A verified domain is re-checked once it's been this many days since its
// last check (initial verification or a previous re-check). 30 days
// roughly matches typical registrar renewal/grace-period cycles.
export const CONFIG_DOMAIN_REVERIFY_INTERVAL_DAYS = 30;
// Caps how many domains one worker tick re-checks, so a large domains
// table can't turn a single tick into an unbounded burst of DNS lookups.
// Remaining due domains simply get picked up on the next tick.
export const CONFIG_DOMAIN_REVERIFY_BATCH_SIZE = 50;

// POSTURE DIGEST - opt-in weekly/monthly cross-site summary email (see
// lib/notifications/posture-digest.ts). Separate deployment-wide switch
// from FEATURE_EMAIL_NOTIFICATIONS above so an admin can pause just this
// feature without disabling every other transactional email; the per-user
// opt-in (users.digest_email_enabled, default false) is the other half of
// the gate -- this only controls whether the worker runs at all.
export const CONFIG_POSTURE_DIGEST_ENABLED = true;
// How often the in-process worker checks for users whose digest is due.
// Independent of CONFIG_POSTURE_DIGEST_WINDOW_DAYS (the digest's own
// per-user cadence) -- same "poll on a short fixed cadence, not per-row
// timers" approach as the scheduled-scans worker and the cleanup job. NOT
// admin-configurable (see NEVER_CONFIGURABLE in registry.ts): read once
// when the timer is registered, so a runtime change would not take effect.
export const CONFIG_POSTURE_DIGEST_POLL_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h
// Days of "since your last digest" coverage. A user becomes due once this
// many days have passed since users.last_digest_sent_at (or, for a user
// who has never received one, since they opted in).
export const CONFIG_POSTURE_DIGEST_WINDOW_DAYS = 7;
// Minimum gap between two sends of the SAME broadcast.
//
// "send" is guarded by status = 'draft' and flips the row to 'sent', so it
// cannot replay. "resend" was guarded by status = 'sent', which a resend
// leaves unchanged, so it was infinitely repeatable: every call mails the
// entire user base again. A double-clicked button was enough to send the
// same announcement to everyone twice, and nothing rate-limited the route.
// Enforced in the claiming UPDATE itself rather than by a separate check,
// so two concurrent clicks cannot both pass it.
export const CONFIG_BROADCAST_RESEND_COOLDOWN_MINUTES = 60;
// Hard cap on individual findings itemized in one digest email -- the
// summary counts (siteCount, newFindingsTotal, etc.) are never truncated,
// only the itemized list.
export const CONFIG_POSTURE_DIGEST_MAX_FINDINGS_LISTED = 15;

// SCHEDULED BACKUPS - periodic pg_dump via scripts/backup-db.mjs (see
// lib/backup/scheduled-backup-worker.ts). Distinct from the migration-time
// backup (scripts/migrate/migrate.mjs) and the admin-triggered manual run
// (POST /api/v3/admin/backup): those only happen when a migration runs or a
// staff member clicks the button, so a self-hosted instance that never
// migrates and never has an admin remember to click backup had no backup at
// all between deploys (AUDIT-010, prodready-05). Deployment-wide switch, off
// by default -- unlike posture digests, a periodic pg_dump has real disk-
// space and pg_dump-availability preconditions an operator should opt into
// deliberately, not discover after the fact.
export const CONFIG_SCHEDULED_BACKUP_ENABLED = false;
// How old, in hours, the newest backup in BACKUP_DIR may get before the
// in-process worker takes another ("12" or "24"); it checks shortly after boot
// and every few minutes after.
export const CONFIG_SCHEDULED_BACKUP_INTERVAL_HOURS = "24";

// BILLING / PREMIUM CONFIGURATION - UPDATE IF NEEDED

// Set BILLING_ENABLED to false to disable all billing features and give
// all users unlimited access (or the unlimited_mode_limit if set)
export const CONFIG_BILLING_ENABLED = true;

export const CONFIG_BILLING_FREE_LIMIT = 20;
export const CONFIG_BILLING_PRO_LIMIT = 200;
export const CONFIG_BILLING_TEAM_LIMIT = 750;
export const CONFIG_BILLING_BUSINESS_LIMIT = 2_000;

// Days of scan history each plan keeps: 6 months, 2 years, 3 years, 7 years
// (owner pricing spec, 2026-12-20). Nothing is deleted before
// BILLING_PLAN_CHANGES_EFFECTIVE_DATE below, and nothing is deleted at all
// while billing is disabled, so a self-hosted install keeps everything.
export const CONFIG_BILLING_FREE_RETENTION = 183;
export const CONFIG_BILLING_PRO_RETENTION = 730;
export const CONFIG_BILLING_TEAM_RETENTION = 1_095;
export const CONFIG_BILLING_BUSINESS_RETENTION = 2_555;

export const CONFIG_BILLING_UNLIMITED_MODE_LIMIT = -1;

// The day the 4.0 plan changes start to bite (YYYY-MM-DD, UTC). Before it,
// every account keeps what its plan included under the old plans: the higher
// of the old and new limits, the old schedule frequencies, every feature that
// used to be on every plan, and no history deletion. Owner-editable in
// Admin > Settings > Billing. Set it to the 4.0.0 release date plus 60 days
// when the release is cut: the spec promises 60 days of notice.
export const CONFIG_BILLING_PLAN_CHANGES_EFFECTIVE_DATE = "2027-03-02";

// How long the 6-digit billing verification code (POST
// /api/v3/billing/verify/send) stays valid before it must be re-sent. Keep
// at or below RATE_LIMIT_BILLING_VERIFY_WINDOW_MINUTES, the window the
// verification attempts themselves are rate-limited over.
export const CONFIG_BILLING_VERIFY_CODE_EXPIRY_MINUTES = 5;

// How often the hidden free-plan GitHub AI code review trial renews (see
// lib/billing/github-review-usage.ts). Only ever consulted for a plan whose
// githubReviewTokensPerWindow is 0.
export const CONFIG_GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS = 24;

// How many existing Stripe webhook endpoints ensureStripeWebhook scans when
// checking whether this deployment's webhook already exists
// (lib/billing/stripe-webhook-setup.ts).
export const CONFIG_BILLING_STRIPE_WEBHOOK_LOOKUP_LIMIT = 100;

// REFERRAL PROGRAM (lib/referrals/program.ts reads these). Off until the
// owner has run it end to end in Stripe test mode. Percentages are of the
// referee plan's monthly price, whichever interval they buy.
export const CONFIG_REFERRALS_ENABLED = false;
export const CONFIG_REFERRAL_DISCOUNT_PERCENT = 50;
export const CONFIG_REFERRAL_REWARD_PERCENT = 50;
export const CONFIG_REFERRAL_HOLD_DAYS = 30;
export const CONFIG_REFERRAL_ATTRIBUTION_DAYS = 30;
export const CONFIG_REFERRAL_DISCOUNT_WINDOW_DAYS = 90;
export const CONFIG_REFERRAL_MAX_REWARDS_PER_YEAR = 12;
export const CONFIG_REFERRAL_LIFETIME_CAP_CENTS = 24000;
export const CONFIG_REFERRAL_CREDIT_EXPIRY_DAYS = 365;
export const CONFIG_REFERRAL_SIGNUPS_PER_CODE_PER_DAY = 20;

// FREE TRIALS (lib/billing/trial-eligibility.ts reads these). Off until the
// owner has run a trial end to end in Stripe test mode.
export const CONFIG_TRIALS_ENABLED = false;
export const CONFIG_TRIAL_DAYS = 7;
export const CONFIG_TRIAL_REMINDER_HOURS = 48;

// Per-resource plan limits. 0 means the plan does not include the resource
// at all. No plan ships an unlimited (-1) value. Mirrors lib/billing/catalog.ts's PLANS at
// the moment these were split out into the registry; catalog.ts keeps its
// own copy for Stripe product descriptions and marketing copy, this copy
// is what lib/billing/plan-limits.ts actually enforces against.

export const CONFIG_BILLING_FREE_API_KEYS = 1;
export const CONFIG_BILLING_PRO_API_KEYS = 10;
export const CONFIG_BILLING_TEAM_API_KEYS = 25;
export const CONFIG_BILLING_BUSINESS_API_KEYS = 100;

export const CONFIG_BILLING_FREE_API_REQUESTS_PER_DAY = 100;
export const CONFIG_BILLING_PRO_API_REQUESTS_PER_DAY = 5_000;
export const CONFIG_BILLING_TEAM_API_REQUESTS_PER_DAY = 20_000;
export const CONFIG_BILLING_BUSINESS_API_REQUESTS_PER_DAY = 50_000;

export const CONFIG_BILLING_FREE_TEAMS = 0;
export const CONFIG_BILLING_PRO_TEAMS = 0;
export const CONFIG_BILLING_TEAM_TEAMS = 3;
export const CONFIG_BILLING_BUSINESS_TEAMS = 10;

export const CONFIG_BILLING_FREE_TEAM_MEMBERS = 1;
export const CONFIG_BILLING_PRO_TEAM_MEMBERS = 1;
export const CONFIG_BILLING_TEAM_TEAM_MEMBERS = 10;
export const CONFIG_BILLING_BUSINESS_TEAM_MEMBERS = 50;

export const CONFIG_BILLING_FREE_WEBHOOKS = 1;
export const CONFIG_BILLING_PRO_WEBHOOKS = 5;
export const CONFIG_BILLING_TEAM_WEBHOOKS = 25;
export const CONFIG_BILLING_BUSINESS_WEBHOOKS = 100;

// Monitored sites: scheduled scans a plan may keep active, and the fastest
// cadence each may run at (weekly / daily / every 6 hours / hourly, as the
// shortest interval in hours).
export const CONFIG_BILLING_FREE_SCHEDULED_SCANS = 2;
export const CONFIG_BILLING_PRO_SCHEDULED_SCANS = 10;
export const CONFIG_BILLING_TEAM_SCHEDULED_SCANS = 30;
export const CONFIG_BILLING_BUSINESS_SCHEDULED_SCANS = 100;

export const CONFIG_BILLING_FREE_SCHEDULE_MIN_INTERVAL_HOURS = 168;
export const CONFIG_BILLING_PRO_SCHEDULE_MIN_INTERVAL_HOURS = 24;
export const CONFIG_BILLING_TEAM_SCHEDULE_MIN_INTERVAL_HOURS = 6;
export const CONFIG_BILLING_BUSINESS_SCHEDULE_MIN_INTERVAL_HOURS = 1;

// Domains a plan may have added for ownership verification at once.
export const CONFIG_BILLING_FREE_VERIFIED_DOMAINS = 3;
export const CONFIG_BILLING_PRO_VERIFIED_DOMAINS = 10;
export const CONFIG_BILLING_TEAM_VERIFIED_DOMAINS = 50;
export const CONFIG_BILLING_BUSINESS_VERIFIED_DOMAINS = 200;

export const CONFIG_BILLING_FREE_BULK_SCAN_URLS = 5;
export const CONFIG_BILLING_PRO_BULK_SCAN_URLS = 25;
export const CONFIG_BILLING_TEAM_BULK_SCAN_URLS = 100;
export const CONFIG_BILLING_BUSINESS_BULK_SCAN_URLS = 250;

// Pages one crawl may actually SELECT to scan, per plan. Distinct from the
// deployment-wide discovery cap (CRAWL_DISCOVER_MAX_PAGES): the picker can
// surface hundreds of pages, this is how many of them the caller may queue.
// This was the only per-plan entitlement with no registry key at all
// (AUDIT-011#drift-23), which meant it was missing from Admin > Settings >
// Billing and from the /pricing comparison, and a user met it as a 403 rather
// than as a plan difference. -1 (unlimited) is not meaningful here: a crawl of
// unbounded width is a denial-of-service against our own scan pipeline.
export const CONFIG_BILLING_FREE_CRAWL_PAGES = 25;
export const CONFIG_BILLING_PRO_CRAWL_PAGES = 100;
export const CONFIG_BILLING_TEAM_CRAWL_PAGES = 250;
export const CONFIG_BILLING_BUSINESS_CRAWL_PAGES = 500;

// GitHub repo review: AI TOKENS allowed per fixed AI_USAGE_WINDOW_HOURS
// window (the same window CONFIG_BILLING_*_AI_TOKENS_PER_WINDOW below
// resets on -- see lib/billing/github-review-usage.ts, which reuses
// lib/billing/ai-usage.ts's window resolution directly instead of keeping
// an independent window-length setting), not a run count. Repos vary
// enormously in size -- one large repo can burn as many tokens as hundreds
// of small ones -- so a flat "N runs" cap doesn't bound cost the way a
// token cap does. VulnRadar's own AI usage runs through a subsidized/
// free-tier provider capacity, not an unlimited budget, so unlike
// dailyScans or apiRequestsPerDay this field is NEVER -1 (unlimited) at
// any tier, even Business: every plan gets a real finite number. Bringing
// your own AI provider key bypasses this cap entirely (see
// lib/billing/github-review-usage.ts) since those calls cost VulnRadar
// nothing. These are starting defaults for the repo owner to tune via the
// admin Settings UI, not a final product decision. Used to reset on its
// own separate calendar-month cadence instead of this window -- token
// AMOUNTS are unchanged from that era, only the reset cadence and these
// constant/setting names changed.
export const CONFIG_BILLING_FREE_GITHUB_REVIEW_TOKENS_PER_WINDOW = 0;
export const CONFIG_BILLING_PRO_GITHUB_REVIEW_TOKENS_PER_WINDOW = 1_000_000;
export const CONFIG_BILLING_TEAM_GITHUB_REVIEW_TOKENS_PER_WINDOW = 5_000_000;
export const CONFIG_BILLING_BUSINESS_GITHUB_REVIEW_TOKENS_PER_WINDOW = 10_000_000;

// Browserbase live-browser session minutes allowed per calendar month (see
// lib/billing/browserbase-usage.ts). Browserbase is a real paid third-party
// API, not subsidized capacity like the AI fields above, but the same "never
// unbounded, even at the top tier" reasoning applies: a compromised session
// cookie or a runaway client shouldn't be able to run up real infra cost
// against this account without limit. A single session is separately capped
// at BROWSERBASE_MAX_TTL_SECONDS (6 minutes by default) regardless of how
// much of this monthly allowance remains. These are starting defaults for
// the repo owner to tune via the admin Settings UI (and against actual
// Browserbase wholesale cost per minute) before relying on them, not a
// final pricing decision. This account's own Browserbase plan is capped at
// 100 hours (6,000 minutes) TOTAL per month, shared across every user
// combined -- these per-plan allowances are sized so a modest number of
// users maxing out their allowance in the same month, even at the top
// tier, can't burn through that whole account-wide budget on their own.
// The concurrency cap + queue above (CONFIG_BROWSERBASE_MAX_CONCURRENT_SESSIONS)
// is the real-time backstop against simultaneous cost; this number is
// about not letting a handful of accounts monopolize a month's worth of
// capacity, not the primary safety mechanism.
export const CONFIG_BILLING_FREE_BROWSERBASE_MINUTES_PER_MONTH = 10;
export const CONFIG_BILLING_PRO_BROWSERBASE_MINUTES_PER_MONTH = 60;
export const CONFIG_BILLING_TEAM_BROWSERBASE_MINUTES_PER_MONTH = 300;
export const CONFIG_BILLING_BUSINESS_BROWSERBASE_MINUTES_PER_MONTH = 1_000;

// Max scans a user may have in status 'pending'/'running' at once (see
// lib/rate-limiting/concurrent-scans.ts; a bulk batch's rows still waiting
// their turn do not count, only the one it is scanning). VulnRadar runs as one persistent
// Node process with no job queue, so this is a real shared-capacity limit,
// not just a monetization tier -- keep these modest even at the top plan.
export const CONFIG_BILLING_FREE_CONCURRENT_SCANS = 1;
export const CONFIG_BILLING_PRO_CONCURRENT_SCANS = 3;
export const CONFIG_BILLING_TEAM_CONCURRENT_SCANS = 5;
export const CONFIG_BILLING_BUSINESS_CONCURRENT_SCANS = 10;

// DATABASE CLEANUP RETENTION - UPDATE IF NEEDED
//
// How long each table's rows are kept before lib/database/cleanup.ts's
// periodic pass deletes them. Separate from the BILLING_*_RETENTION scan
// history windows above, which have their own per-plan settings.

export const CONFIG_CLEANUP_API_USAGE_RETENTION_DAYS = 90;
export const CONFIG_CLEANUP_REVOKED_API_KEYS_RETENTION_DAYS = 30;
export const CONFIG_CLEANUP_DATA_REQUESTS_RETENTION_DAYS = 60;
export const CONFIG_CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS = 365;
// Routine (info) system, user and integration events in the audit log: worker
// failures that recovered, plan changes, key rotations. Never archived. Their
// warning and critical rows keep CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS above
// (owner decision D4).
export const CONFIG_CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS = 90;
export const CONFIG_CLEANUP_ADMIN_USER_NOTES_RETENTION_DAYS = 365;
export const CONFIG_CLEANUP_SECURITY_ALERTS_RETENTION_DAYS = 180;
export const CONFIG_CLEANUP_SYSTEM_ERROR_LOGS_RETENTION_DAYS = 30;
export const CONFIG_CLEANUP_EMAIL_LOG_RETENTION_DAYS = 30;
export const CONFIG_CLEANUP_SCAN_FINDING_FEEDBACK_RETENTION_DAYS = 90;
export const CONFIG_CLEANUP_USER_NOTIFICATIONS_RETENTION_DAYS = 90;
export const CONFIG_CLEANUP_GITHUB_REVIEW_USAGE_RETENTION_DAYS = 180;
// Pure performance cache for the CISA KEV feed (see CONFIG_CVE_KEV_CACHE_TTL_HOURS
// above, which governs freshness -- this governs how long dead rows accumulate
// before this housekeeping delete runs).
export const CONFIG_CLEANUP_KEV_CACHE_RETENTION_DAYS = 7;

// SELF-UPDATER CONFIGURATION - UPDATE IF NEEDED
//
// Subprocess timeouts for the admin self-updater (lib/updater/apply.ts,
// lib/updater/github-release.ts). Sized for a low-CPU/shared-core
// self-hosted box (a Pterodactyl-style panel, this feature's primary
// target); a self-hoster on even more constrained hardware may need these
// raised further.

export const CONFIG_UPDATER_NPM_CI_TIMEOUT_MS = 10 * 60 * 1000;
// How long to wait when downloading the release tarball/checksums/cosign
// bundle from GitHub before aborting with AssetDownloadError.
export const CONFIG_UPDATER_ASSET_DOWNLOAD_TIMEOUT_MS = 120_000;
