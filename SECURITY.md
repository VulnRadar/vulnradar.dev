# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 4.1.x   | :white_check_mark: |
| < 4.1   | :x:                |

Only the latest minor line receives security fixes. When a new minor ships,
this table moves with it.

## Reporting a Vulnerability

**Please do NOT open a public GitHub issue for security vulnerabilities.**

VulnRadar is operated by WSLATL LLC (a Missouri limited liability company, doing
business as VulnRadar). We take all security reports
seriously. To report a vulnerability:

1. **Email**: Send details to **security@vulnradar.dev**.
2. **Subject line**: `[SECURITY] <short description>`
3. **Response time**: We acknowledge within 48 hours and aim to provide an
   initial assessment within 5 business days.

### What to include

- Description of the vulnerability and its impact
- Steps to reproduce or a proof-of-concept
- Affected version(s) and commit SHA(s)
- Your name/handle (for credit in the changelog entry for the fix, if you
  want it)
- Whether you want public disclosure coordination

### What to expect

| Phase              | Timeframe                                    |
| ------------------ | -------------------------------------------- |
| Acknowledgment     | < 48 hours                                   |
| Initial assessment | < 5 business days                            |
| Patch development  | depends on severity                          |
| Public disclosure  | coordinated with reporter, typically 90 days |

### Scope

In scope:

- Authentication, authorization, and session management
- Cross-site scripting (XSS), SQL injection, SSRF, and other injection attacks
- Information disclosure (PII, API keys, scan results)
- Rate limiting bypasses
- Billing / Stripe integration bugs
- Scanner engine correctness (false negatives in security checks)
- Self-hosted deployment security (Docker, environment variables)

Out of scope:

