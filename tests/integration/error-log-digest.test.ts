import { it, expect, vi, beforeEach, afterEach } from "vitest";
import pool from "@/lib/database/db";
import {
  installErrorLogCapture,
  _resetErrorLogCaptureStateForTests,
} from "@/lib/database/error-log-capture";
import { runWithErrorDigest } from "@/lib/logging/error-digest";
import { buildErrorLogWhere } from "@/lib/admin/error-log-filter";
import { describeIntegration, unique } from "./_db";

/**
 * The Error ID the 500 page shows, on a real PostgreSQL: the boot schema's
 * error_digest column and its partial index, the capture's INSERT naming it,
 * and the Error Logs filter finding a row by it.
 *
 * The unit tier fakes pool.query, which answers an INSERT naming a column
 * that does not exist, or a CHECK that would refuse the value, exactly as it
 * answers a correct one.
 */
const realConsoleError = console.error;

async function messagesFor(
  filter: Parameters<typeof buildErrorLogWhere>[0],
): Promise<string[]> {
  const { clause, params } = buildErrorLogWhere(filter);
  const { rows } = await pool.query<{ message: string }>(
    `SELECT message FROM system_error_logs ${clause}`,
    params,
  );
  return rows.map((r) => r.message).sort();
}

describeIntegration("system_error_logs.error_digest", () => {
  beforeEach(() => {
    _resetErrorLogCaptureStateForTests();
    console.error = () => {};
    installErrorLogCapture();
  });

  afterEach(() => {
    console.error = realConsoleError;
    _resetErrorLogCaptureStateForTests();
  });

  it("finds a captured row by errorId and by the search box text", async () => {
    const tag = unique("digest-row");
    const digest = unique("eid");

    runWithErrorDigest(digest, () => console.error(`${tag} with id`));
    console.error(`${tag} without id`);

    await vi.waitFor(async () =>
      expect(await messagesFor({ search: tag })).toHaveLength(2),
    );

    expect(await messagesFor({ errorId: digest })).toEqual([`${tag} with id`]);
    // The ID is not in the message text: only the column match finds it.
    expect(await messagesFor({ search: digest })).toEqual([`${tag} with id`]);
    // AND with the other filters, not OR.
    expect(await messagesFor({ errorId: digest, scanId: 1 })).toEqual([]);

    const { rows } = await pool.query<{ error_digest: string | null }>(
      "SELECT error_digest FROM system_error_logs WHERE message = $1",
      [`${tag} without id`],
    );
    expect(rows[0].error_digest).toBeNull();
  });

  it("cuts a 65-character digest to 64 instead of refusing the row", async () => {
    const tag = unique("digest-long");
    const long = unique("eid").padEnd(65, "z");
    expect(long).toHaveLength(65);

    runWithErrorDigest(long, () => console.error(`${tag} long id`));

    await vi.waitFor(async () =>
      expect(await messagesFor({ search: tag })).toHaveLength(1),
    );
    expect(await messagesFor({ errorId: long.slice(0, 64) })).toEqual([
      `${tag} long id`,
    ]);
  });

  it("refuses a digest longer than 64 written around the capture", async () => {
    await expect(
      pool.query(
        "INSERT INTO system_error_logs (message, error_digest) VALUES ($1, $2)",
        [unique("digest-check"), "a".repeat(65)],
      ),
    ).rejects.toThrow(/check/i);
  });

  it("has the partial index the exact match uses", async () => {
    const { rows } = await pool.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
        WHERE tablename = 'system_error_logs'
          AND indexname = 'idx_system_error_logs_error_digest'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].indexdef).toContain("(error_digest)");
    expect(rows[0].indexdef).toContain("WHERE (error_digest IS NOT NULL)");
  });
});
