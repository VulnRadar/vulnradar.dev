# scripts/

CLI scripts for the VulnRadar dev workflow. Run with `npm run <name>`.

Everything is grouped by what it is FOR, one directory per purpose. Four
scripts sit at the top level instead, and only because their path is pinned
from outside `scripts/`: `build.mjs` is `npm run build` in `package.json`,
`backup-db.mjs` is spawned by literal path from
`lib/backup/run-backup.ts` (the admin Backup button) and checked by path in the
CI image smoke test, `restore-db.mjs` is its pair, and
`vitest-completeness-reporter.mjs` is named in `vitest.config.ts`. Moving any of
them means editing those files in the same change.

## Layout

```
scripts/
├── _lib/                          # Shared helpers (28 files). Highlights:
│   ├── _lib.mjs                   # Barrel that re-exports the rest
│   ├── _lib.output.mjs            # Colours, banner, section, log/info/success/warn/error
│   ├── _lib.prompts.mjs           # ask, askYesNo, askDanger, askExact
│   ├── _lib.db.mjs                # parseDbUrl, buildConnectionString, createPool, connect
│   ├── _lib.db-url.mjs            # DATABASE_URL parsing shared with the app
│   ├── _lib.env.mjs               # loadEnv, requireDatabaseUrl, ROOT
│   ├── _lib.schema.mjs            # getActualSchema, parseExpectedSchema, getDatabaseSummary
│   ├── _lib.schema-introspect.mjs # Live introspection of the connected database
│   ├── _lib.schema-parity.mjs     # Flattens lib/database/schema and parses the version
│   │                              # files, so the boot schema and the migration path
│   │                              # can be compared instead of trusted
│   ├── _lib.table-copy.mjs        # Which tables db:create copies, and in what FK order
│   ├── _lib.target.mjs            # listDatabases, chooseDatabase, formatDbTarget, formatDbHost
│   ├── _lib.meta.mjs              # getProjectMeta, formatBytes, formatDuration
│   ├── _lib.intro.mjs             # confirmIntro
│   ├── _lib.backup.mjs            # The pg_dump migrate.mjs takes into BACKUP_DIR/pre-migration before any DDL
│   ├── _lib.audit-event.mjs       # The audit row db:restore and db:migrate write, same columns as the app's
│   ├── _lib.corruption-orchestrator.mjs  # Drives every check-*.mjs below
│   ├── _lib.check-*.mjs           # cross-column, encrypted-columns, enums, fk-orphans,
│   │                              # json-shape, timestamps
│   ├── _lib.2fa-diagnostics.mjs   # What db:diagnose-2fa / db:repair-2fa act on
│   ├── _lib.2fa-crypto-mirror.mjs # Mirrors lib/auth crypto so scripts stay dependency-free
│   ├── _lib.2fa-hash-mirror.mjs
│   ├── _lib.app-enums.mjs         # Enum values mirrored from the app
│   └── _lib.encrypted-columns.mjs # Which columns are encrypted: what db:diagnose checks and db:rotate-key moves
│
├── maintenance/                   # Diagnose, repair, one-off data migrations
│   ├── db-diagnose.mjs            # Report data corruption (read-only)
│   ├── db-repair.mjs              # Apply what db-diagnose found (dry run by default)
│   ├── db-diagnose-2fa.mjs        # Report inconsistent 2FA rows (read-only)
│   ├── db-repair-2fa.mjs          # Fix only the rows db-diagnose-2fa proved corrupt
│   ├── db-repair-sequences.mjs    # Reset identity sequences after a restore
│   ├── db-rotate-key.mjs          # Re-encrypt what is still on the previous key (dry run by default)
│   ├── privatize-extension-scans.mjs # One-off: public API-key scans -> private (dry run first)
│   ├── mask-saved-secrets.mjs     # One-off: blank passwords and tokens in saved findings (dry run first)
│   ├── find-duplicate-ids.mjs     # Repo check: duplicate check IDs (run by hand)
│   ├── move-api-routes.mjs        # 4.0 route move: git mv a batch out of app/api/v3 and rewrite every reference (--dry-run, --verify)
│   ├── rewrite-api-comments.mjs   # 4.0 route move: update the app/api/v3 paths left in comments (counts, --write applies)
│   ├── sanitize-inventory-fixture.mjs # Turn a raw response capture into a software-inventory fixture safe to commit (tests/fixtures/inventory/README.md)
│   ├── snapshot-api-routes.mjs    # Freeze the route inventory the 4.0 move is proved against (refuses to overwrite)
│   └── snapshot-openapi-v3.mjs    # Freeze the v3 OpenAPI document before the move (run once, by hand)
│
├── knowledge/                     # Build the AI knowledge files (predev + prebuild)
│   ├── compile-docs-knowledge.mjs # app/docs/**  -> lib/ai/docs-knowledge.md
│   │                              #    and public/docs-search-index.json
│   ├── docs-source.mjs            # Scanner and evaluator the docs compiler reads pages with
│   ├── docs-tables.mjs            # DocsTable extraction from source
│   ├── docs-generated-tables.json # Snapshot of tables built at render time (regenerate when one changes)
│   ├── settings-reader.mjs        # lib/config/registry.ts -> one settings section per group
│   ├── compile-changelog-knowledge.mjs  # -> changelog-knowledge.md
│   ├── compile-checks-knowledge.mjs  # -> lib/config/check-stats.generated.ts
│   │                                 #    and lib/seo/check-page-ids.generated.ts
│   │                                 #    and lib/seo/checks-last-modified.generated.json
│   ├── pack-checks.mjs            # Check ids and sources read from lib/scanner/packs/*.ts (no TypeScript run)
│   ├── compile-legal-knowledge.mjs
│   ├── compile-features-knowledge.mjs  # the routes under app/ -> features-knowledge.md
│   └── compile-knowledge-index.mjs     # BM25 index over the above -> knowledge-index.json
│
│   There is no checks knowledge file: the chat reads checks from the
│   registry (find_checks, get_check). Output must be a pure function of
│   the input (no build timestamps): CI regenerates all of it and fails on
│   any diff.
│
├── docs/                          # Generated data for the docs pages
│   ├── extract-translations.mjs   # What the docs and legal pages still have to be translated
│   └── generate-repo-dirs.mjs     # The directory list behind /docs/architecture
│
├── i18n/
│   └── server-messages.mjs        # Every message a route can answer with, for lib/i18n/server-text
│
├── assets/
│   ├── build-brand-kit.mjs        # Draw the favicons, app icons and public/brand/ from public/favicon.svg (run by hand)
│   └── build-og-image.mjs         # Render the Open Graph image (run by hand)
│
├── ai/
│   ├── check-models.mjs           # npm run check:ai-models: catalog model ids the providers no longer serve
│   └── run-verify-eval.mjs        # npm run eval:verify: the AI verification eval, against .env.local
│
├── ci/                            # Run by the workflows in .github/workflows, never by hand
│   ├── next16-build-checks.mjs    # Build job: Edge middleware and its compiled matchers in .next
│   ├── next16-runtime-probes.mjs  # Self-host job: script nonces, escaped API prefixes, route types, made-up slugs
│   ├── smoke-api-aliases.mjs      # Self-host job: the v3 aliases, permalinks and v4 through the booted image
│   ├── prune-glibc-natives.mjs    # Dockerfile: drops glibc builds of native packages; --check in the Self-host job
│   ├── golden-replay.mjs          # Golden replay job (manual dispatch): 3.9.1 and this commit through the v3 aliases
│   ├── site-checks/               # Self-host job: SEO and link checks over every sitemap page (check-site.mjs); Site checks: the sitemap stylesheet in headless Chrome and Firefox (render-sitemap.mjs)
│   ├── extract-action-script.mjs  # Pulls the scan-gate Action's script out for shellcheck (ci.yml)
│   ├── audit-report.mjs           # The daily dependency audit report (scheduled.yml)
│   └── outdated-report.mjs        # The weekly outdated packages and waiting pull requests report (scheduled.yml)
│
├── release/                       # The 4.0.0 release runbook (README.md) and its live-host checks, run by hand
│   ├── verify-live-host.mjs       # Health, both OpenAPI documents, v3 dates and deprecation headers (GET only)
│   ├── check-seo-live.mjs         # robots, sitemap, titles and canonicals on the live host against the built image
│   ├── edge-rule-check.mjs        # The edge rate limit covers both sign-in paths
│   ├── check-cli-published.mjs    # npm serves the v4-capable CLI; gates the T0 email
│   └── _http.mjs                  # Request, reporter and argument helpers the four share
│
├── qa/                            # Checks run by hand against a host you run
│   └── mobile-audit/              # Phone layout audit in headless Chrome (.github/workflows/mobile-audit.yml, or by hand; see its README.md)
│
├── spike/                         # Routing spike for the v4 alias design (.github/workflows/spike-api-rewrite.yml, or by hand)
│   ├── run.mjs                    # Builds tests/spike/fixture and runs the checks of SPIKE 1 to 6 against dev, start and the image
│   ├── summarise.mjs              # Merges the result files into one pass or fail table per SPIKE item
│   ├── bench-serialise.mjs        # SPIKE 7: what versioned() costs on a large JSON body
│   ├── selftest.mjs               # Checks the harness itself, no server needed
│   ├── mutations.mjs              # Deliberate breakages that prove the checks can fail
│   ├── checks/                    # One module per SPIKE item
│   └── lib/                       # HTTP, fixture, server and report helpers
│
├── build.mjs                      # npm run build: next build, with a larger heap where Node's own is small
├── backup-db.mjs                  # Full dump. Path pinned by lib/backup/run-backup.ts
├── restore-db.mjs                 # Restore a dump written by backup-db
├── vitest-completeness-reporter.mjs  # Vitest reporter, path pinned by vitest.config.ts
│
├── migrate/                       # Version-aware DB migration
│   ├── migrate.mjs                # CLI entry
│   ├── _meta.mjs                  # vulnradar_schema_meta read/write
│   ├── _detect.mjs                # Fingerprint detection (no meta row)
│   ├── _registry.mjs              # Known versions + transitions
│   ├── _planner.mjs               # Build the DDL plan from a transition chain
│   ├── _runner.mjs                # Execute the plan in a transaction
│   └── versions/                  # One file per version transition
│       ├── _snippets.mjs          # Shared DDL constants
│       ├── 1.0.0-to-2.0.0.mjs     # v1 -> v2 (adds billing + badges + broadcasts + ...)
│       ├── 2.0.0-to-1.0.0.mjs     # (down half of above)
│       └── 2.0.0-to-3.0.0.mjs     # v2 -> v3 (folds the 3.0.0-5.9.0 dev tail into one step)
│
├── audit/                         # AUDIT-NNN workflow CLI (its JSON lives in audits/ at the repo root)
│   ├── new.mjs                    # allocates next ID, scaffolds dir
│   ├── list.mjs                   # tabular view
│   ├── show.mjs                   # dump audit + findings
│   ├── add-finding.mjs            # append a finding
│   └── close.mjs                  # transition status (in-progress / closed / shipped)
│
└── create-fresh-db/               # Side-by-side DB copy
    ├── create-fresh-db.mjs        # CLI entry
    ├── copy-table-data.mjs        # The row copy: converts pre-4.0 values, stops on a refused row
    └── schemas/                   # FROZEN snapshots of older versions
        ├── instrumentation-v1.ts  # v1 baseline (from git history)
        └── instrumentation-v2.ts  # v2 baseline
```