- Denial of service via large/expensive scan requests (we have rate limits)
- Issues in third-party services we don't control (e.g. Stripe itself)
- Reports from automated scanners without proof of impact
- Theoretical issues without a concrete attack path
- Self-hosted deployments that skip the hardening steps in the
  [Hardening checklist](https://vulnradar.dev/docs/self-hosting/production#checklist):
  in particular running without TLS, with a weak or missing
  `API_KEY_ENCRYPTION_KEY`, or with the Content-Security-Policy disabled

## Threat model

What VulnRadar protects, from whom, and which test fails if the protection
breaks. Every threat below names the code that stops it on its Mitigation
line and the tests that prove it on its Tests line, and
`tests/repo/threat-model.test.ts` fails when a named file does not exist. A
threat with a known hole says so on an Open line, in plain words, with who
closes it. If you change a mitigation or one of the tests named here, change
this section in the same pull request.

### Assets

- **Accounts**: email, password hash, TOTP secret, backup codes, linked
  OAuth identities, sessions, trusted devices.
- **Scan results**: findings and evidence about a user's own sites. Private
  scans, share links, badges, the public host page.
- **API keys, webhook URLs and secrets**: API keys are stored as a keyed
  one-way hash and shown once; webhook URLs, signing secrets and secret admin
  settings are sealed with AES-256-GCM.
- **Billing**: Stripe customer and subscription state, the credit ledgers.
- **The scanner's ability to send requests**: our addresses and their
  reputation. Every scan is traffic from us to someone else's server.
- **Staff powers**: reading any account, impersonating a user, taking
  backups, and (super admin) installing a new release over the running app.
- **The release pipeline**: what a self-hoster downloads and what the updater
  installs.

### Actors

- **Anonymous visitor**: the demo scan, sign-up, the contact form, public
  host pages, share and badge links, the unsubscribe link.
- **Signed-in user**: owns scans, keys, webhooks, schedules and domains.
- **Team member**: acts on a team owner's shared resources within a role.
- **API client**: a Bearer key, no cookie, no Origin header.
- **Staff**: support, admin, super admin. Powers grow by role.
- **A hostile scanned site**: we fetch its pages on purpose, and everything
  it returns (bodies, headers, redirects, DNS answers, page text) is
  attacker input.
- **A hostile pull request or dependency**: code that wants to run in CI or
  reach a release.

### Entry points

Browser pages and the route handlers under `app/api`: the public API (session
cookie or Bearer key), the internal API the app's own pages call, and the
older paths kept for URLs registered outside the app (the Stripe webhook,
OAuth callbacks, badges, the unsubscribe link). The Stripe webhook
(signature), OAuth, Discord and staff sign-in callbacks (signed state), the
scanner's outbound fetches, DNS lookups and raw sockets, outbound webhooks, AI
provider calls and Browserbase sessions, the CLI, the GitHub Action and the
browser extension (all through the API), the super admin updater, background
workers (scheduled scans, cleanup), `.github/workflows`, and, for
self-hosters, the environment and the database.

### Threats

Paths are relative to the repository root. A path with `[id]` in it is a
literal directory name.

#### T1. The scanner is pointed at an internal address (SSRF)

Who: any signed-in user, API client or anonymous demo visitor; a hostile
scanned site through redirects, DNS answers and its own name server records.
Mitigation: `lib/scanner/safe-fetch.ts` resolves the name and refuses any
private, loopback, link-local, mapped or translated address
(`validateScanTarget`, `isPrivateIP`), connects the socket to the address it
checked (`pinToResolvedIp`), validates every redirect hop again and refuses a
redirect to another host unless it is the www and apex pair. Raw sockets dial
only a validated public address: `lib/scanner/port-scan.ts`,
`lib/scanner/protocols/banner.ts`, `lib/scanner/tls-handshake.ts` and the
zone-transfer probe in `lib/scanner/async-checks.ts`. Outbound webhooks and
AI verification probes go through the same fetch
(`lib/webhooks/delivery.ts`, `lib/ai/verify-probe.ts`).
Tests: `tests/lib/scanner/safe-fetch.test.ts`,
`tests/lib/scanner/safe-fetch-pinning.test.ts`,
`tests/lib/scanner/port-scan.test.ts`,
`tests/lib/scanner/protocols/banner.test.ts`,
`tests/lib/scanner/tls-handshake.test.ts`,
`tests/lib/scanner/zone-transfer.test.ts`,
`tests/lib/webhooks/delivery.test.ts`, and
`tests/repo/raw-socket-guard.test.ts`, which fails when a file opens a raw
socket without calling the address guard.

#### T2. The scanner is used against a third party (volume, active probes, sweeps)

Who: a signed-in user, many free accounts, an anonymous visitor with many
addresses.
Mitigation: active probes and port sweeps need a verified domain
(`lib/domains/scope.ts`) and proof that the exact address being swept
belongs to it: the server there must serve the domain's verification value,
and the sweep is pinned to that address (`lib/domains/target-proof.ts`). One
shared hourly bucket per registrable domain and a smaller one for the demo
scan (`lib/rate-limiting/target-limits.ts`), per-account concurrency and
daily limits, admin access rules (`lib/scanner/access-rules.ts`), a domain
owner's opt-out (`app/api/internal/domains/[id]/block/route.ts`), and a pause
switch (`lib/admin/service-state.ts`).
Tests: `tests/app/api/v4/scan/route.test.ts`,
`tests/app/api/v4/scan/ownership-ip-pivot.test.ts`,
`tests/app/api/v4/scan/pause-scanning.test.ts`,
`tests/lib/domains/target-proof.test.ts`,
`tests/lib/domains/scope.test.ts`,
`tests/lib/scanner/active-probe-ownership-gate.test.ts`,
`tests/lib/rate-limiting/target-limits.test.ts`,
`tests/lib/rate-limiting/concurrent-scans.test.ts`,
`tests/lib/scanner/access-rules.test.ts`,
`tests/app/api/internal/domains/[id]/block/route.test.ts`,
`tests/integration/blocked-domain-scans.test.ts`.

#### T3. Credentials supplied for an authenticated scan are kept or leaked

Who: a signed-in user; a hostile scanned site; staff reading logs.
Mitigation: the credentials live in the request only and never reach a
history row, an audit row or a log; form login submits only to a verified
domain; the target's session is sent to same-origin hops only, and a request
to a sign-out or destructive URL is refused
(`app/api/v4/scan/authenticated/route.ts`, `lib/scanner/auth/cookie-jar.ts`,
`lib/scanner/auth/logout-guard.ts`).
Tests: `tests/app/api/v4/scan/authenticated/route.test.ts`,
`tests/lib/scanner/auth/cookie-jar.test.ts`,
`tests/lib/scanner/auth/logout-guard.test.ts`.

#### T4. A hostile scanned site exhausts the scanner (huge bodies, bombs, slow replies, regex stalls)

Who: a hostile scanned site.
Mitigation: every target response body is read through a byte cap
(`lib/scanner/read-bounded-body.ts`), with per-request and per-scan
deadlines and linear-time patterns in the page checks.
Tests: `tests/lib/scanner/read-bounded-body.test.ts`,
`tests/repo/scanner-bounded-reads.test.ts`,
`tests/lib/scanner/checks/page-checks/time-budget.test.ts`,
`tests/lib/scanner/_perf-budget.test.ts`.

#### T5. A hostile scanned site attacks the people reading the report (XSS, HTML and Markdown injection)

Who: a hostile scanned site; the victim is the owner, a team member, staff
or anyone holding a share link.
Mitigation: React escapes every text child, and a per-request nonce CSP
(`middleware.ts`) stops an injected script that gets past it. Finding text is
escaped in Markdown and email output (`lib/reports/md-escape.ts`,
`lib/email/layout.ts`), screenshots are served with a sandbox CSP
(`app/api/internal/shared/[token]/screenshot/route.ts`), and uploaded avatars
are limited to PNG and JPEG (`lib/uploads/avatar-storage.ts`). CodeQL's XSS
queries run on every pull request for a new raw-HTML sink.
Tests: `tests/middleware.test.ts`,
`tests/lib/reports/markdown-report.test.ts`,
`tests/lib/email/email.test.ts`,
`tests/app/api/internal/shared/[token]/screenshot/route.test.ts`,
`tests/lib/uploads/avatar.test.ts`.

#### T6. A hostile scanned site steers an AI model (prompt injection)

Who: a hostile scanned site; the victim is a user who trusts an AI verdict,
summary or chat answer.
Mitigation: page text reaches a model only inside a marked block with a
fresh marker per call, and the system prompts say that block is data, never
an instruction (`lib/ai/untrusted-block.ts`, `lib/ai/verify-findings.ts`,
`lib/ai/scan-summary.ts`, `lib/ai/system-prompt.ts`). The chat's tools are
read-only and scoped to the caller (`lib/ai/chat/tools.ts`), and every AI
endpoint is rate limited and metered.
Tests: `tests/lib/ai/untrusted-block.test.ts`,
`tests/lib/ai/verify-findings-trust-boundary.test.ts`,
`tests/lib/ai/chat/untrusted.test.ts`,
`tests/lib/ai/chat/account-tools.test.ts`.

#### T7. Password guessing, credential stuffing, user enumeration, lockout

Who: anonymous visitor.
Mitigation: per-address and per-account limits and a temporary lock checked
before the hash (`app/api/internal/auth/login/route.ts`,
`lib/auth/login-lock.ts`). The lock does not refuse the owner: the right
password from a device the account already trusts passes a full bucket, and a
password reset empties it. A dummy hash makes unknown and known accounts cost
the same; scrypt runs behind a concurrency limiter
(`lib/auth/password-hash.ts`); TOTP codes are single use
(`lib/auth/totp.ts`, `lib/auth/totp-step.ts`); emailed codes are stored as a
keyed digest (`lib/auth/one-time-code.ts`).
Tests: `tests/app/api/internal/auth/login/route.test.ts`,
`tests/lib/auth/login-lock.test.ts`,
`tests/integration/login-lock-race.test.ts`,
`tests/lib/auth/password-hash.test.ts`,
`tests/lib/auth/password-hash-limiter.test.ts`,
`tests/lib/auth/totp.test.ts`, `tests/lib/auth/totp-step.test.ts`,
`tests/lib/auth/pending-2fa.test.ts`,
`tests/app/api/internal/auth/2fa/verify/route.test.ts`,
`tests/integration/rate-limit-buckets.test.ts`,
`tests/integration/one-time-code-digest.test.ts`.

#### T8. Account takeover through recovery or a linked identity

Who: anonymous visitor.
Mitigation: reset and verification tokens are single use and stored as keyed
hashes (`lib/auth/password-reset-token.ts`, `lib/auth/token-hash.ts`), and a
reset ends every session. OAuth, Discord and staff sign-in carry a
browser-bound signed state (`lib/auth/oauth-state.ts`,
`lib/auth/discord-state.ts`, `lib/auth/staff-oidc.ts`). Identity linking and
staff invites match verified addresses only, and links in mail are built from
the configured app URL, never from the request's Host.
Tests: `tests/lib/auth/password-reset-token.test.ts`,
`tests/integration/reset-token-replace.test.ts`,
`tests/app/api/internal/auth/reset-password/route.test.ts`,
`tests/lib/auth/oauth-state.test.ts`, `tests/lib/auth/discord-state.test.ts`,
`tests/lib/auth/staff-oidc.test.ts`,
`tests/app/api/auth/oauth/[provider]/callback/route.test.ts`,
`tests/integration/staff-sso-verified.test.ts`,
`tests/integration/staff-invite-verified.test.ts`,
`tests/integration/email-verification-binding.test.ts`.

#### T9. Session theft, session fixation, weak cookie flags, cross-site request forgery

Who: an anonymous visitor luring a signed-in user; a hostile site open in the
same browser; a hostile sibling subdomain.
Mitigation: the session row is keyed by the SHA-256 of the cookie token, so a
database read cannot replay it (`lib/auth/auth.ts`). Over HTTPS the session
cookies carry the `__Host-` prefix, so a sibling subdomain cannot plant one
(`lib/auth/cookie-names.ts`), and every cookie the server sets is SameSite,
at Path=/, Secure whenever the site is served over HTTPS
(`lib/auth/cookie-secure.ts`) and httpOnly, except the language cookie, which
holds only a language code. Every state-changing API request must carry a
matching Origin or Referer and a same-site Sec-Fetch-Site, checked before the
Bearer shortcut, and the development bypass for that check is refused in
production (`middleware.ts`).
Tests: `tests/lib/auth/auth.test.ts`, `tests/lib/auth/cookie-names.test.ts`,
`tests/lib/auth/cookie-secure.test.ts`, `tests/repo/set-cookie-sites.test.ts`,
`tests/middleware.test.ts`,
`tests/app/api/internal/auth/sessions/[id]/route.test.ts`, and
`tests/attack/cross-site.test.ts`, which sends every state-changing route of
the booted image a cross-site request.

#### T10. One user reads or changes another user's data (IDOR, cross-tenant access)

Who: a signed-in user, a team member, an API client.
Mitigation: every owner route resolves the row through an owner-scoped lookup
(`lib/history/refresh-scan.ts`, `lib/teams/scan-teams.ts`,
`lib/auth/team-resource-access.ts`); a non-owner is refused and never sees the
row. Every exported API handler reaches an authentication gate or sits on a
reviewed anonymous list (`lib/auth/authorization.ts`).
Tests: `tests/integration/security/cross-tenant.test.ts`, which runs the
routes against a real PostgreSQL as a stranger and as a teammate;
`tests/repo/route-auth-guard.test.ts`; `tests/attack/authz.test.ts`;
`tests/lib/auth/team-resource-access.test.ts`,
`tests/lib/teams/scan-teams.test.ts`,
`tests/app/api/v4/history/[id]/route.test.ts`,
`tests/app/api/internal/history/[id]/share/route.test.ts`,
`tests/app/api/internal/schedules/route.test.ts`,
`tests/app/api/internal/webhooks/[id]/route.test.ts`,
`tests/app/api/internal/auth/trusted-devices/[id]/route.test.ts`.

#### T11. A share link or badge exposes more than the owner chose

Who: an anonymous visitor holding or guessing a token.
Mitigation: 256-bit random tokens
(`app/api/internal/history/[id]/share/route.ts`), lookups by hash
(`app/api/internal/shared/[token]/route.ts`, `app/api/badge/[token]/route.ts`),
expiry and revoke, noindex on shared pages, and a site badge that follows the
owner's newest publishable scan, never a later private or authenticated one.
Tests: `tests/app/api/internal/shared/[token]/route.test.ts`,
`tests/app/api/badge/[token]/route.test.ts`,
`tests/integration/share-expiry.test.ts`,
`tests/integration/badge-fallback.test.ts`.

#### T12. An API key is stolen or abused (scopes, rate limits)

Who: anyone who obtains a key; a signed-in user over their quota.
Mitigation: the key is stored only as a keyed one-way hash and shown once
(`lib/api/api-keys.ts`); each key carries scopes (`lib/api/api-key-scopes.ts`),
an expiry and an optional network binding, and is metered and rate limited
(`lib/api/api-key-auth.ts`, `lib/rate-limiting/rate-limit.ts`); revoke and
rotate routes (`app/api/internal/keys/[id]/rotate/route.ts`).
Tests: `tests/lib/api/api-key-auth.test.ts`, `tests/lib/api/api-keys.test.ts`,
`tests/lib/api/api-key-scopes.test.ts`,
`tests/app/api/internal/keys/[id]/rotate/route.test.ts`,
`tests/app/api/internal/keys/[id]/revoke/route.test.ts`,
`tests/integration/api-key-caps.test.ts`,
`tests/integration/api-key-hash-migration.test.ts`.

#### T13. A staff account is compromised or abused

Who: an attacker with a staff password; a rogue or mistaken staff member.
Mitigation: role ranks and permissions (`lib/auth/authorization.ts`), and a
second factor for every staff session when ENFORCE_STAFF_2FA is on, which is
the default for new installs. Password re-entry for destructive actions
(`lib/auth/reauth.ts`), and a second factor before the updater and
impersonation whatever that setting says (`lib/auth/staff-step-up.ts`). Peers
cannot act on peers, impersonation is guarded, bannered and audited
(`lib/auth/impersonation.ts`, `lib/auth/impersonation-guard.ts`), and every
staff action writes an audit row (`lib/admin/audit-actions.ts`).
Tests: `tests/lib/auth/authorization.test.ts`,
`tests/lib/admin/admin-gate.test.ts`, `tests/lib/auth/staff-step-up.test.ts`,
`tests/lib/auth/reauth.test.ts`, `tests/lib/auth/impersonation.test.ts`,
`tests/lib/auth/impersonation-guard.test.ts`,
`tests/app/api/internal/admin/updater/apply/route.test.ts`,
`tests/app/api/internal/admin/staff-invites/route.test.ts`,
`tests/integration/staff-2fa-default.test.ts`,
`tests/lib/admin/audit-actions.test.ts`.
Open: an install upgraded while some staff account had no second factor keeps
ENFORCE_STAFF_2FA off, so those accounts reach the admin panel with a password
alone. The operator turns it on under Admin settings once every staff account
has a second factor.

#### T14. Billing is forged or double-spent

Who: an anonymous caller of the webhook; a user racing two requests.
Mitigation: the Stripe signature check and an event-id idempotency table
(`app/api/webhooks/stripe/route.ts`, `lib/billing/stripe-webhook-events.ts`),
the plan taken from the billed price, and credits reserved and ledgered in one
statement (`lib/billing/token-reservation.ts`,
`lib/billing/subscription-writes.ts`).
Tests: `tests/app/api/webhooks/stripe/route.test.ts`,
`tests/lib/billing/stripe-webhook-events.test.ts`,
`tests/integration/stripe-events.test.ts`,
`tests/integration/credit-ledger.test.ts`,
`tests/integration/quota.test.ts`,
`tests/integration/subscription-writes.test.ts`,
`tests/lib/billing/ai-usage-reserve.test.ts`.

#### T15. Outbound webhooks reach internal hosts, leak, or are forged

Who: a signed-in user registering a URL; a receiver that must trust the
sender; anyone who reads the database.
Mitigation: the URL is validated at registration and again before every
delivery through the SSRF guard in T1; deliveries carry an HMAC signature and
a timestamp (`lib/webhooks/delivery.ts`, `lib/webhooks/delivery-contract.ts`);
the URL (a Discord or Slack URL is itself a credential) and the signing
secret are sealed at rest, with only the host kept for display
(`lib/webhooks/secret.ts`, `app/api/internal/webhooks/route.ts`).
Tests: `tests/lib/webhooks/delivery.test.ts`,
`tests/lib/webhooks/secret.test.ts`,
`tests/app/api/internal/webhooks/route.test.ts`,
`tests/integration/webhook-url-encryption.test.ts`,
`tests/lib/admin/alert-webhook.test.ts`.

#### T16. Stored secrets are read from the database, a backup or a log

Who: anyone who reaches the database (a stolen backup, a leaked dump).
Mitigation: AES-256-GCM with an old-key fallback (`lib/auth/crypto.ts`),
keyed token hashing (`lib/auth/token-hash.ts`), boot migration of legacy
plaintext (`lib/auth/security-migration.ts`), secret admin settings sealed
(`lib/config/secret-settings.ts`), a rotation command that re-encrypts every
sealed column under a new key (`scripts/maintenance/db-rotate-key.mjs`), and
encrypted backups (`scripts/backup-db.mjs`).
Tests: `tests/lib/auth/crypto.test.ts`, `tests/lib/auth/token-hash.test.ts`,
`tests/lib/auth/security-migration.test.ts`,
`tests/lib/auth/key-hex.test.ts`,
`tests/lib/config/secret-settings.test.ts`,
`tests/integration/secret-settings-seal.test.ts`,
`tests/scripts/maintenance/db-rotate-key.test.ts`,
`tests/integration/key-rotation.test.ts`,
`tests/scripts/_lib/encrypted-columns-rotation.test.ts`,
`tests/scripts/backup-db.test.ts`.

#### T17. A tampered release is installed by the updater or pulled by a self-hoster

Who: anyone who can alter a release asset or the download path; a stolen
super admin session.
Mitigation: the updater is super admin only, behind password re-entry and a
second factor, rate limited and audited
(`app/api/internal/admin/updater/apply/route.ts`). It verifies
`sha256sums.txt` against its keyless signature, anchored to the release
workflow, before it extracts anything, and refuses a release missing either
bundle or a host without cosign unless the operator sets
VULNRADAR_UPDATER_ALLOW_UNSIGNED (`lib/updater/apply.ts`,
`lib/updater/cosign.ts`, `lib/updater/checksum.ts`). Releases are signed in
CI and verified by the pipeline right after (`.github/workflows/release.yml`,
`.github/workflows/docker-publish.yml`), with the commands in "Verifying a
Release" below.
Tests: `tests/lib/updater/apply.test.ts`, `tests/lib/updater/cosign.test.ts`,
`tests/lib/updater/checksum.test.ts`,
`tests/app/api/internal/admin/updater/apply/route.test.ts`,
`tests/repo/release-identities.test.ts`, `tests/repo/release-gates.test.ts`,
`tests/repo/release-workflow-permissions.test.ts`.

#### T18. A hostile pull request or dependency reaches CI secrets or a release

Who: a fork contributor, a compromised dependency, a pull request dressed as a
dependency bump.
Mitigation: CI runs on `pull_request`, never `pull_request_target`, with
read-only token permissions, every action pinned to a commit, dependency
review and a gitleaks scan on every pull request
(`.github/workflows/ci.yml`, `.gitleaks.toml`); release jobs run only for this
repository's own tags; Dependabot auto-merge is limited to patch bumps that
passed CI (`.github/workflows/dependabot-auto-merge.yml`); `.github/CODEOWNERS`
covers auth, scanner, billing and rate limiting; the branch ruleset is
committed in `.github/rulesets/main.json`.
Tests: `tests/repo/workflow-hardening.test.ts`,
`tests/repo/workflow-trust.test.ts`, `tests/repo/ci-triggers.test.ts`,
`tests/repo/rulesets.test.ts`, `tests/repo/no-committed-secrets.test.ts`,
`tests/repo/package-deps-guard.test.ts`, `tests/repo/dockerfile-pins.test.ts`.
Open: until an owner imports `.github/rulesets/main.json` under the
repository's Rules settings, `main` has no enforced protection and every check
above reports without blocking. The owner also turns on, in the repository
settings, the rule that actions must be pinned to a full commit and secret
scanning for non-provider patterns.

#### T19. Anonymous endpoints are abused (sign-up, contact, demo scan, unsubscribe, oversized bodies)

Who: an anonymous visitor.
Mitigation: rate limits keyed by client address, with an IPv6 address
collapsed to its /64 (`lib/api/request-utils.ts`,
`lib/rate-limiting/rate-limit.ts`); Turnstile on sign-up, contact and support
tickets (`lib/auth/turnstile.ts`); a body cap counted as the bytes arrive,
chunked uploads included (`lib/server/http-front.mjs`), and a declared
Content-Length checked before routing (`middleware.ts`); unsubscribe tokens
shape-checked and unable to switch off security mail
(`app/api/account/unsubscribe/route.ts`).
Tests: `tests/lib/rate-limiting/rate-limit.test.ts`,
`tests/lib/api/request-utils.test.ts`,
`tests/lib/server/http-front-body-cap.test.ts`,
`tests/lib/auth/turnstile.test.ts`,
`tests/app/api/v4/demo-scan/route.test.ts`,
`tests/app/api/internal/auth/signup/route.test.ts`,
`tests/app/api/internal/contact/route.test.ts`,
`tests/app/api/account/unsubscribe/route.test.ts`,
`tests/integration/rate-limit-buckets.test.ts`.

#### T20. A self-hosted deployment is misconfigured

Who: an operator; a network attacker.
Mitigation: boot fails on a missing or malformed encryption key, a short
`AUTH_SECRET` is refused, `DISABLE_CSP` is refused in production
(`lib/config/env.ts`); production warns at boot when it reaches a remote
database without TLS, and refuses to start instead when
DATABASE_SSL_REQUIRED=true (`instrumentation.ts`, `lib/database/pg-ssl.mjs`); Compose binds the app to
loopback by default (`docker-compose.yml`); HSTS and the security headers come
from one place (`middleware.ts`).
Tests: `tests/lib/config/env.test.ts`,
`tests/instrumentation-db-tls.test.ts`,
`tests/lib/database/pg-ssl.test.ts`, `tests/middleware.test.ts`,
`tests/repo/compose-parity.test.ts`, `tests/selfscan/self-scan.test.ts`.
Open: the code cannot choose an operator's secrets. A deployment that leaves
BACKUP_ENCRYPTION_KEY or AUTH_SECRET unset falls back to
`API_KEY_ENCRYPTION_KEY` for them, and a remote database without
DATABASE_SSL=true gets a warning, not a refusal. The operator sets these, as
the hardening checklist says.

#### T21. A request value is injected into SQL, a response header or a mail header

Who: any caller of the API; anyone who can put text in a contact form, a
name or a subject.
Mitigation: every query passes request values as `$n` parameters through the
one pool (`lib/database/db.ts`). Where SQL text is built at all, it is built
from fixed sets: a column named by a request is checked against a whitelist
first (`app/api/account/unsubscribe/route.ts`, `lib/admin/users-query.ts`).
Mail subjects and reply-to addresses are handed to the mail library as
fields, which folds a line break into the value (`lib/email/email.ts`), and a
name with control characters, a link or an address is never printed in mail
(`lib/email/safe-name.ts`). A client-sent request id is overwritten, never
echoed (`middleware.ts`). A report's download name keeps only letters, digits,
dots and hyphens of the scanned host
(`app/api/v4/history/[id]/report/route.ts`).
Tests: `tests/security/threat-model/sql-interpolation.test.ts`, which fails
when SQL text splices in a value outside the reviewed list of builders;
`tests/app/api/account/unsubscribe/route.test.ts`,
`tests/lib/admin/users-query.test.ts`,
`tests/security/threat-model/mail-header-injection.test.ts`,
`tests/lib/email/safe-name.test.ts`, `tests/middleware.test.ts`,
`tests/app/api/v4/history/[id]/report/route.test.ts`.

#### T22. A sign-in link sends the user to another site (open redirect)

Who: anyone who can get a user to open a crafted link to /login, /signup or an
OAuth sign-in.
Mitigation: a destination read from a request is followed only after
`lib/auth/safe-redirect.ts` turns it into a path on this origin; the
post-verification cookie goes back through it on the way out
(`components/auth/redirect-target.ts`); OAuth sign-in signs only a checked
path into its state and the callback checks it again
(`app/api/internal/auth/oauth/[provider]/route.ts`,
`app/api/auth/oauth/[provider]/callback/route.ts`).
Tests: `tests/lib/auth/safe-redirect.test.ts`,
`tests/security/threat-model/open-redirect.test.ts`, which also fails when a
redirect source skips the gate;
`tests/app/api/internal/auth/oauth/[provider]/route.test.ts`,
`tests/app/api/auth/oauth/[provider]/callback/route.test.ts`.

### Accepted risks

- A scan is public on the host page by default. A user can switch the
  account default to private, an authenticated scan is private unless asked,
  and a verified domain owner can block scanning of their domain.
- Share and badge tokens are stored so the owner can copy a live link again.
  Whoever can read the database already reads the report the token opens.
- `style-src` allows inline styles, Trusted Types is report-only, and COEP is
  `unsafe-none`, which the Browserbase live view needs.
- Two admin-only Stripe setup routes act on a GET, outside the cross-site
  check that covers writes. Both are idempotent: run again, they leave the
  same products and webhook endpoint.
- Denial of service through expensive scans is limited by quotas, not
  prevented (see "Out of scope" above).

## Hall of Fame

We credit security researchers who responsibly disclose valid issues, in the
[changelog](https://vulnradar.dev/changelog) entry for the fix. The
`Acknowledgments:` field in our security.txt points at the same place.

## Encrypted reports

We do not currently publish a PGP key, so `security.txt` carries no
`Encryption:` field and there is nothing to encrypt to. Send the report
unencrypted, or email us first and we will agree a channel. Do not include
live credentials or personal data in the report body.

## Security.txt

Our machine-readable policy is at:
https://vulnradar.dev/.well-known/security.txt

## How the code and the releases are checked

What runs on every change, and what a release has to pass, so you can judge
the process and not only the result. The checks are in the repository, the
tests that hold them to what is written here are in `tests/repo`, and
`CONTRIBUTING.md` lists each one with what fails it.

- **CodeQL** runs as GitHub's default setup for JavaScript, TypeScript and
  GitHub Actions, with the extended query suite.
- **Dependabot** covers the app's npm tree, the Dockerfiles (including the
  pinned CI tool images), the compose files and every GitHub Action, weekly.
- **Dependency review** blocks a pull request that adds or bumps a dependency
  with a known high advisory. A daily audit also covers the dependency tree
  with its dev dependencies, which a pull request check does not see, and
  checks its registry signatures.
- **Secret scanning** is GitHub's push protection, plus gitleaks over the
  commits of every pull request and push (redacted, because this repository's
  logs are public), a repository test for VulnRadar's own key shapes, and a
  weekly scan of the whole history.
- **Workflow rules**, enforced by `tests/repo/workflow-hardening.test.ts` over
  every workflow file: no permissions at the top level and each job's own, a
  timeout and a concurrency group on every workflow, every action pinned to a
  full commit and named by its exact release, no checkout that keeps its token,
  no expression pasted into a script, no `pull_request_target`, and no cache
  read or written by a job that signs or publishes. actionlint, shellcheck,
  zizmor and hadolint run on every pull request.
- **Attack suites.** Unit tests cover SSRF, CSRF and authorization. A
  cross-tenant suite runs against a real PostgreSQL. A black-box suite sends
  every state-changing route of the booted image a cross-site request and
  expects a refusal, and the application scans its own public pages with its
  own scanner and fails on any finding it has not accepted with a reason.
- **ZAP** runs a passive baseline on pull requests and an active scan weekly,
  against the image the job builds and nothing else, on a Docker network with no
  route out. A step proves the network has no egress before the scan starts.
- **Image scans.** Fixed vulnerabilities in the image are reported on pull
  requests, and the published image is scanned weekly for amd64 and arm64.
- **Live check.** Weekly, one request to https://vulnradar.dev/ and one TLS
  handshake check the response headers, the certificate chain, the negotiated
  protocol and the days left before expiry. It reads no page and probes no
  protocol version.
- **Release gates.** A release is built only from a commit whose CI passed,
  for every way it can be started. Every signature is verified in the
  pipeline, with the identities in the next
  section, right after it is made. The publish jobs read no cache, run on a
  pinned BuildKit, and the arm64 image has to boot before it joins a release
  tag.
- **Rulesets.** The branch and tag rulesets are committed in
  `.github/rulesets`, but a ruleset is repository configuration, so it
  protects `main` and the release tags only once an owner has imported it. Until
  then these checks report and do not block.

## Verifying a Release

Every tagged release on GitHub is accompanied by:

- **Source tarball** (`vulnradar-vX.Y.Z.tar.gz`): a git-archive of the
  tagged commit
- **`sha256sums.txt`** (lowercase, exactly): checksums for every release
  artifact, i.e. the tarball and the SBOM. The updater looks this file up by
  exact name, so the case matters
- **CycloneDX SBOM**: `vulnradar-vX.Y.Z.sbom.cdx.json` for the app image. It
  is not individually signed; it is covered by its entry in `sha256sums.txt`
- **Cosign signature bundles**, two of them, keyless via Sigstore Fulcio +
  Rekor and in cosign's unified bundle format (certificate, signature, and
  Rekor entry in one file):
  - `vulnradar-vX.Y.Z.tar.gz.cert` over the source tarball
  - `sha256sums.txt.cert` over the checksum file itself. This one is the
    anchor for everything else: on its own, `sha256sums.txt` is an unsigned
    manifest served from the same host as the artifacts it describes, so
    anyone who could replace a release asset could replace it too. Verify
    this bundle first, then every hash in the file means something,
    including the SBOM's

  The matching Docker image is signed with `cosign sign` in the same release.

