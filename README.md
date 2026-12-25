<div align="center">

<img src="https://raw.githubusercontent.com/VulnRadar/vulnradar.dev/main/public/favicon.png" width="96" height="96" alt="VulnRadar logo" />

# VulnRadar

Open-source web vulnerability scanner. Paste a URL and get checks back, each
with the response evidence behind it, a finding ID that does not change between
runs, and the config line that fixes it. No agent to install. GPL-3.0 and
self-hostable.

<!-- checks-count:start -->

1,115+ checks: 583 deterministic, 532 heuristic. A deterministic check reads a
fact from the response (a header, a cookie flag, a certificate, a file that
came back); a heuristic check matches a pattern that usually means the problem
and says so in its confidence. The split and the rule behind it are generated
from the scanner's own check definitions on every build.

<!-- checks-count:end -->

**[Scan a URL with no account](https://vulnradar.dev/demo)** |
**[Docs](https://vulnradar.dev/docs)** |
**[Self-host](https://vulnradar.dev/docs/self-hosting)** |
**[Changelog](https://vulnradar.dev/changelog)**

[![vulnradar.dev security badge](https://vulnradar.dev/api/badge/bfa17ba1262c1ad1fd3345c28134e2f7766e5af4dad6c00896faebbd07a65a81)](https://vulnradar.dev/shared/bfa17ba1262c1ad1fd3345c28134e2f7766e5af4dad6c00896faebbd07a65a81)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)
[![CI](https://github.com/VulnRadar/vulnradar.dev/actions/workflows/ci.yml/badge.svg)](https://github.com/VulnRadar/vulnradar.dev/actions/workflows/ci.yml)

</div>

## What it does

- **Stable finding IDs**, so two runs can be diffed and a CI job can fail on
  exactly the finding you care about instead of a severity count
- **Evidence with every finding**: the header, the certificate field, or the
  response body fragment that triggered it, not just a rule name
- **18 categories** covering security headers, TLS and certificates, cookies,
  DNS and email records, exposed secrets, server misconfiguration, information
  disclosure, client-side risks, supply chain exposure, and common
  AI-generated code antipatterns
- **A CLI and a GitHub Action** that poll a scan to completion and exit
  non-zero when findings cross a threshold you set. The CLI is published to
  npm as `vulnradar` from its own repository,
  [VulnRadar/vulnradar-cli](https://github.com/VulnRadar/vulnradar-cli)
- **A self-updating embed badge**: generate it once and it always shows that
  URL's most recent completed scan, with no new embed code to paste
- **Scan diffing and shareable report links**, so a fix can be shown to have
  landed rather than asserted
- **Scheduled scans, bulk scanning, and signed webhooks** that fire when the
  scan actually finishes rather than when the request that started it
  returned, on every kind of scan: single URL, crawl, bulk, authenticated,
  and GitHub repo. A `scan.regressed` event carries the findings that are new
  since the previous scan of the same target, so an alert can be routed to a
  person without a second API call
- **Exports** to PDF, JSON, CSV, SARIF, Markdown, or a compliance crosswalk, so
  findings go into the tool your team already uses
- **A browser extension** for Chrome and Firefox that scans the tab you are on,
  developed in its own repository,
  [VulnRadar/vulnradar-extension](https://github.com/VulnRadar/vulnradar-extension)
- **Runs on your own hardware** under GPL-3.0, with no telemetry. Besides the
  integrations you configure (SMTP, Stripe, OAuth, an AI provider, Browserbase),
  it asks the GitHub releases API for the latest version and each scan queries
  public security data sources. The
  [network egress list](https://vulnradar.dev/docs/self-hosting#network-egress)
  names every host and what is sent to it

Auth, teams, billing, the admin panel and the AI triage assistant are all
covered in the [docs](https://vulnradar.dev/docs).

## Quick Links

- **[Documentation](https://vulnradar.dev/docs)** - setup, API reference, and guides
- **[GitHub](https://github.com/VulnRadar/vulnradar.dev)** - source and contribution guidelines
- **[Report a Bug](https://github.com/VulnRadar/vulnradar.dev/issues)** - help us improve
- **[Security Advisories](https://github.com/VulnRadar/vulnradar.dev/security/advisories/new)** - privately report a vulnerability
- **[Support VulnRadar](https://vulnradar.dev/donate)** - pays for hosting the public instance and the time spent chasing false positives out of the detection engine

## Embeddable Badge

The badge above is generated once and updates on its own: scan your site
again and the image changes with it, no new embed code to paste in. Pick a
scan at [/badge](https://vulnradar.dev/badge), copy the HTML or Markdown
snippet, and the badge always reflects that URL's most recent completed
scan, not the scan you happened to pick when you made it.

## Getting Started (Hosted)

1. **Try it without an account** at [/demo](https://vulnradar.dev/demo)
2. **Sign up** at [vulnradar.dev/signup](https://vulnradar.dev/signup) for 25 scans a day, free
3. **Read the docs** at [/docs](https://vulnradar.dev/docs) for the API and advanced features

## Self-Hosting

VulnRadar is GPL-3.0 and can be self-hosted. See the
[Self-Hosting Guide](https://vulnradar.dev/docs/self-hosting) for full
instructions.

```bash
# 1. Clone
git clone https://github.com/VulnRadar/vulnradar.dev.git
cd vulnradar.dev

# 2. Configure
cp .env.example .env
# Set POSTGRES_PASSWORD and API_KEY_ENCRYPTION_KEY in .env. Compose builds
# DATABASE_URL for its bundled Postgres from POSTGRES_*, so DATABASE_URL is
# only for an external database (docker-compose.managed-db.yml). App name,
# URL, emails and branding are build-tier: edit lib/config/config-values.ts
# and rebuild.
# Rate limits, feature flags and billing limits are runtime-tier: change them
# in Admin -> Settings after the first sign-in, no rebuild needed.

# 3. Build and run. --build compiles the image from this checkout, so the
#    config-values.ts edits above are in it. A plain `docker compose up -d`
#    runs the published image instead, with upstream's name and URL. The
#    schema creates itself on first boot; there is no separate init step.
docker compose up -d --build
```

On the defaults (port on 127.0.0.1, `http://localhost:3000`) the stack sets `ALLOW_INSECURE_HTTP=1` for itself, so it opens over plain HTTP; any other URL or bind stays HTTPS-only.

`API_KEY_ENCRYPTION_KEY` is required: the app refuses to start without a
64-character hex value, rather than falling back to plaintext. It encrypts API
keys, TOTP secrets and other stored credentials at rest, so a lost key means
those values can no longer be decrypted.

## Configuration

Every setting resolves as **database ?? environment ?? shipped default** (see
the [Config Reference](https://vulnradar.dev/docs/config) for every value):

| Layer               | Where                                | Purpose                                                                                                                         |
| ------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| **Database**        | Admin -> Settings                    | Wins over everything else. No restart, no rebuild: a change reaches every running instance within the 30 second resolver cache. |
| **Environment**     | `.env` (or `docker-compose.yml` env) | A variable named exactly like the registry key pins a value without a database write. Also where secrets live.                  |
| **Shipped default** | `lib/config/config-values.ts`        | The `CONFIG_*` constant the repo ships with. Edit and rebuild.                                                                  |

Most of the settings in `lib/config/registry.ts` are runtime tier and take
effect as soon as they are saved. The rest are build tier (app name, branding,
SEO metadata) and are baked into statically generated pages, so those need a
rebuild before the change is visible. `/docs/config` counts both from the
registry itself and is the number to trust: the figures that used to be written
out here had drifted by nine as settings were added, which is the same reason
that page computes them rather than stating them.

Secrets are environment-only and have no admin control: `DATABASE_URL`,
`API_KEY_ENCRYPTION_KEY`, `STRIPE_SECRET_KEY`, SMTP credentials, Discord OAuth.

The in-app updater (Admin -> Updater, source installs only) merges your edits to
`lib/config/config-values.ts` into each new release's copy, backs the old one
up to `backups/updater`, and never touches `public/local`, the place for your own
static files.

**How a value gets read:** `lib/config/config-values.ts` exports the raw
`CONFIG_*` constants. `lib/config/registry.ts` classifies each one into
`SETTINGS_REGISTRY` (type, bounds, admin tab, tier).
`lib/config/runtime-config.ts` resolves it in the order above, and
`lib/config/constants.ts` / `client-constants.ts` re-export the results under
the conventional names (`APP_NAME`, `ROUTES`, `API`, `ERROR_MESSAGES`) used
throughout the app. `lib/config/env.ts` validates the required environment
variables with Zod at boot.

## Architecture

See [docs/architecture](https://vulnradar.dev/docs/architecture) for:

- Project structure (`app/`, `lib/`, `components/`, `hooks/`, `tests/`)
- Configuration system (above)
- Database layer (PostgreSQL via the `pg` driver)
- Authentication flow (sessions, 2FA, API keys)
- Scanner engine and how to add a check category
- REST API (v4)
- CI/CD pipeline (GitHub Actions + Dependabot)

The public API lives under `/api/v4`. API v3 keeps answering its public
operations for six months after 4.0.0, with `Deprecation`, `Sunset` and `Link`
headers pointing at the v4 replacement; the dates and how to pin a version are
at [/docs/api/versioning](https://vulnradar.dev/docs/api/versioning). The badge
URL above is a permalink and does not change.

## Development

Prerequisites: **Node 22 LTS** (the `engines` field is `>=22.0.0 <23.0.0`, so
Node 20 and every release from 23 up fail the check outright; see `.nvmrc`) and
PostgreSQL 14+.

```bash
npm ci
cp .env.example .env
npm run dev
```

Use `npm ci`, not `npm install`. Regenerating `package-lock.json` on Windows
or macOS drops the Linux native bindings and breaks CI and the Docker build.
See [CONTRIBUTING.md](CONTRIBUTING.md).

| Script                    | Purpose                                                      |
| ------------------------- | ------------------------------------------------------------ |
| `npm run dev`             | Development server                                           |
| `npm run build`           | Production build                                             |
| `npm run typecheck`       | `next typegen` for the route types, then `tsc --noEmit`      |
| `npm run lint`            | Oxlint, then ESLint with type-aware rules on auth code       |
| `npm run format`          | Prettier                                                     |
| `npm run format:check`    | Prettier in check mode. CI gates on this                     |
| `npm test`                | Vitest suite                                                 |
| `npm run test:coverage`   | Vitest with per-file coverage thresholds                     |
| `npm run build:knowledge` | Regenerate `lib/ai/` from the docs, changelog, checks, legal |
| `npm run db:migrate`      | Apply schema migrations                                      |
| `npm run db:create`       | Clone the DB to a new name at a chosen schema version        |
| `npm run db:diagnose`     | Read-only database corruption report. `db:repair` fixes      |
| `npm run db:backup`       | Full dump. `db:restore` puts one back                        |
| `npm run db:rotate-key`   | Move encrypted data off the previous key. Dry run by default |

The Docker image has no npm. Run the database scripts there with node, for
example `docker compose run --rm app node scripts/migrate/migrate.mjs`; each
`db:*` entry in `package.json` names the script it runs.

Tests live in `tests/`, mirroring the source tree. See
[tests/README.md](tests/README.md) for the layout and conventions.

See [CONTRIBUTING.md](CONTRIBUTING.md) for commit conventions and the pull
request process.

## Tech Stack

- **Framework:** Next.js 16 (App Router)
- **UI:** React 19, TypeScript 6, Tailwind CSS 4, Radix UI primitives
- **Database:** PostgreSQL via the `pg` driver
- **Auth:** HTTP-only session cookies, scrypt password hashing (N=2^17, params
  stored per hash so the cost can be raised without invalidating old hashes),
  custom TOTP (RFC 6238). API keys are stored only as a one-way SHA-256
  digest and cannot be shown again; a key made by 2.2.x without an encryption
  key keeps a bcrypt hash until its first use
- **Payments:** Stripe (Elements)
- **Scanner:** Custom TypeScript engine over HTTP/HTTPS/WebSocket/FTP
- **Testing:** Vitest
- **CI:** GitHub Actions + Dependabot

## Security

- [Security Policy](SECURITY.md)
- [security.txt](https://vulnradar.dev/.well-known/security.txt)
- [Dependency Scanning](https://github.com/VulnRadar/vulnradar.dev/network/dependencies)

To report a vulnerability, email **security@vulnradar.dev**. Please do not open
a public issue.

## License

GPL-3.0. See [LICENSE](LICENSE) for the full text.

VulnRadar, operated by WSLATL LLC (a Missouri limited liability company, doing business as VulnRadar).