## Where the schema lives

Not here. `lib/database/schema/` is an ordered array of steps that both
`instrumentation.ts` (every boot, through `apply-boot-schema`) and
`npm run db:create` EXECUTE, so the two cannot build different databases.

`scripts/_lib/_lib.schema-parity.mjs` still parses source text, but only for the
two frozen snapshots (which are historical files nothing else executes) and for
the helper modules a schema step names via `moduleSource`.

## Environment and TLS

Every `db:*` script reads `.env.local` and then `.env`, key by key, with the same parser as the app. A variable already set in the shell wins over both.

With `DATABASE_SSL=true` the scripts connect the way the app does: the certificate is verified, using `DATABASE_SSL_CA` when it is set, and any TLS setting in `DATABASE_URL` is ignored, including `sslmode=disable`. A URL that sets `sslcert` or `sslkey` is refused rather than having them dropped.

## Available scripts

| Command                                | What it does                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run db:migrate`                   | Detect current schema version, let you pick any target, run the migration.                                                                                                                                                                                                                                                                                                                                            |
| `npm run db:migrate:dry-run`           | Same as above, but the SQL runs inside a rolled-back transaction (no persistent changes).                                                                                                                                                                                                                                                                                                                             |
| `npm run db:create`                    | Create a NEW database. Picks the schema version interactively. Converts pre-4.0 plan ids and `failed` domains on copy. Flags: `--target <name>`, `--yes`, `--replace-target` (an existing target is refused without it; the target is never the source). The source is only read. Any `[ERR]` exits 1: drop the new database and run it again. The 3.9 to 4.0 walkthrough is /docs/self-hosting/upgrades#upgrade-3-9. |
| `npm run db:create:dry-run`            | Preview the create flow (no DB is created, no schema applied, no data copied).                                                                                                                                                                                                                                                                                                                                        |
| `npm run db:diagnose`                  | Introspect the live schema and report data corruption: FK orphans, encrypted columns that will not decrypt, malformed JSON shape, out-of-range enum values, inconsistent cross-column state, impossible timestamps. Read-only.                                                                                                                                                                                        |
| `npm run db:repair`                    | Apply the fixes `db:diagnose` found. Dry run by default; real writes need `--apply --admin-id=<id>` and are recorded in `admin_audit_log`.                                                                                                                                                                                                                                                                            |
| `npm run db:diagnose-2fa`              | Report accounts whose 2FA columns are internally inconsistent. Read-only.                                                                                                                                                                                                                                                                                                                                             |
| `npm run db:repair-2fa`                | Fix only the rows `db:diagnose-2fa` proved corrupt. It cannot unlock a healthy account.                                                                                                                                                                                                                                                                                                                               |
| `npm run db:repair-sequences`          | Reset identity sequences, the cause of duplicate-key errors on insert after a restore.                                                                                                                                                                                                                                                                                                                                |
| `npm run db:rotate-key`                | Re-encrypt every value still on `PREVIOUS_API_KEY_ENCRYPTION_KEY` with the current key, and say when the previous key is safe to remove. Dry run by default; `--apply` asks you to confirm a fresh backup first. See below.                                                                                                                                                                                           |
| `npm run db:privatize-extension-scans` | Optional one-off: public scans started with an API key before a cutoff become private and leave the public host page. Dry run unless `--apply`.                                                                                                                                                                                                                                                                       |
| `npm run db:mask-saved-secrets`        | One-off after 4.2.8: blank passwords and tokens that findings saved before it still quote, in scans, public host reports, notes, AI reviews and stored exports. Dry run unless `--apply`, and it prints counts, never values.                                                                                                                                                                                         |
| `npm run db:backup`                    | Write a full dump. Run this before any upgrade or repair.                                                                                                                                                                                                                                                                                                                                                             |
| `npm run db:restore`                   | Restore a dump written by `db:backup`.                                                                                                                                                                                                                                                                                                                                                                                |
| `npm run build:knowledge`              | Regenerate every AI knowledge file. CI fails the PR if the committed output is stale.                                                                                                                                                                                                                                                                                                                                 |
| `npm run docs:compile`                 | Regenerate `lib/ai/docs-knowledge.md` only.                                                                                                                                                                                                                                                                                                                                                                           |
| `npm run changelog:compile`            | Regenerate the changelog knowledge file only.                                                                                                                                                                                                                                                                                                                                                                         |
| `npm run checks:compile`               | Regenerate the checks knowledge file and `lib/config/check-stats.generated.ts`.                                                                                                                                                                                                                                                                                                                                       |
| `npm run legal:compile`                | Regenerate the legal knowledge file only.                                                                                                                                                                                                                                                                                                                                                                             |
| `npm run features:compile`             | Regenerate the features knowledge file only.                                                                                                                                                                                                                                                                                                                                                                          |
| `npm run knowledge:index`              | Rebuild `lib/ai/knowledge-index.json` from the other knowledge files. It has to run after them, which `build:knowledge` guarantees.                                                                                                                                                                                                                                                                                   |
| `npm run eval:verify`                  | Run the AI verification eval against the endpoint in `.env.local` (`AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`). It costs real tokens: one call per case.                                                                                                                                                                                                                                                                 |
| `npm run check:ai-models`              | Compare `lib/ai/model-catalog.ts` with each provider's live model list and report ids that are gone. OpenRouter needs no key; the others are checked when their key is in the environment (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, and so on). Not a CI check.                                                                                                                                                         |
| `npm run audit:new`                    | Allocate the next AUDIT-NNN id and scaffold the audit directory.                                                                                                                                                                                                                                                                                                                                                      |
| `npm run audit:list`                   | Tabular listing of all audits.                                                                                                                                                                                                                                                                                                                                                                                        |
| `npm run audit:show`                   | Full manifest + findings table for one audit.                                                                                                                                                                                                                                                                                                                                                                         |
| `npm run audit:add-finding`            | Append a finding to an audit.                                                                                                                                                                                                                                                                                                                                                                                         |
| `npm run audit:close`                  | Transition an audit's status (in-progress / closed / shipped).                                                                                                                                                                                                                                                                                                                                                        |

`node scripts/maintenance/find-duplicate-ids.mjs`, `node scripts/assets/build-brand-kit.mjs`
and `node scripts/assets/build-og-image.mjs` have no npm alias and are run by
hand. `find-duplicate-ids.mjs` is on the
pre-commit checklist in AGENTS.md, but no CI workflow runs it, so a duplicate
check ID will not fail a PR on its own. `build-og-image.mjs` renders `OgDefaultCard` from `app/_og/card.tsx`, the same
components the check, host and shared-report cards use, through next/og into
`public/og-image.png` and stamps `lib/config/og-image.generated.ts`, so the
site card carries the app name, host and check count the app itself reads.
`build-brand-kit.mjs` draws `public/favicon.svg` and the outlined wordmark in
`public/brand/source/` into the favicon, manifest and touch icons and the whole
of `public/brand/` (the PNGs, the lockup SVGs, the kit README and its ZIP), then
writes their sizes to `lib/brand/kit.generated.ts` for the /brand page. Every
icon is the round mark on a transparent square; the sizes, the clear space and
the colours come from `lib/brand/kit.ts`. It needs Node 22.18 or later, because
it imports that module directly. Both scripts need `sharp`, which this repo does
not declare: install it for the run with `npm i --no-save sharp`.

### The 4.0.0 route move

Four scripts in `scripts/maintenance/` carried the API from `app/api/v3` to
`app/api/v4` and `app/api/internal`. None has an npm alias, and none is needed
for ordinary work: a new route is written where it belongs from the start (see
"Adding an API route" in CONTRIBUTING.md).

- `snapshot-api-routes.mjs` and `snapshot-openapi-v3.mjs` freeze what the API
  looked like before the move: every route file with its methods
  (`tests/fixtures/api-routes-pre-4.0.json`) and the OpenAPI document v3
  publishes (`lib/api/openapi-v3.snapshot.json`). Both refuse to overwrite an
  existing file, because the tests prove the new tree against the old one and
  regenerating either from the new tree would make that proof meaningless.
- `move-api-routes.mjs <batch>` moves one batch of route files with `git mv`,
  moves their tests, rewrites every import and path that named them, and records
  each move in `tests/fixtures/api-route-moves.json`. `--dry-run` prints the
  plan; `--verify` fails on a string that still names a moved file.
- `rewrite-api-comments.mjs` is the prose pass after the last batch: it updates
  the old `app/api/v3/<route>` mentions in comments and descriptive strings and
  touches no code. Run without `--write` it only counts.

### Restoring a backup

`npm run db:restore -- --file=<path> --yes` refuses to run against a database
that still has tables in the `public` schema, because `db:backup` writes a
plain dump with no `DROP` statements and restoring it over an existing schema
fails on its first `CREATE`. Restore into a fresh database, or pass `--replace`
to drop the `public` schema and load the backup in the restore's own
transaction, so a backup that does not apply leaves the database as it was.
`--force` only lets the attempt start on a database that already has tables and
replaces nothing. psql runs with
`ON_ERROR_STOP=1` inside one transaction, so the first error aborts and rolls the
whole restore back, and the run finishes by printing the row counts of a few
core tables as positive evidence. An encrypted `.enc` backup is decrypted and
authenticated in full before a single byte reaches psql.

## When something is wrong with the database

Every `diagnose` command is read-only, and every `repair` command acts only
on what its matching diagnose flagged. The order is always the same: back up,
diagnose, read the output, then repair.

```bash
npm run db:backup       # first, always
npm run db:diagnose     # read-only, reports what is wrong
npm run db:repair       # dry run: prints what it WOULD change
```

`db:repair` and `db:repair-2fa` only write when you add
`--apply --admin-id=<id>`, and every real change lands in `admin_audit_log`.

Two special cases:

- **Duplicate-key errors on insert** after restoring a dump mean the identity
  sequences are behind the data. `npm run db:repair-sequences`.
- **Locked out by 2FA** is not a corruption case and `db:repair-2fa` will
  report nothing to do. The escape is a direct `UPDATE` on the account: see
  "Locked out of your own instance" in the
  [self-hosting docs](https://vulnradar.dev/docs/self-hosting#locked-out).

## Rotating the encryption key

`API_KEY_ENCRYPTION_KEY` protects two-factor seeds, OAuth tokens, saved AI
keys, webhook secrets and addresses, the secret admin settings and stored data
exports. Replacing it takes `db:rotate-key`, in this order:

```bash
npm run db:backup                     # 1. back up (still under the old key)
# 2. in .env: PREVIOUS_API_KEY_ENCRYPTION_KEY=<old>, API_KEY_ENCRYPTION_KEY=<new>,
#    then restart the app
npm run db:rotate-key                 # 3. dry run: per column, how many values
                                      #    are on each key, writes nothing
