/**
 * VulnRadar boot schema, part 3 of 4: embeddable badges, support tickets,
 * module-owned DDL, and the indexes that have to wait for them.
 *
 * The last group of tables, plus the foreign-key indexes that could not go in
 * part 2 because their tables are created here. A multi-statement query runs
 * as one implicit transaction, so a CREATE INDEX naming a table that does not
 * exist yet would roll back every other index in the same call.
 */

import { appliedSql, columnExists, relationExists } from "./applied-probe.mjs";

/**
 * The product's own check text (a finding's title, description, fix) in
 * another language, cached by the text it was translated from: source_hash
 * is the SHA-256 of the English fields, so editing a check retires its old
 * translations without a sweep. fields holds the translated fields as an
 * object; model names what produced them. No user data: it is part of the
 * product, not of any account, so account deletion and the data export do
 * not touch it. Imported by the migration, like LIFECYCLE_EMAILS_SQL.
 */
export const FINDING_TRANSLATIONS_SQL = `
  CREATE TABLE IF NOT EXISTS finding_translations (
    check_id TEXT NOT NULL,
    locale VARCHAR(10) NOT NULL,
    source_hash CHAR(64) NOT NULL,
    fields JSONB NOT NULL,
    model TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (check_id, locale, source_hash)
  );
`;

