# VulnRadar Public Docs: AI Knowledge

_Auto-compiled from `app/docs/*/page.tsx`._

This file is consumed by the AI system prompt at runtime so the
assistant can answer questions about every public docs page. Edit
the source pages; this file regenerates on `npm run build` and
`npm run dev`.

Extraction covers: DocsHero, DocsSection, DocsCallout,
DocsCodeTabs, CodeBlock, EndpointCard (typed endpoints array),
Feature[] arrays (platformFeatures, apiCategories, etc.), TOC
headings, and prose paragraphs.

---

## Overview
Route: /docs

# ${APP_NAME} documentation
Paste a URL, get a ranked list of what is wrong with it and how to fix each one. These pages cover the REST API, webhooks, quotas, self-hosting, and the internals if you want to add a check of your own.

### Sections
- **First scan** (`#quick-start`)
- **The documentation set** (`#documentation`)
- **What gets checked** (`#coverage`)
- **Keeping pages out of a scan** (`#exclude-from-scan`)
- **Support and versions** (`#support`)

### Headings
- {section.title}

### Notes
- Add "portScan": true for the port sweep. It needs a verified domain: a request that sets it for a domain you have not verified is refused with a 403. Full request and response shapes are on the API reference .
- detections live in lib/scanner/checks-data/, one JSON file per category, each paired with a detector module in lib/scanner/checks/. Every check has a stable id, so a finding you triage today keeps the same id on the next scan and in the API response.
- The port sweep is separate and opt-in behind the single portScan boolean. It opens a bounded TCP socket against each of curated well-known ports, reads whatever greeting comes back, and reports reachability and version disclosure per service. It does not depend on the URL scheme: SSH on port 22 is probed the same way whether you asked for an https:// target or not.
- Beyond the check catalogue, every scan also fingerprints the software the host runs (server, framework, CDN, analytics, and client-side libraries) and correlates any version it can read against known CVEs through OSV.dev and the NVD, enriched with CISA KEV and FIRST.org EPSS. A vulnerable version raises one aggregated finding that lists its CVE IDs.
- The full catalogue is served, unauthenticated, from GET /api/v3/finding-types. Use it if you are building an SDK and want every id ahead of time. See Developer documentation for the payload shape.
- When crawls a site for a multi-page scan, its crawler identifies itself as and reads /robots.txt before discovering pages. To keep specific paths out of a scan, add a group that names with Disallow rules:
- Only a group that names specifically is honored. A blanket User-agent: * rule does not fence the scanner out, so a site&rsquo;s general bot policy never quietly narrows a security scan you asked for. Rules are matched as standard robots.txt path prefixes.
- This affects page discovery only. Search engines follow their own * rules, so anything you disallow for stays fully indexable for them. And a URL you enter directly is always scanned, robots.txt or not: the rule shapes what the crawler wanders into, not what you deliberately point it at.
- If something here is wrong or missing, say so. Bug reports and doc corrections go to the issue tracker; anything account-specific goes through the contact form. Legal terms, the privacy policy, and the acceptable-use rules for scanning targets you do not own are on the legal pages . These docs are in English only. The app, the sign-up email and the Vera assistant follow your account language.

### Code examples
```text
User-agent: <value>
Disallow: /checks
Disallow: /generated/
```

## Setup
Route: /docs/setup

### Sections
- **Prerequisites** (`#prerequisites`)
- **Installation Steps** (`#installation`)
- **Database Setup** (`#database`)
- **Environment Configuration** (`#environment`)
- **App Configuration** (`#config`)
- **Running the Application** (`#running`)
- **Verification** (`#verification`)
- **Troubleshooting** (`#troubleshooting`)
- **Deployment Options** (`#deployment`)
- **Docker Deployment** (`#docker`)
- **Schema Migration** (`#migration`)
- **Version Check** (`#version`)

### Callouts
> **INFO: Never commit .env**
> .env and
.env.local are git-ignored by default. If
you fork the repo, double-check .gitignore.

> **INFO: There is no YAML config file**
> Earlier (pre-v2.3.0) planning docs referenced a
config.yaml file. The current
implementation does not use one. All non-secret configuration is in
lib/config/config-values.ts; all secrets
are environment variables.

> **WARNING: No TLS yet?**
> The app redirects every plain-HTTP request to https, and with no
proxy in front nothing is listening there. Keep
ALLOW_INSECURE_HTTP=1 in
.env, as in the block above, until a proxy
terminates TLS, then remove it. Trusted networks only: traffic and
the session cookie are unencrypted while it is set.

### Headings
- {item.title}
- Step 1: Clone the Repository
- Step 2: Install Dependencies
- Option A: Dedicated database (no Docker)
- Option B: Docker Compose (recommended)
- Schema auto-creates on boot
- Create .env from the template
- Common changes
- Development (with hot reload)
- Production
- 1. Access the app
- 2. Sign up the first user
- 3. Promote to admin
- 4. Generate an API key
- 5. Run a scan
- Health check
- {item.title}
- Self-hosted (Linux)
- Docker Compose
- Run a migration
- Side-by-side clone
- Programmatic check
- Status values
- systemd
- PM2

### Notes
- Before you begin, ensure you have the following installed:
- .npmrc sets engine-strict=true, so an install under a Node outside engines ( >=22.0.0 <23.0.0) fails instead of warning. It holds no install-script allow-list: npm has no such mechanism, and the Docker build installs with --ignore-scripts because nothing in the production tree needs one (sharp and the Next SWC binaries ship prebuilt as optional dependencies).
- Open a psql shell as the Postgres superuser:
- Then create the user and database. Generate the password with openssl rand -hex 32 and use the same value in DATABASE_URL below.
- Make the user the database's owner rather than granting it privileges on the database. Since PostgreSQL 15 nobody but the owner may create tables in the public schema, and GRANT ALL PRIVILEGES ON DATABASE does not change that, so would stop at its first CREATE TABLE with "permission denied for schema public".
- The included docker-compose.yml provisions Postgres as user vulnradar and database vulnradar by default. POSTGRES_PASSWORD has no default: compose refuses to start until you set it in .env. The database port is not published to the host at all, so it is reachable only from inside the compose network, at postgres:5432. See Self-Hosting .
- On first server boot instrumentation.ts calls apply-boot-schema, which runs the idempotent CREATE ... IF NOT EXISTS statements in lib/database/schema/ for every table. No manual migration is required for a fresh database. For databases upgraded from an older schema, see Schema Migration .
- Secrets and per-deployment overrides go in .env (or .env.local for local-only overrides; Next.js loads .env.local with higher precedence than .env ).
- Open .env and fill in at minimum:
- Optional: SMTP, Stripe, Discord, Turnstile. Full reference on the Configuration page.

### Code examples
```bash
<value>  # Check version
```

```bash
git clone https://github.com/<value>.git
cd <value>.dev
```

```sql
CREATE USER vulnradar WITH PASSWORD 'your-password';
CREATE DATABASE vulnradar OWNER vulnradar;
\\q
```

```bash
# Database
DATABASE_URL=postgresql://vulnradar:your-password@localhost:5432/vulnradar
DATABASE_SSL=false

# Public URL
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Plain http://localhost with nothing terminating TLS. Trusted networks only:
# remove this once a reverse proxy serves the app over HTTPS.
ALLOW_INSECURE_HTTP=1

# API key encryption (REQUIRED). Generate with:
#   openssl rand -hex 32
API_KEY_ENCRYPTION_KEY=your-64-character-hex-key
```

```bash
npm run build
npm start
```

```bash
docker compose exec postgres psql -U vulnradar -d vulnradar -c \\
  "UPDATE users SET role = 'admin' WHERE email = '<your-email>'"
```

```bash
# Your own instance: http://localhost:3000, or your NEXT_PUBLIC_APP_URL.
curl -X POST "http://localhost:3000/api/v3/scan" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"https://example.com"}'

# Answers with { "scanId": ..., "status": "running" }. Poll it, using that scanId:
curl "http://localhost:3000/api/v3/scan/status/SCAN_ID" \\
  -H "Authorization: Bearer YOUR_API_KEY"
```

```ini
[Unit]
Description=<value> server
After=network.target postgresql.service

[Service]
User=vulnradar
WorkingDirectory=/opt/<value>.dev
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/npm start
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

## Browser Extension
Route: /docs/extension

# Browser Extension
Scan the page you're actually looking at, without pasting a URL. The extension runs the same engine as the web app, connected to your own account with an API key.

### Sections
- **Overview** (`#overview`)
- **Install** (`#install`)
- **Scanning from the popup** (`#scanning`)
- **Reading a result in the popup** (`#reading-a-result`)
- **Scanning a link you haven't opened** (`#scan-a-link`)
- **The on-page card** (`#reputation-card`)
- **Auto-scan modes** (`#auto-scan`)
- **Desktop notifications** (`#notifications`)
- **Pages you're signed into** (`#signed-in-pages`)
- **Settings** (`#settings`)
- **Permissions and privacy** (`#permissions`)

### Callouts
> **INFO: Building from source instead**
> Working on the extension, or want to run an unreleased build? The

source is on GitHub

. In Chrome, chrome://extensions &rarr;
Developer mode &rarr; Load unpacked, and pick the built folder. In
Firefox,
about:debugging#/runtime/this-firefox
&rarr; Load Temporary Add-on &rarr; select any file inside it. A
temporary add-on is removed when Firefox restarts, which is why this
is a development path and not the way to install the extension.

### Headings
- Chrome / Edge
- Firefox

### Notes
- The extension is a thin client over the same scan engine and the same account as the web app: it doesn't store findings locally beyond a small recent-history cache, and it doesn't run its own copy of the checks. Two things it can do that the web app can't from a URL bar alone: react to the page you're currently on (the on-page reputation card, auto-scan on navigation) and read a page the way you're actually seeing it, cookies and all, when you ask for that explicitly.
- One click from the store. Updates itself from here on, no manual re-download.
- One click from Firefox Add-ons. Updates itself from here on, no manual re-download.
- Needs Chrome 120 or newer (Edge, Brave and other Chromium browsers at the same version work too), Firefox 140 or newer, or Firefox for Android 142 or newer. Ctrl+Shift+U opens the popup (Command+Shift+U on Chrome for macOS).
- Working on the extension, or want to run an unreleased build? The source is on GitHub . In Chrome, chrome://extensions &rarr; Developer mode &rarr; Load unpacked, and pick the built folder. In Firefox, about:debugging#/runtime/this-firefox &rarr; Load Temporary Add-on &rarr; select any file inside it. A temporary add-on is removed when Firefox restarts, which is why this is a development path and not the way to install the extension.
- Click the toolbar icon on any page and hit Scan. Quick scans the one address you are on. Deep also follows links from it to other pages on the same site, so it takes minutes, not seconds. Both run the check families you have switched on in the extension's own Settings, independent of your web app defaults, so you can keep the popup fast day-to-day and still reach every check when you want it.
- A scan started from the popup counts against the same daily limit as any other scan on your account and shows up in your regular scan history: there's no separate extension-only history to lose track of. Every scan the extension runs, including auto-scans, is private: it never appears on the public host page, whatever your account's default is. Make one public from its menu in History if you want it there.
- The popup is not a summary you then go elsewhere to act on. Three things happen without leaving it:
- Right-click any link, anywhere, and choose Scan this link with . The scan runs against the link target without navigating to it, which is the point: you can check a search result, a forum post, or an emailed link before deciding whether to open it. It uses the same settings and the same daily limit as a popup scan, and finishes with the same desktop notification.
- A small card can appear in the corner of a page reporting one of two things: this host has been scanned before (and what its last result was), or it hasn't and you can scan it now. It is on by default and each half has its own switch in Settings. Site alerts are entirely separate from auto-scan below: this is about surfacing information, not triggering a scan on its own.

## Self-Hosting
Route: /docs/self-hosting

### Sections
- **Overview** (`#overview`)
- **Prebuilt image or your own build** (`#image-or-build`)
- **Hardware Requirements** (`#hardware`)
- **Prerequisites** (`#prerequisites`)
- **Clone and Configure** (`#clone`)
- **Create .env** (`#env`)
- **AI Features (Optional)** (`#ai`)
- **docker-compose** (`#docker`)
- **Start the Stack** (`#start`)
- **First Admin User** (`#admin`)
- **TLS (Reverse Proxy)** (`#tls`)
- **Configure Stripe Webhook (If Billing)** (`#stripe`)
- **Backups** (`#backups`)
- **Upgrading** (`#updates`)
- **Network egress** (`#network-egress`)
- **Renaming a fork** (`#renaming`)
- **Troubleshooting** (`#troubleshooting`)
- **Security Checklist** (`#security`)

### Callouts
> **INFO: Time estimate**
> About 30 minutes if you already have Docker + a domain pointed at your
server.

> **ERROR: HTTPS required**
> Put the app behind a reverse proxy (see

TLS

). Cookie flags (secure), CSP headers and
the redirect of plain HTTP all assume HTTPS.

> **WARNING: SMTP on/off changes sign-up**
> With SMTP_HOST,
SMTP_USER and
SMTP_PASS set, the app believes it can send
mail and every new account has to confirm its address before it can
sign in. Nothing tests those values, so placeholders count: the mail
never arrives and login refuses the account with &ldquo;Please
verify your email before logging in.&rdquo; That includes the first
account, which is your admin. With them unset, new accounts are
verified as they are created. Already locked out? See

Troubleshooting

.

> **WARNING: No TLS yet?**
> Uncomment ALLOW_INSECURE_HTTP=1 to reach
the app over plain HTTP. Without it every request redirects to an
https port nothing is listening on. Traffic and the session cookie
are then unencrypted, so use it only on a trusted network, and take
it out once a proxy terminates TLS. Compose publishes the port on
127.0.0.1 only, so reaching it from another machine also needs
HOST_BIND=0.0.0.0.

> **WARNING: Bring a real context window**
> These features load actual scan output into the prompt, not a short
chat message. As a floor, use a model with around
300,000 tokens of
context. A small local model, e.g. Ollama&rsquo;s default
llama3.2, does not have that headroom and
will degrade or break outright once enough context is loaded.

> **INFO: /api/version is not a probe**
> It asks GitHub for the newest release and caches the answer for an
hour, and it never touches the database. It answers 200 with the
database up, down or half migrated, so it cannot tell you whether
the app works. Use /api/v3/health for
anything that restarts or reroutes.

> **WARNING: A restart re-promotes the lowest-id verified account**
> On every boot, if no account at all holds
super_admin, the app promotes the account
with the lowest id that is verified and not disabled, and records it
in the audit log. That is normally the first one ever registered. If
no account qualifies, nobody is promoted. It is the way back for a
first account you demoted by mistake, and it is also why you cannot
retire the last super admin by editing the role: the next restart
hands the role to whoever qualifies with the lowest id then. While
any account holds super_admin the check
does nothing.

> **INFO: When the event list gets backfilled onto a live endpoint**
> That route is the only code that compares the endpoint&rsquo;s
events with the list above and adds what is missing, and it only
gets that far while STRIPE_WEBHOOK_SECRET
is still unset. Once the secret is in .env
it answers configured: true without calling
Stripe, and nothing runs it at boot, so a restart never re-checks
anything. When a release adds an event to the list, add it to the
existing endpoint in the Stripe dashboard yourself.

> **INFO: postgresql-client is preferred, not required**
> The scripts use pg_dump and
psql (from the
postgresql-client system package) when they
are on PATH, and fall back on their own to a built-in JavaScript
dumper and an in-process restore when they are not. Minimal Node
images, including the

Pterodactyl and Pelican Node eggs

, do not ship postgresql-client and give the operator no way to add
it, which is exactly why the fallback exists: backups work there
with nothing installed. The file it writes is plain SQL in
pg_dump's own shape, so it restores with
npm run db:restore, psql, pgAdmin, or a
managed provider's importer. It covers the public schema only.
Encryption, gzip, retention and offsite upload are identical on both
paths. Force the JavaScript path with
npm run db:backup -- --js, or
BACKUP_FORCE_JS=1 when the admin panel is
what runs it. Installing postgresql-client is still worth it where
you can: pg_dump is the more complete tool. The official Docker
image already includes it.

> **WARNING: Use a persistent volume**
> BACKUP_DIR defaults to
./backups at the app root. On a container
that is ephemeral: mount a persistent/host volume there (or set
BACKUP_DIR to a mounted path), otherwise
every backup is wiped on the next rebuild or redeploy. Set
BACKUP_OFFSITE_UPLOAD_URL as well so a copy
leaves the host entirely.

> **INFO: Encryption and restore**
> Each dump is encrypted with AES-256-GCM. When
BACKUP_ENCRYPTION_KEY is unset the script
falls back to API_KEY_ENCRYPTION_KEY, so a
plaintext backup is never written by accident. A separate
BACKUP_ENCRYPTION_KEY is still recommended
for defense in depth. An encrypted .enc
file carries its IV and auth tag inside it and is restored using the
same key resolution. A backup from before that format keeps them in
a .json sidecar, which has to stay next to
the file. Rehearse a restore against a throwaway database before you
rely on it.

> **INFO: Migrations take their own backup**
> npm run db:migrate writes a dump before it
runs any DDL, whenever the plan has steps to run, so you do not have
to remember step 1 of the upgrade for the migration itself. It uses
the same format and the same key as a normal backup (the built-in
dumper when pg_dump is missing), lands in
<BACKUP_DIR>/pre-migration, and is
pruned after
MIGRATION_BACKUP_RETENTION_DAYS rather than
BACKUP_RETENTION_DAYS. Because that folder
sits inside BACKUP_DIR, the volume you
mounted for backups already covers it. The in-app updater runs the
same migrator, so it takes the same dump.

If the dump cannot be written (a full volume, a folder the app
cannot write to), the migration stops before it changes anything and
says why.
npm run db:migrate -- --skip-backup is the
explicit way past it, for when you already hold a backup of your
own.

