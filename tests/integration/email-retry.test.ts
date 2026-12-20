import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import pool from "@/lib/database/db";
import { describeIntegration } from "./_db";

/**
 * Retrying failed mail against the real schema.
 *
 * The unit tier proves what the retry pass does with each outcome. What it
 * cannot prove is the part Postgres decides: that the boot schema gives
 * email_logs the retry columns, that the INSERT and the claim parse and do
 * the interval arithmetic they mean (NULL in, NULL out), and above all that
 * a row one process has claimed is skipped by another instead of being sent
 * twice. Only the relay is faked here; every query is real.
 */

const sendMail = vi.hoisted(() => vi.fn());
vi.mock("nodemailer", () => ({
  default: { createTransport: () => ({ sendMail }) },
}));

type EmailModule = typeof import("@/lib/email/email");
type WorkerModule = typeof import("@/lib/email/retry-worker");
let email: EmailModule;
let worker: WorkerModule;

beforeAll(async () => {
  // email.ts builds its transport from these when it is first loaded.
  process.env.SMTP_HOST = "smtp.example.test";
  process.env.SMTP_USER = "relay@example.test";
  process.env.SMTP_PASS = "not-a-real-password";
  email = await import("@/lib/email/email");
  worker = await import("@/lib/email/retry-worker");
});

function authFailure() {
  return Object.assign(new Error("Invalid login: 535 Authentication failed"), {
    code: "EAUTH",
    responseCode: 535,
  });
}

interface RetryRow {
  id: number;
  status: string;
  attempts: number;
  next_retry_at: Date | null;
  retry_payload: { messageId: string; to: string } | null;
  due_in_ms: number | null;
}

async function rowsFor(recipient: string): Promise<RetryRow[]> {
  const { rows } = await pool.query<RetryRow>(
    `SELECT id, status, attempts, next_retry_at, retry_payload,
            EXTRACT(EPOCH FROM next_retry_at - NOW()) * 1000 AS due_in_ms
       FROM email_logs WHERE recipient = $1 ORDER BY id`,
    [recipient],
  );
  return rows.map((r) => ({
    ...r,
    due_in_ms: r.due_in_ms === null ? null : Number(r.due_in_ms),
  }));
}

async function makeDue(id: number): Promise<void> {
  await pool.query(
    "UPDATE email_logs SET next_retry_at = NOW() - INTERVAL '1 second' WHERE id = $1",
    [id],
  );
}