/** @type {import("./index.mjs").SchemaStep[]} */
export const integrationSchemaSteps = [
  // ── Run initial cleanup ───────────────────────────────────────

  // ── Schedule periodic cleanup ─────────────────────────────────
  // In-process cleanup runs every 5 minutes. The shortest
  // meaningful user-facing TTL is email_2fa_codes (10 min), so 5
  // min cadence keeps stale entries from lingering more than
  // halfway through their next scheduled run. The in-process
  // setInterval only fires in long-lived deployments (Node,
  // Docker, self-hosted); for serverless deployments the cleanup
  // job won't run — accept that limitation. Staff can also force
  // a run from the admin UI: POST /api/v3/admin/cleanup.

  // ── Schedule the scheduled-scans worker ──────────────────────
  // Polls scheduled_scans for anything due every
  // CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS (2 min by default) rather
  // than trying to align exactly with each schedule's own frequency --
  // same "poll on a short fixed cadence, not per-row timers" approach
  // as the cleanup job above. See lib/scanner/scheduled-scans-worker.ts
  // for the claim/concurrency/notification design.

  // ── Posture digest: schema + periodic worker ──────────────────
  // ensureDigestSchema() adds users.digest_email_enabled/
  // last_digest_sent_at and notification_preferences.email_posture_digest
  // (additive, self-healing) before the worker's first poll tick can
  // reference them. See lib/notifications/posture-digest.ts.

  // ── Periodic domain re-verification ──────────────────────────────
  // On by default (DOMAIN_REVERIFY_ENABLED, see registry.ts) -- a
  // safety mechanism, not an opt-in convenience feature, unlike the
  // scheduled-backup worker below. Closes the gap where a verified
  // domain that later changes hands keeps the original account's
  // active-probes permission forever. See lib/domains/reverify-worker.ts.

  // ── Scheduled database backups ──────────────────────────────────
  // Off by default (SCHEDULED_BACKUP_ENABLED, see registry.ts) -- the
  // timer is always registered so flipping the setting on takes effect
  // on the next tick without a restart, same as posture digests above.
  // See lib/backup/scheduled-backup-worker.ts.

  // ════════════════════════════════════════════════════════════════
  // HOST BADGES - stable per-user-per-URL token for the "Secured by
  // VulnRadar" embeddable badge (app/badge/page.tsx), so a badge
  // embedded once on an external site keeps showing that URL's LATEST
  // completed scan by date -- never a best-ever result -- without the
  // owner ever touching the embed code again. Distinct from
  // scan_history.share_token, which pins a badge/share link to one
  // specific scan forever; a host_badges token instead resolves, on
  // every image request, to whichever scan_history row for
  // (user_id, url) has the newest scanned_at. See
  // app/api/badge/[token]/route.ts, which tries a share_token_hash
  // match first (unchanged, for badges/links issued before this
  // feature existed) and falls back to badge_token_hash.
  //
  // Part of the v2.0.0-to-3.0.0.mjs squashed migration, applied here
  // too so a fresh `docker compose up` gets this table without an
  // explicit `npm run db:migrate` -- every other v3+ table follows the
  // same auto-create-on-boot + explicit-migration dual path.
  // ════════════════════════════════════════════════════════════════
  {
    id: "host-badges",
    onError: "warn",
    warning: "Failed to create/verify host_badges",
    sql: `
        CREATE TABLE IF NOT EXISTS host_badges (
          id BIGSERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          url TEXT NOT NULL,
          badge_token TEXT NOT NULL UNIQUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          revoked_at TIMESTAMPTZ
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_host_badges_user_url
          ON host_badges (user_id, url);
    `,
  },

  // badge_token_hash is a generated column -- separate statement, same
  // reason as scan_history.share_token_hash above (PostgreSQL disallows
  // mixing generated and regular columns in one ALTER, and IF NOT
  // EXISTS is unsupported for generated columns on older PG versions).
  {
    id: "host-badges-badge-token-hash",
    onError: "ignore",
    sql: `
        ALTER TABLE host_badges
          ADD COLUMN IF NOT EXISTS badge_token_hash TEXT
          GENERATED ALWAYS AS (encode(sha256(badge_token::bytea), 'hex')) STORED;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_host_badges_token_hash
          ON host_badges(badge_token_hash);
    `,
  },

  // scope controls whose scans a badge resolves against: 'user' (the
  // default, matching the original behavior) only ever shows the badge
  // owner's own scans of that URL; 'global' shows whichever completed
  // scan of that URL is newest, by anyone. Owner-toggleable, off by
  // default so a badge never starts pulling in a stranger's scan data
  // without the owner opting in. See app/api/badge/[token]/route.ts
  // and app/api/v3/shared/[token]/route.ts for how the JOIN branches on
  // this, and app/api/v3/badge/site/route.ts's PATCH handler for the
  // toggle itself.
  {
    id: "host-badges-scope",
    onError: "warn",
    warning: "Failed to add host_badges.scope",
    sql: `
        ALTER TABLE host_badges
          ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'user'
          CHECK (scope IN ('user', 'global'));
    `,
  },

  // What the badge shows and how it looks, chosen in the /badge builder and
  // parsed by lib/badge/options.ts before it is stored. NULL is the badge as
  // it rendered before options existed, which is every row that predates this
  // column, so no badge already embedded in a README changes. Lives with the
  // badge rather than in the embed URL, so an embed cannot be restyled by
  // editing its link.
  {
    id: "host-badges-options",
    onError: "warn",
    warning: "Failed to add host_badges.options",
    sql: `
        ALTER TABLE host_badges
          ADD COLUMN IF NOT EXISTS options JSONB
          CHECK (options IS NULL OR jsonb_typeof(options) = 'object');
    `,
  },

  // Contact-form submissions, stored because emailing them was the only
  // record there was.
  //
  // Both contact routes built two emails, fired them with a void inside a
  // queueMicrotask, caught any failure into a console.error, and returned
  // "Thanks for reaching out. We will get back to you soon." A DNS failure at
  // the mail host, a bad SMTP credential, a bounce or a spam filter therefore
  // lost the message outright: the sender was told it arrived and nobody here
  // ever knew it existed. The security category makes that worse than a lost
  // sales lead.
  //
  // No user_id: the landing form takes submissions from people with no
  // account, and the account form's sender is identified by the address they
  // typed rather than their session, which is what support replies to. The
  // address is stored in clear for the same reason, and account deletion
  // purges by recipient the way email_logs already does.
  {
    id: "contact-submissions",
    onError: "warn",
    warning: "Failed to create/verify contact_submissions",
    sql: `
        CREATE TABLE IF NOT EXISTS contact_submissions (
          id SERIAL PRIMARY KEY,
          source VARCHAR(20) NOT NULL DEFAULT 'contact'
            CHECK (source IN ('contact', 'landing')),
          name VARCHAR(120) NOT NULL,
          email VARCHAR(254) NOT NULL,
          subject VARCHAR(200),
          category VARCHAR(40) NOT NULL DEFAULT 'other',
          message TEXT NOT NULL,
          ip_address VARCHAR(64),
          -- 'pending' until the send settles, so a row still pending long
          -- after its created_at means the process died mid-send.
          email_status VARCHAR(20) NOT NULL DEFAULT 'pending'
            CHECK (email_status IN ('pending', 'sent', 'failed')),
          email_error TEXT,
          handled_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_contact_submissions_created
          ON contact_submissions(created_at DESC);
        -- The query staff actually run: what has come in that nobody has
        -- picked up, and what failed to reach us by mail.
        CREATE INDEX IF NOT EXISTS idx_contact_submissions_unhandled
          ON contact_submissions(created_at DESC) WHERE handled_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_contact_submissions_email
          ON contact_submissions(email);
    `,
  },

  // In-app support tickets: a two-way thread between a user (any plan,
  // including free) and staff, for billing/scanning/account questions.
  // support_tickets is the thread header; support_ticket_messages holds
  // each reply. author_user_id is SET NULL (not CASCADE) so a message
  // survives the author's account deletion for the other party's record,
  // while a whole ticket CASCADE-deletes with its owner.
  {
    id: "support-tickets",
    onError: "warn",
    warning: "Failed to create/verify support ticket tables",
    sql: `
        CREATE TABLE IF NOT EXISTS support_tickets (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          subject VARCHAR(200) NOT NULL,
          category VARCHAR(20) NOT NULL DEFAULT 'other'
            CHECK (category IN ('billing', 'scanning', 'account', 'other')),
          status VARCHAR(20) NOT NULL DEFAULT 'open'
            CHECK (status IN ('open', 'awaiting_staff', 'awaiting_user', 'resolved', 'closed')),
          assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_support_tickets_user
          ON support_tickets(user_id, last_message_at DESC);
        CREATE INDEX IF NOT EXISTS idx_support_tickets_status
          ON support_tickets(status, last_message_at DESC);
        CREATE TABLE IF NOT EXISTS support_ticket_messages (
          id SERIAL PRIMARY KEY,
          ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
          author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          is_staff BOOLEAN NOT NULL DEFAULT FALSE,
          body TEXT NOT NULL,
          -- Support across a language barrier (lib/support/translate.ts).
          -- body is always exactly what the author typed; body_locale is the
          -- language they wrote it in, and translations caches the message in
          -- other languages so each side reads the thread in their own.
          body_locale VARCHAR(10),
          translations JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_ticket
          ON support_ticket_messages(ticket_id, created_at);
        -- Owner-granted, per-user collaboration: a ticket owner can share a
        -- ticket with SPECIFIC teammates (users who share a team with them),
        -- never the whole team automatically. Shared users can read and reply,
        -- but only the owner (or staff) changes status or manages shares.
        CREATE TABLE IF NOT EXISTS support_ticket_shares (
          ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
          shared_with_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          shared_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (ticket_id, shared_with_user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_support_ticket_shares_user
          ON support_ticket_shares(shared_with_user_id);
    `,
  },

  // Which staff member owns a ticket, so "Assign to me" and the inbox's
  // "Mine" filter have something to read. SET NULL rather than CASCADE: a
  // staff account leaving must put its tickets back in the shared queue, not
  // delete the customer's thread. The partial index is that filter's query
  // (one assignee's tickets, most recently active first) and doubles as the
  // foreign-key index the SET NULL needs; unassigned tickets stay out of it.
  {
    id: "support-tickets-assigned-to",
    onError: "warn",
    warning: "Failed to add support_tickets.assigned_to",
    sql: `
        ALTER TABLE support_tickets
          ADD COLUMN IF NOT EXISTS assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_support_tickets_assigned
          ON support_tickets(assigned_to, last_message_at DESC)
          WHERE assigned_to IS NOT NULL;
    `,
  },

  // ════════════════════════════════════════════════════════════════
  // STAFF INVITES + ADMIN AUDIT LOG ARCHIVE + POSTURE DIGEST COLUMNS
  //
  // Three pieces of DDL that live in a helper module rather than here.
  // staff_invites and admin_audit_log_archive used to exist only as lazy
  // runtime DDL (AUDIT-013 schema-02) and were wired into the boot path; the
  // posture-digest columns were never wired into anything but the boot path at
  // all, so users.digest_email_enabled, users.last_digest_sent_at and
  // notification_preferences.email_posture_digest existed on a booted database
  // and on no other path.
  //
  // Each of those modules stays the owner of its own DDL (each has its own
  // unit test asserting exactly what it runs), so these are moduleSource
  // steps: the boot path calls the module's ensure*() helper, and a path that
  // cannot import TypeScript reads the DDL out of the same file. What changed
  // is that they are STEPS IN THIS ORDERED LIST rather than DDL appended after
  // everything else. Appending is what made npm run db:create execute
  // "CREATE INDEX ... ON staff_invites" (the late-index step below) before
  // "CREATE TABLE staff_invites", then swallow the failure as a warning and
  // leave the index absent.
  //
  // The runner cannot read a helper's SQL to probe it, so each of these
  // carries the catalog check for exactly what its helper creates; without it
  // ensureDigestSchema's two ALTERs took an ACCESS EXCLUSIVE lock on users at
  // every boot. tests/lib/database/schema/applied-probe.test.ts derives the
  // same check from the helper's own statements and fails when they differ,
  // so a column added to a helper cannot be skipped by a stale guard.
  {
    id: "staff-invites",
    moduleSource: "lib/admin/staff-invites.ts",
    onError: "warn",
    warning: "Failed to create/verify staff_invites",
    guard: {
      sql: appliedSql([
        relationExists("staff_invites"),
        relationExists("idx_staff_invites_email"),
      ]),
    },
  },
  {
    id: "admin-audit-log-archive",
    moduleSource: "lib/database/audit-log-archive.ts",
    onError: "warn",
    warning: "Failed to create/verify admin_audit_log_archive",
    guard: {
      sql: appliedSql([
        relationExists("admin_audit_log_archive"),
        relationExists("idx_admin_audit_log_archive_purged_at"),
      ]),
    },
  },
  {
    id: "posture-digest-columns",
    moduleSource: "lib/notifications/digest-schema.ts",
    onError: "warn",
    warning: "Failed to add the posture-digest columns",
    guard: {
      sql: appliedSql([
        relationExists("users"),
        columnExists("users", "digest_email_enabled"),
        columnExists("users", "last_digest_sent_at"),
        relationExists("notification_preferences"),
        columnExists("notification_preferences", "email_posture_digest"),
      ]),
    },
  },

  // ════════════════════════════════════════════════════════════════
  // STAFF INVITES + ADMIN AUDIT LOG ARCHIVE (AUDIT-013 schema-02)
  //
  // Both tables used to exist only as lazy runtime DDL: staff_invites
  // was created by ensureStaffInvitesTable() on every single GET/POST/
  // DELETE to /api/v3/admin/staff-invites, and admin_audit_log_archive
  // by ensureAuditLogArchiveTable() from inside the nightly cleanup
  // transaction. Neither appeared in this file, in scripts/migrate/ or
  // in scripts/create-fresh-db/, so `npm run db:create` and
  // `npm run db:migrate` both produced a database missing them and the
  // health check reported a healthy schema. Both modules' own doc
  // comments asked for exactly this call site; this is it. The ensure*
  // helpers stay (they are idempotent and their tests cover them), but
  // the schema no longer depends on a request happening to run first.
  // ════════════════════════════════════════════════════════════════

  // ════════════════════════════════════════════════════════════════
  // WEBHOOK SIGNING SECRETS (AUDIT-009 webhook-01)
  //
  // webhooks.secret was the only long-lived reversible secret still
  // stored in plaintext, so this backfills existing rows to the same
  // AES-256-GCM form every other secret uses. Idempotent, and it runs
  // here rather than next to the TOTP/Discord backfill at the top of
  // register() because that one runs before any CREATE TABLE, and the
  // webhooks table has to exist first. A row that is ciphertext under a
  // key we no longer hold is reported and left alone, never rewritten.
  // ════════════════════════════════════════════════════════════════

  // ════════════════════════════════════════════════════════════════
  // LATE INDEXES + FOREIGN-KEY DELETE BEHAVIOUR
  //
  // The rest of the AUDIT-012 perf-15 / AUDIT-013 schema-03 index set.
  // These live here rather than in the block further up because their
  // tables are created after it: a multi-statement pool.query runs as
  // one implicit transaction, so a CREATE INDEX on a table that does
  // not exist yet would roll back every other index in the same call.
  // ════════════════════════════════════════════════════════════════
  {
    id: "late-foreign-key-indexes",
    onError: "warn",
    warning: "Failed to create late foreign-key indexes",
    sql: `
        CREATE INDEX IF NOT EXISTS idx_user_notifications_created
          ON user_notifications(created_at);
        CREATE INDEX IF NOT EXISTS idx_gru_updated
          ON github_review_usage(updated_at);
        CREATE INDEX IF NOT EXISTS idx_auto_tag_dismissals_scan_id
          ON auto_tag_dismissals(scan_id);
        CREATE INDEX IF NOT EXISTS idx_auto_tag_dismissals_dismissed_by
          ON auto_tag_dismissals(dismissed_by_user_id)
          WHERE dismissed_by_user_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_promoted_auto_tag_rules_created_by
          ON promoted_auto_tag_rules(created_by) WHERE created_by IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_ai_credit_purchases_user_id
          ON ai_credit_purchases(user_id);
        CREATE INDEX IF NOT EXISTS idx_github_credit_purchases_user_id
          ON github_credit_purchases(user_id);
        CREATE INDEX IF NOT EXISTS idx_browserbase_credit_purchases_user_id
          ON browserbase_credit_purchases(user_id);
        CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_author
          ON support_ticket_messages(author_user_id)
          WHERE author_user_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_support_ticket_shares_shared_by
          ON support_ticket_shares(shared_by_user_id)
          WHERE shared_by_user_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_staff_invites_invited_by
          ON staff_invites(invited_by);
        CREATE INDEX IF NOT EXISTS idx_broadcast_messages_sent_by
          ON broadcast_messages(sent_by) WHERE sent_by IS NOT NULL;
    `,
  },

  // ════════════════════════════════════════════════════════════════
  // SUPPORT ACROSS A LANGUAGE BARRIER — the language a ticket message was
  // written in, and that message cached in the languages the other side
  // reads (lib/support/translate.ts). body itself is never touched: it
  // stays exactly what the author typed.
  // ════════════════════════════════════════════════════════════════
  {
    id: "support-ticket-message-translations",
    onError: "warn",
    warning: "Failed to add support_ticket_messages translation columns",
    sql: `
        ALTER TABLE support_ticket_messages
          ADD COLUMN IF NOT EXISTS body_locale VARCHAR(10);
        ALTER TABLE support_ticket_messages
          ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;
    `,
  },

  // ════════════════════════════════════════════════════════════════
  // THE BELL IN THE READER'S LANGUAGE — a notification's words as a catalog
  // key and its values (lib/notifications/user-notifications.ts), rendered
  // when it is read. Both nullable: title and message are still written in
  // English, and a row from before keys renders that.
  // ════════════════════════════════════════════════════════════════
  {
    id: "user-notifications-message-key",
    onError: "warn",
    warning: "Failed to add user_notifications message_key/message_params",
    sql: `
        ALTER TABLE user_notifications
          ADD COLUMN IF NOT EXISTS message_key VARCHAR(100);
        ALTER TABLE user_notifications
          ADD COLUMN IF NOT EXISTS message_params JSONB;
    `,
  },
  {
    id: "finding-translations",
    onError: "warn",
    warning: "Failed to create/verify finding_translations",
    sql: FINDING_TRANSLATIONS_SQL,
  },

  // This model mixed Chinese into other languages, and a stored translation is
  // never regenerated. lib/ai/translate.ts no longer asks it, so nothing new
  // matches; what is deleted is translated again when somebody asks for it.
  {
    id: "finding-translations-flash",
    onError: "warn",
    warning: "Failed to remove the MiniMax M3.1 Flash finding translations",
    sql: `DELETE FROM finding_translations
           WHERE model IN ('MiniMax-M3.1-Flash', 'minimax/minimax-m3.1-flash')`,
  },
];