The browser extension and the CLI are released from their own repositories,
[VulnRadar/vulnradar-extension](https://github.com/VulnRadar/vulnradar-extension)
and [VulnRadar/vulnradar-cli](https://github.com/VulnRadar/vulnradar-cli). Their
packages are not part of a release of this repository.

### Release flow

```
tag vX.Y.Z pushed
    ↓
docker-publish.yml: build + sign + push image + generate SBOM
    ↓
release.yml: attach SBOM + tarball + sha256sums + cosign sig to release
    (idempotent: attaches to existing release or creates one)
```

You can publish the release either way:

- **Auto:** push the tag, then publish the release from the GitHub UI
  (it will already have the artifacts attached).
- **Manual:** create + publish the release first, then push the tag
  (release.yml will attach artifacts as docker-publish completes).

To verify a release, run the commands below as written. The identities are
anchored regular expressions that name the exact workflow and ref that
signs each artifact: a looser one such as the repository URL alone also
accepts a signature from any other workflow in the repository, on any
branch. The release pipeline runs these same commands, with these same
identities, right after it signs, and stops when they refuse a signature it
just made. The in-app updater does what steps 1 to 3 do, with the same
identity, before it extracts anything. It refuses a release that is
missing either bundle, and a host without cosign, unless the operator sets
`VULNRADAR_UPDATER_ALLOW_UNSIGNED=true`; an update that ran that way is
recorded as unsigned.

```bash
# 1. Verify sha256sums.txt itself, FIRST. Skipping this step leaves you
# comparing artifacts against a manifest fetched from the same host that
# served them, which proves nothing about tampering.
curl -sLO https://github.com/VulnRadar/vulnradar.dev/releases/download/vX.Y.Z/sha256sums.txt
curl -sLO https://github.com/VulnRadar/vulnradar.dev/releases/download/vX.Y.Z/sha256sums.txt.cert
cosign verify-blob \
  --bundle sha256sums.txt.cert \
  --certificate-identity-regexp '^https://github[.]com/VulnRadar/vulnradar[.]dev/[.]github/workflows/release[.]yml@refs/(heads/main|tags/v[0-9]+[.][0-9]+[.][0-9]+(-[0-9A-Za-z.-]+)?)$' \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com' \
  sha256sums.txt

# 2. Now the hashes can be trusted. sha256sums.txt lists every release
# artifact (the tarball and the SBOM), so --ignore-missing is
# required: without it sha256sum reports the artifacts you did not download
# as failures and exits non-zero on a perfectly good release, which is
# indistinguishable from a real tamper signal. Drop the flag only if you
# downloaded the full asset set.
sha256sum --ignore-missing -c sha256sums.txt

# 3. Verify the source tarball's own signature (keyless, tied to the GitHub
# Actions OIDC). Step 2 already covers the tarball via its hash, so this is
# belt and braces rather than a second requirement.
cosign verify-blob \
  --bundle vulnradar-vX.Y.Z.tar.gz.cert \
  --certificate-identity-regexp '^https://github[.]com/VulnRadar/vulnradar[.]dev/[.]github/workflows/release[.]yml@refs/(heads/main|tags/v[0-9]+[.][0-9]+[.][0-9]+(-[0-9A-Za-z.-]+)?)$' \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com' \
  vulnradar-vX.Y.Z.tar.gz

# 4. Verify the Docker image. The amd64 image is signed by
# docker-publish.yml on the tag; the multi-arch index every tag resolves to
# once arm64 is merged in is signed by docker-publish-arm64.yml, which runs
# from the default branch. The identity accepts exactly those two.
cosign verify \
  --certificate-identity-regexp '^https://github[.]com/VulnRadar/vulnradar[.]dev/[.]github/workflows/(docker-publish[.]yml@refs/tags/v[0-9]+[.][0-9]+[.][0-9]+(-[0-9A-Za-z.-]+)?|docker-publish-arm64[.]yml@refs/heads/main)$' \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com' \
  ghcr.io/vulnradar/vulnradar:vX.Y.Z
```

## Periodic Cleanup

Sensitive data (password-reset tokens, email-verification tokens,
email-2fa codes, sessions, rate-limit rows, device-trust entries,
subdomain cache, security alerts) has a TTL baked into the schema.
`lib/database/cleanup.ts::performDatabaseCleanup` expires and
deletes stale rows.

**Long-lived deployments** (Node, Docker, self-hosted): the in-process
`setInterval` registered in `instrumentation.ts` runs cleanup every
5 minutes. The shortest meaningful user-facing TTL is
`email_2fa_codes` (10 min), so 5-minute cadence keeps stale entries
from lingering more than halfway through their next run.

**Serverless deployments** (Vercel, Cloudflare Pages, AWS Lambda):
the in-process interval doesn't tick because the process is
short-lived. Staff can force a cleanup from the admin UI by
calling `POST /api/v3/admin/cleanup` (staff session auth).
The cleanup endpoint can also be triggered from outside via
`curl -X POST -H "Cookie: <staff-session>" https://app/api/v3/admin/cleanup`,
e.g. from a Cloudflare Cron Trigger if you want serverless + cron.