> **WARNING: Keep the old key longer than you expect**
> There is no command that re-encrypts everything. Values move to
the new key only when something rewrites them: a user re-enrolling
two-factor, reconnecting Discord or GitHub, saving their AI key
again, rotating a webhook secret, or saving a webhook&rsquo;s URL
again. Until then those rows are readable only through the old
key, and dropping it makes each one undecryptable: a two-factor
seed locks its owner out (see Locked out of your own instance
under Troubleshooting), a webhook whose secret is still under the
old key is delivered unsigned, and a webhook whose address is
still under the old key sends nothing until its owner enters the
URL again. A backup taken before the rotation needs the old key to
restore: set it as BACKUP_ENCRYPTION_KEY
for that restore. Keep the old key until every backup that needs
it has been retired.

> **WARNING: Do not run db:repair mid-rotation**
> npm run db:diagnose and
npm run db:diagnose-2fa read only
API_KEY_ENCRYPTION_KEY, so while
PREVIOUS_API_KEY_ENCRYPTION_KEY is
covering for rows that still sit under the old key, they report
those rows as undecryptable. The repairs for them,
npm run db:repair and
npm run db:repair-2fa, clear the value,
delete the row, revoke the key or reset two-factor, which is
exactly the loss the rotation was set up to avoid. Read a report
if you like; do not apply the repair.

> **WARNING: Why step 4 uses the new image**
> Two things make the ordering matter.
instrumentation.ts applies the schema
through apply-boot-schema at process boot,
which is after the new container is already the running one, so
leaving it to boot means there is no moment where the schema is
advanced while the old code is still live. And the migrator that
knows about the new schema version ships inside the new image, so
running docker compose exec app would run
the old version&rsquo;s migrator and find nothing to do.
docker compose run --rm app gets you the
new migrator without giving the new code any traffic. Skip step 4
and the new container boots, sees a database older than
MIN_SCHEMA_VERSION, prints a SCHEMA VERSION
MISMATCH box and exits 1, which is a crash loop, not a rollback.

> **WARNING: Upgrade note: staff SSO needs email_verified**
> Staff single sign-on now trusts an email address only when the ID
token says email_verified is true.
Microsoft Entra ID sends no such claim unless you configure it, so
on an Entra install every staff SSO sign-in is refused after this
upgrade. Either add the claim at your provider, or have the super
admin turn on
STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED in
Settings, Advanced. Only the super admin can set it, and a token
that says false is still refused with it
on. Until then, staff sign in another way, such as with a password.
The details are in the

staff SSO section of the administration docs

.

> **WARNING: Rehearse this before you need it**
> A restore path you have never run is not a rollback plan. Point a
throwaway database at a copy of your dump and bring the app up
against it once, so the first time you run these commands is not
during an outage.

> **WARNING: Two things must not be renamed**
> The webhook signature header is part of the wire protocol: every
receiver your users have already written parses it by name, so
renaming it breaks them silently. And the changelog is a historical
record of releases that shipped under this name; templating it would
rewrite history rather than rebrand it. Leave both alone.

> **WARNING: db:repair-2fa is not this**
> npm run db:repair-2fa only touches rows
that npm run db:diagnose-2fa proves are
corrupt, such as totp_enabled = true with
no secret. A healthy row whose email simply cannot be delivered is
not corrupt, so the repair script will report nothing to do. Use
the SQL above.

### Headings
- Option A: Stripe dashboard
- Backup environment variables
- Option B: auto-setup endpoint

### Notes
- The fastest path to running yourself. Assumes a single Linux server with Docker. For Kubernetes, multi-region, or bare-metal setups, adapt accordingly.
- The same compose file runs either one, so decide before you start. Next.js writes every NEXT_PUBLIC_* value into the browser bundle when the image is built, and setting one in .env afterwards cannot change a bundle that already exists.
- Use the GHCR image only if you accept the upstream URL compiled into its pages. It was built with NEXT_PUBLIC_APP_URL empty, which leaves links on pages, the sitemap and canonical tags on upstream&rsquo;s own domain, while token links in email come from the URL you give the container. It also has no Turnstile or Stripe publishable key, so Turnstile and Stripe Checkout cannot work on it. In return there is no build on your server, and an upgrade is: edit the tag, pull, migrate, up. Take both files from the release you want to run, then skip to Create .env :
- From a release tag, never from main. The compose file pins the image to its own version, and on main that version can be one whose image has not been published yet, which fails on manifest unknown before anything starts.
- Your domain in the browser bundle, Turnstile, Stripe Checkout: any NEXT_PUBLIC_* value needs docker compose up -d --build from a checkout. So do edits to lib/config/config-values.ts. Start at Clone and Configure .
- docker-compose.yml caps the containers: the app at 1G of memory and 2 CPUs, Postgres at 512M and 1 CPU. On a bigger machine, raise deploy.resources.limits in that file or the extra capacity goes unused.
- Edit lib/config/config-values.ts to set:
- If you don't want billing features, set:
- Commit the edit. An upgrade rebases this branch onto the next release tag, so your settings ride along instead of blocking the update.
- Full reference on the Configuration page.

### Code examples
```bash
curl -O https://raw.githubusercontent.com/<value>/v<value>/docker-compose.yml
curl -O https://raw.githubusercontent.com/<value>/v<value>/.env.example
```

```typescript
export const CONFIG_APP_NAME = "YourBrand Scanner";
export const CONFIG_APP_URL = "https://scanner.yourdomain.com";
export const CONFIG_APP_REPO = "yourname/your-repo";
export const CONFIG_DISCORD_INVITE_URL = ""; // optional

export const CONFIG_SUPPORT_EMAIL = "support@yourdomain.com";
export const CONFIG_LEGAL_EMAIL = "legal@yourdomain.com";
export const CONFIG_SECURITY_EMAIL = "security@yourdomain.com";
export const CONFIG_ENTERPRISE_EMAIL = "enterprise@yourdomain.com";
export const CONFIG_NOREPLY_EMAIL = "noreply@yourdomain.com";
```

```bash
git add lib/config/config-values.ts
git commit -m "Local configuration"
```

```bash
# Required. Generate each secret with: openssl rand -hex 32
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
# SMTP_FROM=noreply@yourdomain.com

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
# STRIPE_WEBHOOK_SECRET=whsec_...
```

```bash
# Your own build, from a checkout
docker compose up -d --build

# Prebuilt image
docker compose up -d

docker compose logs -f app   # watch startup
```

```caddyfile
{
  "status": "ok",
  "version": "<value>",
  "uptime_s": 86412,
  "database": {
    "connected": true,
    "latency_ms": 4,
    "schema_version": "<value>",
    "schema_required": "<value>",
    "schema_ok": true,
    "missing_tables": [],
    "pool": { "total": 2, "idle": 2, "waiting": 0, "max": 10 }
  }
}
```

```bash
server {
    listen 443 ssl;
    server_name scanner.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/scanner.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/scanner.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```text
git clone https://github.com/<value>.git
cd vulnradar.dev

# Work from the release tag, never main, on a branch of your own.
git switch -c local-config v<value>

# Generate a 32-byte API encryption key (64 hex chars).
# Paste it into API_KEY_ENCRYPTION_KEY in the next step.
openssl rand -hex 32
```

## Configuration
Route: /docs/config

### Sections
- **Overview** (`#overview`)
- **Quick Reference** (`#quick-reference`)
- **Architecture** (`#architecture`)
- **Layer 1: Static App Config** (`#layer-1`)
- **Admin Settings Page** (`#admin-settings`)
- **Build-time vs runtime variables** (`#build-time-variables`)
- **Layer 2: Runtime Secrets** (`#layer-2`)
- **AI Providers & Models** (`#ai-models`)
- **Self-Hosting Checklist** (`#checklist`)
- **Validation** (`#validation`)

### Callouts
> **WARNING: A rebuild does not pick up a saved build-tier value**
> This page used to say build-tier changes &ldquo;show up after the
next build and deploy&rdquo;. That is false and it is worth being
blunt about, because it is the kind of thing an operator only
finds out after a deploy that changed nothing. No build step reads
system_settings:
prebuild only compiles the knowledge
files, and next build compiles the
literals in lib/config/config-values.ts.
So a rebuild reads the source constant again and the saved row
stays ignored, forever. To change a build-tier value for real,
edit config-values.ts (or set the
NEXT_PUBLIC_* variable named in that
field&rsquo;s help text) and rebuild.

APP_URL is the single exception.
serverAppUrl() in
lib/config/server-app-url.ts reads the
saved row live, then the APP_URL and
NEXT_PUBLIC_APP_URL environment variables
as the running container sees them. It builds the OAuth
redirect_uri for the GitHub, Google, and
Discord sign-in and connect routes and staff SSO, so an edit there
takes effect for those with no rebuild. Only the super admin can
save it, and only as an https origin with no path, query or
credentials (http is accepted for localhost and 127.0.0.1).

> **WARNING: Set the URL in the container's environment**
> The published image is built with
NEXT_PUBLIC_APP_URL empty, so its
compiled code uses CONFIG_APP_URL,
upstream&rsquo;s own domain. No image copies its build value into
the running container&rsquo;s environment: if one did, a container
started with no URL would quietly use whatever the image was built
with. So a pulled image and one you built yourself both need
APP_URL or
NEXT_PUBLIC_APP_URL set when the
container starts. Both compose files pass
NEXT_PUBLIC_APP_URL from
.env. With a plain
docker run or a Kubernetes manifest, set
one of them yourself. Without either, the server stops at boot and
names the setting.

> **INFO: ~30 second propagation**
> The resolver caches the whole table for 30 seconds so a value read
on every request (like a rate limit) does not hit Postgres every
time. The admin who makes a change sees it immediately (the write
clears that process&rsquo;s cache); every other running instance
picks it up the next time its own 30 second cache expires.
Build-tier keys have no propagation story at all: they change when
you ship a new build.

> **WARNING: Behind a proxy, set NEXT_PUBLIC_APP_URL**
> With nothing saved and the variable unset, the address falls back
to the request&rsquo;s own origin, which behind a reverse proxy
can be an internal address, or the right host over plain HTTP
because that is how the proxy talks to the app. The provider then
sees a redirect URI you never registered. Set
NEXT_PUBLIC_APP_URL to the public address
and the problem goes away. A value saved for
APP_URL in the admin panel overrides it,
so check there too if the address you registered is not the one
the provider reports.

> **WARNING: AI features need real context**
> Verifying findings or summarizing a full scan means loading a lot of
scan output into the prompt. As a floor, look for a model with
around 300,000 tokens
of context. A small local model such as Ollama&rsquo;s default
llama3.2 has nowhere near that: it will
degrade or break outright as more context gets loaded. See

Self-Hosting

before pointing AI features at a local model.

### Notes
- has a two-layer configuration model designed to keep secrets out of source code while making non-secret deployment settings easy to customize for self-hosters.
- Edit lib/config/config-values.ts to change the shipped default for any of these. What that edit costs you depends on the setting&rsquo;s tier. General, Social, Branding, and SEO values are build tier: editing the constant (or the NEXT_PUBLIC_* env var named in the field&rsquo;s help text) and rebuilding is the only way to change them. Most of the rest (rate limits, feature flags, billing, scan timeouts, auth windows, and more) are runtime tier and can also be overridden without touching source, from the Admin Settings Page below.
- Both are compiled constants with no admin-panel field and no environment override: edit config-values.ts and rebuild.
- Every limit is a runtime setting. Attempts, windows and defaults are in the generated Rate Limits group further down, so there is no second copy here to go stale. Each shipped default is the key with a CONFIG_ prefix, such as CONFIG_RATE_LIMIT_LOGIN_ATTEMPTS, and every window is in minutes.
- The /demo page lets unauthenticated visitors run scans. Rate-limited per IP.
- Disable demo mode entirely with CONFIG_FEATURE_DEMO_MODE = false.
- Plan catalogs (limits per plan) live in lib/billing/catalog.ts. The values below only configure the upper bounds and the retention window.
- of the values above also have a row in the system_settings database table and a control on /admin &rsquo;s Settings tab, sign in as an admin to reach it. The tab list there () and every field on it is generated from the same registry that generates the reference tables below, so the two cannot drift apart. Read the next subsection before you rely on a value you saved there: a control existing on that page does not mean the running app reads it.
- Every setting on the page is one of two tiers:
- APP_URL is the single exception. serverAppUrl() in lib/config/server-app-url.ts reads the saved row live, then the APP_URL and NEXT_PUBLIC_APP_URL environment variables as the running container sees them. It builds the OAuth redirect_uri for the GitHub, Google, and Discord sign-in and connect routes and staff SSO, so an edit there takes effect for those with no rebuild. Only the super admin can save it, and only as an https origin with no path, query or credentials (http is accepted for localhost and 127.0.0.1).

### Code examples
```text
lib/config/
├── config-values.ts        ← SOURCE OF TRUTH (raw CONFIG_* constants)
├── registry.ts             ← SETTINGS_REGISTRY: type, bounds, admin tab, tier
├── runtime-config.ts       ← Resolver for runtime-tier keys:
│                             database ?? environment ?? default
├── constants.ts            ← Re-exports + derived route/error maps
├── client-constants.ts     ← Client-safe subset (no server-only values)
├── env.ts                  ← Zod validation of required env vars at boot
├── brand.ts                ← Logo, colours, and other branding derivations
├── check-stats.generated.ts← Generated check counts (npm run checks:compile)
└── public-paths.ts         ← Middleware public-path allowlist
```

```text
resolve(key) = database value  ??  environment override  ??  shipped default
```

## API Reference
Route: /docs/api

### Sections
- **Overview** (`#overview`)
- **Authentication** (`#authentication`)
- **Endpoints** (`#endpoints`)
- **Code Examples** (`#code-examples`)
- **CI/CD Gating** (`#ci-cd`)
- **Rate Limiting** (`#rate-limiting`)
- **Error Handling** (`#error-handling`)
- **Before You Ship This** (`#best-practices`)

### Callouts
> **WARNING: Keys leak, so rotate them**
> Each plan caps how many active keys you can hold (one on the
free tier, more on paid plans). Keep them out of version control
and rotate with
POST /api/v3/keys/[id]/rotate, which
swaps the secret in place: the old secret stops working
immediately, and the key&rsquo;s id, name, scopes and
today&rsquo;s usage count carry over.

> **INFO: Scopes**
> Each key carries scopes: scan:write
(start scans), scan:read (read history
and reports), and scan:delete (delete
scans). New keys default to write and read; choose the set when
you create a key under
Profile > Developer > API Keys. A route you call
without the scope it needs returns 403 naming the missing one.

> **WARNING: Pin the ref, do not use @main**
> This is a composite action: its only step is a shell block that runs
inside your job, with your job&rsquo;s full secret set and
GITHUB_TOKEN in the environment. Pinning to
@main means every push to this
repository&rsquo;s default branch executes in your pipeline
immediately, unreviewed by you. Pin a release tag as shown, or a
full 40-character commit SHA, which is stronger still because a tag
can be moved:

# v
language="yaml"
/>

> **INFO: POST /scan does not return findings**
> The scan runs as a background job: the create call only returns a
scanId, so any gate that reads
.summary straight off that response is
reading a field that doesn't exist yet. The action above polls
GET /scan/status/{scanId} until
status is completed
before checking severity counts. Writing your own gate script outside
GitHub Actions needs to do the same.

> **INFO: Sessions and keys count separately**
> A scan run from the web app decrements a per-user counter. A scan
run with a Bearer key decrements that key's counter. The reset
is midnight UTC for sessions and a rolling 24 hours for keys. Only
the Bearer path reports its counters in headers on a successful
scan; the session path returns the quota state in the 429 body when
you run out.

### Endpoints
#### `POST /scan`: Create a Scan
Start a vulnerability scan against a target. Pass a hostname or a full URL; we auto-prepend https:// if you omit the scheme. A curated port and service sweep is opt-in via portScan. The scan runs as a background job: this call returns immediately with a scan id, and you poll GET /scan/status/{scanId} for progress and the final result.

- **Request body:**
```json
{
  "url": "example.com",
  "portScan": true,
  "captureScreenshot": false,
  "isPublic": false,
  "scanners": ["headers", "ssl", "dns"]
}
```

- **Response (200):**
```json
{
  "scanId": 12345,
  "status": "running"
}
```

#### `GET /scan/status/{id}`: Get Scan Job Status
Poll a scan job started by POST /scan or POST /scan/crawl. Returns live progress while the job runs and the full result once it completes.

- **Response (200):**
```json
{
  "status": "running",
  "currentCategory": "headers",
  "categoriesCompleted": 4,
  "categoriesTotal": 12,
  "elapsedMs": 1820
}
```

#### `DELETE /scan/status/{id}`: Cancel a Scan Job
Cancel a scan that is still pending or running. Has no effect on a scan that already finished.

- **Response (200):**
```json
{
  "status": "failed",
  "cancelled": true
}
```

#### `POST /scan/authenticated`: Authenticated Scan
Scan a single page after logging in first. Credentials are supplied in this one request and are never stored: they live only in memory for the duration of the call. Unlike POST /scan, this endpoint is synchronous (no polling) and scans exactly one page; it does not crawl.

- **Request body:**
```json
{
  "url": "https://example.com/dashboard",
  "scanners": ["headers", "cookies", "content"],
  "isPublic": false,
  "auth": {
    "method": "form",
    "loginUrl": "https://example.com/login",
    "username": "demo@example.com",
    "password": "correct-horse-battery-staple"
  }
}
```

- **Response (200):**
```json
{
  "scanHistoryId": 12345,
  "url": "https://example.com/dashboard",
  "scannedAt": "2026-08-05T15:30:00.000Z",
  "duration": 2210,
  "findings": [],
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
  "dangerScore": 5.4,
  "engineConfidence": 91,
  "responseHeaders": { "content-type": "text/html; charset=utf-8" },
  "authReport": { "status": "authenticated", "method": "form" }
}
```

