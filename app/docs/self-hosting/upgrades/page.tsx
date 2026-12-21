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
import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import { PREFIX } from "@/lib/api/route-registry";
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
    <div className="space-y-12 sm:space-y-16">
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
            Scheduled backups in the admin panel are off by default and run
            daily when you turn them on. If you would rather own the schedule, a
            crontab line does the same job. <InlineCode>-T</InlineCode> turns
            off the terminal that cron does not have:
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
            image already includes it.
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
          not optional. Always go to a release tag, never to{" "}
          <InlineCode>main</InlineCode>. The in-app Updater is disabled in the
          published image (<InlineCode>VULNRADAR_UPDATER_DISABLED</InlineCode>),
          so an image upgrades with the steps below.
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
              GitHub. A GitHub OAuth app has one Authorization callback URL.
              Change it to{" "}
              <InlineCode>
                https://yourdomain.com{FROZEN.OAUTH_CALLBACK("github")}
              </InlineCode>{" "}
              right after step 5, when the new container is running: until then
              the old release sends the old address and GitHub would refuse it.
              GitHub sign-in and the repository connection fail for the minute
              in between. A GitHub App takes several callback URLs: add the new
              one first and remove the old one afterwards.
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
            Installs that run from a source checkout can update from Admin,
            Updater instead of the steps above: bare Node under systemd or PM2,
            and the panel eggs that run {APP_NAME} from its own directory
            (Pterodactyl, Pelican, unRAID). Only the super admin can apply an
            update, and it asks for their password again and then for a second
            factor, whatever the Require 2FA for staff setting says: a code from
            their authenticator app, or a freshly emailed one. It downloads the
            release tarball, its checksum file and the cosign signature bundle
            of each from the GitHub release, and refuses a release that is
            missing any of the four. It verifies the checksum file&apos;s
            signature first, then the tarball&apos;s, and only then compares the
            checksum, so no hash is trusted before its signature is. The
            signatures must come from the project&apos;s release workflow on
            main or a version tag; anything else aborts the update.
          </p>
          <p>
            Without the <InlineCode>cosign</InlineCode> binary on the host the
            update stops before downloading anything. Setting{" "}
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
            left alone. It then copies the files over the app directory, runs{" "}
            <InlineCode>npm ci --include=dev</InlineCode> (the build needs the
            dev dependencies), then <InlineCode>npm run db:migrate</InlineCode>,
            which takes the pre-migration backup first. An install whose running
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
            It stops there. It does not build and it does not restart: when the
            log says it is done, run <InlineCode>npm run build</InlineCode> and
            restart the process yourself. It also refuses to install a release
            older than the one running.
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
    </div>
  );
}
