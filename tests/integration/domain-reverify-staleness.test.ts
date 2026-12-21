import { it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import pool from "@/lib/database/db";
import { runDomainReverifyPass } from "@/lib/domains/reverify-worker";
import { resolveOwnedDomain } from "@/lib/domains/owner-control";
import {
  describeIntegration,
  createUser,
  setSettings,
  clearSettings,
  unique,
} from "./_db";

/**
 * How long a verified domain can go unconfirmed, against the real schema.
 *
 * Two holes. A domain whose nameservers stop answering (a sold domain moved to
 * servers that SERVFAIL) was never downgraded, because the worker treats no
 * answer as no verdict, so it stayed verified for good. And the owner tools
 * (block, unpublish) trusted a verification up to a whole re-check interval
 * old, so a domain sold yesterday kept them for weeks. Both decisions are date
 * arithmetic in SQL; DNS itself is the one thing faked.
 */
const mockCheck = vi.fn();
vi.mock("@/lib/domains/verification", () => ({
  checkDnsVerification: (...args: unknown[]) => mockCheck(...args),
}));

const NO_ANSWER = {
  outcome: "lookup_error",
  error: "DNS lookup timed out",
  cause: new Error("DNS lookup timed out"),
};
const GONE = { outcome: "not_found", error: "No verification record found." };

describeIntegration("domain re-verification staleness", () => {
  let userId: number;

  async function seed(checkedAgo: string): Promise<number> {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO domains
         (user_id, domain, status, verification_token, verified_at, last_checked_at)
       VALUES ($1, $2, 'verified', $3, NOW() - INTERVAL '400 days',
               NOW() - $4::interval)
       RETURNING id`,
      [userId, `${unique("d")}.example.test`, unique("tok"), checkedAgo],
    );
    return rows[0].id;
  }

  async function statusOf(id: number) {
    const { rows } = await pool.query<{
      status: string;
      last_check_error: string | null;
      checked_now: boolean;
    }>(
      `SELECT status, last_check_error,
              (last_checked_at > NOW() - INTERVAL '1 minute') AS checked_now
         FROM domains WHERE id = $1`,
      [id],
    );
    return rows[0];
  }

  beforeAll(async () => {
    await setSettings({
      FEATURE_DOMAIN_VERIFICATION: true,
      DOMAIN_REVERIFY_ENABLED: true,
      DOMAIN_REVERIFY_INTERVAL_DAYS: 30,
      DOMAIN_REVERIFY_BATCH_SIZE: 50,
    });
    userId = (await createUser()).id;
  });

  beforeEach(async () => {
    mockCheck.mockReset();
    await pool.query("DELETE FROM domains WHERE user_id = $1", [userId]);
  });

  afterAll(async () => {
    await pool.query("DELETE FROM domains WHERE user_id = $1", [userId]);
    await clearSettings();
  });

  it("downgrades a domain DNS has not confirmed for twice the interval, even with no answer", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    mockCheck.mockResolvedValue(NO_ANSWER);
    const stale = await seed("70 days");
    const recent = await seed("40 days");

    await runDomainReverifyPass();
    quiet.mockRestore();

    expect(await statusOf(stale)).toMatchObject({ status: "reverify_failed" });
    expect((await statusOf(stale)).last_check_error).toMatch(/too long/);
    // Within twice the interval silence is still not a verdict.
    expect(await statusOf(recent)).toMatchObject({ status: "verified" });
  });

  it("re-checks an owner-tool domain last confirmed over a day ago, and refuses it once the record is gone", async () => {
    const id = await seed("2 days");
    mockCheck.mockResolvedValue(GONE);

    expect(await resolveOwnedDomain(id, userId)).toBeNull();
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(await statusOf(id)).toMatchObject({ status: "reverify_failed" });
  });

  it("refuses the owner tools when the re-check gets no answer, without downgrading", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const id = await seed("2 days");
    mockCheck.mockResolvedValue(NO_ANSWER);

    expect(await resolveOwnedDomain(id, userId)).toBeNull();
    quiet.mockRestore();
    expect(await statusOf(id)).toMatchObject({ status: "verified" });
  });

  it("re-confirms a domain whose record is still there, and moves its check time", async () => {
    const id = await seed("2 days");
    mockCheck.mockResolvedValue({ outcome: "verified" });

    expect(await resolveOwnedDomain(id, userId)).toMatchObject({ id });
    expect(await statusOf(id)).toMatchObject({
      status: "verified",
      checked_now: true,
    });
  });

  it("does not ask DNS again for a domain confirmed within the day", async () => {
    const id = await seed("1 hour");

    expect(await resolveOwnedDomain(id, userId)).toMatchObject({ id });
    expect(mockCheck).not.toHaveBeenCalled();
  });

  it("never resolves another account's domain", async () => {
    const id = await seed("1 hour");
    const stranger = (await createUser()).id;

    expect(await resolveOwnedDomain(id, stranger)).toBeNull();
  });
});