#### `POST /scan/bulk`: Bulk Scan
Submit multiple URLs in one request, up to your plan's URLs-per-bulk-request limit (5/10/25/100 for free/core/pro/elite). Returns immediately with one queued scan id per accepted URL; poll /scan/status/{id} for each. Each URL counts as one dailyScans quota unit, consumed when its scan is queued, regardless of auth method.

- **Request body:**
```json
{
  "urls": [
    "https://example.com",
    "https://example.org",
    "https://example.net"
  ]
}
```

- **Response (200):**
```json
{
  "total": 3,
  "queued": 2,
  "failed": 1,
  "skipped": 0,
  "results": [
    { "url": "https://example.com/", "success": true, "scanId": 1001, "status": "queued" },
    { "url": "https://example.org/", "success": true, "scanId": 1002, "status": "queued" },
    { "url": "https://example.net/", "success": false, "error": "Could not reach https://example.net/." }
  ]
}
```

#### `POST /scan/verify`: AI-Verify a Scan's Findings
Re-run every finding on a scan you own through AI verification and persist the result: each finding gets aiVerdict (confirmed, possible_fp, or uncertain), aiConfidence, and aiReason written back onto the scan, so a later GET /scan/status/{scanId} or GET /history/{id} shows them in place.

- **Request body:**
```json
{
  "scanHistoryId": 12345
}
```

- **Response (200):**
```json
{
  "success": true,
  "findings": [
    {
      "id": "hsts-missing",
      "title": "HSTS Header Missing",
      "aiVerdict": "confirmed",
      "aiConfidence": 92,
      "aiReason": "No Strict-Transport-Security header on any response checked."
    }
  ]
}
```

#### `POST /scan/verify-batch`: AI-Verify a Findings Array
AI verification rate limit, an AI token quota that cannot cover the first finding, or an allowance that ran out before any finding was verified. A pass the allowance stopped partway is a 200 with ai.budgetExhausted.

- **Request body:**
```json
{
  "url": "https://example.com",
  "findings": [
    {
      "id": "hsts-missing",
      "title": "HSTS Header Missing",
      "severity": "medium",
      "category": "headers",
      "description": "HTTP Strict Transport Security header is not set."
    }
  ]
}
```

- **Response (200):**
```json
{
  "findings": [
    {
      "id": "hsts-missing",
      "title": "HSTS Header Missing",
      "severity": "medium",
      "category": "headers",
      "description": "HTTP Strict Transport Security header is not set.",
      "aiVerdict": "confirmed",
      "aiConfidence": 92,
      "aiReason": "No Strict-Transport-Security header on any response checked."
    }
  ],
  "ai": {
    "configured": true,
    "verdicts": 1,
    "attempted": 1
  }
}
```

#### `POST /history/{id}/summary`: Generate an AI Scan Summary
Generate a short plain-English summary of a completed scan you own and persist it onto the scan's result_meta.aiSummary. A plain call returns the cached summary (no AI call, no rate-limit cost) once one already exists; pass ?regenerate=true to force a fresh one.

- **Response (200):**
```json
{
  "success": true,
  "summary": "This scan of example.com found 4 issues, none critical. The most notable is a missing HSTS header, which leaves the first request on a network exposed to downgrade attacks.",
  "cached": true
}
```

#### `POST /scan/crawl`: Deep Crawl Scan
Crawl the target and scan each discovered page. Either provide a pre-selected URL list or let the crawler discover links. The page cap depends on your plan. Like POST /scan, this runs as a background job: the call returns immediately with a scan id, and you poll GET /scan/status/{scanId} for progress and the final aggregate result.

- **Request body:**
```json
{
  "url": "https://example.com",
  "urls": ["https://example.com/about", "https://example.com/contact"],
  "scanners": ["headers", "ssl", "content"],
  "captureScreenshot": false,
  "portScan": false,
  "isPublic": false
}
```

- **Response (200):**
```json
{
  "scanId": 12346,
  "status": "running"
}
```

#### `POST /scan/crawl/discover`: Discover URLs
Discover links from a target without scanning them. Useful for previewing what a crawl would cover.

- **Request body:**
```json
{
  "url": "https://example.com"
}
```

- **Response (200):**
```json
{
  "urls": [
    "https://example.com",
    "https://example.com/about",
    "https://example.com/contact",
    "https://example.com/blog"
  ]
}
```

#### `POST /scan/discover`: Discover Subdomains
Enumerate subdomains for a domain. Aggregates nine passive sources (crt.sh, HackerTarget, Subdomain.Center, RapidDNS, AlienVault OTX, Anubis, CertSpotter, urlscan.io, and the Wayback Machine) plus prefix DNS brute-force.

- **Request body:**
```json
{
  "url": "https://example.com",
  "forceRefresh": false,
  "requestId": "a3f9c1e2-7b04-4d8a-9c31-5e6f0b2a8d47"
}
```

- **Response (200):**
```json
{
  "domain": "example.com",
  "total": 3,
  "reachable": 2,
  "subdomains": [
    {
      "subdomain": "www.example.com",
      "url": "https://www.example.com",
      "reachable": true,
      "statusCode": 200,
      "sources": ["crt.sh", "certspotter"]
    },
    {
      "subdomain": "api.example.com",
      "url": "https://api.example.com",
      "reachable": true,
      "statusCode": 403,
      "sources": ["rapiddns"]
    },
    {
      "subdomain": "staging.example.com",
      "url": "https://staging.example.com",
      "reachable": false,
      "sources": ["brute-force"]
    }
  ],
  "sources": { "crt.sh": 2, "rapiddns": 1, "brute-force": 1 },
  "cached": false
}
```

#### `GET /scan/discover/progress/{requestId}`: Discovery Progress
Read-only peek at an in-flight POST /scan/discover, for the requestId that call was given. Poll it while the POST is still open to show real progress instead of a spinner. It never changes the POST's behaviour, and the POST's own response stays the source of truth for the result.

- **Response (200):**
```json
{
  "stage": "dns_resolution",
  "stageIndex": 2,
  "stagesTotal": 4
}
```

#### `GET /history`: List Scan History
The authenticated user's own scans, most recent first, 100 per page by default. Retention is a per-plan admin setting and ships as unlimited on every plan, so by default nothing is aged out. GitHub repo scans are excluded from this list.

- **Response (200):**
```json
{
  "scans": [
    {
      "id": "4f3a91c07b2d4e6a8c15d0e2b7a93f68",
      "url": "https://example.com",
      "summary": { "critical": 0, "high": 1, "medium": 2, "low": 3, "info": 1, "total": 7 },
      "findings_count": 7,
      "duration": 1423,
      "scanned_at": "2026-03-10T15:30:00.000Z",
      "source": "api",
      "status": "completed",
      "tags": ["production", "weekly-scan"]
    }
  ],
  "total": 143,
  "matched": 143,
  "q": null,
  "tag": null,
  "limit": 100,
  "offset": 0,
  "maxLimit": 100,
  "truncated": true
}
```

#### `GET /history/{id}`: Get Scan Details
Return full scan details: findings, response headers, scan metadata. Owner or same-team member can view.

- **Response (200):**
```json
{
  "url": "https://example.com",
  "scannedAt": "2026-03-10T15:30:00.000Z",
  "duration": 1423,
  "summary": { "critical": 0, "high": 1, "medium": 2, "low": 3, "info": 1, "total": 7 },
  "findings": [
    { /* full Vulnerability object, see /scan response */ }
  ],
  "responseHeaders": {
    "content-type": "text/html; charset=utf-8",
    "server": "nginx/1.18.0"
  }
}
```

#### `DELETE /history`: Delete All Scan History
Permanently delete the authenticated user's scans and tags. Cannot be undone. GitHub repo scans are not touched: delete those individually.

- **Response (200):**
```json
{
  "message": "Resource deleted successfully"
}
```

#### `GET /history/{id}/report?format={format}`: Export a Scan Report
Generate a report over a completed scan, server-side, in the format you ask for. These are the same generators the UI runs in the browser, exposed here so CI can pull a SARIF file for GitHub code scanning, or a PDF or Markdown report, without driving a browser. See /docs/reports for what each format contains.

- **Response (200):**
```json
# Response is the report file itself, not a JSON envelope.
# Content-Type and Content-Disposition are set per format:

format=sarif      -> application/sarif+json      vulnradar-example.com.sarif
format=md         -> text/markdown; charset=utf-8 vulnradar-example.com.md
format=compliance -> text/markdown; charset=utf-8 vulnradar-example.com-compliance.md
format=pdf        -> application/pdf             vulnradar-example.com.pdf
format=csv        -> text/csv; charset=utf-8     vulnradar-example.com.csv
format=json       -> application/json            vulnradar-example.com.json
```

#### `GET /scan/reputation?host={host}`: Host Reputation Lookup
Look up the cached reputation of a host from public scans, without scanning it. This is what the browser extension calls to badge the site you are on. A lightweight read, not a scan trigger.

- **Response (200):**
```json
{
  "known": true,
  "host": "example.com",
  "dangerScore": 5.4,
  "verdict": "caution",
  "severityCounts": { "critical": 0, "high": 1, "medium": 3, "low": 2, "info": 4 },
  "lastScannedAt": "2026-08-05T15:30:00.000Z",
  "scanId": 12345,
  "matchType": "exact",
  "scannedUrl": "https://example.com/pricing"
}
```

#### `DELETE /history/{id}`: Delete a Single Scan
Permanently delete a single scan. Needs write access: the owner, or a teammate whose team role carries manage_scans on a scan shared with that team.

- **Response (200):**
```json
{
  "success": true
}
```

#### `PATCH /history/{id}`: Update a Scan's Notes, Visibility, or Teams
Edit one past scan. Send only the fields you want to change; an absent field is left alone, and a body with none of them is a 400. This card used to document notes alone, which is why isPublic and team sharing looked like UI-only actions.

- **Request body:**
```json
{
  "notes": "Investigating HSTS issue with infra team",
  "isPublic": false,
  "teamIds": [7, 9]
}
```

- **Response (200):**
```json
{
  "notes": "Investigating HSTS issue with infra team",
  "isPublic": false,
  "teamId": 7,
  "teamIds": [7, 9]
}
```

#### `POST /browser/sessions`: Start a Browser Session
Open an ephemeral BrowserBase session so the user can view the scanned site from a remote, sandboxed browser. Sessions are time-limited and end automatically when the popup closes. Only enabled when BROWSERBASE_API_KEY + BROWSERBASE_PROJECT_ID are configured on the server.

- **Request body:**
```json
{
  "url": "https://example.com",
  "ttlSeconds": 360,
  "viewport": { "width": 1920, "height": 1080 }
}
```

- **Response (200):**
```json
{
  "session": {
    "id": "01HXY...",
    "status": "RUNNING",
    "url": "https://example.com",
    "debuggerUrl": "https://www.browserbase.com/devtools/inspector.html?wss=connect.browserbase.com%2Fdebug%2F...",
    "debuggerFullscreenUrl": "https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=connect.browserbase.com%2Fdebug%2F...",
    "connectUrl": "wss://connect.browserbase.com/debug/...",
    "liveViewerUrl": "https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=...&navbar=false",
    "expiresAt": "2026-06-26T18:25:55.722+00:00"
  },
  "expiresInSeconds": 360
}
```

#### `GET /browser/sessions?id={id}`: Read Browser Session
Fetch the latest BrowserBase session metadata (status, current URL, viewer URL). Used by the popup page to refresh after the user reconnects.

- **Response (200):**
```json
{
  "session": {
    "id": "bb_session_abc123",
    "status": "RUNNING",
    "url": "https://example.com/login",
    "liveViewerUrl": "https://app.browserbase.com/..."
  }
}
```

#### `GET /browser/sessions/logs?id={id}`: Browser Session Network Log
The requests a browser session has made, for the network panel on the session viewer. Live CDP capture is the primary source; a session that has just ended falls back to BrowserBase's own post-session log, which is why the same call works during and shortly after a session.

- **Response (200):**
```json
{
  "requests": [
    {
      "requestId": "1000012.5",
      "url": "https://example.com/api/me",
      "method": "GET",
      "host": "example.com",
      "path": "/api/me",
      "status": 200,
      "mimeType": "application/json",
      "timestamp": 1757942400123
    }
  ]
}
```

#### `DELETE /browser/sessions?id={id}`: End Browser Session
End a BrowserBase session early. Idempotent, so it is safe to call from window.onbeforeunload.

- **Response (200):**
```json
{
  "ended": true,
  "id": "bb_session_abc123"
}
```

#### `GET /api/version (not under /api/v3)`: Version Check
Compare installed version against the latest GitHub release. Unauthenticated. Cached upstream of GitHub for 1 hour. This is the one endpoint on this page that does NOT sit under the /api/v3 base URL: it is version-independent by design, so the full path is ${APP_URL}/api/version. Composing it against the base URL the way every other card on this page works would give you ${APP_URL}/api/v3/api/version, which 404s.

- **Response (200):**
```json
{
  "current": "${APP_VERSION}",
  "engine": "${ENGINE_VERSION}",
  "latest": "${APP_VERSION}",
  "status": "up-to-date",
  "message": "You're running the latest version.",
  "release_url": "https://github.com/${APP_REPO}/releases/tag/v${APP_VERSION}"
}
```

#### `GET /finding-types`: Finding Types
Returns the full catalogue of detection checks. Use this to display human-readable titles, categorize findings, or build SDKs that know every check ID ahead of time.

- **Response (200):**
```json
{
  "success": true,
  "count": ${EXACT_CHECK_COUNT},
  "categories": {
    "content": 155,
    "headers": 145,
    "code": 121,
    "secrets-extended": 62,
    "information-disclosure": 53,
    "vibe-code": 37,
    "cookies": 37,
    "api": 36,
    "client-side": 26,
    "configuration": 24,
    "email": 22,
    "supply-chain": 21,
    "dns": 19,
    "host-validation": 13,
    "tls": 11,
    "ssl": 7,
    "active-probes": 5,
    "reputation": 3
  },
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
}
```

#### `GET /keys`: List API Keys
List API keys for the authenticated user. Secret values are never returned.

- **Response (200):**
```json
{
  "keys": [
    {
      "id": 1,
      "key_prefix": "vr_live_abc12345",
      "name": "CI",
      "daily_limit": 100,
      "created_at": "2026-03-10T15:30:00.000Z",
      "last_used_at": "2026-03-10T16:00:00.000Z",
      "revoked_at": null,
      "scopes": ["scan:write", "scan:read"],
      "bound_ip": null,
      "usage_today": 12
    }
  ]
}
```

#### `POST /keys`: Create API Key
Generate a new API key. The raw value is returned ONLY in this response, so copy and store it immediately. The number of active keys you can hold depends on your plan.

- **Request body:**
```json
{
  "name": "CI",
  "scopes": ["scan:write", "scan:read"]
}
```

- **Response (200):**
```json
{
  "key": {
    "id": 1,
    "key_prefix": "vr_live_abc12345",
    "name": "CI",
    "daily_limit": 100,
    "created_at": "2026-03-10T15:30:00.000Z",
    "scopes": ["scan:write", "scan:read"],
    "raw_key": "vr_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
  }
}
```

#### `POST /keys/{id}/rotate`: Rotate API Key
Replace the key's secret in place. The row is updated, not deleted and recreated: the id, name and scopes are preserved. Returns the new raw key once.

- **Response (200):**
```json
{
  "success": true,
  "key": {
    "id": 1,
    "key_prefix": "vr_live_def67890",
    "name": "CI",
    "daily_limit": 100,
    "created_at": "2026-03-10T15:30:00.000Z",
    "raw_key": "vr_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "scopes": ["scan:write", "scan:read"]
  }
}
```

#### `POST /keys/{id}/revoke`: Revoke API Key
Set revoked_at on the key. The key stops working immediately.

- **Response (200):**
```json
{
  "success": true
}
```

#### `POST /keys/{id}/reset-binding`: Clear a Key's IP Binding
Forget the IP a key pinned itself to on first use. Only relevant on deployments that have API-key IP binding switched on; on every other deployment there is nothing bound and this is a no-op that still returns 200.

- **Response (200):**
```json
{
  "success": true
}
```

#### `GET /domains`: List Domains
Your verified and pending domains, plus any assigned to a team you belong to.

- **Response (200):**
```json
{
  "domains": [
    {
      "id": 12,
      "domain": "example.com",
      "team_id": null,
      "status": "verified",
      "verification_method": "dns_txt",
      "created_at": "2026-08-01T00:00:00.000Z",
      "verified_at": "2026-08-01T00:05:00.000Z",
      "last_checked_at": "2026-08-01T00:05:00.000Z",
      "last_check_error": null,
      "verificationRecordName": "_vulnradar-verify.example.com"
    }
  ]
}
```

#### `POST /domains`: Add a Domain
Add a domain (or subdomain) pending verification. Returns a fresh DNS TXT record to publish. Verifying a domain covers every subdomain under it; it does not require ownership proof up front, since publishing the returned token in DNS is exactly what proves it.

- **Request body:**
```json
{
  "domain": "example.com"
}
```

- **Response (200):**
```json
{
  "id": 12,
  "domain": "example.com",
  "status": "pending",
  "createdAt": "2026-08-01T00:00:00.000Z",
  "verificationRecordName": "_vulnradar-verify.example.com",
  "verificationRecordValue": "vulnradar-verify=<64-char token>"
}
```

#### `POST /domains/{id}/verify`: Verify a Domain Now
Looks up the DNS TXT record right now and updates the domain's status. Safe to call repeatedly while fixing a typo'd record.

- **Response (200):**
```json
{
  "verified": true,
  "status": "verified"
}
```

#### `DELETE /domains?id={id}`: Remove a Domain
Removes a domain. Active Probing stops being allowed against it (and its subdomains) immediately.