describeIntegration("retrying failed mail", () => {
  beforeEach(async () => {
    await pool.query("DELETE FROM email_logs");
    sendMail.mockReset();
  });

  it("gives email_logs the retry columns, and a row written without them one attempt and no retry", async () => {
    const { rows } = await pool.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `SELECT column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
        WHERE table_name = 'email_logs'
          AND column_name IN ('attempts', 'next_retry_at', 'retry_payload')
        ORDER BY column_name`,
    );
    expect(
      rows.map((r) => [r.column_name, r.data_type, r.is_nullable]),
    ).toEqual([
      ["attempts", "smallint", "NO"],
      ["next_retry_at", "timestamp with time zone", "YES"],
      ["retry_payload", "jsonb", "YES"],
    ]);

    await pool.query(
      "INSERT INTO email_logs (recipient, subject, status) VALUES ('old@example.test', 's', 'sent')",
    );
    const [old] = await rowsFor("old@example.test");
    expect(old.attempts).toBe(1);
    expect(old.next_retry_at).toBeNull();
  });

  it("keeps a failure on our side with its first delay, and sends it on the next pass", async () => {
    sendMail.mockRejectedValueOnce(authFailure());
    await email.sendEmail({
      to: "queued@example.test",
      subject: "Your scan finished",
      text: "t",
      html: "<p>t</p>",
      template: "scanComplete",
      locale: "en",
    });

    const [row] = await rowsFor("queued@example.test");
    expect(row.status).toBe("failed");
    expect(row.retry_payload?.to).toBe("queued@example.test");
    // One minute out, measured on the database's own clock.
    expect(row.due_in_ms).toBeGreaterThan(50_000);
    expect(row.due_in_ms).toBeLessThanOrEqual(60_000);

    // Not due yet: the pass leaves it alone.
    expect((await worker.runEmailRetryPass()).sent).toBe(0);

    await makeDue(row.id);
    sendMail.mockResolvedValueOnce({ response: "250 OK", messageId: "x" });
    expect(await worker.runEmailRetryPass()).toEqual({
      sent: 1,
      rescheduled: 0,
      gaveUp: 0,
    });

    // The same message, Message-ID and all.
    expect(sendMail.mock.calls[1][0].messageId).toBe(
      row.retry_payload?.messageId,
    );
    const [after] = await rowsFor("queued@example.test");
    expect(after.status).toBe("sent");
    expect(after.attempts).toBe(2);
    expect(after.next_retry_at).toBeNull();
    expect(after.retry_payload).toBeNull();
  });

  it("writes nothing to retry for a recipient the relay refused", async () => {
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error("550 5.1.1 no such user"), {
        code: "EENVELOPE",
        responseCode: 550,
      }),
    );
    await expect(
      email.sendEmail({
        to: "gone@example.test",
        subject: "s",
        text: "t",
        html: "<p>t</p>",
        template: "scanComplete",
        locale: "en",
      }),
    ).rejects.toThrow("no such user");
    const [row] = await rowsFor("gone@example.test");
    expect(row.next_retry_at).toBeNull();
    expect(row.retry_payload).toBeNull();
  });

  it("moves a failed retry down the backoff, and clears the message when it gives up", async () => {
    sendMail.mockRejectedValueOnce(authFailure());
    await email.sendEmail({
      to: "flaky@example.test",
      subject: "s",
      text: "t",
      html: "<p>t</p>",
      template: "scanComplete",
      locale: "en",
    });
    const [row] = await rowsFor("flaky@example.test");

    await makeDue(row.id);
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
    );
    await worker.runEmailRetryPass();
    const [second] = await rowsFor("flaky@example.test");
    expect(second.attempts).toBe(2);
    expect(second.due_in_ms).toBeGreaterThan(4 * 60_000);
    expect(second.due_in_ms).toBeLessThanOrEqual(5 * 60_000);
    expect(second.retry_payload).not.toBeNull();

    await makeDue(row.id);
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error("554 rejected"), {
        code: "EMESSAGE",
        responseCode: 554,
      }),
    );
    await worker.runEmailRetryPass();
    const [last] = await rowsFor("flaky@example.test");
    expect(last.status).toBe("failed");
    expect(last.next_retry_at).toBeNull();
    expect(last.retry_payload).toBeNull();
  });

  it("never lets two processes claim the same row", async () => {
    await pool.query(
      `INSERT INTO email_logs (recipient, subject, status, retry_payload, next_retry_at)
       VALUES ('race@example.test', 's', 'failed', '{"to":"race@example.test"}', NOW() - INTERVAL '1 second')`,
    );
    const first = await pool.connect();
    const second = await pool.connect();
    try {
      await first.query("BEGIN");
      const held = await first.query(worker.CLAIM_RETRIES_SQL, [20, 900_000]);
      expect(held.rows).toHaveLength(1);

      // The row is locked by the first claim, so the second skips it rather
      // than waiting for it and then sending it too.
      const skipped = await second.query(
        worker.CLAIM_RETRIES_SQL,
        [20, 900_000],
      );
      expect(skipped.rows).toHaveLength(0);

      await first.query("COMMIT");
      // Committed with its lease, so it is not due for anyone now.
      const after = await second.query(worker.CLAIM_RETRIES_SQL, [20, 900_000]);
      expect(after.rows).toHaveLength(0);
    } finally {
      await first.query("ROLLBACK").catch(() => {});
      first.release();
      second.release();
    }
  });
});