npm run db:rotate-key -- --apply      # 4. re-encrypt (confirms the backup first)
npm run db:rotate-key                 # 5. check: the last line says whether the
                                      #    previous key is safe to remove
# 6. remove PREVIOUS_API_KEY_ENCRYPTION_KEY, restart, take a fresh backup
```

`--apply` refuses to start without a previous key, or with one equal to the
current key, and asks you to type `backed-up` before it writes; pass
`--backup-taken` instead when it runs from a script. It works in batches of at
most 200 rows (10 for stored data exports, which can be large), each its own
transaction, and each row's update only lands if the row
still holds the value it read, so the app can stay up and an edit saved while
it runs wins. Stopping it half way is safe: run it again and it carries on, and
a run with nothing left to move changes nothing. A value neither key opens is
left as it is and counted; `db:diagnose` reports it, and the full runbook is in
the [self-hosting docs](https://vulnradar.dev/docs/self-hosting/upgrades#key-rotation).

## One-off scripts (removed)

Earlier rounds of refactoring produced one-off scripts
(`bulk-add-checks`, `dedup-checks-data`, `split-checks-data`,
`strip-code-*`) that have done their job. The corresponding rewrite
helpers in `scripts/_lib/` (e.g. `rewrite-references.mjs`,
`scan-rewrite.mjs`) are also removed. If you need to re-run one of
those operations, recover it from the git history: they're
preserved as commits, not as files in the tree.

## Version-aware migration

The migrator tracks the database schema state (not the app release
version). Currently three schema versions are known:

| Schema version | Tables | Notes                                                             |
| -------------- | -----: | ----------------------------------------------------------------- |
| **1.0.0**      |     19 | Pre-MVP baseline.                                                 |
| **2.0.0**      |     34 | v2 production schema.                                             |
| **3.0.0**      |     86 | Current production schema (`CONFIG_MIN_SCHEMA_VERSION` is 3.0.0). |

The app's own version is well past the schema's 3.0.0 baseline: releases after
a schema version only differ by columns the boot schema auto-adds, so they are
not tracked as separate schema versions.
`2.0.0-to-3.0.0.mjs` folds the whole 3.0.0-through-5.9.0 development tail (old
numbering) into one upgrade step.

If a future release makes a real schema change (new tables), see
"Adding a new schema version" below.

The migrator is driven by a tiny meta table (step zero of the boot schema, so
it is always present):

```sql
CREATE TABLE vulnradar_schema_meta (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  schema_version VARCHAR(20) NOT NULL,
  app_version   VARCHAR(20) NOT NULL,
  applied_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

- On every run, the meta row is read first. If it's missing (first run
  on an existing database) or has an unknown version, the migrator
  fingerprint-detects the version by checking which tables are present,
  then writes the meta row so the next run is fast.
- After a successful migration, the meta row is updated to the new
  version.
- `db:create` writes the initial meta row after creating a new DB so
  the migrator sees it on the next run.
- All DDL runs inside a single transaction: if any step fails, the
  whole migration rolls back.

### Adding a new schema version

1. Bump `version` in `package.json` (e.g. `4.0.0` → `4.1.0`).
2. Add the new tables/columns as steps in `lib/database/schema/`. Both the
   boot path and `npm run db:create` execute that array, so there is nothing
   else to keep in step.
3. Add the new version to `scripts/migrate/_registry.mjs` (fingerprint).
4. Create `scripts/migrate/versions/<prev>-to-<new>.mjs` with `upgrade`
   and (if reversible) `downgrade` exports.
5. Run `npm run db:migrate:dry-run` to verify the plan.
6. Run `npm run db:migrate` for real.

### Downgrade support

Every transition file exports both `upgrade` and `downgrade` plans. The
runner picks the right one based on the direction of the migration.
The naming convention is symmetric: a file `1.0.0-to-2.0.0.mjs` handles
both `1.0.0 → 2.0.0` (upgrade) and `2.0.0 → 1.0.0` (downgrade).

Downgrades always require typing `yes-delete-data` to confirm because
they DROP tables and columns.
