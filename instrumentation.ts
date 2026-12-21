/**
 * Server startup. Next.js calls register() once per Node process, before the
 * first request is served.
 *
 * This file used to be 4,413 lines: the whole schema, every backfill, every
 * worker and every safety net inline in one function. It is now the ORDER
 * those phases run in, and nothing else. Each phase lives in its own module:
 *
 *   lib/database/schema/        the schema itself, as an ordered array of
 *                               steps that `npm run db:create` executes too
 *   lib/database/boot/          the phases below, one file each
 *
 * The split is not cosmetic. While the schema was 4,000 lines of template
 * literals in this file, the only way for another tool to know what the schema
 * was, was to read this file as TEXT and pull those literals out, and that
 * extraction could not resolve six of them (the ones whose table name came
 * from a loop variable). A database built by `npm run db:create` was therefore
 * missing four foreign keys, six CHECK constraints and seven triggers, and
 * said nothing about it. See lib/database/schema/index.mjs.
 *
 * Phase order, and why:
 *
 *   1. env validation          fail fast, with a message naming the missing var
 *   2. error log capture       installed first so it captures phases 3 onward
 *   3. release check           banner, and "is there a newer version"
 *   4. boot advisory lock      one process at a time from here down
 *   5. schema version gate     refuses to touch a database that is too old
 *   6. schema                  every CREATE/ALTER/DROP, in one ordered list
 *   7. backfills               data repair, all of it after the schema exists
 *   8. workers + cleanup       the long-lived timers, then a first pass nobody
 *                              waits for
 *   9. safety nets             stale scans, required tables, sequences
 *  10. graceful shutdown       drain, then close the pool on SIGTERM/SIGINT
 *
 * The release check is before the lock so a slow network call is not held
 * across it. Phases 5 to 9 are inside the advisory lock and inside one
 * try/catch: a failure anywhere in them alerts and exits rather than serving
 * traffic against a database this process cannot vouch for (AUDIT-010,
 * prodready-07).
 *
 * The file also exports onRequestError, Next's hook for errors nothing caught.
 */
import type { Instrumentation } from "next";