- **Response (200):**
```json
{
  "success": true
}
```

#### `PATCH /domains/{id}`: Assign a Domain to a Team
Share a verified domain with a team so its members' scans can use it, or send teamId: null to make it personal again.

- **Request body:**
```json
{
  "teamId": 7
}
```

- **Response (200):**
```json
{
  "id": 12,
  "domain": "example.com",
  "team_id": 7,
  "status": "verified",
  "verification_method": "dns_txt",
  "created_at": "2026-08-01T00:00:00.000Z",
  "verified_at": "2026-08-01T00:12:00.000Z",
  "last_checked_at": "2026-08-30T04:00:00.000Z",
  "last_check_error": null
}
```

#### `GET /webhooks`: List Webhooks
Your webhooks plus any assigned to a team you belong to. Team co-membership alone is enough to read them; all team roles can view, but a teammate who cannot edit a webhook sees url_host instead of its full URL.

- **Response (200):**
```json
{
  "webhooks": [
    {
      "id": 3,
      "url": "https://hooks.example.com/vulnradar",
      "url_host": "hooks.example.com",
      "name": "CI alerts",
      "type": "generic",
      "active": true,
      "team_id": null,
      "created_at": "2026-08-01T00:00:00.000Z"
    }
  ]
}
```

#### `POST /webhooks`: Create a Webhook
Register a public HTTPS endpoint to be called when a scan completes.

- **Request body:**
```json
{
  "url": "https://hooks.example.com/vulnradar",
  "name": "CI alerts",
  "type": "auto"
}
```

- **Response (200):**
```json
{
  "id": 3,
  "url": "https://hooks.example.com/vulnradar",
  "name": "CI alerts",
  "type": "generic",
  "active": true,
  "created_at": "2026-08-01T00:00:00.000Z",
  "secret": "<64 hex chars, shown once>"
}
```

#### `PATCH /webhooks`: Send a Test Payload
Deliver a one-off test payload so you can confirm a webhook is wired up. This does NOT edit the webhook; PATCH /webhooks/{id} does that.

- **Request body:**
```json
{
  "id": 3
}
```

- **Response (200):**
```json
{
  "success": true,
  "message": "Test webhook sent successfully"
}
```

#### `PATCH /webhooks/{id}`: Edit, Pause, or Reassign a Webhook
Update a webhook in place. Send at least one of active, url, name, type or teamId; an absent field is left alone.

- **Request body:**
```json
{
  "active": false
}
```

- **Response (200):**
```json
{
  "id": 3,
  "url": "https://hooks.example.com/vulnradar",
  "name": "CI alerts",
  "type": "generic",
  "active": false,
  "team_id": null,
  "created_at": "2026-08-01T00:00:00.000Z"
}
```

#### `POST /webhooks/{id}/rotate-secret`: Rotate a Webhook's Signing Secret
Issue a new HMAC signing secret in place: same row, same id, same URL.

- **Response (200):**
```json
{
  "id": 3,
  "url": "https://hooks.example.com/vulnradar",
  "name": "CI alerts",
  "type": "generic",
  "active": true,
  "created_at": "2026-08-01T00:00:00.000Z",
  "secret": "<new 64 hex chars, shown once>"
}
```

#### `GET /webhooks/{id}/deliveries`: Read a Webhook's Delivery Log
The 50 most recent delivery attempts, newest first, so a failing webhook can be diagnosed from what actually came back rather than by guessing.

- **Response (200):**
```json
{
  "deliveries": [
    {
      "id": 981,
      "event_type": "scan.completed",
      "http_status": 200,
      "response_snippet": "ok",
      "attempted_at": "2026-08-30T04:00:03.120Z"
    },
    {
      "id": 980,
      "event_type": "scan.completed",
      "http_status": null,
      "response_snippet": "Blocked: target resolves to a private address",
      "attempted_at": "2026-08-29T04:00:02.480Z"
    }
  ]
}
```

#### `DELETE /webhooks`: Delete a Webhook
Remove a webhook so it stops being called.

- **Request body:**
```json
{
  "id": 3
}
```

- **Response (200):**
```json
{
  "success": true
}
```

### Headings
- Getting a key
- Try these calls in your browser
- GitLab CI
- Headers on a successful response
- Body of a 429

### Notes
- Every endpoint lives under /api/v3/. v3 is the only version this build ships: CONFIG_API_SUPPORTED_VERSIONS is ["v3"] and there is no /api/v1 or /api/v2 route tree to fall back to.
- Authentication is either the session cookie the web app already holds, or a Bearer API key prefixed vr_live_ ( CONFIG_API_KEY_PREFIX). Which one you use changes how quota is counted, so read Rate Limits before you wire this into CI.
- Prefer a machine-readable spec? The OpenAPI 3.1 description of this API lives at /api/v3/openapi.json. Import it into Postman, Insomnia, or Bruno, or try calls right in the browser on the API playground .
- Each plan caps how many active keys you can hold (one on the free tier, more on paid plans). Keep them out of version control and rotate with POST /api/v3/keys/[id]/rotate, which swaps the secret in place: the old secret stops working immediately, and the key&rsquo;s id, name, scopes and today&rsquo;s usage count carry over.
- Each key carries scopes: scan:write (start scans), scan:read (read history and reports), and scan:delete (delete scans). New keys default to write and read; choose the set when you create a key under Profile > Developer > API Keys. A route you call without the scope it needs returns 403 naming the missing one.
- The API Playground loads this same spec and sends real requests: pick an endpoint, paste a key, and read the live response. Your key stays in the browser and is never stored.
- The same three calls in curl, JavaScript, and Python. Swap the placeholder key and they run as-is. The curl tab needs bash and jq. The Python tab uses plain requests. The vulnradar package on PyPI targets the retired v2 API and does not work against v3 or v4; use requests until it is rebuilt. Starting a scan is two steps: the create call returns a scan id, and you poll GET /scan/status/ every 2 to 5 seconds until it finishes. That poll does not consume daily quota.
- Finding IDs are stable, so a scan can gate a pull request: fail the build when critical or high findings show up, without hand-rolling the poll loop yourself.
- Store your API key as a repo secret named VULNRADAR_TOKEN, never hardcoded in the workflow. Self-hosting? Point api-base-url at your own deployment's /api/v3.
- This is a composite action: its only step is a shell block that runs inside your job, with your job&rsquo;s full secret set and GITHUB_TOKEN in the environment. Pinning to @main means every push to this repository&rsquo;s default branch executes in your pipeline immediately, unreviewed by you. Pin a release tag as shown, or a full 40-character commit SHA, which is stronger still because a tag can be moved:

### Code examples
```yaml
jobs:
  vulnradar:
    runs-on: ubuntu-latest
    # A scan finishes in minutes; this stops a stuck one holding a runner.
    timeout-minutes: 15
    # The gate reads nothing from the repository and writes nothing to it.
    permissions:
      contents: read
    steps:
      - uses: <value>/.github/actions/scan-gate@v<value> # pinned to this release
        with:
          url: https://your-staging-url.com
          api-key: \<value>}
          # Optional, both default to 0:
          max-critical: 0
          max-high: 0
```

```yaml
git ls-remote https://github.com/<value> "refs/tags/v<value>^{}"
# then:
- uses: <value>/.github/actions/scan-gate@<that 40-character sha> # v<value>
```

```yaml
include:
  - remote: "<value>/gitlab/vulnradar-scan.gitlab-ci.yml"

vulnradar_scan:
  variables:
    VR_URL: "https://your-staging-url.com"
    # Optional, both default to 0:
    VR_MAX_CRITICAL: "0"
    VR_MAX_HIGH: "0"
```

```http
HTTP/1.1 200 OK
X-RateLimit-Limit: 150
X-RateLimit-Remaining: 147
X-RateLimit-Reset: 2026-03-12T00:00:00.000Z
```

```json
{
  "error": "Daily scan limit reached. Resets at 2026-03-12T00:00:00Z.",
  "limit": 150,
  "used": 150,
  "remaining": 0,
  "resets_at": "2026-03-12T00:00:00Z"
}
```

```http
Authorization: Bearer YOUR_API_KEY_HERE
```

## API Playground
Route: /docs/api/playground

### Sections
- **Setup** (`#setup`)
- **Endpoints** (`#endpoints`)

### Callouts
> **WARNING: These are real calls**
> Requests run against your own account. A
POST /scan starts an actual scan and
counts against your quota.

### Notes
- Paste an API key to send live calls (create one under Profile > API Keys). The key stays in this browser tab, is sent only to , and is never stored or logged. Prefer the raw contract? The OpenAPI 3.1 spec is JSON you can import into Postman, Insomnia, or Bruno.
- Requests run against your own account. A POST /scan starts an actual scan and counts against your quota.
- ); function ParamField(: ) onChange(e.target.value)} className="h-8 text-xs" />

## Webhooks
Route: /docs/webhooks

# Webhooks
Your own webhooks plus any assigned to a team you belong to.

### Sections
- **Overview** (`#overview`)
- **Receive and verify a delivery** (`#receive-and-verify`)
- **Supported Platforms** (`#supported-platforms`)
- **API Endpoints** (`#endpoints`)
- **Events** (`#events`)
- **Webhook Payloads** (`#payloads`)
- **Security** (`#security`)
- **Integration Examples** (`#examples`)

### Headings
- Discord
- Slack
- Generic: scan.completed
- Generic: scan.regressed
- Creating a Discord webhook
- Local development: receive on webhook.site

### Notes
- Every kind of scan fires them: a single-URL scan, a crawl (what --crawl runs in the CLI and the GitHub Action), a bulk run, an authenticated scan, and a GitHub repo scan. Only one of those used to, so if you registered a webhook and never saw a delivery from a crawl or an authenticated scan, that is why.
- Failed, cancelled and timed-out scans never fire a webhook. The events below describe a scan that finished and was saved.
- A webhook can also be assigned to a team. It then fires on any scan shared with that team, for as long as the person who created it is still a member; once they leave, it goes back to firing on their own scans only. Teammates whose role manages scans (owner, admin, operator, member) can see the full address, pause, rename, test and delete it. A manager or viewer sees the name and the host only, because the URL of a Discord or Slack webhook is the credential for posting there. Only the creator can change the address, the type or the team, or rotate the signing secret.
- Each delivery is one POST with these headers. Check the signature before you trust the body, and answer with a 2xx within seconds. Anything else gets one retry after seconds, and then the delivery is given up on.
- No timestamp is signed in the first signature header, so a captured delivery still verifies later. Check that scanned_at is recent, or verify the V2 header when present and compare its t with your clock, which also covers the timestamp itself.
- A retry can reach you after you already handled the first attempt, if your answer was lost on the way back. Treat the event together with data.scan_id as the idempotency key, or the X-VulnRadar-Delivery value, and ignore a repeat.
- detects the platform by matching the URL pattern. Override with the type body field if needed.
- Generic is the row most integrations end up on: anything that is not Discord or Slack gets the plain body, which is the one documented in Webhook Payloads below.
- Manage webhooks through these session-authenticated endpoints (the /api/v3/webhooks family requires a logged-in user; API keys are not accepted). Two more exist and are documented in full on the API reference : POST /webhooks/"}/rotate-secret (issue a new signing secret in place, owner only) and GET /webhooks/"}/deliveries (the 50 most recent delivery attempts with their status). Both are also on the Webhooks page , as the rotate and history buttons on each row. The same rows carry the team picker for teamId, so handing a webhook to a team no longer needs a PATCH of your own.
- A generic endpoint receives this for test. Discord and Slack get a short message in their own format.

### Code examples
```json
{
  "id": "6f1d1c0e-8a43-4f0b-9b7e-1f1c2a3b4c5d",
  "created_at": "2026-03-10T15:30:00.000Z",
  "api_version": "1",
  "event": "test",
  "message": "This is a test webhook from <value>",
  "webhook_name": "Security Alerts",
  "timestamp": "2026-03-10T15:30:00.000Z"
}
```

```json
{
  "embeds": [
    {
      "title": "<value> Scan Complete",
      "description": "Scan finished for **https://example.com**",
      "color": 15158332,
      "fields": [
        { "name": "Critical", "value": "1", "inline": true },
        { "name": "High", "value": "2", "inline": true },
        { "name": "Medium", "value": "1", "inline": true },
        { "name": "Low", "value": "1", "inline": true },
        { "name": "Info", "value": "0", "inline": true },
        { "name": "Total Issues", "value": "5", "inline": true },
        { "name": "Duration", "value": "1.4s", "inline": true }
      ],
      "footer": { "text": "<value> Security Scanner" },
      "timestamp": "2026-03-10T15:30:00.000Z"
    }
  ]
}
```

```json
{
  "blocks": [
    {
      "type": "header",
      "text": {
        "type": "plain_text",
        "text": "<value> Scan Complete"
      }
    },
    {
      "type": "section",
      "text": { "type": "mrkdwn", "text": "*URL:* https://example.com" }
    },
    {
      "type": "section",
      "fields": [
        { "type": "mrkdwn", "text": "*Critical:* 1" },
        { "type": "mrkdwn", "text": "*High:* 2" },
        { "type": "mrkdwn", "text": "*Medium:* 1" },
        { "type": "mrkdwn", "text": "*Low:* 1" },
        { "type": "mrkdwn", "text": "*Total:* 5" },
        { "type": "mrkdwn", "text": "*Duration:* 1.4s" }
      ]
    },
    {
      "type": "context",
      "elements": [
        { "type": "mrkdwn", "text": "Sent by <value> Security Scanner" }
      ]
    }
  ]
}
```

```json
{
  "id": "6f1d1c0e-8a43-4f0b-9b7e-1f1c2a3b4c5d",
  "created_at": "2026-03-10T15:30:00.000Z",
  "api_version": "1",
  "scan_public_id": "9f2c41d7a0b34e6c8d15e27f6b3a904c",
  "event": "scan.completed",
  "data": {
    "url": "https://example.com",
    "normalizedUrl": "https://example.com",
    "scan_id": 4821,
    "summary": {
      "critical": 1, "high": 2, "medium": 1, "low": 1, "info": 0, "total": 5
    },
    "findings_count": 5,
    "duration": 1423,
    "scanned_at": "2026-03-10T15:30:00.000Z",
    "incomplete": ["dns", "tls"]
  }
}
```

```json
{
  "id": "0b7f3a52-1c9e-4d27-a6e4-7c2f90d1b8aa",
  "created_at": "2026-03-10T15:30:00.000Z",
  "api_version": "1",
  "scan_public_id": "9f2c41d7a0b34e6c8d15e27f6b3a904c",
  "event": "scan.regressed",
  "data": {
    "url": "https://example.com",
    "normalizedUrl": "https://example.com",
    "scan_id": 4821,
    "scanned_at": "2026-03-10T15:30:00.000Z",
    "new_findings_count": 1,
    "outstanding_findings_count": 2,
    "new_findings": [
      {
        "id": "exposed-db-credentials--a1b2c3",
        "title": "Database credentials exposed in JavaScript bundle",
        "severity": "critical",
        "category": "secrets-extended"
      }
    ],
    "outstanding_findings": [
      {
        "id": "csp-unsafe-inline--a1b2c3",
        "title": "Content-Security-Policy allows unsafe-inline",
        "severity": "high",
        "category": "headers"
      }
    ]
  }
}
```

## Rate Limits
Route: /docs/rate-limits

### Sections
- **Overview** (`#overview`)
- **Daily Quotas by Plan** (`#limits-by-plan`)
- **Named Rate Limits** (`#ip-rate-limits`)
- **Rate Limit Headers** (`#headers`)
- **Handling 429 Responses** (`#handling`)
- **Best Practices** (`#best-practices`)

### Callouts
> **INFO: Where the numbers come from**
> Daily quotas are defined in
lib/billing/catalog.ts (one entry per plan:
dailyScans and
apiRequestsPerDay). A new key&rsquo;s
daily_limit is your plan&rsquo;s
apiRequestsPerDay, not a separate per-key
default:
{PLANS.map(
(plan) =>
on ,
).join(", ")}
. Every key is checked against your live plan on each request, so a
change of plan applies to keys you already hold with nothing to
rotate or recreate.

