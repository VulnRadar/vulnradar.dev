import { beforeAll, beforeEach, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { createUser, describeIntegration, setSettings, unique } from "./_db";

/**
 * One active schedule per site per owner, against the real table.
 *
 * The rule is a lookup by every stored spelling of the URL, over both
 * schemes, inside the same statement that inserts, and only Postgres can say
 * whether that lookup matches the rows it should and leaves the others alone.
 * The target check is mocked because .test hosts do not resolve, and mail is
 * mocked because nothing should be sent from a test.
 */

const mockGetSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/safe-fetch")>();
  return { ...actual, validateScanTarget: async () => ({ safe: true }) };
});
const mockSendNotificationEmail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/notifications/notifications", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/notifications/notifications")>();
  return { ...actual, sendNotificationEmail: mockSendNotificationEmail };
});
vi.mock("@/lib/api/request-utils", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/api/request-utils")>();
  return { ...actual, getClientIp: async () => "127.0.0.1" };
});

const { GET, POST } = await import("@/app/api/internal/schedules/route");

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest("http://localhost/api/internal/schedules", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function schedulesOf(userId: number) {
  const { rows } = await pool.query<{
    id: number;
    url: string;
    frequency: string;
    mode: string;
    is_public: boolean | null;
    active: boolean;
  }>(
    `SELECT id, url, frequency, mode, is_public, active
       FROM scheduled_scans WHERE user_id = $1 ORDER BY id`,
    [userId],
  );
  return rows;
}

describeIntegration("one-click watch and the duplicate rule", () => {
  beforeAll(async () => {
    await setSettings({ FEATURE_SCHEDULED_SCANS: true });
  });

  beforeEach(() => {
    mockGetSession.mockReset();
    mockSendNotificationEmail.mockReset();
    mockSendNotificationEmail.mockResolvedValue(undefined);
  });

  it("creates one private weekly quick schedule, and a repeat hands it back", async () => {
    const user = await createUser();
    mockGetSession.mockResolvedValue({ userId: user.id, email: user.email });
    const site = `https://${unique("watch")}.example.test/`;

    const first = await post({ url: site, watch: true, isPublic: true });
    expect(first.status).toBe(201);
    const created = await first.json();

    const again = await post({ url: site, watch: true });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({
      existing: true,
      schedule: { id: created.id },
    });

    expect(await schedulesOf(user.id)).toEqual([
      expect.objectContaining({
        url: site,
        frequency: "weekly",
        mode: "quick",
        is_public: false,
        active: true,
      }),
    ]);
    expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
  });

  it("treats the http and https spelling of a site, with or without the slash, as one", async () => {
    const user = await createUser();
    mockGetSession.mockResolvedValue({ userId: user.id, email: user.email });
    const host = `${unique("scheme")}.example.test`;

    expect((await post({ url: `https://${host}/`, watch: true })).status).toBe(
      201,
    );
    expect((await post({ url: `http://${host}`, watch: true })).status).toBe(
      200,
    );
    expect(
      (await post({ url: `http://${host}/`, frequency: "daily" })).status,
    ).toBe(200);
    expect(await schedulesOf(user.id)).toHaveLength(1);
  });

  it("leaves one row when two clicks race each other", async () => {
    const user = await createUser();
    mockGetSession.mockResolvedValue({ userId: user.id, email: user.email });
    const site = `https://${unique("race")}.example.test/`;

    const statuses = (
      await Promise.all([
        post({ url: site, watch: true }),
        post({ url: site, watch: true }),
        post({ url: site, watch: true }),
      ])
    )
      .map((r) => r.status)
      .sort();

    expect(statuses).toEqual([200, 200, 201]);
    expect(await schedulesOf(user.id)).toHaveLength(1);
  });

  it("does not count a paused schedule, another owner's, or another page of the site", async () => {
    const user = await createUser();
    const other = await createUser();
    const host = `${unique("rules")}.example.test`;
    await pool.query(
      `INSERT INTO scheduled_scans (user_id, url, frequency, active)
       VALUES ($1, $2, 'weekly', false), ($3, $2, 'weekly', true)`,
      [user.id, `https://${host}/`, other.id],
    );
    mockGetSession.mockResolvedValue({ userId: user.id, email: user.email });

    expect((await post({ url: `https://${host}/`, watch: true })).status).toBe(
      201,
    );
    expect(
      (await post({ url: `https://${host}/pricing`, watch: true })).status,
    ).toBe(201);
    expect(await schedulesOf(user.id)).toHaveLength(3);
    expect(await schedulesOf(other.id)).toHaveLength(1);
  });

  it("lists each schedule with the caller's own latest completed grade for that URL", async () => {
    const user = await createUser();
    const other = await createUser();
    mockGetSession.mockResolvedValue({ userId: user.id, email: user.email });
    const site = `https://${unique("grade")}.example.test/`;
    expect((await post({ url: site, watch: true })).status).toBe(201);

    const scan = (
      userId: number,
      grade: string,
      status: string,
      daysAgo: number,
    ) =>
      pool.query(
        `INSERT INTO scan_history (user_id, url, status, result_meta, scanned_at)
         VALUES ($1, $2, $3, jsonb_build_object('siteGrade', $4::text),
                 NOW() - make_interval(days => $5))`,
        [userId, site, status, grade, daysAgo],
      );
    await scan(user.id, "B", "completed", 3);
    await scan(user.id, "A", "completed", 2);
    await scan(user.id, "F", "failed", 1);
    await scan(other.id, "C", "completed", 0);

    const body = await (await GET()).json();
    expect(body.schedules).toEqual([
      expect.objectContaining({ url: site, last_grade: "A" }),
    ]);
  });

  it("finds the grade of a schedule saved without the root slash, and ignores a crawl's page rows", async () => {
    const user = await createUser();
    mockGetSession.mockResolvedValue({ userId: user.id, email: user.email });
    const host = `${unique("typed")}.example.test`;
    // The profile form stores what was typed; scan_history stores the canonical form.
    await pool.query(
      `INSERT INTO scheduled_scans (user_id, url, frequency, active)
       VALUES ($1, $2, 'weekly', true)`,
      [user.id, `https://${host}`],
    );
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO scan_history (user_id, url, status, result_meta, scanned_at)
       VALUES ($1, $2, 'completed', '{"siteGrade":"B"}', NOW() - interval '2 days')
       RETURNING id`,
      [user.id, `https://${host}/`],
    );
    await pool.query(
      `INSERT INTO scan_history (user_id, url, status, result_meta, scanned_at, crawl_parent_id)
       VALUES ($1, $2, 'completed', '{"siteGrade":"F"}', NOW(), $3)`,
      [user.id, `https://${host}/`, rows[0].id],
    );

    const body = await (await GET()).json();
    expect(body.schedules).toEqual([
      expect.objectContaining({ url: `https://${host}`, last_grade: "B" }),
    ]);
  });
});