/**
 * Next.js calls this for every error nothing caught: a route handler that
 * throws outside withErrorHandling, a server component that fails to render,
 * a server action. It records the method, path, route and x-request-id so the
 * row says where it came from. See lib/logging/request-error.ts.
 *
 * Same `if (...) { everything }` shape as register() below, for the same
 * reason: the dynamic import has to be dead code in the edge build.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { reportRequestError } = await import("./lib/logging/request-error");
    reportRequestError(error, request, context);
  }
};

export async function register() {
  // `if (...) { everything }` and NOT an early `return`, which is the shape
  // this obviously wants to be. Next.js compiles instrumentation.ts for the
  // EDGE runtime as well as for Node, and in that build the bundler defines
  // process.env.NEXT_RUNTIME as the literal "edge". A constant-false `if`
  // makes its whole body dead code, so every `await import()` below is
  // dropped from the edge bundle along with the module graph behind it
  // (Turbopack drops them the same way webpack did). An early return leaves
  // those statements reachable, the bundler follows the imports, and the
  // edge build fails on the first Node builtin it reaches
  // (`Can't resolve 'crypto'`, via lib/domains/verification.ts). None of this
  // shows up in `npx tsc --noEmit`; only `npm run build` sees it.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Fail fast on missing required env vars. Previously the process would
    // start with no schema, then 500 on every request. Now startup aborts with
    // a clear error message pointing at the missing var.
    const { validateEnv } = await import("./lib/config/env");
    validateEnv();

    // Before the error-log capture below, which writes every console.error
    // to the database: with DATABASE_SSL_REQUIRED=true a plaintext remote
    // connection is refused before the password has been sent over it.
    const { checkDatabaseTls } = await import("./lib/database/pg-ssl.mjs");
    const databaseTlsWarning = checkDatabaseTls(process.env);

    const { default: pool } = await import("./lib/database/db");
    const {
      APP_NAME,
      APP_VERSION,
      MIN_SCHEMA_VERSION,
      ENGINE_VERSION,
      VERSION_CHECK_URL,
      RELEASES_URL,
    } = await import("./lib/config/constants");

    // ── System error log capture (Admin > System > Error Logs) ─────────
    // Wraps console.error exactly once per process so every genuine error logged
    // anywhere in the app (see STYLE.md's console.error/console.log convention)
    // also lands in system_error_logs, viewable from the admin panel without
    // shell/SSH access. installErrorLogCapture() is itself idempotent (guards on
    // a module-level flag), so this is also safe on dev hot-reload re-execution.
    // Installed this early so it captures errors from every phase below too;
    // inserts attempted before system_error_logs exists simply fail closed (see
    // lib/database/error-log-capture.ts).
    try {
      const { installErrorLogCapture } =
        await import("./lib/database/error-log-capture");
      installErrorLogCapture();
    } catch (captureErr) {
      console.error(
        `[${APP_NAME}] Failed to install error log capture (non-fatal):`,
        captureErr,
      );
    }

    const { proxyTrustWarning, HTTP_SERVER_SLOT } =
      await import("./lib/server/http-front.mjs");
    const proxyWarning = proxyTrustWarning(process.env);
    if (proxyWarning) console.error(`[${APP_NAME}] ${proxyWarning}`);
    // server.mjs is what replaces a forged X-Forwarded-For before Next sees
    // the request, and getClientIp trusts the right-most hop because of it.
    // A panel or service file that runs `next start` itself skips it, and
    // nothing else would tell that operator a client can pick its own IP for
    // the per-IP limits and the audit rows. getClientIp keeps reading the
    // header there: refusing it would put every client in one rate-limit
    // bucket, which is worse. Production only (`next dev` is not exposed, and
    // `next build` never serves), and once per process across hot reloads.
    const NO_FRONT_WARNED = Symbol.for(
      "vulnradar.instrumentation.noFrontWarned",
    );
    const slots = globalThis as Record<symbol, unknown>;
    if (
      process.env.NODE_ENV === "production" &&
      process.env.NEXT_PHASE !== "phase-production-build" &&
      !slots[HTTP_SERVER_SLOT] &&
      !slots[NO_FRONT_WARNED]
    ) {
      slots[NO_FRONT_WARNED] = true;
      console.error(
        `[${APP_NAME}] This server was started without server.mjs (for example with \`next start\`), so nothing replaces a forged X-Forwarded-For header and a client can choose the IP that rate limits and audit rows record. Start it with \`npm start\` or \`node server.mjs\`.`,
      );
    }
    if (databaseTlsWarning)
      console.error(`[${APP_NAME}] ${databaseTlsWarning}`);

    // ── Startup banner + update check ──────────────────────────────────
    const { reportRunningVersion } =
      await import("./lib/database/boot/release-check");
    await reportRunningVersion({
      appName: APP_NAME,
      appVersion: APP_VERSION,
      engineVersion: ENGINE_VERSION,
      versionCheckUrl: VERSION_CHECK_URL,
      releasesUrl: RELEASES_URL,
    });

    if (!process.env.DATABASE_URL) {
      // Throw instead of silently returning. validateEnv() already catches this,
      // but keep a defensive check in case the schema is bypassed in test
      // contexts.
      throw new Error(
        `[${APP_NAME}] DATABASE_URL is not configured. Set it in .env or your deployment environment.`,
      );
    }

    // ── Boot schema advisory lock (AUDIT-013 migrate-11) ───────────────
    const { acquireBootSchemaLock, releaseBootSchemaLock } =
      await import("./lib/database/boot/schema-lock");
    const schemaLock = await acquireBootSchemaLock(pool, APP_NAME);

    try {
      // ── Schema version gate (BEFORE any table creation) ──────────────
      // Under the lock because its first statement creates the meta table, and
      // two first boots on an empty database raced that statement into a
      // crash on pg_type's unique index (bug-db-9).
      const { ensureSchemaVersion } =
        await import("./lib/database/boot/schema-version");
      await ensureSchemaVersion(pool, {
        appName: APP_NAME,
        appVersion: APP_VERSION,
        minSchemaVersion: MIN_SCHEMA_VERSION,
      });

      const { applyBootSchema } =
        await import("./lib/database/boot/apply-boot-schema");
      await applyBootSchema(pool, APP_NAME);

      const { runBootBackfills, carryOverLegacyTriage } =
        await import("./lib/database/boot/backfills");
      await runBootBackfills(pool, APP_NAME);
      // Not awaited, for the same reason as runInitialCleanup below. It runs
      // once per database and records when it has (see its own comment).
      void carryOverLegacyTriage(pool, APP_NAME);

      const { reportAppUrlDrift } =
        await import("./lib/database/boot/app-url-drift");
      await reportAppUrlDrift(APP_NAME);

      const {
        runInitialCleanup,
        startBackgroundWorkers,
        stopBackgroundWorkers,
      } = await import("./lib/database/boot/workers");
      await startBackgroundWorkers(APP_NAME);
      // Not awaited: Next serves nothing until register() resolves, so a full
      // retention pass here made the health probe wait on it, and the time to
      // first request grew with the database. runInitialCleanup catches its
      // own failures.
      void runInitialCleanup(APP_NAME);

      const { runBootSafetyNets } =
        await import("./lib/database/boot/safety-nets");
      await runBootSafetyNets(pool, APP_NAME);

      // ── Graceful shutdown ─────────────────────────────────────────
      // Only when told to own it. Without NEXT_MANUAL_SIG_HANDLE Next has its
      // own handler that drains the server and exits, and a second one here
      // would close the pool underneath that drain.
      if (process.env.NEXT_MANUAL_SIG_HANDLE) {
        const { createGracefulShutdown, countRecentInFlightScans } =
          await import("./lib/database/boot/graceful-shutdown");
        const { staleScanGraceSeconds } =
          await import("./lib/scanner/scan-jobs");
        const { flushAuditEvents } = await import("./lib/audit/record");
        const shutdown = createGracefulShutdown({
          appName: APP_NAME,
          stopWorkers: () => stopBackgroundWorkers(APP_NAME),
          countInFlightScans: async () =>
            countRecentInFlightScans(pool, await staleScanGraceSeconds()),
          // Queued audit rows are written while the pool is still open. The
          // two seconds come out of the pool's own budget, so a database that
          // does not answer cannot hold the exit.
          pool: {
            end: async () => {
              await flushAuditEvents(2000);
              await pool.end();
            },
          },
        });
        process.on("SIGTERM", () => void shutdown());
        process.on("SIGINT", () => void shutdown());
      }
    } catch (error) {
      // A failure partway through the schema used to just log and fall through,
      // leaving the app to boot and serve traffic against a database that might
      // be missing a table or column a later statement would have created. Match
      // the schema version gate above: alert, then refuse to serve traffic on a
      // database this process cannot vouch for (AUDIT-010, prodready-07).
      console.error(
        `[${APP_NAME}] Database schema creation/migration failed:`,
        error,
      );
      const { sendAdminAlert } = await import("./lib/admin/alert-webhook");
      await sendAdminAlert({
        event: "boot_schema_creation_failed",
        severity: "critical",
        message: `${APP_NAME} failed to start: schema creation/migration errored partway through. The database may be left partially initialized. Run node scripts/migrate/migrate.mjs, or node scripts/maintenance/db-diagnose.mjs to inspect the current state.`,
      });
      process.exit(1);
    } finally {
      await releaseBootSchemaLock(schemaLock);
    }
  }
}