> **INFO: Staff accounts scan on a plan**
> A user whose role is one of
{STAFF_ROLES.map((role, i) => (

{i > 0 && (i === STAFF_ROLES.length - 1 ? " or " : ", ")}
{role}

is resolved to the staff plan tag, which
carries the same daily allowance as Pro Supporter, unless a paid or
gifted plan on the account ranks higher, in which case that plan
applies. That is a plan, not an exemption: staff still spend against
a quota and can still run out. Only running {APP_NAME} with billing
turned off makes a daily limit genuinely unlimited.

> **INFO: 2FA email resend is a cooldown, not a rate limit**
> This table used to carry a row for
POST /api/v3/auth/2fa/email-send at 1
attempt / 1 minute, described as an IP limit configured by a
CONFIG_RATE_LIMIT_* pair. No such pair
exists, so an operator went looking for a setting that was never
there. The route uses a different mechanism entirely: it reads
EMAIL_2FA_RESEND_COOLDOWN_SECONDS (default
60, admin-editable) and refuses with a 429
if a code row for that user was created inside the window. It is
keyed on the user id from the pending-2FA cookie, not the IP, and it
does not use the sliding-window table at all.

> **SUCCESS: Crawl count semantics**
> For Bearer-authenticated deep crawls (
/api/v3/scan/crawl
), the call itself counts as
1 daily quota unit. For
session-authenticated crawls, each scanned page counts as 1 unit (10
pages = 10 quota units). Discovery (
/api/v3/scan/crawl/discover) costs
no daily quota: it
fetches and parses links, it does not scan, so nothing in that route
touches the daily counter. It is still frequency-limited, at the
scan cap and in its own
crawl-discover:{userId} bucket.
This paragraph used to say discovery cost 1 unit, which contradicted
the API reference and overstated the price of previewing a crawl.

> **INFO: Not the same as IP session binding**
> These are frequency limits: how often a given IP or key may call an
endpoint. A separate, optional setting can additionally bind a
session or API key to the subnet it started on and end it on a
mismatch. That is an identity check, off by default, documented on
the

Configuration

page, not a rate limit.

> **INFO: Reset semantics differ by auth**
> For session auth, the
daily counter resets at
00:00 UTC. For
API-key auth, the
counter is a rolling 24-hour window anchored to the oldest usage in
the current period. The same
X-RateLimit-Reset header reflects whichever
applies.

### Headings
- 429 response
- Exponential backoff (TypeScript)
- Python

### Notes
- Two separate limit systems protect the platform. They are enforced in different places and behave differently on overflow.
- Two separate counters: scans/day enforced for session-authenticated users, and API requests/day enforced for Bearer-authenticated API keys.
- Daily quotas are defined in lib/billing/catalog.ts (one entry per plan: dailyScans and apiRequestsPerDay). A new key&rsquo;s daily_limit is your plan&rsquo;s apiRequestsPerDay, not a separate per-key default: . Every key is checked against your live plan on each request, so a change of plan applies to keys you already hold with nothing to rotate or recreate.
- A user whose role is one of is resolved to the staff plan tag, which carries the same daily allowance as Pro Supporter, unless a paid or gifted plan on the account ranks higher, in which case that plan applies. That is a plan, not an exemption: staff still spend against a quota and can still run out. Only running with billing turned off makes a daily limit genuinely unlimited.
- Every named limit below is admin-editable and configured in lib/config/config-values.ts as a CONFIG_RATE_LIMIT_*_ATTEMPTS + _WINDOW_MINUTES pair (the map from limit name to registry keys is CONFIGURABLE_LIMITS in lib/rate-limiting/rate-limit.ts). The window is converted to seconds when the limit is resolved. Every number in the table below is therefore a shipped default, not a constant: the instance you are calling may have been tuned.
- The Keyed on column is the part that matters when you are sizing a client or reasoning about abuse. A limit keyed on the user is not reset by changing IP; a limit keyed on the IP is shared by everyone behind the same NAT or proxy. This table previously listed IP for all of them, and omitted nine limits that are enforced.
- This table used to carry a row for POST /api/v3/auth/2fa/email-send at 1 attempt / 1 minute, described as an IP limit configured by a CONFIG_RATE_LIMIT_* pair. No such pair exists, so an operator went looking for a setting that was never there. The route uses a different mechanism entirely: it reads EMAIL_2FA_RESEND_COOLDOWN_SECONDS (default 60, admin-editable) and refuses with a 429 if a code row for that user was created inside the window. It is keyed on the user id from the pending-2FA cookie, not the IP, and it does not use the sliding-window table at all.
- For Bearer-authenticated deep crawls ( /api/v3/scan/crawl ), the call itself counts as 1 daily quota unit. For session-authenticated crawls, each scanned page counts as 1 unit (10 pages = 10 quota units). Discovery ( /api/v3/scan/crawl/discover) costs no daily quota: it fetches and parses links, it does not scan, so nothing in that route touches the daily counter. It is still frequency-limited, at the scan cap and in its own crawl-discover: bucket. This paragraph used to say discovery cost 1 unit, which contradicted the API reference and overstated the price of previewing a crawl.
- These are frequency limits: how often a given IP or key may call an endpoint. A separate, optional setting can additionally bind a session or API key to the subnet it started on and end it on a mismatch. That is an identity check, off by default, documented on the Configuration page, not a rate limit.
- For session auth, the daily counter resets at 00:00 UTC. For API-key auth, the counter is a rolling 24-hour window anchored to the oldest usage in the current period. The same X-RateLimit-Reset header reflects whichever applies.

### Code examples
```http
HTTP/1.1 429 Too Many Requests
X-RateLimit-Limit: 150
X-RateLimit-Remaining: 0
X-RateLimit-Used: 150
X-RateLimit-Policy: daily
X-RateLimit-Reset: 2026-03-12T00:00:00.000Z
```

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json
Retry-After: 43200

{
  "error": "Daily scan limit reached. Resets at 2026-03-12T00:00:00Z.",
  "limit": 150,
  "used": 150,
  "remaining": 0,
  "resets_at": "2026-03-12T00:00:00Z"
}
```

```typescript
async function scanWithRetry(url: string, maxRetries = 3) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const response = await fetch('<value>/api/v3/scan', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer YOUR_API_KEY',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url }),
    });

    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('Retry-After') ?? '60');
      const wait = Math.min(retryAfter * 1000, 2 ** attempt * 1000);
      console.log(\`Rate limited. Waiting \<value>s before retry.\`);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }

    return response.json();
  }
  throw new Error('Rate limit retries exceeded');
}
```

```python
import requests
import time

def scan_with_retry(url, max_retries=3):
    for attempt in range(max_retries):
        response = requests.post(
            '<value>/api/v3/scan',
            headers={'Authorization': 'Bearer YOUR_API_KEY'},
            json={'url': url},
        )
        if response.status_code == 429:
            retry_after = int(response.headers.get('Retry-After', 60))
            wait = min(retry_after, 2 ** attempt)
            print(f"Rate limited. Waiting {wait}s.")
            time.sleep(wait)
            continue
        return response.json()
    raise Exception('Rate limit retries exceeded')
```

## Architecture
Route: /docs/architecture

### Sections
- **Overview** (`#overview`)
- **Where things live** (`#layout`)
- **Key Subsystems** (`#subsystems`)
- **Request Lifecycle** (`#lifecycle`)
- **CI/CD Pipeline** (`#cicd`)

### Callouts
> **INFO: Single source of truth**
> Almost every tunable lives in
lib/config/config-values.ts. The rest of the
config system is built from those constants. Edit there, not in random
files.

### Notes
- is a Next.js 16 App Router application with a single-process deployment. The runtime stack is deliberately small: one Next.js process + one PostgreSQL database. No Redis, no message broker, no separate API server. Everything you need to understand lives in this repository.
- The top-level directories, then the folders inside lib/ and components/ , each with the page or file that covers it. At the root, instrumentation.ts is the Next.js startup hook that applies the schema, middleware.ts runs in front of every request except static files, and docker-compose.dev.yml builds the image from your checkout where docker-compose.yml pulls the published one.
- See the Configuration page for full details. Flow:
- The detection engine is split across per-category files:
- Categories (lib/scanner/types.ts): the Category union has members. of them are in ALL_CATEGORIES and run by default: . The remaining one, active-probes, is deliberately left out of that list because it writes to the target, so it runs only when a request names it explicitly. Severities: info, low, medium, high, critical.
- REST v3 is the only API this build serves. There is no /api/v1 or /api/v2 route tree. A route handler typically:
- Nine roles, defined as STAFF_ROLE_HIERARCHY in lib/config/client-constants.ts. The numbers below are read from that table, not typed out here:
- The gaps of 10 leave room to insert a role without renumbering, and every comparison goes through a named key rather than a literal. Two things the shape does not show on its own:
- Every job that needs Node reads the version from .nvmrc, the same patch the published image is built on. See .github/workflows/.

### Code examples
```text
Browser / client
  │
  ▼
middleware.ts
  - Allow public paths (lib/config/public-paths.ts)
  - For /api/v3/* with Authorization: Bearer … → pass through
    (the route handler performs API-key validation)
  - Otherwise: parse session cookie → look up session row
    - Disabled / expired session → destroy cookie, redirect to /login
  - Inject Cross-Origin-* security headers
  │
  ▼
Route handler (app/api/v3/<resource>/route.ts)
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
      exits rather than serving traffic against a half-built database.
```

```text
On push to main / PR (.github/workflows/ci.yml)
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
  └── Docker publish (ghcr.io/<value>/${`<repo>
```

## Developers
Route: /docs/developers

### Sections
- **Overview** (`#overview`)
- **Finding Types API** (`#finding-types`)
- **Building SDKs** (`#building-sdks`)
- **Development Guide** (`#development`)
- **Prerequisites** (`#prerequisites`)
- **Node Version Policy** (`#node-version-policy`)
- **Quick Start** (`#quick-start`)
- **Scripts** (`#scripts`)
- **Linting** (`#linting`)
- **Type Checking** (`#typecheck`)
- **Commit Conventions** (`#commits`)
- **Pull Request Process** (`#pull-requests`)
- **Project Structure** (`#structure`)
- **Common Pitfalls** (`#pitfalls`)
- **Debugging** (`#debugging`)
- **Contributing** (`#contributing`)

### Callouts
> **INFO: The Python SDK needs a rebuild**
> The vulnradar package on PyPI targets the
retired v2 API and does not work against v3 or v4, so use plain
requests until it is rebuilt. Source:

github.com/VulnRadar/Python-SDK

. Building one in another language? Open an issue on GitHub with a
link and we will list it here. Requirements: GPL-3.0 compatible
license, type-safe models, real tests against a live instance.

> **WARNING: Node 22 is required, not just recommended**
> The engines field in
package.json is
{ "node": ">=22.0.0 . There
is no fallback to Node 20 and no jump to 24 either: the Dockerfile
builds and runs on node:22.23.5-alpine, and
CI runs the full lint, typecheck, test, and build matrix on Node 22
only. Match that locally.

> **WARNING: We will ask you to switch first**
> Bug reports filed against Node 20 or earlier get closed with a
request to reproduce on 22 before we look further. If a real bug
exists, it reproduces on 22 too, so open it there directly and save
a round trip.

### Headings
- Request
- Response
- Response fields
- SDK Checklist
- Open source
- 1. Authentication
- 2. Base URL
- 3. Core endpoints
- 4. Error handling

### Notes
- This page covers two audiences:
- Endpoints, request/response shapes, and rate-limit semantics live on the API Reference and Rate Limits pages. The rest of this page is the integration manual.
- The Finding Types endpoint returns the full catalogue of detection checks. Use it to display human-readable titles, categorize findings, or build SDKs that know every check ID ahead of time.
- Backed by lib/scanner/checks-data/*.json, one file per category, for the legacy checks. Adding one of those means editing the JSON for its category and the matching detector in lib/scanner/checks/. The other checks live on a newer PageCheck architecture under lib/scanner/checks/page-checks/ with metadata declared inline; see Architecture .
- When building an SDK for , follow these guidelines.
- All authenticated requests require a Bearer token. Keys are prefixed vr_live_:
- Full request/response shapes: see API Reference .
- Each non-2xx response includes a JSON body with at minimum an error string. Map HTTP status to typed exceptions. The v3 API uses 400, 401, 402, 403, 404, 409, 413, 422, 429, 500, 502 and 503; the API reference says what each one means here. On 429, honour the Retry-After header and the X-RateLimit-Reset header.
- The vulnradar package on PyPI targets the retired v2 API and does not work against v3 or v4, so use plain requests until it is rebuilt. Source: github.com/VulnRadar/Python-SDK . Building one in another language? Open an issue on GitHub with a link and we will list it here. Requirements: GPL-3.0 compatible license, type-safe models, real tests against a live instance.
- Setup for contributing to . Covers local dev, scripts, commit conventions, common pitfalls.

### Code examples
```bash
curl <value>/api/v3/finding-types
```

```json
{
  "success": true,
  "count": <value>,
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
}
```

```text
<value>/api/v3
```

```bash
# nvm / fnm / volta / asdf will all auto-pick this from the repo root
nvm use          # reads .nvmrc (which pins 22.23.5)

# or install + use explicitly
nvm install 22
nvm use 22
node --version  # should print v22.x.x
```

```bash
npm run lint        # oxlint, then eslint
npm run lint:fix    # oxlint --fix, then eslint --fix
```

```http
Authorization: Bearer vr_live_xxxxxxxxxxxxxxxxxxxxxxxx
```

```text
# 1. Clone
git clone https://github.com/<value>.git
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
# → http://localhost:3000
```

```text
UPDATE users SET role = 'admin' WHERE email = '<your-email>';
```

## account-security
Route: /docs/account-security

### Sections
- **Overview** (`#overview`)
- **Two-step verification** (`#two-factor`)
- **Sessions and trusted devices** (`#sessions`)
- **Sign in with Google, GitHub, Discord** (`#oauth`)
- **Notifications and posture digest** (`#notifications`)
- **Your data and privacy** (`#data`)

### Callouts
> **INFO: Pick the app method if you can**
> An authenticator app is the stronger of the two: the code is
generated on your device and works with no signal, and it is not
exposed if your email account is compromised. Email codes are only
as safe as the inbox they land in. Use email codes when you cannot
keep an authenticator app, not as the default.

> **INFO: Signing in is not the same as sharing scans**
> A social login only authenticates you. It does not post anything to
the provider and does not change who can see your scans, that is
governed entirely by the privacy settings below.

> **WARNING: Deletion is immediate and final**
> There is no grace period or undo once the purge runs. If you only
want to step away, sign out everywhere and turn off email
categories instead of deleting, then export your data first if you
might want it later.

### Notes
- Your password is the floor, not the ceiling. On its own it means a single leaked or reused credential is enough to sign in as you. Everything below sits on top of it: a second factor so a stolen password is not enough, a session list so you can see and cut off anything you do not recognise, and privacy controls over what a scan leaves behind and what stores.
- Every control here is under Profile , split across four tabs: Security (password, two-step verification, sessions), Social (linked sign-in providers), Notifications (which emails you get), and Privacy (data export, scan visibility, account deletion). Changing anything sensitive asks for your current password again, so a hijacked session alone cannot quietly rewire your security.
- Two-step verification (2FA) asks for a second code after your password at sign-in. offers two methods and you run one at a time: a rotating code from an authenticator app, or a code emailed to you. Turning either one on, off, or switching between them asks for your current password first. To switch, turn the active method off, then turn the other on.
- An authenticator app is the stronger of the two: the code is generated on your device and works with no signal, and it is not exposed if your email account is compromised. Email codes are only as safe as the inbox they land in. Use email codes when you cannot keep an authenticator app, not as the default.
- Works with Google Authenticator, Authy, 1Password, or any other TOTP app. In Profile > Security, under Two-step verification, choose Set up authenticator app and follow the two steps:
- The secret that seeds those codes is stored encrypted at rest (AES-256-GCM), and the server refuses to set up app 2FA at all unless that encryption key is configured, so a database read never yields a usable seed. If a code is rejected, it is almost always because the 30-second window rolled over: use the one showing right now. Turning the app method off later also asks for your password and deletes both the enrolled secret and every backup code.
- Simpler to set up and nothing to install. In Profile > Security, choose Turn on email codes and confirm your password. After that, every sign-in sends a fresh 6-digit code to your account email, which you enter to finish signing in. There are no backup codes for this method, because access to your inbox is already the recovery path. Turning it off asks for your password again.
- When you turn on the authenticator-app method, issues eight single-use backup codes. Each one signs you in exactly once if you lose your phone, so they are the difference between a lost device and a lost account. They are shown a single time. Copy or download them then, and keep them somewhere that is not the phone running the authenticator.
- A session is one signed-in browser or device. A trusted device is one that has already cleared 2FA and is allowed to skip the second-factor prompt for a while. Both are listed and revocable in Profile > Security, and they are the fastest way to answer "is anyone else in my account".
- The Active sessions list shows every device currently signed in: a summary of the browser and OS, the IP address, and when it signed in. The one you are on is tagged This device. Anything you do not recognise, sign it out with one click.

### Code examples
```text
Profile > Privacy > Export your data > Download now
  -> vulnradar-data-export-YYYY-MM-DD.json
```

## administration
Route: /docs/administration

### Sections
- **Who gets in** (`#who`)
- **Staff roles** (`#roles`)
- **What each tab does** (`#tabs`)
- **The settings registry** (`#settings`)
- **Incident switches** (`#incident-switches`)
- **Audit log** (`#audit`)
- **Impersonation** (`#impersonation`)
- **Staff SSO** (`#staff-sso`)
- **Access rules and blocked data** (`#access-rules`)
- **Backups and restore** (`#backups`)
- **Broadcast email** (`#broadcasts`)
- **Cleanup and retention** (`#cleanup`)

### Callouts
> **WARNING: Staff need two-factor to use the panel**
> ENFORCE_STAFF_2FA is on by default for new
installs. It gates every admin-panel page and admin API, not just
the login: a staff account without two-factor is refused there until
it enrols. It can still reach Profile, Security to turn two-factor
on and get back in, so it is a detour rather than a lockout.

An upgrade from before 4.0.0 is not switched on underneath your
staff. If any active staff account had no two-factor on the first
boot of 4.0.0, the server saves the setting as off, logs how many
accounts that was (never who), and says so again on every boot while
it stays off and a staff account still has none. The Staff page of
the admin panel names them. Turn the setting on once they have
enrolled. An ENFORCE_STAFF_2FA environment
variable, if you set one, is left to decide instead.

> **INFO: An admin cannot act on another admin**
> Every action on a user account requires the target to be strictly
lower-ranked than you, with the super admin the only exception and
your own account exempt for benign actions. That is what stops one
admin disabling, demoting or deleting a peer. It also means two
same-rank specialists cannot act on each other, which is
intentional.

> **INFO: Some values are deliberately not editable**
> A separate list names the constants that are intentionally never
exposed, each with a reason: cookie names, connection-pool sizing,
interval timers that are read once when the timer is registered, and
security constants where a wrong value is a vulnerability rather
than a preference. Several keys were also removed from the registry
because nothing read them, on the principle that an editable field
that does nothing is worse than no field at all.

> **WARNING: Staff are exempt only from some**
> The login pause and the maintenance page spare staff. The scanning
and signup pauses do not, and maintenance turns both on, so during
maintenance a staff member can use the panel and the rest of the app
but a scan is still refused for them. Pausing logins does not sign
anyone out. Revoke sessions from the user panel if that is what you
mean.

> **SUCCESS: Rows are archived, not just deleted**
> Audit rows are purged after their retention window, but the cleanup
copies the about-to-be-deleted rows into an archive table in the
same transaction as the delete. A purge cannot run without the rows
landing in the archive first, so the retention setting bounds what
is queryable rather than destroying the record.

> **WARNING: SSO skips the two-factor prompt, and ENFORCE_STAFF_2FA still applies**
> Signing in this way does not ask for this app&rsquo;s second factor:
your provider&rsquo;s own MFA is the control. But
ENFORCE_STAFF_2FA looks at whether the
account has two-factor enabled here, not at how it signed in. With
it on, which is the default on a new install, a staff member who
only ever uses SSO and never enrolled a second factor lands on
/admin and is refused until they turn it on under Profile, Security.
They can reach that page, so it is a detour rather than a lockout,
but have staff enrol before you switch SSO on. One whose account has
no password needs an authenticator app rather than email codes to
apply an update or impersonate.

> **WARNING: Older backups need their sidecar**
> A backup carries the values needed to decrypt it in a header at the
start of the file, so that one file is all a restore needs and the
only thing an offsite upload sends. A backup written before the
header existed, and a dump
npm run db:migrate takes before changing
the schema, has no header: its values are in a small
.json file beside it, and it cannot be
restored without that file, so copy the two together.

> **WARNING: Sending happens in-process, not in a durable queue**
> If the process restarts mid-send the broadcast stays a draft and
needs re-triggering. Already-delivered recipients are not re-mailed
when you do, but the send does not resume on its own. Avoid starting
a large broadcast immediately before a deploy.

### Notes
- The very first account created on a fresh instance becomes the super admin. That role cannot be granted through the panel afterwards, which is what stops an escalation path existing at all: there is exactly one way to become super admin, and it is being first. The one safety net is on boot: if no account holds the role at all, the server promotes the lowest-id account that is verified and not disabled, and records it in the audit log. That is how a first account demoted by mistake comes back, and it means a restart, not a screen, is what restores the role.
- Everyone else is invited. An admin sends a staff invite for a specific email and a specific role; the link expires in seven days, the token is stored hashed rather than in plain text, and a pending invite can be revoked by deleting it. Sending an invite requires re-entering your password, as do the other destructive admin actions.
- ENFORCE_STAFF_2FA is on by default for new installs. It gates every admin-panel page and admin API, not just the login: a staff account without two-factor is refused there until it enrols. It can still reach Profile, Security to turn two-factor on and get back in, so it is a detour rather than a lockout.
- An upgrade from before 4.0.0 is not switched on underneath your staff. If any active staff account had no two-factor on the first boot of 4.0.0, the server saves the setting as off, logs how many accounts that was (never who), and says so again on every boot while it stays off and a staff account still has none. The Staff page of the admin panel names them. Turn the setting on once they have enrolled. An ENFORCE_STAFF_2FA environment variable, if you set one, is left to decide instead.
- Two actions ask for a second factor whatever this setting says, because they reach furthest: applying an update, which runs code on the host, and starting an impersonation, which signs you in as a customer. After the password, an account with an authenticator app enters a current code from it (backup codes are not accepted here), and an account that uses email codes confirms with a freshly emailed one, on a server that can send mail. An account with no password needs an authenticator app for these two, since its mailbox would otherwise be both factors.
- Roles are not a single ladder. Four of them sit at the same rank as each other and differ only in what they are for, so you can give someone billing access without giving them session and 2FA controls.
- Every action on a user account requires the target to be strictly lower-ranked than you, with the super admin the only exception and your own account exempt for benign actions. That is what stops one admin disabling, demoting or deleting a peer. It also means two same-rank specialists cannot act on each other, which is intentional.
- The panel has destinations in groups, and each one is filtered by your role, so what you see depends on what you hold. Groups are the question an operator is trying to answer, not the kind of row the data is, and they are ordered by how often that question gets asked. The Overview tab is the one to check first: it is a worst-first health list covering the scanner queue, failed scans in the last day, when the last backup ran, errors logged in the last hour, failed emails, unresolved security alerts, tickets waiting on staff, and pending staff invites.
- Two are worth knowing about before you need them. Error Logs captures every console.error the application emits, with credentials, API keys, tokens and email addresses scrubbed before storage, so you can diagnose a production failure without shell access. Email Logs records every outbound send attempt with a redacted preview that never contains a working link or code; its status is the mail server&rsquo;s accept or reject, which is not the same as delivered.
- Almost everything configurable is a typed entry in one registry rather than an environment variable you have to redeploy to change. Each entry declares its type, its bounds, the group it belongs to, and help text, and its default is the same constant the code ships with, so the form cannot drift from what the application actually does.

## ai
Route: /docs/ai

### Sections
- **Overview** (`#overview`)
- **The Vera assistant** (`#vera`)
- **AI endpoints** (`#endpoints`)
- **Finding verification** (`#verify`)
- **Scan summaries** (`#summary`)
- **Auto-tags** (`#autotag`)
- **GitHub repo review** (`#github-review`)
- **Bring your own key** (`#byok`)
- **Token budgets** (`#budgets`)
- **AI credits** (`#credits`)
- **Privacy** (`#privacy`)

### Callouts
> **WARNING: AI can be wrong**
> Model output is a convenience, not the source of truth. On a URL
scan the findings, IDs, and severities come from the deterministic
scanner; verify anything critical against the finding itself rather
than the summary or the verdict. A finding tagged AI code review is
the model&rsquo;s own judgement, so check it against the code.

### Notes
- Detection on a URL scan is deterministic: the same URL yields the same findings and the same stable IDs, with no model in the loop. AI sits on top of that as a set of opt-in conveniences, never as the thing that decides whether a finding exists. GitHub repo review is the one exception, because there the model reads the source and makes that call itself.
- Five features call a language model: Vera (the support chat widget), finding verification , scan summaries , auto-tags , and GitHub repo review . They all resolve a provider the same way: a user&rsquo;s own key if one is configured, otherwise the deployment&rsquo;s managed AI. On a self-hosted instance with no AI_BASE_URL set, each feature simply does nothing rather than erroring.
- AI is also per-user switchable. Any user can turn it off entirely in Profile > AI settings, which hides the chat widget and refuses verify and summary calls. Server-side setup (provider, model, key) lives in the Configuration reference ; this page is about what the features do and how they are gated.
- Vera is the floating chat widget in the bottom-right corner (hidden on the docs, admin, and live-browser pages). It answers questions about and about securing a website: scan findings and how to fix them, API usage, self-hosting, headers, TLS, cookies and the like. It declines anything else. It answers in your account language. Sending a message requires being signed in; the widget shows a sign-in gate otherwise.
- Vera&rsquo;s system prompt is built from the live codebase, not a hand-maintained copy. The scanner-category table and check counts come straight from the check registry, alongside the severity levels, the per-scan verdict signals (0-10 danger score, safe / caution / unsafe rating, engine confidence), the API reference, and a short list of real check ids. A few small account facts are also baked in: your display name, plan, role, daily scan limit, and the month you joined.
- Vera has tools that read &rsquo;s own data, and calls them when a question needs them: a search over the docs, the feature inventory, the check index, the changelog and the legal pages; one check&rsquo;s fix steps by id; release notes for a version; and, for the signed-in reader only, their own scans, findings, plan and today&rsquo;s quota. The widget shows what it is looking up while it does. Its reasoning is never shown and never stored: the server removes it before the reply leaves.
- Some self-hosted models cannot call tools. When the endpoint refuses a request that carries them, Vera answers without tools for the next 30 minutes, and the server attaches the best matching knowledge excerpts to each question instead.
- A slash command is a shortcut to one of those lookups. It is sent as typed, run on the server for that one message, and not carried into the rest of the conversation. Type / in the composer for autocomplete.
- Account facts are passed as a structured data block, not interpolated into instruction text, so a display name that looks like an instruction is treated as data. Anything you paste in, including scan output and scanned page content, is likewise treated as untrusted data rather than instructions, because an attacker can embed text in a page that later gets scanned.
- The HTTP surface behind the features, all under /api/v3/. Only /ai/info is public; the chat route requires a session.

### Code examples
```bash
curl -sS -X POST "<value>/api/v3/scan/verify" \\
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"scanHistoryId": "SCAN_PUBLIC_ID"}'
```

```bash
curl -sS -X POST "<value>/api/v3/history/SCAN_PUBLIC_ID/summary" \\
  -H "Authorization: Bearer vr_live_YOUR_API_KEY"

# Force a regenerate instead of the cached summary
curl -sS -X POST "<value>/api/v3/history/SCAN_PUBLIC_ID/summary?regenerate=true" \\
  -H "Authorization: Bearer vr_live_YOUR_API_KEY"
```

## billing
Route: /docs/billing

### Sections
- **Overview** (`#overview`)
- **What each plan includes** (`#plans`)
- **Upgrading and downgrading** (`#upgrading`)
- **Credits** (`#credits`)
- **Cancelling and reactivating** (`#cancelling`)
- **Failed payments and lapses** (`#lapses`)
- **Refunds** (`#refunds`)
- **Self-hosted instances** (`#self-hosted`)

### Callouts
> **INFO: Nothing is deleted when you downgrade**
> Scan history retention is unlimited on every plan, including free.
Dropping to a lower plan does not delete scans, keys, webhooks, or
schedules you already have: it stops you creating new ones past the
lower plan&rsquo;s limit. The over-limit check runs at creation
time, not as a sweep over what exists.

> **INFO: An operator can change these numbers**
> On a self-hosted instance every limit above is an admin setting, not
a hard-coded constant. The values shown here are the shipped
defaults; the running instance reads its own settings, so a
self-hosted deployment can raise or lower any of them without
touching the code. See the

Administration

page.

> **INFO: There is no free trial of a paid plan**
> The free tier is the trial. It is not time-limited, it needs no
card, and it runs the same engine, so you can find out whether the
scanner is useful before any money changes hands.

> **WARNING: A refunded or disputed purchase is reversed**
> If a credit purchase is fully refunded or charged back, the credits
it bought are removed from the balance, floored at zero so a spent
balance cannot go negative. A partial refund is recorded but does
not remove credits. A refund that arrives before the credits do
stops them from being granted, and a dispute decided in your favour
gives back exactly the credits it took.

> **INFO: Cancelling never deletes anything**
> Your scans, findings, API keys, webhooks, schedules and team
memberships all survive a cancellation. You return to free-tier
limits, which means you cannot create more of the things the free
tier caps, but nothing you already have is removed. To delete your
data, use the account deletion and data-export controls described on
the

Account Security

page.

> **INFO: Where the policy lives**
> The refund position is stated on the pricing page and repeated in
the cancellation dialog. Payment processing, card handling and what
billing data is retained are covered in the

privacy policy

.

> **WARNING: Turning it off has a runtime half and a build-time half**
> The admin toggle takes effect for limit enforcement within the
settings cache window, with no redeploy. The user-interface half
(the pricing page, the nav link, upgrade prompts, the checkout
guards) and the Stripe client itself read the value compiled into
the build, so a deployment that should never show billing at all
wants CONFIG_BILLING_ENABLED=false set
before the build, not just the admin toggle flipped afterwards.

### Notes
- The detection engine is identical on every plan, down to the check IDs. Paying does not unlock checks or a better scanner; it raises volume limits and unlocks the collaboration and automation features in the table below. That is deliberate, and it is why the free tier is worth using on its own.
- Two things are billed separately from your plan. Your plan is a monthly or yearly subscription. Credits are one-off purchases that top up three specific metered features (AI, repo review, live browser sessions) once that plan&rsquo;s included allowance for the period is spent. You never need credits to scan.
- Scan history retention is unlimited on every plan, including free. Dropping to a lower plan does not delete scans, keys, webhooks, or schedules you already have: it stops you creating new ones past the lower plan&rsquo;s limit. The over-limit check runs at creation time, not as a sweep over what exists.
- &ldquo;Unlimited&rdquo; in that table is the -1 sentinel the code uses, and &ldquo;Not included&rdquo; is 0. The AI, repo-review and live-browser rows are deliberately finite on every plan, including the top one: those three run on metered third-party capacity rather than our own compute, so no tier is an unbounded budget. Bringing your own AI key bypasses the two token caps entirely instead of raising them, which is covered on the AI Features page.
- Every paid plan is sold on both intervals: purchasable products in total. Yearly is % cheaper than twelve monthly payments of the same plan. The limits are identical either way; the interval only changes when you are charged.
- On a self-hosted instance every limit above is an admin setting, not a hard-coded constant. The values shown here are the shipped defaults; the running instance reads its own settings, so a self-hosted deployment can raise or lower any of them without touching the code. See the Administration page.
- Pick a plan on /pricing and choose monthly or yearly. That takes you to a checkout page which collects payment through Stripe; card details are entered in Stripe&rsquo;s own hosted fields and never reach our servers. The new limits apply as soon as Stripe confirms the payment.
- Moving between paid plans switches the subscription you already have, on the card already on file. A higher plan, or a different billing period, charges the prorated difference to that card straight away, and the new plan starts once that charge goes through; if it is declined, you stay on the plan you had. A lower plan on the same billing period charges nothing at the time: the unused part of the period comes off your next invoice. Invoices, receipts, and your saved payment method live in the Stripe billing portal, reachable from Profile &rarr; Billing under &ldquo;Manage billing&rdquo;.
- The free tier is the trial. It is not time-limited, it needs no card, and it runs the same engine, so you can find out whether the scanner is useful before any money changes hands.
- Three features meter usage because each one costs real money per call to a third party. Each has an allowance included with your plan, and each has a matching credit balance you can top up. Credits are spent only after the included allowance for that period is gone, they are a one-off purchase rather than a subscription, and they do not expire with the billing period.

## cli
Route: /docs/cli

### Sections
- **Overview** (`#overview`)
- **Install** (`#install`)
- **Usage** (`#usage`)
- **Options** (`#options`)
- **Exit codes** (`#exit-codes`)
- **Incomplete scans** (`#incomplete`)
- **JSON output** (`#json`)
- **Rate limits and stopping** (`#limits`)
- **CI example** (`#ci`)

### Callouts
> **INFO: It is the scan API underneath**
> Every flag maps to the same POST /api/v3/scan
the rest of these docs cover, so anything the CLI does you can also do
with a raw request. Authentication is the same Bearer API key.

### Notes
- The vulnradar CLI wraps the scan API: it starts a scan, polls until it finishes, prints a summary, and exits non-zero when the finding counts go over the limits you set. That exit code is the whole point: drop it into a pipeline step and a regression fails the build.
- The CLI is on npm as vulnradar. npx needs no install at all, which is usually what you want in CI:
- For a permanent command on your PATH:
- It needs Node 22.12 or newer (its package.json declares engines.node >=22.12.0, the first Node 22 release where the JSON import it reads its own version with is stable), and has no dependencies of its own.
- Only needed to work on the CLI itself, or to run a change that is not released yet:
- Or run the entrypoint directly with node vulnradar.mjs scan <url>, no install at all.
- Pass your key with --api-key or the VULNRADAR_TOKEN environment variable. Create the key under Profile > Developer > API Keys. Prefer the variable in CI so the key never lands in shell history or logs. --api-base has the same env form, VULNRADAR_API_BASE, so a self-hosted CI does not repeat the flag on every invocation. An explicit flag beats the variable in both cases.
- A site with two high findings and a limit of zero. The scan prints one line each time it moves on, then the counts. The reason it failed goes to stderr, and the exit code is what a pipeline reads:
- A report that cannot be fetched or written fails the run with 2, but never hides a failed gate: that still exits 1. An incomplete scan ( 3) outranks a failed report.
- The thresholds judge the scan's findings, leaving out the ones you marked a false positive. The dashboard and every report hide them, so a run that failed on one would fail with nothing visible to fix. The CLI prints how many it left out, and --include-suppressed counts them. Accepted-risk and won't-fix findings are always counted. A completed scan whose result has no summary is an error ( 2), not zero findings. With no findings list, so is a summary count that is not a whole number of fewer than ten digits, such as 2.5, -1 or "3", as in the GitHub Action and the GitLab template.

### Code examples
```bash
VULNRADAR_TOKEN=vr_live_... npx vulnradar scan https://example.com --max-high 0
```

```text
git clone https://github.com/<value>.git
cd vulnradar-cli
npm install -g .
```

```json
Not checked: The page itself: the scanner could not fetch it, so only the checks that never read a page ran
Page unreachable: <the reason>
```

```yaml
npx vulnradar scan https://example.com --json > result.json
status=$?
jq -r '.findings[]? | select(.suppressed != true) | [.severity, .id, .title] | @tsv' result.json
exit $status
```

```text
npm i -g vulnradar
vulnradar scan https://example.com --api-key vr_live_...
```

```text
vulnradar scan <url> [options]
```

```text
$ VULNRADAR_TOKEN=vr_live_... npx vulnradar scan https://example.com --max-high 0
Started scan 4821 for https://example.com
Scanning: headers (3/18)
Scanning: dns (11/18)
Scan complete: critical=0 high=2 medium=1 low=0 total=3
2 high finding(s) exceed the max of 0
$ echo $?
1
```

```text
{
  "ok": false,
  "error": "Scan failed: Could not reach the target. [target_unreachable]",
  "scanId": 4821,
  "failureKind": "target_unreachable"
}
```

## github
Route: /docs/github

# GitHub Scanning
Runs the secret scan and AI code review against a connected repo's source. Session only.

### Sections
- **Overview** (`#overview`)
- **How a scan runs** (`#how-it-works`)
- **Connecting GitHub** (`#connect`)
- **Running a scan** (`#running`)
- **Credits and token budgets** (`#budgets`)
- **Filing findings as an issue** (`#filing-issues`)
- **Privacy and limits** (`#privacy`)
- **API endpoints** (`#endpoints`)

### Callouts
> **INFO: Session only, no API key**
> Everything here requires a logged-in session. There is no Bearer-key
path for GitHub scanning yet, unlike the URL scan API. Requests
without a session return 401.

> **INFO: .env files are not auto-cleared**
> A committed .env or
.env.example is not skipped by filename.
Instead, obvious placeholder values on
KEY=VALUE lines (
your_key_here,
changeme,
postgres://user:password@localhost/db,
and similar) are redacted before the detectors see them. A
real-looking value on the same line still fires. Detection follows
the shape of the value, not the filename.

> **WARNING: No AI endpoint, no AI findings**
> If no AI provider is resolved (the server has none configured and
you have not connected your own key), the AI pass is skipped
cleanly: the secret findings still return and the response reports
aiReviewSkipped: true. AI calls resolve
your own configured endpoint first and fall back to {APP_NAME}
's server endpoint.

> **SUCCESS: Bring your own AI key**
> Connect your own AI provider key in Profile > AI settings and the
per-window cap is bypassed entirely, because those calls cost
{APP_NAME} nothing. The per-run token ceiling below still applies.

### Notes
- The GitHub scanner is a separate scanning mode from the live-URL scanner. Instead of fetching a website and inspecting its HTTP responses, it authenticates as your connected GitHub account, lists a repo's files, fetches the text ones, and reviews the source itself. Two passes run over that source: a deterministic secret scan that reuses the URL scanner's credential detectors verbatim, and an AI pass that reads whole files looking for injection, weak crypto, auth logic mistakes, and secrets the patterns missed.
- Everything here requires a logged-in session. There is no Bearer-key path for GitHub scanning yet, unlike the URL scan API. Requests without a session return 401.
- The whole flow lives on /repos: connect an account, curate a working set of repos, scan one, read the findings, and file an issue. The sections below map each step to the endpoint behind it.
- POST /api/v3/scan/github runs the pipeline in order and stops at the first gate that fails. An empty repo, or one with no scannable files, is rejected before any AI token is spent. An oversized repo is not rejected: every file that fits the file caps below is pattern-scanned, the AI review covers as much as the per-run ceiling and your allowance admit, and the result says how much. The free plan is the one exception, when no file fits a single AI batch (see the planning step below).
- Filtering happens on tree metadata alone, before any content is fetched, so it is cheap enough to run as a gate. Directory segments like node_modules, vendor, dist, build, .next, target, and venv are skipped, as are binary-looking extensions (images, fonts, archives, compiled artifacts) and, deliberately, .lock and .map files. Anything not recognized as binary is fetched and only then size-checked, so an unusual-but-valid text extension is not silently dropped.
- Three caps bound cost and abuse. They are runtime settings an admin can retune, shipped at:
- When a cap cuts the list short, the scan still runs on what fit and the response reports filesSkippedByCaps: true.
- The secret pass runs every detector from the URL scanner's secrets-extended check set against each file's raw text. Those detectors already ignore the URL and headers and only read the body, so they run unmodified against source. Findings come back with confidence 70, detection method Source file pattern matching, and a location.file instead of a URL.
- A committed .env or .env.example is not skipped by filename. Instead, obvious placeholder values on KEY=VALUE lines ( your_key_here, changeme, postgres://user:password@localhost/db, and similar) are redacted before the detectors see them. A real-looking value on the same line still fires. Detection follows the shape of the value, not the filename.
- Line numbers are not populated on secret findings: the shared detectors return an evidence string, not a match position.

## reports
Route: /docs/reports

### Sections
- **Overview** (`#overview`)
- **The report endpoint** (`#endpoint`)
- **Report formats** (`#formats`)
- **Access control** (`#access`)
- **SARIF and CI** (`#sarif`)
- **Compliance crosswalk** (`#compliance`)
- **What the crosswalk is not** (`#caveats`)

### Callouts
> **INFO: You need a completed scan id first**
> This endpoint reports on a scan that already ran. Start one with
POST /scan, poll
GET /scan/status/{"{id}"} until it is
completed, then feed that id here. See
the

API reference

for the scan and polling flow.

> **INFO: Re-imports deduplicate**
> Both tools key on the SARIF
partialFingerprints described above, so
importing a later scan of the same target updates the existing
findings and closes the ones that are gone, rather than piling up
duplicates. Import on a schedule and the manager shows the trend
on its own.

> **WARNING: Guidance, not a compliance determination**
> The crosswalk is indicative. It points an engineer or a reviewer at
the requirements a finding is relevant to; it does not make a site
compliant and it is not an audit, certification, or attestation. The
report says exactly this in a disclaimer at the top of its output.

### Notes
- stores each scan once and renders reports from it on demand. The in-app export menu on a scan runs the report generators client-side; the same generators are exposed over one HTTP endpoint so a pipeline or a script can fetch the exact same output with a Bearer key. There is no separate "report" object to create or poll: you already have a scan id, so you already have every report.
- The endpoint lives under /api/v3/ like the rest of the v3 API . Pick a format with the format query parameter; the response is a file download, not a JSON envelope, so pipe it to a file or hand it straight to whatever consumes it.
- One GET, authenticated exactly like GET /history/"}. The format parameter selects the generator; the response headers tell you what came back.
- What a false positive mark does, and how it differs from accepted risk and won't fix, is on Triage & Remediation .
- outputs off the one endpoint. md and markdown are the same generator under two names; everything else is distinct.
- The report inherits the scan's access model, so there is nothing new to authorise. A caller who can read the scan can pull any format of its report; a caller who cannot gets the same 404 the scan itself returns.
- SARIF is the format worth wiring up first. The export is SARIF 2.1.0, the JSON schema GitHub Code Scanning consumes natively. Critical and high map to level: error, medium to warning, low and info to note.
- Each result's ruleId and partialFingerprints.vulnradarFindingId are equal to the finding id: the check id, two dashes, and a short hash of the scanned URL. The check id is the part before the double dash, and it has its own page in the check catalogue . Re-running the scan updates the same alert instead of opening a duplicate, and the same check on another URL is a separate alert. To filter by check, match the ruleId prefix, for example hsts-missing--.
- security-severity is a CVSS 3.1 base score from a representative vector for the finding's severity, category and detection method, not a per-instance assessment.
- The GitHub Action writes the SARIF file for you and names it in its sarif-file output, so the workflow only has to hand that to the official upload action. Store the key as a repo secret and give the job the security-events: write permission. The findings appear on the Security tab, annotated against the target.

### Code examples
```yaml
jobs:
  vulnradar:
    runs-on: ubuntu-latest
    # A scan finishes in minutes; this stops a stuck one holding a runner.
    timeout-minutes: 15
    permissions:
      contents: read
      security-events: write # only for the upload step
    steps:
      - name: "Scan with <value>"
        id: vulnradar
        uses: <value>/.github/actions/scan-gate@v<value> # pinned to this release
        with:
          url: https://your-staging-url.com
          api-key: \<value>}

      - name: Upload to code scanning
        # always(), so the findings still arrive when the gate fails the job.
        if: \<value>}
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: \<value>}
```

```bash
curl -sS "<value>/api/v3/history/123/report?format=sarif" \\
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \\
  -o vulnradar.sarif
```

```bash
curl -sS "<value>/api/v3/history/123/report?format=sarif" \\
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \\
  -o vulnradar.sarif

curl -sS -X POST "$DD_URL/api/v2/import-scan/" \\
  -H "Authorization: Token $DD_TOKEN" \\
  -F "scan_type=SARIF" \\
  -F "engagement=$DD_ENGAGEMENT_ID" \\
  -F "file=@vulnradar.sarif"
```

```bash
curl -sS "<value>/api/v3/history/123/report?format=compliance" \\
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \\
  -o vulnradar-compliance.md
```

## scanning
Route: /docs/scanning

### Sections
- **Quick, Deep and Bulk** (`#modes`)
- **Options on the scan form** (`#options`)
- **What the result panels show** (`#panels`)
- **Scanning behind a login** (`#authentication`)
- **Importing targets from an API spec** (`#spec-import`)

### Callouts
> **INFO: The Bulk limit still applies**
> Imported URLs land in the same list as ones you typed, so your
plan's URLs per bulk scan is the real ceiling on how many run.
Trim the list if an import takes you over it.

### Notes
- The numbers for each limit are on Plans and Billing . Every URL in a Deep or Bulk scan uses the same engine as a Quick scan. If a scan fails or comes back empty, start with Troubleshooting Scans ; once you have findings, Triage & Remediation is what happens next.
- The findings list is the report. The panels around it are the evidence about the host, and a panel with nothing to show does not appear.
- Open Sign in first on the scan form to scan a page as a logged-in user. Login details are used for that one scan and never stored: the form clears them the moment you submit. The result can include what only a logged-in user sees, so adding a login turns on Keep this scan private whatever your account default is. Turn it off yourself only if you mean to publish the result.
- A signed-in Quick scan does not take a screenshot or sweep ports, because the authenticated scan path has neither.
- On the Bulk tab, Import spec reads an OpenAPI 3, Swagger 2 or Postman collection and adds the URLs it declares to your list. They are merged in, so you can import more than one spec or add URLs by hand, and you still press Scan yourself.
- Imported URLs land in the same list as ones you typed, so your plan's URLs per bulk scan is the real ceiling on how many run. Trim the list if an import takes you over it.

## scheduled-scans
Route: /docs/scheduled-scans

### Sections
- **Overview** (`#overview`)
- **Creating a schedule** (`#create`)
- **Frequencies and plan limits** (`#frequencies`)
- **Time of day and timezones** (`#timezone`)
- **Where results go** (`#delivery`)
- **Pausing, teams, and auto-disable** (`#control`)
- **The schedules API** (`#api`)
- **How runs are triggered** (`#worker`)
- **Bulk scanning** (`#bulk`)

### Callouts
> **INFO: This runs in a long-lived deployment**
> The worker is an in-process poller, the same pattern as the periodic
database cleanup job. It only runs in a persistent Node or Docker
deployment. A serverless target has no process to poll, so schedules
will sit due and never fire there. The feature can also be turned
off entirely per deployment with
FEATURE_SCHEDULED_SCANS, in which case
POST /schedules returns
403.

> **WARNING: Schedules share your quota**
> Every scheduled run spends one scan from your daily allowance
(resets 00:00 UTC) and needs a free concurrent-scan slot. If you are
over quota or all slots are busy, that run is skipped and the
schedule tries again at its next slot; nothing is emailed. Rule of
thumb: runs per day = sum over schedules of (24 hourly, 4 for
6hourly, 1 daily); keep it under your plan's scans per day,
with headroom for manual scans.

> **INFO: Self-hosted with billing off**
> When BILLING_ENABLED is false, every plan
gate here is lifted: no count cap and every frequency unlocked,
the same way each other plan-gated feature behaves on a
self-hosted deployment. Staff accounts are treated as Pro
Supporter, not unlimited.

> **INFO: Runs land near the slot, not on the second**
> Each schedule gets a small, deterministic per-schedule jitter added
to its next run: up to 25% of the interval, capped at 59 minutes,
and capped at 15 minutes for hourly. That is what keeps a wave of
same-cadence schedules from all firing in the same tick. Combined
with the polling interval, expect a run close to its slot rather
than to the exact minute.

> **INFO: A one-off failure never disables a schedule**
> A run that throws for a transient reason (a database hiccup, the
scan engine erroring) is logged and rescheduled at the normal
cadence. Only a failed safety check disables a schedule.

> **INFO: Poll interval, claim limit, and concurrency are tunable**
> The poll interval, the number of rows claimed per tick, and the
batch concurrency are all admin settings, so an operator can dial
the worker up or down for their deployment without a code change.

> **INFO: Bulk plus scheduled**
> The two compose: bulk-scan a list once to find out which of your
sites need attention, then put a schedule on the handful that
matter. A schedule per site is far cheaper on quota than
re-submitting a large batch every day.

### Notes
- A scheduled scan is a stored URL plus a cadence. A background worker wakes up on a short interval, finds the schedules that are due, and runs each one through the exact same scan path a manual scan takes. The result is a normal entry in your scan history, tagged with a scheduled source, so everything that reads a scan (the history view, reports, the diff against the previous run) works on it unchanged.
- The point is regression detection you do not have to remember. Set a production URL to re-scan daily and you get told when a new critical or high finding appears, when a header you fixed comes back, or when the target starts failing safety checks, all without opening the app. Manage schedules in the app under /profile in the Developer tab, or over the /api/v3/schedules endpoints below.
- The worker is an in-process poller, the same pattern as the periodic database cleanup job. It only runs in a persistent Node or Docker deployment. A serverless target has no process to poll, so schedules will sit due and never fire there. The feature can also be turned off entirely per deployment with FEATURE_SCHEDULED_SCANS, in which case POST /schedules returns 403.
- In the app, open /profile, go to the Developer tab, and pick Scheduled Scans. Paste a URL, choose a frequency, and set the time of day (and day of week or month, when the frequency needs one). The pickers are in your local time; the browser converts them to UTC once before sending.
- Prefer the API? The same create call is one POST, documented under The schedules API below. It is session-authenticated, so it runs with your logged-in session cookie, not a Bearer key.
- Five cadences. The two sub-daily ones are gated by plan tier, because an hourly schedule is up to 24 times the scan volume of a daily one. The other three carry no extra frequency gate beyond being able to schedule at all.
- Every scheduled run spends one scan from your daily allowance (resets 00:00 UTC) and needs a free concurrent-scan slot. If you are over quota or all slots are busy, that run is skipped and the schedule tries again at its next slot; nothing is emailed. Rule of thumb: runs per day = sum over schedules of (24 hourly, 4 for 6hourly, 1 daily); keep it under your plan's scans per day, with headroom for manual scans.
- Separate from the frequency gate, each plan caps how many schedules you can have at once. The count is enforced on create against the schedules you personally own. These are the shipped defaults; an admin can retune them live, where -1 means unlimited and 0 disables scheduling on that plan.
- When BILLING_ENABLED is false, every plan gate here is lifted: no count cap and every frequency unlocked, the same way each other plan-gated feature behaves on a self-hosted deployment. Staff accounts are treated as Pro Supporter, not unlimited.
- The frequency gate is re-checked at run time, not just at creation. If your plan drops below what a sub-daily schedule needs, the worker defers that run and reschedules it at its normal cadence instead of deleting or disabling it. Re-upgrade and the next occurrence simply runs again.

## sharing
Route: /docs/sharing

# Sharing & Public Pages
A completed scan does not have to stay in your history. Hand someone a read-only link, list it in a public directory, publish a stable per-host report, drop a live badge in a README, or diff two runs to show what changed. Every surface reads the same stored scan, and every one has an explicit privacy boundary drawn in code.

### Sections
- **Who can see what** (`#who-can-see`)
- **Overview** (`#overview`)
- **Sharing a scan** (`#share-links`)
- **The Public Scans directory** (`#public-scans`)
- **What a viewer can see** (`#redaction`)
- **Per-host reports** (`#host-reports`)
- **Assets and attack surface** (`#assets`)
- **Verified domains and site-owner controls** (`#domain-owner-controls`)
- **Security badges** (`#badges`)
- **Comparing two scans** (`#compare`)

### Callouts
> **INFO: Directory rate limit**
> The directory API is unauthenticated, so there is no session or
key to throttle against. It is limited per IP to 60 requests a
minute; over that returns a 429 with a
Retry-After header.

> **WARNING: Redaction only happens for a foreign badge scan**
> There is exactly one path where {APP_NAME} redacts. A live security
badge set to global
scope can resolve to a public scan someone else ran. That
person never consented to being named just because a stranger's
badge picked up their scan, so for a foreign scan the viewer shows
only the aggregate findings: the note is blanked, the identity
becomes "Community scan" with no avatar and a plain user
role, and profile badges are skipped. A per-scan share link you
create for your own scan redacts nothing.

> **INFO: It never reflects a private scan**
> Every writer of the reputation cache skips a non-public scan, and
flipping a scan from public to private deletes its cached row
outright. An authenticated scan lands here only when its own request
asks for that, which on the scan form means you switched Keep this
scan private off after adding a login. A host nobody has publicly
scanned comes back as known: false, and a
bare IP is rejected as an invalid hostname.

> **WARNING: A staff block cannot be lifted here**
> If staff blocked the domain, Manage shows the block with no way to
lift it, and DELETE /domains/{"{id}"}/block
answers 409. Proving you own a domain is
not an answer to why staff stopped it being scanned, so open a
support ticket if you think it is a mistake.

> **INFO: Global scope keeps other people private**
> When a global badge resolves to a scan you did not run, only the
findings summary is shown. That scan's notes and the identity
of whoever ran it stay private, and the public gate (
is_public = true) means a stranger's
private or authenticated scan can never be pulled in this way.

### Notes
- stores each scan once. The public-facing surfaces are different views over that one row, each gated by its own flag on the scan_history record. Two flags do most of the work, and they are deliberately independent of each other:
- Everything below is one of those views. Creating and revoking share links, listing them, and building badges are all session-only actions, the same as webhooks: a logged-in user, never a Bearer API key. The read-only viewer pages, the directory, and the host report need no account at all.
- "Share this scan" issues a 64-character token and returns a link to /shared/<token>. Anyone with the link reads the full report without logging in. The token is stored as a SHA-256 hash (share_token_hash, added in migration 3.1.0), so the plaintext is never compared directly in the database.
- A link can expire after 7, 30, or 90 days, or never (the default). Any other value is a 400. An expired link is excluded from the viewer lookup entirely, exactly like a revoked one, so its findings never reach a response for even one request. Revoking a link (DELETE on the share route, or the Revoke action on the Shared reports page) sets share_token back to null, and the link stops working immediately for everyone who already has it.
- Re-sharing a scan that still has a live token returns the same token, so a link you already handed out stays valid. Only once a token has actually lapsed does the next share replace it with a fresh one.
- Publishing or revoking a share is a write action scoped to the scan's own team. The scan's owner can always do it; a teammate can only when the team resource-access check grants write on that scan. For a private personal scan there is no team, so the owner is the only one who can share it. Anyone else, including a team admin reaching for a teammate's private personal scan, gets a generic 404. The endpoint never confirms a scan exists to someone who cannot manage it.
- The Shared reports page lists every one of your links that still works (expired ones are filtered out the same way the viewer excludes them). Each row can open the share modal, toggle its public listing, or revoke it.
- The Public Scans directory is an unauthenticated, paginated, most-recent-first list of scans someone chose to make discoverable. Each entry links straight to its read-only report. A row appears only when all three conditions hold on the underlying scan.
- After creation, the listing status only changes through the explicit per-share toggle in the Shared reports row menu. That toggle requires an active share link (a scan with no link returns 400) and is scoped to the same owner or team-write check as sharing itself.
- The directory API is unauthenticated, so there is no session or key to throttle against. It is limited per IP to 60 requests a minute; over that returns a 429 with a Retry-After header.

### Code examples
```text
<a href="<value>/shared/YOUR_TOKEN" target="_blank" rel="noopener noreferrer" style="display: inline-block;"><img src="<value>/api/v3/badge/YOUR_TOKEN" alt="Secured by <value>" style="border: 0;"/></a>
```

```text
[![Secured by <value>](<value>/api/v3/badge/YOUR_TOKEN)](<value>/shared/YOUR_TOKEN)
```

## teams
Route: /docs/teams

### Sections
- **Overview** (`#overview`)
- **Creating a Team** (`#creating`)
- **Plan Limits** (`#plan-limits`)
- **Roles and Permissions** (`#roles`)
- **Invitations** (`#invitations`)
- **Sharing Scans** (`#sharing`)
- **Webhooks and Domains** (`#team-resources`)
- **API Endpoints** (`#endpoints`)

### Callouts
> **INFO: Team roles are not staff roles**
> A member's team role (owner, admin, manager, operator, member,
viewer) is completely separate from their account-level staff role (
user, support,
moderator, admin,
super_admin, and the specialist tiers) that
governs the /admin panel. The members list
surfaces a person's staff role as a badge, but it grants no team
capability: being a site admin does not make you a team admin, and
vice versa.

### Notes
- A team is a group of accounts that can see each other's scans once those scans are shared into the team. Exactly one account is the owner (set at creation, never handed out by invite), and every other member joins through an emailed or in-app invitation. Membership attaches to an account, not an email address alone, so accepting an invite requires being signed in as the account the invite was sent to.
- The whole feature is gated behind the FEATURE_TEAMS flag. When it is off, the create endpoint returns 403 and no team routes do anything useful.
- POST /api/v3/teams with a name (2 to MAX_TEAM_NAME_LENGTH, 255 by default). The creator is inserted as the sole owner in the same transaction, and a URL slug is generated from the name plus a short timestamp suffix.
- Two independent caps apply, and both are read from the owner's plan, not the plan of whoever is doing the inviting: how many teams an account may own, and how many seats a team may hold. A seat is one member plus one pending, unexpired invite, so outstanding invites count against the cap until they are accepted, declined, or expire.
- There are team roles. They are built from four underlying capabilities: manage_team (rename the team), manage_members (invite, remove, change roles), manage_scans (create and edit team-scoped scans), and view_reports (read shared reports), plus the owner-only delete_team. Every role holds view_reports.
- Manager and operator are deliberate opposites: a manager handles people and settings but does not run scans, while an operator runs scans and adjusts settings but does not handle onboarding. That is why the roles are not a single ladder.
- Because the roles are a partial order rather than a strict ranking, a caller may only invite, promote, demote, or remove someone at a role whose permission set is a subset of the caller's own (the canAssignTeamRole check). Without it, a manager (who has manage_members but not manage_scans) could promote someone to admin and hand out a capability the manager itself lacks, or evict a higher-privileged admin. The owner holds every permission, so the owner can act on any role; the owner's own role can never be changed or removed through the member routes.
- POST /api/v3/teams/members with sends an invite. role defaults to viewer and may be any role except owner. The caller needs manage_members, the role ceiling applies, and the request is rate-limited per user to stop invite spam from a compromised account.
- Both accept paths go through POST /api/v3/teams/accept-invite and both require a signed-in session:
- Either way, the accept enforces that the signed-in account's email matches the invite's email (a 403 otherwise, so a guessed inviteId is useless), that the invite has not expired (400), and that you are not already a member (400). List your own pending invites with GET /api/v3/teams/invitations, and decline one with DELETE /api/v3/teams/invitations (scoped to your own email).

### Code examples
```text
// POST /api/v3/teams
{ "name": "Platform Security" }

// 200
{
  "team": {
    "id": 42,
    "name": "Platform Security",
    "slug": "platform-security-lq9f3k",
    "role": "owner",
    "member_count": 1,
    "created_at": "2026-08-24T15:30:00.000Z"
  }
}
```

## triage
Route: /docs/triage

### Sections
- **Overview** (`#overview`)
- **Remediation tracking** (`#remediation`)
- **False positives** (`#false-positives`)
- **Support tickets** (`#tickets`)

### Callouts
> **INFO: The freshest value wins**
> The control seeds from the status the server attached to the
finding, then re-confirms against the API on open, so a change
made in another tab or session shows up rather than being silently
overwritten.

> **WARNING: Remediation is a personal checklist, not a team task board**
> Status, notes and assignees are visible only to you, and whoever you
name as assignee is not notified. To hand a finding to someone,
share the scan with the team and put their name in the scan's
note, or use a support ticket or a webhook.

> **WARNING: Bulk is deliberately conservative**
> Status is always applied. Assignee and due date are applied only
when you actually set them in the dialog, so a bulk "mark
fixed" does not wipe assignees or dates you set on individual
findings. The per-finding note is never touched by a bulk action.
Setting the bulk status to Open clears each selected row, exactly
like the single-finding control.

> **INFO: Per-user reply rate limit**
> Because every reply emails the other party, replies are rate
limited per user (not per IP, since a reply is always
authenticated) on the standard API budget. Hit it and the reply
returns a 429 telling you how long to wait. Opening tickets is
bounded separately by the 20-open-tickets cap.

### Notes
- splits the after-scan workflow into two things a scan report cannot do for you. The first is deciding what to do about each finding and remembering that decision: remediation tracking. The second is asking a human when a scan alone is not enough: support tickets. Both are private to you: remediation is per-user and never appears on a shared or public view of a scan, and a ticket is visible only to you, staff, and any teammate you explicitly loop in.
- Remediation tracking is separate from the accuracy feedback on a finding (confirmed, false positive, not applicable). That feedback tunes the global detection confidence model; remediation records what you have done about the finding and nothing else. The two controls sit next to each other on an open finding but never touch the same data. What each verdict changes is under False positives .
- The HTTP endpoints below live under /api/v3/, the same base as the rest of the app. The support ticket UI lives on the Contact page under the Support Ticket option.
- Open any finding on your own scan and you get a Your remediation tracking control: a status, and once the status leaves Open, a note, an assignee, and a due date. It is stored per finding, per user, and it is remembered the next time you scan the same target.
- Five states, in the order they appear in the control. Open is the default and is never stored as a row; the other four persist.
- Once a finding is anything other than Open, the control offers Add details, or Edit details once something is saved. It opens a dialog with three optional fields:
- The control seeds from the status the server attached to the finding, then re-confirms against the API on open, so a change made in another tab or session shows up rather than being silently overwritten.
- This is the part that makes tracking worth doing. A remediation row is keyed on the finding, not on the scan that surfaced it. The finding id is deterministic: the same check firing against the same URL always produces the same id, which is the same identity the compare, diff, and regression-alert features already rely on.
- So a finding you marked fixed on Monday still reads fixed when you rescan the same host on Friday, even though that is a brand new scan row. The status is attached only on the owner's own result-load paths (scan status and history); the public /shared/[token] and /host/[hostname] views never read it, so your private tracking never leaks onto a link you share. If the underlying table has not been migrated yet, the read fails soft to an empty map and the result page still loads.
- Setting one finding at a time is fine for a couple of them, but a fresh scan can surface dozens. The findings list on your own scan has an opt-in Select mode: the list stays clean (no checkboxes) until you turn it on, and only then do row checkboxes and a sticky bulk bar appear. The bar holds the count, Set status and Cancel. Set status opens a dialog: pick a status, optionally an assignee and a due date, and apply it to everything you selected, up to 200 findings per request.

### Code examples
```json
finding_id = <checkId>--<fnvHash(scannedUrl)>

// Deterministic: the same check against the same URL always
// yields the same id, so a remediation row is keyed on the
// finding, not on the scan_history row that surfaced it.
remediation key = (user_id, finding_id, finding_url)
```

```text
// POST /api/v3/scan/remediation/bulk
{
  "items": [
    { "findingId": "hsts-missing--9f2c1a", "findingUrl": "https://example.com" },
    { "findingId": "csp-missing--9f2c1a",  "findingUrl": "https://example.com" }
  ],
  "status": "in_progress",
  "assignee": "alex"
}
```

## troubleshooting
Route: /docs/troubleshooting

# Troubleshooting Scans
A scan that failed, timed out, was refused, or came back with nothing. What each outcome actually means, which of them are the target's behaviour rather than a bug, and what to do next.

### Sections
- **What each scan status means** (`#statuses`)
- **Failure messages, and what to do** (`#errors`)
- **Timeouts** (`#timeouts`)
- **Targets we refuse to scan** (`#blocked`)
- **Recognising scanner traffic** (`#recognising-traffic`)
- **A scan with no findings** (`#zero-findings`)
- **Partial results** (`#incomplete`)
- **robots.txt and crawling** (`#robots`)
- **Does a failed scan cost quota** (`#quota`)
- **Still stuck** (`#still-stuck`)

### Callouts
> **INFO: A scan interrupted by a restart**
> If the server restarts mid-scan, the scan cannot resume: nothing was
saved yet. On the next boot, any scan left in progress past a grace
period is marked failed with
Scan interrupted by a server restart. Please run it again.
A scan that goes quiet while the server stays up is closed the same
way by a sweep that runs every few minutes, and says

The scan stopped responding and was closed. Please run it again.

instead, because no restart happened. Running it again is the fix
for both, and neither is a sign of a problem with the target.

> **INFO: A page that cannot be fetched**
> If the page itself will not load (the connection is refused, the
request times out, the certificate is rejected, or the site
redirects to another host) the scan still completes. DNS, the TLS
handshake and reputation never read the page, so they run and
report. The result lists
the page as not checked
and drops the engine confidence figure, so a short report here means
the page was out of reach and not that it was clean.

> **INFO: Retrying**
> The scanning screen&rsquo;s Try again keeps every
option you chose (mode, check families, screenshot, port scan) and
re-runs the same scan. Rescanning from your history is a plain
rescan of the URL with default options, so if you need the same
configuration, start it from the scan form instead.

> **WARNING: A whole-scan timeout usually means the target is slow, not that the scan was too big**
> The checks run in parallel, so a typical scan finishes in seconds.
Hitting a five-minute ceiling almost always means individual
requests to the target are each taking many seconds, which is worth
knowing about the site in its own right. Try a Quick scan first to
confirm the host responds at all.

> **WARNING: A User-Agent proves nothing**
> Anyone can send this string, so use it to filter logs or let scans
through, never as proof a request came from {APP_NAME}. The hosted
service does not publish its scan IP addresses, so there is no IP
allowlist to add; a self-hosted instance scans from your own
address. The port sweep opens raw TCP connections and sends no
User-Agent at all, which is one reason it needs a verified domain.

> **WARNING: A WAF can make a site look clean**
> If a firewall or bot-protection layer answers instead of your
application, the scan completes successfully against the block page,
not your site. The tell is a very short report with an unexpected
status code or a tiny response body. Let

the scanner&rsquo;s User-Agent

through, or scan from a self-hosted instance inside your perimeter.

> **INFO: A crawl that finds nothing at all**
> If discovery turns up no scannable pages, the crawl stops with a
message saying so: the site may block automated crawling or have no
internal links to follow. A single-page app that renders its
navigation only in JavaScript is the most common case. Scan the
individual URLs instead.

### Notes
- Every scan is a row with one of four statuses. Two are in progress and two are final, and a scan that has reached a final status never moves again: if a scan is marked failed by the timeout watchdog and the work later finishes anyway, it stays failed.
- If the server restarts mid-scan, the scan cannot resume: nothing was saved yet. On the next boot, any scan left in progress past a grace period is marked failed with Scan interrupted by a server restart. Please run it again. A scan that goes quiet while the server stays up is closed the same way by a sweep that runs every few minutes, and says The scan stopped responding and was closed. Please run it again. instead, because no restart happened. Running it again is the fix for both, and neither is a sign of a problem with the target.
- Failure reasons are deliberately normalised before you see them: the raw error can contain internal detail, so it is classified into one of a small set of messages. Each failed scan also records a kind (you cancelled it, a limit refused it, the target was the problem, the scanner broke), and the message follows the kind, so a database fault is never reported as your site timing out. Scans recorded before the kind existed may show an older wording for the same cause.
- If the page itself will not load (the connection is refused, the request times out, the certificate is rejected, or the site redirects to another host) the scan still completes. DNS, the TLS handshake and reputation never read the page, so they run and report. The result lists the page as not checked and drops the engine confidence figure, so a short report here means the page was out of reach and not that it was clean.
- The scanning screen&rsquo;s Try again keeps every option you chose (mode, check families, screenshot, port scan) and re-runs the same scan. Rescanning from your history is a plain rescan of the URL with default options, so if you need the same configuration, start it from the scan form instead.
- A watchdog gives every scan a hard ceiling, so a target that stalls cannot hold a slot open indefinitely. When it fires, in-flight requests are aborted and the scan is marked failed. The ceilings below are shipped defaults; on a self-hosted instance they are admin settings.
- Separately, each individual request has its own much shorter timeout. The defaults are seconds for a page fetch and seconds for a crawled page, and both are admin settings: an instance can raise them, up to and seconds, for slow targets. A request hitting the limit does not fail the scan: the affected group of checks is reported as incomplete and the rest of the scan continues. That includes the page fetch itself, which is then reported as not checked while the checks that never read a page run.
- The checks run in parallel, so a typical scan finishes in seconds. Hitting a five-minute ceiling almost always means individual requests to the target are each taking many seconds, which is worth knowing about the site in its own right. Try a Quick scan first to confirm the host responds at all.
- Some URLs are rejected before a scan starts. These come back immediately rather than after a wait, and they cost no daily quota.
- will not scan anything that resolves inside a private network. That covers literal private and loopback addresses, localhost and anything under .local, .internal or .lan, cloud metadata ranges, and any public hostname whose DNS answer points at a private address. The check is re-run on every redirect hop, so a public URL cannot redirect the scanner onto an internal one.

---

## Extraction summary (for debugging)

| Page | Hero | Sections | Callouts | Code tabs | Code blocks | Endpoints | Features | Paragraphs | Headings |
|---|---|---|---|---|---|---|---|---|---|
| `/docs` | ✓ | 5 | 0 | 0 | 1 | 0 | 0 | 9 | 1 |
| `/docs/setup` | - | 12 | 3 | 0 | 19 | 0 | 0 | 31 | 25 |
| `/docs/extension` | ✓ | 11 | 1 | 0 | 0 | 0 | 0 | 16 | 2 |
| `/docs/self-hosting` | - | 18 | 19 | 0 | 21 | 0 | 0 | 65 | 3 |
| `/docs/config` | - | 10 | 5 | 0 | 2 | 0 | 0 | 43 | 0 |
| `/docs/api` | - | 8 | 5 | 0 | 6 | 42 | 0 | 18 | 5 |
| `/docs/api/playground` | - | 2 | 1 | 0 | 0 | 0 | 0 | 3 | 0 |
| `/docs/webhooks` | ✓ | 8 | 0 | 0 | 5 | 0 | 0 | 18 | 6 |
| `/docs/rate-limits` | - | 6 | 6 | 0 | 4 | 0 | 0 | 11 | 3 |
| `/docs/architecture` | - | 5 | 1 | 0 | 2 | 0 | 0 | 9 | 0 |
| `/docs/developers` | - | 16 | 3 | 0 | 11 | 0 | 0 | 21 | 9 |
| `/docs/account-security` | - | 6 | 3 | 0 | 1 | 0 | 0 | 20 | 0 |
| `/docs/administration` | - | 12 | 8 | 0 | 0 | 0 | 0 | 39 | 0 |
| `/docs/ai` | - | 11 | 1 | 0 | 2 | 0 | 0 | 23 | 0 |
| `/docs/billing` | - | 8 | 7 | 0 | 0 | 0 | 0 | 21 | 0 |
| `/docs/cli` | - | 9 | 1 | 0 | 10 | 0 | 0 | 20 | 0 |
| `/docs/github` | ✓ | 8 | 4 | 0 | 0 | 0 | 0 | 23 | 0 |
| `/docs/reports` | - | 7 | 3 | 0 | 4 | 0 | 0 | 19 | 0 |
| `/docs/scanning` | - | 5 | 1 | 0 | 0 | 0 | 0 | 6 | 0 |
| `/docs/scheduled-scans` | - | 9 | 7 | 0 | 0 | 0 | 0 | 23 | 0 |
| `/docs/sharing` | ✓ | 10 | 5 | 0 | 2 | 0 | 0 | 30 | 0 |
| `/docs/teams` | - | 8 | 1 | 0 | 1 | 0 | 0 | 17 | 0 |
| `/docs/triage` | - | 4 | 4 | 0 | 2 | 0 | 0 | 24 | 0 |
| `/docs/troubleshooting` | ✓ | 10 | 7 | 0 | 0 | 0 | 0 | 27 | 0 |
