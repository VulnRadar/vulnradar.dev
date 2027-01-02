import Link from "next/link";
import {
  APP_NAME,
  APP_REPO,
  APP_VERSION,
  ENGINE_VERSION,
  KNOWN_SCHEMA_VERSIONS,
  MIN_SCHEMA_VERSION,
} from "@/lib/config/constants";
import { DocsTocSpy } from "../../docs-toc-spy";
import {
  MovedAddressesCallout,
  MovedAddressesTable,
} from "../../api/versioning/moved-addresses";
import { CONFIG_BILLING_PLAN_CHANGES_EFFECTIVE_DATE } from "@/lib/config/config-values";
import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import { PREFIX } from "@/lib/api/route-registry";
import { DocsBody } from "@/components/docs/docs-body";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsPrerequisites,
  DocsRelated,
  DocsSection,
  DocsSubSection,
  DocsTable,
  DocsTabs,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/** The schema version one step below the one this build requires, for the
 *  migration example. Read from the same list the boot gate uses, so it moves
 *  when a schema version is added. */
const PREVIOUS_SCHEMA_VERSION =
  KNOWN_SCHEMA_VERSIONS[KNOWN_SCHEMA_VERSIONS.indexOf(MIN_SCHEMA_VERSION) - 1];

export default function UpgradesPage() {
  return (
    <DocsBody page="self-hosting-upgrades">
      <DocsTocSpy />
      <DocsHero
        title="Backups, upgrades and rollback"
        description={`Take a backup you can restore, upgrade a self-hosted ${APP_NAME} by release tag, and go back without losing data.`}
      />

      <DocsRelated
        app={
          <>
            Admin, Backups for a button and a schedule, and Admin, Updater for a
            source install. Staff only, see{" "}
            <Link href="/docs/administration#backups" className={LINK}>
              Administration
            </Link>
          </>
        }
        settings={
          <>
            <InlineCode>BACKUP_DIR</InlineCode>,{" "}
            <InlineCode>BACKUP_RETENTION_DAYS</InlineCode>,{" "}
            <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode> and{" "}
            <InlineCode>BACKUP_OFFSITE_UPLOAD_URL</InlineCode>, in{" "}
            <Link href="/docs/config#backups" className={LINK}>
              Configuration
            </Link>
          </>
        }
      />

      <DocsSection id="before" title="Before you start">
        <DocsPrerequisites
          time="Ten minutes to set up backups, then about the same for each upgrade."
          need={
            <>
              A running install from{" "}
              <Link href="/docs/self-hosting" className={LINK}>
                the install page
              </Link>
              , and shell access to the host. The commands assume the compose
              service names the install page uses: <InlineCode>app</InlineCode>{" "}
              and <InlineCode>postgres</InlineCode>.
            </>
          }
          costs="Disk for the backups, and a few minutes of downtime while the container is swapped."
        />
      </DocsSection>

      <DocsSection id="backups" title="Backups">
        <p>
          {APP_NAME} ships a backup script: a SQL dump, gzipped, encrypted with
          AES-256-GCM, written to a local file, with optional pruning and
          offsite upload. This is the one place that describes taking,
          scheduling and keeping a backup. A backup made by 4.0.0 or later is a
          single file: it carries its own IV and auth tag, so restoring it needs
          that file and the key and nothing else. Only a backup made before
          4.0.0 still needs the <InlineCode>.json</InlineCode> sidecar written
          beside it.
        </p>

        <DocsSubSection id="take-a-backup" title="Take a backup">
          <CodeBlock
            language="bash"
            shell="host"
            code={`# Docker: run it in the app container (it writes to BACKUP_DIR, default ./backups)
docker compose exec app node scripts/backup-db.mjs

# A Node host, from the checkout
node scripts/backup-db.mjs`}
          />
          <p>
            The file is named{" "}
            <InlineCode>
              vulnradar-backup-&lt;timestamp&gt;.sql.gz.enc
            </InlineCode>
            . The Backup button in <InlineCode>/admin</InlineCode> runs the same
            script and streams the same log to the panel, and only one backup
            runs at a time.
          </p>
        </DocsSubSection>

        <DocsSubSection id="schedule-backups" title="Schedule backups">
          <p>
            Scheduled backups in the admin panel are off by default. Once you
            turn them on they run every 24 hours, or every 12 if you pick that
            in the settings. If you would rather own the schedule, a crontab
            line does the same job. <InlineCode>-T</InlineCode> turns off the
            terminal that cron does not have:
          </p>
          <CodeBlock
            language="bash"
            shell="host"
            code={`# crontab -e: every night at 03:00
0 3 * * * cd /opt/vulnradar.dev && docker compose exec -T app node scripts/backup-db.mjs >> /var/log/vulnradar-backup.log 2>&1`}
          />
          <p>
            A backup that stays on the host that failed is not a backup. Set{" "}
            <InlineCode>BACKUP_OFFSITE_UPLOAD_URL</InlineCode>, or copy the
            folder out with{" "}
            <InlineCode>
              docker compose cp app:/app/backups ./backups-copy
            </InlineCode>
            , and test a restore from the copy.
          </p>
        </DocsSubSection>

        <DocsSubSection id="what-a-backup-holds" title="What a backup holds">
          <p>
            A dump holds everything the app stores, uploaded avatars and scan
            screenshots included, because those live in the database. It does
            not hold your environment file or any edits you made to{" "}
            <InlineCode>lib/config/config-values.ts</InlineCode>, so keep those
            somewhere safe as well, and it is useless without the key that wrote
            it.
          </p>
        </DocsSubSection>

        <DocsCallout
          variant="info"
          title="postgresql-client is preferred, not required"
        >
          <p>
            The scripts use <InlineCode>pg_dump</InlineCode> and{" "}
            <InlineCode>psql</InlineCode> (from the{" "}
            <InlineCode>postgresql-client</InlineCode> system package) when they
            are on PATH, and fall back on their own to a built-in JavaScript
            dumper and an in-process restore when they are not. Minimal Node
            images, including the{" "}
            <strong className="text-foreground">
              Pterodactyl and Pelican Node eggs
            </strong>
            , do not ship postgresql-client and give the operator no way to add
            it, which is exactly why the fallback exists: backups work there
            with nothing installed. The file it writes is plain SQL in
            pg_dump&apos;s own shape, so it restores with{" "}
            <InlineCode>node scripts/restore-db.mjs</InlineCode>, psql, pgAdmin,
            or a managed provider&apos;s importer. It covers the public schema
            only. Encryption, gzip, retention and offsite upload are identical
            on both paths. Force the JavaScript path with{" "}
            <InlineCode>node scripts/backup-db.mjs --js</InlineCode>, or{" "}
            <InlineCode>BACKUP_FORCE_JS=1</InlineCode> when the admin panel is
            what runs it. Installing postgresql-client is still worth it where
            you can: pg_dump is the more complete tool. The official Docker
            image includes it for PostgreSQL 16. pg_dump refuses a server newer
            than itself, so a newer one is dumped by the JavaScript dumper.
          </p>
        </DocsCallout>

        <DocsSubSection id="backup-env" title="Backup environment variables">
          <p>
            All optional; set them in <InlineCode>.env</InlineCode>. Full
            reference on the{" "}
            <Link href="/docs/config#backups" className={LINK}>
              Configuration
            </Link>{" "}
            page.
          </p>
          <DocsTable
            columns={[
              { key: "name", header: "Variable" },
              { key: "default", header: "Default" },
              { key: "purpose", header: "Purpose" },
            ]}
            data={[
              {
                name: "BACKUP_DIR",
                default: "./backups",
                purpose:
                  "Directory backups are written to (relative to the app root).",
              },
              {
                name: "BACKUP_RETENTION_DAYS",
                default: "14",
                purpose:
                  "Prune local backups older than this after a successful run. 0 keeps everything.",
              },
              {
                name: "MIGRATION_BACKUP_RETENTION_DAYS",
                default: "90",
                purpose:
                  "The same rule for the pre-migration dumps below, pruned on their own clock. 0 keeps everything.",
              },
              {
                name: "BACKUP_ENCRYPTION_KEY",
                default: "API_KEY_ENCRYPTION_KEY",
                purpose:
                  "64-hex-char AES-256 key. Unset falls back to the app base key, so backups are encrypted by default.",
              },
              {
                name: "BACKUP_OFFSITE_UPLOAD_URL",
                default: "(none)",
                purpose:
                  "Presigned PUT URL (S3/R2/B2 or any receiver). It receives exactly one object after the local write: the encrypted file, with the IV and auth tag inside it.",
              },
            ]}
          />
        </DocsSubSection>

        <DocsCallout variant="warning" title="Use a persistent volume">
          <p>
            <InlineCode>BACKUP_DIR</InlineCode> defaults to{" "}
            <InlineCode>./backups</InlineCode> at the app root. The compose
            files mount a <InlineCode>backup_data</InlineCode> volume there, so
            a backup survives <InlineCode>docker compose up -d</InlineCode>. On
            a container with no mount, such as a plain{" "}
            <InlineCode>docker run</InlineCode> or a Kubernetes pod, the
            directory is ephemeral: mount a persistent volume there (or set{" "}
            <InlineCode>BACKUP_DIR</InlineCode> to a mounted path), otherwise
            every backup is wiped on the next rebuild or redeploy. Set{" "}
            <InlineCode>BACKUP_OFFSITE_UPLOAD_URL</InlineCode> as well so a copy
            leaves the host entirely.
          </p>
        </DocsCallout>

        <DocsCallout variant="info" title="Encryption and restore">
          <p>
            Each dump is encrypted with AES-256-GCM. When{" "}
            <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode> is unset the script
            falls back to <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode>, so a
            plaintext backup is never written by accident. A separate{" "}
            <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode> is still recommended
            for defense in depth. An encrypted <InlineCode>.enc</InlineCode>{" "}
            file made by 4.0.0 or later carries its IV and auth tag inside it
            and is restored using the same key resolution, so a new backup needs
            only the file and the key. A backup from before that format keeps
            them in a <InlineCode>.json</InlineCode> sidecar, which has to stay
            next to the file. Rehearse a restore against a throwaway database
            before you rely on it.
          </p>
        </DocsCallout>

        <DocsCallout variant="info" title="Every update starts with a backup">
          <p>
            The first start of a new version backs up the database before it
            changes anything, whether you pulled a new image or new code. The
            in-app updater takes one itself, before it changes anything. It is a
            normal backup: same folder, same key, pruned after{" "}
            <InlineCode>BACKUP_RETENTION_DAYS</InlineCode>. On a start, a backup
            from the last hour counts and no second one is taken. The app
            answers once the backup is done, which takes a few minutes on a
            large database.
          </p>
          <p>
            If the backup cannot be written, the new version does not start and
            the log says why. Fix the cause, or go back to the version you ran
            before. <InlineCode>SKIP_UPDATE_BACKUP=true</InlineCode> in the
            environment updates without one, for when you already hold a backup
            of your own.
          </p>
        </DocsCallout>

        <DocsCallout variant="info" title="Migrations take their own backup">
          <p>
            <InlineCode>node scripts/migrate/migrate.mjs</InlineCode> writes a
            dump before it runs any DDL, whenever the plan has steps to run, so
            you do not have to remember step 1 of the upgrade for the migration
            itself. It uses the same format and the same key as a normal backup
            (the built-in dumper when <InlineCode>pg_dump</InlineCode> is
            missing), lands in{" "}
            <InlineCode>&lt;BACKUP_DIR&gt;/pre-migration</InlineCode>, and is
            pruned after{" "}
            <InlineCode>MIGRATION_BACKUP_RETENTION_DAYS</InlineCode> rather than{" "}
            <InlineCode>BACKUP_RETENTION_DAYS</InlineCode>. Because that folder
            sits inside <InlineCode>BACKUP_DIR</InlineCode>, the volume you
            mounted for backups already covers it. The in-app updater runs the
            same migrator, so it takes the same dump.
          </p>
          <p>
            If the dump cannot be written (a full volume, a folder the app
            cannot write to), the migration stops before it changes anything and
            says why.{" "}
            <InlineCode>
              node scripts/migrate/migrate.mjs --skip-backup
            </InlineCode>{" "}
            is the explicit way past it, for when you already hold a backup of
            your own.
          </p>
        </DocsCallout>

        <p>
          Prefer to manage backups outside the app? A managed Postgres (Neon,
          Supabase, RDS) with built-in automated backups, or a plain cron job,
          both work:
        </p>
        <CodeBlock
          shell="host"
          language="bash"
          code={`# Manual dump/restore straight through docker compose
docker compose exec postgres pg_dump -U vulnradar vulnradar > backup-$(date +%F).sql
cat backup-2026-06-18.sql | docker compose exec -T postgres psql -U vulnradar vulnradar`}
        />

        <DocsSubSection id="key-rotation" title="Rotating the encryption key">
          <p>
            <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> encrypts two-factor
            seeds, Discord and GitHub tokens, the AI provider keys users save,
            webhook signing secrets and webhook addresses, the secret admin
            settings, the stored copy of each data export, and, while{" "}
            <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode> is unset, your
            backups. Swap it for a new value with nothing else in place and
            every one of those becomes unreadable at once. API keys are not on
            that list: they are stored as a one-way digest, so a rotation never
            touches them. The runbook below keeps the old key readable while{" "}
            <InlineCode>node scripts/maintenance/db-rotate-key.mjs</InlineCode>{" "}
            moves every value onto the new one, and then lets you drop the old
            key for good, which is the point when the old key has leaked.
          </p>
          <ol>
            <li>
              Back up: <InlineCode>node scripts/backup-db.mjs</InlineCode>.
              Unless you already set{" "}
              <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode>, the backup is
              encrypted with the key you are about to retire, which is the one
              you will need if the rotation has to be undone.
            </li>
            <li>
              Generate the new key with the same command as the first one (64
              hex characters). A new key of any other length stops the app at
              boot with an error naming the variable; only an old key in{" "}
              <InlineCode>PREVIOUS_API_KEY_ENCRYPTION_KEY</InlineCode> of the
              wrong shape is skipped with a line in the log.
            </li>
            <li>
              In <InlineCode>.env</InlineCode>, set{" "}
              <InlineCode>PREVIOUS_API_KEY_ENCRYPTION_KEY</InlineCode> to the
              old value and <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> to
              the new one. Apply it with{" "}
              <InlineCode>docker compose up -d app</InlineCode>, or restart the
              process on a source install. Reads try the new key and fall back
              to the old one; every write uses the new one. Check the logs and
              Admin, Error Logs for a line saying{" "}
              <InlineCode>PREVIOUS_API_KEY_ENCRYPTION_KEY</InlineCode> is not a
              64-character hex string: it was ignored, so nothing is reading the
              old values.
            </li>
            <li>
              Dry run:{" "}
              <InlineCode>
                node scripts/maintenance/db-rotate-key.mjs
              </InlineCode>{" "}
              (in the image,{" "}
              <InlineCode>
                docker compose exec app node
                scripts/maintenance/db-rotate-key.mjs
              </InlineCode>
              ). It writes nothing, and prints for each encrypted column how
              many values are on the new key, how many are still on the old one,
              and how many neither key opens.
            </li>
            <li>
              Run it:{" "}
              <InlineCode>
                node scripts/maintenance/db-rotate-key.mjs --apply
              </InlineCode>
              . It asks you to confirm the backup from step 1 before it starts
              (pass <InlineCode>--backup-taken</InlineCode> to answer that in a
              script), then re-encrypts every value still on the old key, at
              most 200 rows per transaction, while the app keeps running. A
              value someone saves while it runs keeps their version. Stopping it
              half way loses nothing: run it again and it carries on.
            </li>
            <li>
              Check: run{" "}
              <InlineCode>
                node scripts/maintenance/db-rotate-key.mjs
              </InlineCode>{" "}
              once more. Its last line says whether{" "}
              <InlineCode>PREVIOUS_API_KEY_ENCRYPTION_KEY</InlineCode> is safe
              to remove, or how many values are still on it. Values neither key
              opens are left alone and counted; that is a job for{" "}
              <InlineCode>node scripts/maintenance/db-diagnose.mjs</InlineCode>,
              see below.
            </li>
            <li>
              Drop the old key: once the check reports zero, remove{" "}
              <InlineCode>PREVIOUS_API_KEY_ENCRYPTION_KEY</InlineCode> from{" "}
              <InlineCode>.env</InlineCode> and apply it the same way, with{" "}
              <InlineCode>docker compose up -d app</InlineCode> or a restart of
              the process on a source install.
            </li>
            <li>
              Take a fresh backup. From here on it is written under the new key.
            </li>
            <li>
              Set a dedicated <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode> if
              you have not. Backups then stop depending on the key you rotate,
              and a rotation no longer decides whether last month&rsquo;s
              backups can be restored.
            </li>
          </ol>
          <DocsCallout
            variant="warning"
            title="Keep the old key longer than you expect"
          >
            <p>
              Out of <InlineCode>.env</InlineCode> is not out of use. Every
              backup taken before the rotation still needs the old key to
              restore, and a restored database is back on the old key until{" "}
              <InlineCode>
                node scripts/maintenance/db-rotate-key.mjs
              </InlineCode>{" "}
              runs on it again. For that restore, set the old key as{" "}
              <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode>, and as{" "}
              <InlineCode>PREVIOUS_API_KEY_ENCRYPTION_KEY</InlineCode> until the
              rotation has been run again. Keep a copy of the old key somewhere
              safe until every backup that needs it has been retired. If the old
              key leaked, those backups are as exposed as it is: retire them
              first.
            </p>
          </DocsCallout>
          <DocsCallout
            variant="warning"
            title="Do not run db:repair mid-rotation"
          >
            <p>
              <InlineCode>node scripts/maintenance/db-diagnose.mjs</InlineCode>{" "}
              and{" "}
              <InlineCode>
                node scripts/maintenance/db-diagnose-2fa.mjs
              </InlineCode>{" "}
              try both keys, so a value still on the old key is reported as on
              the previous key, not as broken. What they call broken is a value
              neither key opens, and in the middle of a rotation that is most
              often a value under a key you have not set: one from before an
              earlier rotation, or from a restored backup. The repairs for it,{" "}
              <InlineCode>node scripts/maintenance/db-repair.mjs</InlineCode>{" "}
              and{" "}
              <InlineCode>
                node scripts/maintenance/db-repair-2fa.mjs
              </InlineCode>
              , clear the value, delete the row, revoke the key, pause the
              webhook or reset two-factor, which cannot be undone without the
              backup. Finish the rotation first, rule out an older key, and only
              then apply a repair.
            </p>
          </DocsCallout>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="restore" title="Restore a backup">
        <p>
          Restoring puts a backup into a database. It stops without{" "}
          <InlineCode>--yes</InlineCode> and prints what it would do, it
          decrypts the whole file and checks its authentication tag before a
          single byte reaches the database, and afterwards it prints row counts
          for the main tables so you have evidence the restore landed. The key
          that wrote the backup has to be in <InlineCode>.env</InlineCode>, as{" "}
          <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode> or, when that is unset,{" "}
          <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode>.
        </p>
        <CodeBlock
          language="bash"
          shell="host"
          code={`# Into an empty database: a new host, or one you just dropped and created.
# Stop the app first, so nothing writes while the restore runs.
docker compose stop app
docker compose run --rm app node scripts/restore-db.mjs --file=./backups/vulnradar-backup-<timestamp>.sql.gz.enc --yes
docker compose up -d app

# Over a database that already has tables: --replace drops what is in the
# public schema and loads the backup in the same transaction. A backup that
# does not apply leaves the database as it was.
docker compose stop app
docker compose run --rm app node scripts/restore-db.mjs --file=./backups/vulnradar-backup-<timestamp>.sql.gz.enc --replace --yes
docker compose up -d app`}
        />
        <p>
          A restore into a database that still has tables refuses to start
          unless you pass <InlineCode>--replace</InlineCode>. Do not reach for{" "}
          <InlineCode>--force</InlineCode> instead: it only lets the attempt
          start on a database that already has tables and replaces nothing, so
          the dump then stops at its first <InlineCode>CREATE</InlineCode>.
          Afterwards, if inserts fail with duplicate-key errors, run{" "}
          <InlineCode>
            node scripts/maintenance/db-repair-sequences.mjs
          </InlineCode>
          , see{" "}
          <a href="#diagnostics" className={LINK}>
            Database diagnostics and repair
          </a>
          .
        </p>
        <DocsCallout variant="warning" title="Rehearse this before you need it">
          <p>
            A restore path you have never run is not a rollback plan. Point a
            throwaway database at a copy of your dump and bring the app up
            against it once, so the first time you run these commands is not
            during an outage.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="upgrade" title="Upgrade">
        <p>
          There is no deploy pipeline that does this for you, and no automatic
          rollback. Upgrading is five steps, in this order, and the first one is
          not optional. Coming from 3.9? The step-by-step for 4.0, in place or
          side by side, is{" "}
          <a href="#upgrade-3-9" className={LINK}>
            Upgrading from 3.9 to 4.0
          </a>
          . Always go to a release tag, never to <InlineCode>main</InlineCode>.
          The in-app Updater is disabled in the published image (
          <InlineCode>VULNRADAR_UPDATER_DISABLED</InlineCode>), so an image
          upgrades with the steps below.
        </p>
        <DocsCallout
          variant="error"
          title="Upgrading to 4.0.0 cannot be undone by putting 3.9.1 back"
        >
          <p>
            Take the backup in step 1 and keep it: it is your way back. Four
            changes in 4.0.0 are one-way. API keys are stored as a digest, so a
            3.9.1 binary on the upgraded database accepts no API key. Webhook
            addresses and the secret admin settings are stored as ciphertext, so
            3.9.1 delivers no webhook and loses staff single sign-on and the
            admin alert webhook. The stored Google sign-in data is deleted, so
            3.9.1 on the upgraded database cannot sign an account in with
            Google. To go back, restore the backup taken just before the
            upgrade, as in{" "}
            <a href="#rollback" className={LINK}>
              Roll back
            </a>
            .
          </p>
          <p>
            Everyone is signed out once, because over HTTPS the session cookie
            is now <InlineCode>__Host-vulnradar_session</InlineCode>. An install
            without HTTPS keeps the old name and signs nobody out. Tell your
            users before you start, and expect to sign in again yourself.
          </p>
        </DocsCallout>
        <DocsCallout
          variant="warning"
          title="Before 4.0.0: give Google-only accounts a password"
        >
          <p>
            Google sign-in is gone, and the way back into an account that only
            ever used it is a password, set from an email link. With no SMTP
            configured nothing is sent, and forgot-password cannot send either,
            so an instance whose super admin only signs in with Google would be
            locked out. Before you upgrade, have every such account, staff
            first, set a password under Profile, Security. Without SMTP a fresh
            sign-in is enough to do that. Or configure SMTP first, and each
            account gets one email with the link.
          </p>
        </DocsCallout>
        <DocsTabs
          group="self-host-path"
          label="Upgrade steps by install type"
          tabs={[
            {
              id: "image",
              label: "Image",
              content: (
                <CodeBlock
                  language="bash"
                  shell="host"
                  code={`# 1. Back up, and note the tag you are on. This is your way back.
docker compose exec app node scripts/backup-db.mjs
grep 'image: ghcr' docker-compose.yml

# 2. Edit the app service's tag in docker-compose.yml to the new release:
#      image: ghcr.io/vulnradar/vulnradar:v<new>

# 3. Pull the new image. This does NOT swap the running container yet.
docker compose pull app

# 4. Run the NEW image's migrator against the database, with the old
#    container still serving traffic. 'run --rm' starts a throwaway
#    container and never touches the 'app' service.
docker compose run --rm app node scripts/migrate/migrate.mjs --dry-run   # read the plan
docker compose run --rm app node scripts/migrate/migrate.mjs

# 5. Now swap in the new version
docker compose up -d
docker compose logs -f app`}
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
                  code={`cd vulnradar.dev

# 1. Back up, and write down where you are. This is your way back.
docker compose exec app node scripts/backup-db.mjs
git describe --tags

# 2. Move your local-config branch onto the new release tag.
git fetch --tags && git rebase v<new>

# 3. Build the new image. This does NOT swap the running container yet.
docker compose build app

# 4. Run the NEW image's migrator against the database, with the old
#    container still serving traffic. 'run --rm' starts a throwaway
#    container from the image you just built and never touches the
#    'app' service, so the schema advances while the old code is live.
docker compose run --rm app node scripts/migrate/migrate.mjs --dry-run   # read the plan
docker compose run --rm app node scripts/migrate/migrate.mjs

# 5. Now swap in the new version
docker compose up -d
docker compose logs -f app`}
                />
              ),
            },
          ]}
        />
        <p>
          On the Source tab, the rebase carries your edits to{" "}
          <InlineCode>lib/config/config-values.ts</InlineCode> forward, because
          they live on the <InlineCode>local-config</InlineCode> branch the
          install page had you create. If the rebase stops on a conflict, you
          and the release changed the same lines: resolve it, then continue with{" "}
          <InlineCode>git rebase --continue</InlineCode>.
        </p>

        <DocsCallout variant="warning" title="Why step 4 uses the new image">
          <p>
            Two things make the ordering matter.{" "}
            <InlineCode>instrumentation.ts</InlineCode> applies the schema
            through <InlineCode>apply-boot-schema</InlineCode> at process boot,
            which is after the new container is already the running one, so
            leaving it to boot means there is no moment where the schema is
            advanced while the old code is still live. And the migrator that
            knows about the new schema version ships inside the new image, so
            running <InlineCode>docker compose exec app</InlineCode> would run
            the old version&rsquo;s migrator and find nothing to do.{" "}
            <InlineCode>docker compose run --rm app</InlineCode> gets you the
            new migrator without giving the new code any traffic. Skip step 4
            and the new container boots, sees a database older than{" "}
            <InlineCode>MIN_SCHEMA_VERSION</InlineCode>, prints a SCHEMA VERSION
            MISMATCH box and exits 1, which is a crash loop, not a rollback.
          </p>
        </DocsCallout>
        <DocsCallout
          variant="warning"
          title="Upgrade note: staff SSO needs email_verified"
        >
          <p>
            Staff single sign-on now trusts an email address only when the ID
            token says <InlineCode>email_verified</InlineCode> is true.
            Microsoft Entra ID sends no such claim unless you configure it, so
            on an Entra install every staff SSO sign-in is refused after this
            upgrade. Either add the claim at your provider, or have the super
            admin turn on{" "}
            <InlineCode>STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED</InlineCode> in
            Settings, Advanced. Only the super admin can set it, and a token
            that says <InlineCode>false</InlineCode> is still refused with it
            on. Until then, staff sign in another way, such as with a password.
            The details are in the{" "}
            <Link
              href="/docs/administration#staff-sso"
              className="text-primary underline-offset-2 hover:underline"
            >
              staff SSO section of the administration docs
            </Link>
            .
          </p>
        </DocsCallout>

        <DocsSubSection
          id="moved-addresses"
          title={`Upgrading to 4.0.0: addresses that moved out of ${PREFIX.V3}`}
        >
          <MovedAddressesCallout />
          <p>
            Stripe and the sign-in providers hold addresses of your server that
            used to sit under <InlineCode>{PREFIX.V3}</InlineCode>. They moved
            to addresses with no version in them, and the old ones stop
            answering when API v3 retires. The old ones keep working until then,
            served by the same code, so nothing breaks on the day you upgrade
            except a sign-in provider that does not know the new redirect
            address yet.
          </p>
          <MovedAddressesTable />
          <p>
            Do these with <InlineCode>yourdomain.com</InlineCode> replaced by
            your app URL. The new release sends the new redirect address to
            GitHub, Discord and your identity provider from its first sign-in,
            and a provider refuses an address it does not know, so register the
            new ones before step 5 above and keep the old ones beside them until
            the upgrade is done. A sign-in started on the old release comes back
            to the old address and still completes.
          </p>
          <ol className="list-decimal space-y-3 pl-5">
            <li>
              Stripe. In the dashboard, open Developers, Webhooks and the
              endpoint whose URL ends in{" "}
              <InlineCode>{V3_ADDRESSES.STRIPE_WEBHOOK}</InlineCode>. Choose
              Update details and change the URL to{" "}
              <InlineCode>
                https://yourdomain.com{FROZEN.STRIPE_WEBHOOK}
              </InlineCode>
              . The signing secret stays the same, so{" "}
              <InlineCode>STRIPE_WEBHOOK_SECRET</InlineCode> does not change,
              and both addresses take events, so the order does not matter. Do
              not add a second endpoint: Stripe would send every event twice,
              signed with a secret the app does not hold.
            </li>
            <li>
              Discord. In the developer portal, open your application, OAuth2,
              Redirects, and add{" "}
              <InlineCode>
                https://yourdomain.com{FROZEN.OAUTH_CALLBACK("discord")}
              </InlineCode>{" "}
              and{" "}
              <InlineCode>
                https://yourdomain.com{FROZEN.DISCORD_CALLBACK}
              </InlineCode>
              . Save. Once the new release is running, remove the two that
              contain <InlineCode>{PREFIX.V3}</InlineCode>.
            </li>
            <li>
              GitHub. In the OAuth app&rsquo;s settings, add{" "}
              <InlineCode>
                https://yourdomain.com{FROZEN.OAUTH_CALLBACK("github")}
              </InlineCode>{" "}
              as another callback URL and keep the old one, so sign-in works on
              both releases. Remove the old one once the new release is running.
            </li>
            <li>
              Staff single sign-on. In your identity provider (Okta, Microsoft
              Entra ID, Google Workspace, Keycloak or any other OpenID Connect
              provider), add{" "}
              <InlineCode>
                https://yourdomain.com{FROZEN.STAFF_OIDC_CALLBACK}
              </InlineCode>{" "}
              as a redirect URI on the app registration, and remove the old one
              once the upgrade is done.
            </li>
            <li>
              The IPv4 echo, if you set{" "}
              <InlineCode>NEXT_PUBLIC_IPV4_ECHO_URL</InlineCode>. Change its
              path to <InlineCode>{FROZEN.WHOAMI_IP}</InlineCode> and rebuild:
              it is read at build time. If the proxy on the IPv4-only host names
              the path, change it there too.
            </li>
            <li>
              A health check you wrote yourself. Point it at{" "}
              <InlineCode>{FROZEN.HEALTH}</InlineCode>. The image and the
              compose file already use it.
            </li>
          </ol>
          <p>
            Nothing else needs you. Stored avatar addresses are rewritten when
            the new release first boots, new mail carries the new unsubscribe
            link, and the badge builder hands out the new badge address. A badge
            already pasted somewhere keeps working until v3 retires; copy it
            again from the badge builder when you can.
          </p>
          <p>
            The server tells you what you missed. While an outside system still
            calls an old address, the server log gets one line an hour for it,
            for example{" "}
            <InlineCode>
              [old-address] Stripe is still calling{" "}
              {V3_ADDRESSES.STRIPE_WEBHOOK}: change the webhook endpoint URL in
              the Stripe dashboard to {FROZEN.STRIPE_WEBHOOK} before API v3
              retires
            </InlineCode>
            , and the admin Overview shows an Old v3 addresses row for 30 days
            after the last such call.
          </p>
        </DocsSubSection>

        <DocsSubSection id="in-app-updater" title="The in-app updater">
          <p>
            Installs that run from a source checkout can update from the Updater
            page in the admin panel instead of the steps above: bare Node under
            systemd or PM2, and the panel eggs that run {APP_NAME} from its own
            directory (Pterodactyl, Pelican, unRAID). Only the super admin can
            apply an update, and it asks for their password again and then for a
            second factor, whatever the Require 2FA for staff setting says: a
            code from their authenticator app, or a freshly emailed one. It
            downloads the release tarball, its checksum file and the cosign
            signature bundle of each from the GitHub release, and refuses a
            release that is missing any of the four. It verifies the checksum
            file&apos;s signature first, then the tarball&apos;s, and only then
            compares the checksum, so no hash is trusted before its signature
            is. The signatures must come from the project&apos;s release
            workflow on main or a version tag; anything else aborts the update.
          </p>
          <p>
            Without the <InlineCode>cosign</InlineCode> binary on the host the
            update stops before downloading anything. On a hosting panel, where
            you have no root and only the app folder is kept, put the binary at{" "}
            <InlineCode>data/bin/cosign</InlineCode> in that folder and make it
            executable; updates leave it alone. Setting{" "}
            <InlineCode>VULNRADAR_UPDATER_ALLOW_UNSIGNED=true</InlineCode> in
            the environment lets it continue on the checksum alone; the job is
            then marked unsigned in the panel and its log. It is an environment
            variable rather than an admin setting so that a stolen admin session
            cannot switch it on.
          </p>
          <p>
            It also downloads and verifies the release that is running now, to
            tell your files and edits from the release&apos;s. Your edits to{" "}
            <InlineCode>lib/config/config-values.ts</InlineCode> are backed up
            to <InlineCode>backups/updater</InlineCode> and merged into the new
            release&apos;s copy; if you and the release changed the same lines,
            the update stops before a file is copied and says where the backup
            is. Only files the previous release shipped are removed when the new
            one drops them, so files you added stay, and{" "}
            <InlineCode>public/local</InlineCode> (served at{" "}
            <InlineCode>/local/...</InlineCode>) is never touched: put your own
            static files there. <InlineCode>.env.example</InlineCode> is
            refreshed with each release and <InlineCode>.env</InlineCode> is
            left alone. It then puts the new version together in a folder of its
            own, runs <InlineCode>npm ci --include=dev</InlineCode> and the
            build there, then <InlineCode>npm run db:migrate</InlineCode>, which
            takes the pre-migration backup first. An install whose running
            version has no published release cannot use the updater, and it says
            so before changing anything.
          </p>
          <p>
            The update from 3.9 to 4.0.0 still runs the 3.9 updater, which does
            none of this. Before that one update, back up{" "}
            <InlineCode>lib/config/config-values.ts</InlineCode> and any files
            you added under <InlineCode>public/</InlineCode>, and after it run{" "}
            <InlineCode>npm ci --include=dev</InlineCode> before{" "}
            <InlineCode>npm run build</InlineCode>.
          </p>
          <p>
            Then the new version takes over. It starts beside the old one,
            visitors move to it once it answers, and the old one has up to 30
            seconds to finish its requests before it stops, so there is nothing
            to restart. A scan that takes longer has to be started again. If a
            step before that fails, the version you have keeps running. If it
            fails after the migration, the database already has the changes of
            the new version, and the backup from right before it has the state
            it was in. While it works, the update needs disk space for a second
            copy of the app and memory for a build next to the running one. A
            game panel&apos;s disk limit has to allow for both copies, because
            the updater only sees the free space of the whole machine.
          </p>
          <p>
            Three kinds of install are updated in their own folder instead: one
            that was not started with <InlineCode>npm start</InlineCode> or{" "}
            <InlineCode>node server.mjs</InlineCode>, one without the disk space
            for a copy, and one with a source folder that is a link, a mount, or
            not the app&apos;s to change. The log says so, and when it is done
            you run <InlineCode>npm run build</InlineCode> and restart the
            process yourself. So does the update to 4.4.0, because the updater
            before it does that one. A new version of Node.js always needs a
            restart. The updater refuses to install a release older than the one
            running.
          </p>
          <p>
            The official Docker image sets{" "}
            <InlineCode>VULNRADAR_UPDATER_DISABLED=true</InlineCode>, so there
            the panel shows a reason instead of a button: anything the updater
            wrote into a container would be discarded the next time the
            container is recreated, so an image updates by being replaced, with
            the steps above. Vercel gets the same refusal, and so does any
            install whose app directory the process cannot create files in,
            since an update that fails part way through leaves the files
            describing a version that is not installed.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="upgrade-3-9" title="Upgrading from 3.9 to 4.0">
        <p>
          There are two ways to do it, and the difference is what happens to the
          database you have now. <strong>In place</strong> boots 4.0 on the
          database <InlineCode>DATABASE_URL</InlineCode> already points at, so
          that database changes, and the backup you took first is the only way
          back. <strong>Side by side</strong> copies it into a new database with{" "}
          <InlineCode>db:create</InlineCode> and boots 4.0 on the copy, so the
          old database is never written to and going back is starting the old
          version again. In place is shorter. Side by side costs a second
          database and a few minutes of downtime, and is the one to pick when
          the instance matters more than the time.
        </p>
        <p>
          Either way, read{" "}
          <a href="#breaking-4-0" className={LINK}>
            the breaking changes
          </a>{" "}
          first: two of them (the Stripe endpoint and the sign-in redirect
          addresses) are settings in other people&rsquo;s dashboards that you
          change by hand.
        </p>

        <DocsSubSection id="upgrade-in-place" title="In place">
          <ol className="list-decimal space-y-3 pl-5">
            <li>
              Warn your users. Everyone is signed out once, and anyone halfway
              through a sign-in starts it again.
            </li>
            <li>
              Back up, twice if you can. A plain Postgres dump is one you can
              restore with tools that are not ours, and the app&rsquo;s own
              backup is the encrypted one the restore script reads:
              <CodeBlock
                language="bash"
                shell="host"
                code={`docker compose exec postgres pg_dump -U vulnradar -Fc vulnradar > before-4.0.dump
docker compose exec app node scripts/backup-db.mjs`}
              />
              Copy both off the host. If you changed{" "}
              <InlineCode>POSTGRES_USER</InlineCode> or{" "}
              <InlineCode>POSTGRES_DB</InlineCode>, use your values. Keep the
              note of the tag you are on:{" "}
              <InlineCode>docker-compose.yml</InlineCode> names it.
            </li>
            <li>
              Move to 4.0. On the image, that is the{" "}
              <a href="#upgrade" className={LINK}>
                Image tab above
              </a>
              : set the tag to the 4.0 release, pull, run the new image&rsquo;s
              migrator, then <InlineCode>docker compose up -d</InlineCode>. Take
              the release&rsquo;s own{" "}
              <InlineCode>docker-compose.yml</InlineCode> rather than only
              editing the tag if you can: it now reads mail and Turnstile
              settings from <InlineCode>.env</InlineCode> only, checks{" "}
              <InlineCode>{FROZEN.HEALTH}</InlineCode> and gives the app 40
              seconds to stop. On a source install, either the Source tab, or
              the{" "}
              <a href="#in-app-updater" className={LINK}>
                in-app updater
              </a>
              . The updater that does the 3.9 to 4.0 step is the 3.9 one: it
              copies the files, runs <InlineCode>npm ci</InlineCode> and{" "}
              <InlineCode>npm run db:migrate</InlineCode> against the database
              of the running process, and stops. Then you run{" "}
              <InlineCode>npm ci --include=dev</InlineCode> and{" "}
              <InlineCode>npm run build</InlineCode>, and restart.
            </li>
            <li>
              Watch the first boot, then check it. The schema version line comes
              first, and the other lines appear only when there was something to
              do:
              <CodeBlock
                language="text"
                code={`[VulnRadar] Schema version: v3.0.0 (required: v3.0.0) ✓
[VulnRadar] Staff plan floor: user 1 (super_admin) team -> business
[VulnRadar] Carried 12 verdict(s) and 3 remediation status(es) over to the new finding ids.`}
              />
              <InlineCode>[VulnRadar]</InlineCode> is your{" "}
              <InlineCode>CONFIG_APP_NAME</InlineCode> and the numbers are
              yours. The schema version stays <InlineCode>3.0.0</InlineCode>:
              4.0 did not add a schema version, it adds columns and tables to
              the 3.0.0 one when it boots. The staff line appears once per
              account that was raised. The carry-over line appears when the
              database held verdicts or remediation statuses to move, and it can
              show up a little after the server starts answering, because the
              carry-over runs in the background.
            </li>
            <li>
              Confirm the carry-over finished:
              <CodeBlock
                language="sql"
                code={`SELECT schema_version, legacy_triage_done_at
FROM vulnradar_schema_meta WHERE id = 1;`}
              />
              <InlineCode>legacy_triage_done_at</InlineCode> is a timestamp once
              the carry-over has walked every row without an error. If it is
              still NULL, the next restart runs it again from the start. That is
              safe to repeat: what was already moved is not moved twice. A
              database with nothing to carry over records it on its first boot,
              so a NULL a few minutes after a restart is worth a look at the
              log. On a Postgres shared with other busy apps, the boot can time
              out waiting for a connection and the carry-over retries three
              times (after 2, 10 and 30 seconds) before waiting for the next
              restart; raise{" "}
              <InlineCode>DATABASE_CONNECTION_TIMEOUT_MS</InlineCode> from its
              default of 5000 if the log shows connection timeouts.
            </li>
            <li>
              Sign in as the super admin, open the dashboard, run one scan, and
              open Admin, Overview. If something is wrong, restore the dump from
              step 2 as described in{" "}
              <a href="#rollback" className={LINK}>
                Roll back
              </a>
              .
            </li>
          </ol>
        </DocsSubSection>

        <DocsSubSection id="upgrade-side-by-side" title="Side by side">
          <p>
            This is the in-place path with the risk taken out: 4.0 never runs
            against the database you have now. The only 4.0 code that touches
            the old database is the copy, and the copy only reads it.
          </p>
          <ol className="list-decimal space-y-3 pl-5">
            <li>
              Turn on maintenance mode so nobody is mid-scan: set{" "}
              <InlineCode>MAINTENANCE_MODE=true</InlineCode> in the environment
              and restart. Staff keep access, everyone else sees the maintenance
              page. Then stop the old server, so nothing writes while you copy:
              <CodeBlock
                language="bash"
                shell="host"
                code={`docker compose stop app`}
              />
            </li>
            <li>
              Back up, as in step 2 above. You are not going to need it if
              everything goes to plan, which is not a reason to skip it.
            </li>
            <li>
              Keep a way back to the old version. With the image, write down the
              tag in <InlineCode>docker-compose.yml</InlineCode>. On a source
              install, copy the app folder (or note the tag you are on) before
              you pull the 4.0 code. Leave <InlineCode>.env</InlineCode> as it
              is for now: it still points at the old database.
            </li>
            <li>
              Get the 4.0 code (the 4.0 image, or a checkout of the 4.0 tag) and
              run the copy with <InlineCode>DATABASE_URL</InlineCode> still
              pointing at the <strong>old</strong> database. It is the source:
              <CodeBlock
                language="bash"
                shell="host"
                code={`# Image: with the 4.0 tag set in docker-compose.yml, and 'app' still stopped
docker compose pull app
docker compose run --rm app node scripts/create-fresh-db/create-fresh-db.mjs --target vulnradar_v4 --yes

# Source install, from the 4.0 checkout
npm run db:create -- --target vulnradar_v4 --yes`}
              />
              <InlineCode>--target</InlineCode> names the new database;{" "}
              <InlineCode>--yes</InlineCode> takes every default, which is the
              current schema, a copy of the database{" "}
              <InlineCode>DATABASE_URL</InlineCode> names, and no questions.
              Leave it off to be asked instead. The role in{" "}
              <InlineCode>DATABASE_URL</InlineCode> needs permission to create
              databases. The rules it holds itself to:
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  The source is never modified. The script reads it with SELECT
                  and writes only to the new database.
                </li>
                <li>
                  A target that already exists is refused, and nothing is
                  changed, unless you pass{" "}
                  <InlineCode>--replace-target</InlineCode>, which drops and
                  recreates it. The target can never be the source, with or
                  without that flag.
                </li>
                <li>
                  Old plan ids and <InlineCode>failed</InlineCode> domains are
                  converted on the way, and each table says how many.
                </li>
                <li>
                  Any <InlineCode>[ERR]</InlineCode> line means the new database
                  is incomplete and the command exits 1. Drop the new database,
                  fix what it names, and run it again. A row it skips is one
                  already orphaned in the source, and it lists every one.
                </li>
              </ul>
            </li>
            <li>
              Point the app at the new database. Only the database name in{" "}
              <InlineCode>DATABASE_URL</InlineCode> changes: host, user and
              password stay. In the compose file, that is{" "}
              <InlineCode>POSTGRES_DB=vulnradar_v4</InlineCode> in{" "}
              <InlineCode>.env</InlineCode>, which the app&rsquo;s{" "}
              <InlineCode>DATABASE_URL</InlineCode> is built from. The Postgres
              container ignores that variable once its volume exists, so it
              creates nothing. Change the Stripe and sign-in addresses now, as
              in{" "}
              <a href="#breaking-4-0" className={LINK}>
                the breaking changes
              </a>
              .
            </li>
            <li>
              Build and start 4.0 (<InlineCode>docker compose up -d</InlineCode>
              , or <InlineCode>npm run build</InlineCode> and restart). Its
              first boot runs on the new database, and the log lines and the SQL
              check from the in-place path apply as written. Take{" "}
              <InlineCode>MAINTENANCE_MODE</InlineCode> out again when you are
              satisfied.
            </li>
            <li>
              To roll back, stop 4.0, put <InlineCode>DATABASE_URL</InlineCode>{" "}
              (or <InlineCode>POSTGRES_DB</InlineCode>) back to the old name,
              and start the old version. Whatever happened on the new database
              after the switch stays there: it is not copied back.
            </li>
          </ol>
          <p>
            To see for yourself that the old database was left alone, snapshot
            the counters before the copy and compare after. Row counts must
            match, and the three write counters must not move:
          </p>
          <CodeBlock
            language="sql"
            code={`SELECT relname, n_tup_ins, n_tup_upd, n_tup_del
FROM pg_stat_user_tables ORDER BY relname;`}
          />
          <p>
            Run it connected to the old database, once before and once after.
            Postgres publishes these counters a moment late, so wait several
            seconds after the copy ends. Reading does not change them, and the
            old schema&rsquo;s <InlineCode>vulnradar_schema_meta</InlineCode>{" "}
            row still says what it said.
          </p>
          <DocsCallout
            variant="warning"
            title="Do not use the 3.9 in-app updater for this path"
          >
            <p>
              The 3.9 updater ends by running{" "}
              <InlineCode>npm run db:migrate</InlineCode> as a child of the
              running server, and that child inherits the server&rsquo;s
              environment. The database scripts read{" "}
              <InlineCode>.env.local</InlineCode> and{" "}
              <InlineCode>.env</InlineCode> but never replace a variable the
              shell already set, so it migrates whatever{" "}
              <InlineCode>DATABASE_URL</InlineCode> the server started with: the
              old database, which is the one this path exists to leave alone. Do
              the steps above by hand.
            </p>
          </DocsCallout>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="breaking-4-0" title="Breaking changes in 4.0">
        <p>
          What you have to do, checked against the 3.9.6 and 4.0 code. Anything
          not on this list needs nothing from you.
        </p>
        <DocsTable
          caption="Actions for a self-hosted upgrade from 3.9"
          columns={[
            { key: "what", header: "What changed", className: "w-[30%]" },
            { key: "old", header: "Was", className: "w-[26%]" },
            { key: "now", header: "Is now", className: "w-[26%]" },
            { key: "act", header: "You" },
          ]}
          data={[
            {
              what: "Stripe webhook endpoint",
              old: <InlineCode>{V3_ADDRESSES.STRIPE_WEBHOOK}</InlineCode>,
              now: <InlineCode>{FROZEN.STRIPE_WEBHOOK}</InlineCode>,
              act: "Change the URL on the endpoint in the Stripe dashboard. The signing secret is the same. The old address answers until API v3 retires.",
            },
            {
              what: "GitHub and Discord sign-in, and the GitHub repository connection",
              old: (
                <InlineCode>
                  {V3_ADDRESSES.OAUTH_CALLBACK(":provider")}
                </InlineCode>
              ),
              now: (
                <InlineCode>{FROZEN.OAUTH_CALLBACK(":provider")}</InlineCode>
              ),
              act: "Register the new redirect address in the GitHub OAuth app and the Discord portal. The GitHub repository connection uses the same GitHub address as sign-in.",
            },
            {
              what: "Discord server-join connection",
              old: <InlineCode>{V3_ADDRESSES.DISCORD_CALLBACK}</InlineCode>,
              now: <InlineCode>{FROZEN.DISCORD_CALLBACK}</InlineCode>,
              act: "Add it as a second redirect in the Discord portal.",
            },
            {
              what: "Staff single sign-on",
              old: <InlineCode>{V3_ADDRESSES.STAFF_OIDC_CALLBACK}</InlineCode>,
              now: <InlineCode>{FROZEN.STAFF_OIDC_CALLBACK}</InlineCode>,
              act: "Add the new redirect URI at your identity provider.",
            },
            {
              what: "Google sign-in",
              old: "A sign-in and link option, with GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
              now: "Gone. Those two variables are no longer read",
              act: "Have Google-only accounts set a password before you upgrade, see the warning above. Delete the variables and the Google Cloud client when you like.",
            },
            {
              what: "Commands inside the Docker image",
              old: "npm run db:migrate and the other npm scripts",
              now: "node scripts/..., because the image has no npm, npx, corepack or yarn",
              act: "Change anything of yours that runs npm in the container: cron jobs, aliases, runbooks. A source install keeps npm.",
            },
            {
              what: "Encryption keys",
              old: "API_KEY_ENCRYPTION_KEY",
              now: "The same key, protecting more of the database",
              act: "Do not change it during the upgrade.",
            },
            {
              what: "A reverse proxy that reaches the app over a public address",
              old: "Its X-Forwarded-For was read, whoever sent it",
              now: "Ignored unless the proxy connects from loopback, 172.16.0.0/12 or 192.168.0.0/16",
              act: (
                <>
                  Set <InlineCode>TRUSTED_PROXY_CIDR</InlineCode>, or every
                  visitor shares one rate limit. See{" "}
                  <a href="#other-operator-actions" className={LINK}>
                    other things to check
                  </a>
                  .
                </>
              ),
            },
          ]}
        />
        <p>
          The same table is on the{" "}
          <Link href="/docs/api/versioning#moved" className={LINK}>
            versioning page
          </Link>{" "}
          for every address that moved, including the ones that need nothing
          from you. The{" "}
          <a href="#moved-addresses" className={LINK}>
            steps for each
          </a>{" "}
          are above, including the order that avoids a failed sign-in.
        </p>

        <DocsSubSection id="docker-no-npm" title="No npm in the Docker image">
          <p>
            The 3.9 image had npm, and the 3.9 docs ran the database commands
            through it. In 4.0 an npm command in the container fails with
            &quot;npm: not found&quot;, because the image carries only Node.
            Every <InlineCode>db:*</InlineCode> script is a plain{" "}
            <InlineCode>node scripts/...</InlineCode> command:
          </p>
          <DocsTable
            caption="npm scripts and their node commands"
            columns={[
              {
                key: "npm",
                header: "On a source install",
                className: "font-mono",
              },
              { key: "node", header: "In the image", className: "font-mono" },
            ]}
            data={[
              {
                npm: "npm run db:migrate",
                node: "node scripts/migrate/migrate.mjs",
              },
              {
                npm: "npm run db:migrate:dry-run",
                node: "node scripts/migrate/migrate.mjs --dry-run",
              },
              {
                npm: "npm run db:create",
                node: "node scripts/create-fresh-db/create-fresh-db.mjs",
              },
              {
                npm: "npm run db:create:dry-run",
                node: "node scripts/create-fresh-db/create-fresh-db.mjs --dry-run",
              },
              { npm: "npm run db:backup", node: "node scripts/backup-db.mjs" },
              {
                npm: "npm run db:restore",
                node: "node scripts/restore-db.mjs",
              },
              {
                npm: "npm run db:diagnose",
                node: "node scripts/maintenance/db-diagnose.mjs",
              },
              {
                npm: "npm run db:diagnose-2fa",
                node: "node scripts/maintenance/db-diagnose-2fa.mjs",
              },
              {
                npm: "npm run db:repair",
                node: "node scripts/maintenance/db-repair.mjs",
              },
              {
                npm: "npm run db:repair-2fa",
                node: "node scripts/maintenance/db-repair-2fa.mjs",
              },
              {
                npm: "npm run db:repair-sequences",
                node: "node scripts/maintenance/db-repair-sequences.mjs",
              },
              {
                npm: "npm run db:rotate-key",
                node: "node scripts/maintenance/db-rotate-key.mjs",
              },
              {
                npm: "npm run db:privatize-extension-scans",
                node: "node scripts/maintenance/privatize-extension-scans.mjs",
              },
              {
                npm: "npm run db:mask-saved-secrets",
                node: "node scripts/maintenance/mask-saved-secrets.mjs",
              },
            ]}
          />
          <p>
            Run them as{" "}
            <InlineCode>docker compose exec app node ...</InlineCode> against
            the running container, or{" "}
            <InlineCode>docker compose run --rm app node ...</InlineCode> for a
            throwaway one. The image also turns the in-app updater off.
          </p>
        </DocsSubSection>

        <DocsSubSection id="keep-your-keys" title="Keep your keys">
          <p>
            Four secrets decide whether stored data still opens. None of them
            may change during the upgrade, and changing one afterwards is a
            rotation with its own steps, see{" "}
            <a href="#key-rotation" className={LINK}>
              Rotating the encryption key
            </a>
            .
          </p>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> (required, 64 hex
              characters) encrypts two-factor seeds, Discord and GitHub tokens,
              saved AI provider keys, webhook secrets and addresses, the secret
              admin settings and stored data exports. A new value makes all of
              those unreadable. 4.0 encrypts webhook addresses and the secret
              settings on its first boot, so the key matters more than it did on
              3.9. API keys are not on the list: 4.0 stores them as a digest.
            </li>
            <li>
              <InlineCode>PREVIOUS_API_KEY_ENCRYPTION_KEY</InlineCode> is only
              for a rotation in progress. Leave it as it is.
            </li>
            <li>
              <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode> encrypts the
              backups, and falls back to{" "}
              <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> when unset. Lose
              it, or change it, and the backups made under it cannot be
              restored, including the one you take before this upgrade.
            </li>
            <li>
              <InlineCode>AUTH_SECRET</InlineCode>, when set, signs the sign-in
              state tokens and keys the stored digests of password-reset and
              email-verification links. Changing it does not lose data, but it
              invalidates every link that has not been used yet.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection id="v3-sunset" title="API v3 and your instance">
          <p>
            v3 keeps answering on your instance after its sunset date unless you
            set <InlineCode>API_V3_SUNSET_ENFORCE</InlineCode> in the
            environment. It is off by default, so nothing you have calling v3
            stops on the day you upgrade, and nothing stops later unless you
            choose it. Every v3 reply carries{" "}
            <InlineCode>Deprecation</InlineCode> and{" "}
            <InlineCode>Sunset</InlineCode> headers. The{" "}
            <Link href="/docs/api/migrate-v4" className={LINK}>
              v4 migration guide
            </Link>{" "}
            has the rest.
          </p>
        </DocsSubSection>

        <DocsSubSection
          id="other-operator-actions"
          title="Other things to check"
        >
          <ul className="list-disc space-y-2 pl-5">
            <li>
              Mail and Turnstile settings. The compose file no longer copies{" "}
              <InlineCode>SMTP_*</InlineCode>,{" "}
              <InlineCode>CONTACT_EMAIL</InlineCode>,{" "}
              <InlineCode>SUPPORT_EMAIL</InlineCode> and{" "}
              <InlineCode>TURNSTILE_*</InlineCode> from your shell. They come
              from <InlineCode>.env</InlineCode> only, so a value you exported
              before <InlineCode>docker compose up</InlineCode> has to move
              there, or mail stops and signup fails its Turnstile check.
            </li>
            <li>
              Your reverse proxy&rsquo;s address. 3.9 read the visitor from{" "}
              <InlineCode>X-Forwarded-For</InlineCode> whoever sent it. 4.0
              reads it only from loopback, Docker&rsquo;s bridge ranges and what
              you list in <InlineCode>TRUSTED_PROXY_CIDR</InlineCode>. On a
              panel such as Pterodactyl, nginx often reaches the app over the
              server&rsquo;s own public address, which is none of those. The app
              then logs one warning, shows it under System Health, and both name
              the address and the line to add. Add it only when that address is
              your own proxy: see{" "}
              <Link
                href="/docs/self-hosting/production#client-ips"
                className={LINK}
              >
                client IPs
              </Link>
              .
            </li>
            <li>
              Staff two-step sign-in. A staff account without two-step sign-in
              cannot apply an update from the admin panel or sign in as another
              user, even with Require 2FA for staff off. Set it up first.
            </li>
            <li>
              Stripe, if you take payments. Add{" "}
              <InlineCode>charge.dispute.closed</InlineCode> to the
              endpoint&rsquo;s events, or a won dispute never reaches the app,
              and <InlineCode>customer.subscription.trial_will_end</InlineCode>{" "}
              if you made the endpoint by hand. Running the admin setup again
              does not add them once{" "}
              <InlineCode>STRIPE_WEBHOOK_SECRET</InlineCode> is set. A
              restricted key needs Disputes write permission.
            </li>
            <li>
              Staff single sign-on on Microsoft Entra ID, which sends no{" "}
              <InlineCode>email_verified</InlineCode> claim: see the upgrade
              note above.
            </li>
            <li>
              Who operates your instance. The footer, the legal pages and
              receipts say &ldquo;the operator of this instance&rdquo; or leave
              the line out until you set <InlineCode>OPERATOR_NAME</InlineCode>{" "}
              and the settings beside it, with a DMCA agent if you have one.
              They are listed under{" "}
              <Link
                href="/docs/config#operator"
                className="text-primary underline-offset-2 hover:underline"
              >
                Who operates this instance
              </Link>
              . The legal pages and <InlineCode>security.txt</InlineCode> point
              at your contact page until you set{" "}
              <InlineCode>LEGAL_EMAIL</InlineCode> and{" "}
              <InlineCode>SECURITY_EMAIL</InlineCode>. Set the support email too
              (Admin &gt; Settings): alerts about new contact messages and
              tickets go to it, and none are sent until it is set (before 3.9.7
              ticket alerts went to vulnradar.dev). The legal pages that ship
              are a starting point: have your own terms and privacy policy.
            </li>
          </ul>
        </DocsSubSection>
      </DocsSection>

      <DocsSection
        id="first-boot"
        title="What the first boot changes on its own"
      >
        <p>
          Nothing here needs you, but it is why a 4.0 database cannot be handed
          back to 3.9 without the backup. Each step is safe to repeat, and each
          one runs on the first boot of 4.0 against a 3.9 database, whether you
          got there in place or by copy.
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            Plan ids. <InlineCode>core_supporter</InlineCode> and{" "}
            <InlineCode>pro_supporter</InlineCode> become{" "}
            <InlineCode>pro</InlineCode>, and{" "}
            <InlineCode>elite_supporter</InlineCode> becomes{" "}
            <InlineCode>team</InlineCode>, on accounts, gifts, billing events,
            referrals, trial claims and the monthly revenue snapshots. Stripe is
            not touched: a subscription bought before 4.0 keeps billing its old
            price until it ends, and is read as the new plan.
          </li>
          <li>
            Domains. A domain left on the old <InlineCode>failed</InlineCode>{" "}
            status becomes <InlineCode>pending</InlineCode> if it was never
            verified, and <InlineCode>reverify_failed</InlineCode> if it was
            verified once.
          </li>
          <li>
            Staff plans. Staff roles get at least Pro and the super admin at
            least Business. The boot only raises a plan, never lowers one, and
            leaves a higher paid or gifted plan alone. Each change logs a{" "}
            <InlineCode>Staff plan floor</InlineCode> line.
          </li>
          <li>
            Triage. Verdicts and remediation statuses recorded against the old
            finding ids are copied to the new ids, so what your team marked as a
            false positive or accepted risk stays marked. It runs in the
            background and records when it is done in{" "}
            <InlineCode>vulnradar_schema_meta.legacy_triage_done_at</InlineCode>
            .
          </li>
          <li>
            Secrets at rest. Webhook addresses and the secret admin settings are
            encrypted, API keys are replaced by a digest, stored Google sign-in
            data is deleted, and stored avatar addresses are rewritten to the
            new path. These are the changes behind{" "}
            <a href="#rollback" className={LINK}>
              Roll back
            </a>
            .
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="billing-off" title="With billing off">
        <p>
          Billing is controlled by{" "}
          <InlineCode>CONFIG_BILLING_ENABLED</InlineCode> in{" "}
          <InlineCode>lib/config/config-values.ts</InlineCode>. The file ships
          with it <InlineCode>true</InlineCode>, so a self-hosted instance has
          plan limits until you set it to <InlineCode>false</InlineCode> and
          rebuild (the install page shows the line). With it{" "}
          <InlineCode>false</InlineCode>:
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            there are no plan limits: every account is on the unlimited-mode
            limit;
          </li>
          <li>
            nothing is gated behind a plan, because every feature check passes;
          </li>
          <li>
            no scan history is deleted, whatever the retention settings say;
          </li>
          <li>
            the plan changes dated by{" "}
            <InlineCode>BILLING_PLAN_CHANGES_EFFECTIVE_DATE</InlineCode> (
            {CONFIG_BILLING_PLAN_CHANGES_EFFECTIVE_DATE} as shipped) do not
            apply, and the notice that announces them is not shown.
          </li>
        </ul>
        <p>
          With billing on, the plans are the new four, and nothing changes
          before that date: every account keeps the higher of its old and new
          limits, no feature moves behind a plan, and no history is deleted. The
          date, the limits and the retention windows are settings under Admin,
          Settings, Billing.
        </p>
      </DocsSection>

      <DocsSection id="rollback" title="Roll back">
        <p>
          Roll back by restoring the backup you took just before the upgrade,
          then putting the previous release back. Reverting the image alone is
          only safe when the new version changed nothing in the database. If it
          did, the old code will not tolerate the new schema, so the database
          has to go back too, and an upgrade across 4.0.0 changed data that
          cannot be converted back: API keys, webhook addresses and the secret
          settings.
        </p>
        <CodeBlock
          language="bash"
          shell="host"
          code={`# Stop only the app, so Postgres stays up for the restore.
docker compose stop app

# --replace drops what is in the public schema and loads the backup in one
# transaction, after --yes confirms it. A backup that does not apply leaves
# the database as it was.
docker compose run --rm app node scripts/restore-db.mjs \\
  --file=./backups/<the dump from step 1> --replace --yes

# Then the code. <previous-tag> is what git describe printed in step 1. On a
# local-config branch it names your commit, so your config edits come back
# with it.
git checkout <previous-tag>
docker compose build app && docker compose up -d

# Prebuilt image: put the previous tag back in docker-compose.yml instead.
docker compose pull app && docker compose up -d`}
        />
        <p>
          On a managed database, run{" "}
          <InlineCode>docker compose stop app</InlineCode> first, then restore
          into a new empty one and keep the old database until the app is back.
          If your provider gives you only the one, run{" "}
          <InlineCode>DROP DATABASE vulnradar</InlineCode> and{" "}
          <InlineCode>CREATE DATABASE vulnradar OWNER vulnradar</InlineCode>{" "}
          from psql, connected to any other database: Postgres refuses to drop
          the one you are in, or one the app still holds open. Then point{" "}
          <InlineCode>DATABASE_URL</InlineCode> at it and restore:
        </p>
        <CodeBlock
          language="bash"
          shell="host"
          code={`docker compose run --rm app node scripts/restore-db.mjs \\
  --file=./backups/<the dump from step 1> --yes
git checkout <previous-tag>
docker compose build app && docker compose up -d`}
        />
        <p>
          The migrator does ship reversible transitions (every version file
          exports both an <InlineCode>upgrade</InlineCode> and a{" "}
          <InlineCode>downgrade</InlineCode> plan, and{" "}
          <InlineCode>node scripts/migrate/migrate.mjs</InlineCode> lets you
          pick an older target), but a downgrade changes the schema and nothing
          else, and it drops tables and columns and makes you type{" "}
          <InlineCode>yes-delete-data</InlineCode> to confirm. It cannot turn a
          digest back into an API key or ciphertext back into a webhook address.
          Restoring the backup you took in step 1 is the safer route and is the
          one to reach for unless you know exactly what the downgrade removes.
        </p>
      </DocsSection>

      <DocsSection id="migration" title="Schema migration">
        <p>
          The upgrade steps above run the migrator for you. This is what it does
          and how to run it by hand. This build requires v{MIN_SCHEMA_VERSION}
          {PREVIOUS_SCHEMA_VERSION
            ? `, so a database still on v${PREVIOUS_SCHEMA_VERSION} is migrated up with the ${PREVIOUS_SCHEMA_VERSION}-to-${MIN_SCHEMA_VERSION} step`
            : ""}
          . The migrator reads <InlineCode>vulnradar_schema_meta</InlineCode> to
          detect the current schema (and fingerprints the tables when there is
          no row), picks the target version, builds a DDL plan, and applies it
          in a single transaction. Before it runs any DDL it writes a backup of
          its own, to <InlineCode>&lt;BACKUP_DIR&gt;/pre-migration</InlineCode>{" "}
          and pruned after{" "}
          <InlineCode>MIGRATION_BACKUP_RETENTION_DAYS</InlineCode> (default 90
          days).
        </p>
        <CodeBlock
          language="bash"
          shell="host"
          code={`# Preview the plan first
node scripts/migrate/migrate.mjs --dry-run

# Then run for real (interactive)
node scripts/migrate/migrate.mjs`}
        />
        <p>
          Flags accepted by the CLI: <InlineCode>--dry-run</InlineCode>,{" "}
          <InlineCode>--yes</InlineCode> (non-interactive, accept every default)
          and <InlineCode>--help</InlineCode>. It also goes non-interactive on
          its own whenever stdin is not a terminal, which is what makes{" "}
          <InlineCode>
            docker compose run --rm app node scripts/migrate/migrate.mjs
          </InlineCode>{" "}
          work in a pipeline. The target version is selected interactively;
          downgrades require typing <InlineCode>yes-delete-data</InlineCode>.
        </p>
        <p>
          The image has no npm, so <InlineCode>npm run db:migrate</InlineCode>{" "}
          inside the container fails with &quot;npm: not found&quot;. Every{" "}
          <InlineCode>db:*</InlineCode> script in{" "}
          <InlineCode>package.json</InlineCode> is a{" "}
          <InlineCode>node scripts/...</InlineCode> command, and that is what to
          run there. A source install can use either.
        </p>
        <DocsSubSection id="side-by-side-clone" title="Side-by-side clone">
          <p>
            To create a new database, for example to test an upgrade on a copy
            of production, use <InlineCode>db:create</InlineCode>:
          </p>
          <CodeBlock
            language="bash"
            shell="host"
            code={`# Preview
node scripts/create-fresh-db/create-fresh-db.mjs --dry-run

# Interactive: choose source DB, target DB name, copy data?
node scripts/create-fresh-db/create-fresh-db.mjs`}
          />
          <p>
            Copying a database from before 4.0 into the current schema converts
            the values 4.0 replaced, with the same mapping the migration uses:{" "}
            <InlineCode>core_supporter</InlineCode> and{" "}
            <InlineCode>pro_supporter</InlineCode> become{" "}
            <InlineCode>pro</InlineCode>,{" "}
            <InlineCode>elite_supporter</InlineCode> becomes{" "}
            <InlineCode>team</InlineCode> (the MRR snapshot buckets are merged),
            and a domain left at <InlineCode>failed</InlineCode> becomes{" "}
            <InlineCode>pending</InlineCode>, or{" "}
            <InlineCode>reverify_failed</InlineCode> if it was ever verified.
            Each table that holds such values gets a line saying how many were
            converted.
          </p>
          <p>
            A row the new database still refuses stops the copy with an{" "}
            <InlineCode>[ERR]</InlineCode> line naming the table, the constraint
            and the row&apos;s key, and the command exits 1. So does a table
            that comes up short in the final count. Any{" "}
            <InlineCode>[ERR]</InlineCode> means the new database is incomplete:
            drop it, fix the cause and run the command again. The source
            database is never modified. The only rows it skips are ones already
            orphaned in the source (their parent row does not exist there
            either), and it lists every one of them.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="version" title="Version check">
        <p>
          {APP_NAME} compares its installed version against the latest GitHub
          release once per hour.
        </p>
        <CodeBlock
          language="bash"
          shell="host"
          code="curl https://scanner.yourdomain.com/api/version"
        />
        <p>
          Signed-in staff get this answer, cached for 1 hour upstream of GitHub.
          Anyone else gets the same keys with <InlineCode>current</InlineCode>{" "}
          set to the release line, <InlineCode>engine</InlineCode> and{" "}
          <InlineCode>latest</InlineCode> null and{" "}
          <InlineCode>status</InlineCode> unknown, so a script cannot use it to
          tell whether you are behind. Staff see the same comparison in the
          admin Updater.
        </p>
        <CodeBlock
          language="json"
          code={`{
  "current": "${APP_VERSION}",
  "engine": "${ENGINE_VERSION}",
  "latest": "${APP_VERSION}",
  "status": "up-to-date",
  "message": "You're running the latest version.",
  "release_url": "https://github.com/${APP_REPO}/releases/tag/v${APP_VERSION}"
}`}
        />
        <DocsTable
          caption="The status values of the version check"
          columns={[
            { key: "status", header: "status", className: "font-mono" },
            { key: "meaning", header: "Meaning", className: "w-full" },
          ]}
          data={[
            { status: "up-to-date", meaning: "Running the latest release." },
            {
              status: "behind",
              meaning:
                "A newer release exists, and release_url points to it. To move to it, follow the Upgrade section above.",
            },
            {
              status: "ahead",
              meaning:
                "Running a version newer than the latest release (development or a release candidate).",
            },
            {
              status: "unknown",
              meaning:
                "GitHub is unreachable or rate-limited, or the repository does not exist.",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="diagnostics" title="Database diagnostics and repair">
        <p>
          Every one of these reports before it writes. Run the{" "}
          <InlineCode>diagnose</InlineCode> command first and read the output;
          the <InlineCode>repair</InlineCode> commands only act on what the
          matching diagnostic flagged.
        </p>
        <DocsTable
          columns={[
            { key: "command", header: "Command" },
            { key: "what", header: "What it does" },
          ]}
          data={[
            {
              command: "node scripts/maintenance/db-diagnose.mjs",
              what: "Introspects the live schema and reports data corruption: foreign-key orphans, encrypted columns that will not decrypt, out-of-range enum values, impossible timestamps.",
            },
            {
              command: "node scripts/maintenance/db-repair.mjs",
              what: "Applies the fixes db:diagnose found. Dry run by default; a real write needs --apply --admin-id=<id> and is recorded in admin_audit_log.",
            },
            {
              command: "node scripts/maintenance/db-diagnose-2fa.mjs",
              what: "Reports accounts whose 2FA columns are internally inconsistent.",
            },
            {
              command: "node scripts/maintenance/db-repair-2fa.mjs",
              what: "Fixes only the rows db:diagnose-2fa proved corrupt. It cannot unlock a healthy account.",
            },
            {
              command: "node scripts/maintenance/db-rotate-key.mjs",
              what: "Re-encrypts every value still on PREVIOUS_API_KEY_ENCRYPTION_KEY under the current key, as the last step of a key rotation. Dry run by default; --apply asks you to confirm a fresh backup first.",
            },
            {
              command: "node scripts/maintenance/db-repair-sequences.mjs",
              what: "Resets the Postgres identity sequences, which is what causes duplicate-key errors on insert after a restore.",
            },
            {
              command: "node scripts/backup-db.mjs",
              what: "Writes a full dump. Run this before any upgrade or repair.",
            },
            {
              command: "node scripts/restore-db.mjs",
              what: "Restores a dump written by db:backup.",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/administration#backups",
              label: "Administration, Backups",
              reason:
                "The admin panel tab that runs the same script, and who may use it.",
            },
            {
              href: "/docs/config#layer-2",
              label: "Configuration",
              reason: "Every environment variable, including the backup ones.",
            },
            {
              href: "/docs/troubleshooting",
              label: "Troubleshooting scans",
              reason: "For a symptom in a scan rather than in the install.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
