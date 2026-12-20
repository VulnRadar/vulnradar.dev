import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The retry pass's own logic against a fake pool: what it does with each
 * outcome, and that a row is sent only when this pass's claim returned it.
 * Whether the claim really skips a row another process holds is Postgres's
 * answer and is proved in tests/integration/email-retry.test.ts.
 */

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockResend = vi.fn();
vi.mock("@/lib/email/email", () => ({
  resendStoredMessage: (...args: unknown[]) => mockResend(...args),
}));

const { runEmailRetryPass, CLAIM_RETRIES_SQL, FINISH_RETRY_SQL } =
  await import("@/lib/email/retry-worker");

const PAYLOAD = {
  from: '"VulnRadar" <noreply@example.com>',
  to: "u@example.com",
  subject: "s",
  text: "t",
  html: "<p/>",
  messageId: "<id@example.com>",
};

function claimed(rows: { id: number; attempts: number }[]) {
  mockQuery.mockImplementation(async (sql: string) =>
    sql === CLAIM_RETRIES_SQL
      ? { rows: rows.map((r) => ({ ...r, retry_payload: PAYLOAD })) }
      : { rows: [], rowCount: 1 },
  );
}

function finishCalls() {
  return mockQuery.mock.calls.filter(([sql]) => sql === FINISH_RETRY_SQL);
}

beforeEach(() => {
  mockQuery.mockReset();
  mockResend.mockReset();
});

describe("runEmailRetryPass", () => {
  it("sends nothing when the claim returned nothing, as for rows another process holds", async () => {
    claimed([]);
    const result = await runEmailRetryPass();
    expect(mockResend).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: 0, rescheduled: 0, gaveUp: 0 });
  });

  it("sends each claimed row once, with the message as it was stored", async () => {
    claimed([{ id: 7, attempts: 2 }]);
    mockResend.mockResolvedValue({
      sent: true,
      delivery: { smtpCode: 250, messageId: "<id@example.com>" },
    });

    const result = await runEmailRetryPass();

    expect(mockResend).toHaveBeenCalledTimes(1);
    expect(mockResend).toHaveBeenCalledWith(PAYLOAD);
    const [[, params]] = finishCalls();
    expect(params[0]).toBe(7);
    expect(params[1]).toBe("sent");
    // No next try, so the stored message is cleared with it.
    expect(params[8]).toBeNull();
    expect(result.sent).toBe(1);
  });

  it("claims with a lease, so a second pass does not see the row as due", async () => {
    claimed([]);
    await runEmailRetryPass();
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(sql).toContain("attempts = attempts + 1");
    expect(params[1]).toBe(15 * 60_000);
  });

  it("reschedules a failure on our side on the next step of the backoff", async () => {
    claimed([{ id: 7, attempts: 2 }]);
    mockResend.mockResolvedValue({
      sent: false,
      error: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
      delivery: { errorCode: "ETIMEDOUT" },
    });

    const result = await runEmailRetryPass();

    const [[, params]] = finishCalls();
    expect(params[1]).toBe("failed");
    expect(params[8]).toBe(5 * 60_000);
    expect(result.rescheduled).toBe(1);
  });

  it("gives up on a recipient the relay refused for good", async () => {
    claimed([{ id: 7, attempts: 2 }]);
    mockResend.mockResolvedValue({
      sent: false,
      error: Object.assign(new Error("550 no such user"), {
        code: "EENVELOPE",
        responseCode: 550,
      }),
      delivery: { smtpCode: 550 },
    });

    const result = await runEmailRetryPass();

    expect(finishCalls()[0][1][8]).toBeNull();
    expect(result.gaveUp).toBe(1);
  });

  it("gives up after the sixth attempt fails", async () => {
    claimed([{ id: 7, attempts: 6 }]);
    mockResend.mockResolvedValue({
      sent: false,
      error: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
      delivery: {},
    });

    const result = await runEmailRetryPass();

    expect(finishCalls()[0][1][8]).toBeNull();
    expect(result.gaveUp).toBe(1);
  });

  it("does not send a row past its last attempt, left by a process that died holding it", async () => {
    claimed([{ id: 7, attempts: 7 }]);
    const result = await runEmailRetryPass();
    expect(mockResend).not.toHaveBeenCalled();
    expect(result.gaveUp).toBe(1);
  });

  it("keeps going when one row cannot be written", async () => {
    claimed([
      { id: 7, attempts: 2 },
      { id: 8, attempts: 2 },
    ]);
    mockResend.mockResolvedValue({ sent: true, delivery: {} });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockImplementationOnce(async () => ({
      rows: [
        { id: 7, attempts: 2, retry_payload: PAYLOAD },
        { id: 8, attempts: 2, retry_payload: PAYLOAD },
      ],
    }));
    mockQuery.mockImplementationOnce(async () => {
      throw new Error("db blip");
    });

    const result = await runEmailRetryPass();

    expect(mockResend).toHaveBeenCalledTimes(2);
    expect(result.sent).toBe(1);
    error.mockRestore();
  });
});
