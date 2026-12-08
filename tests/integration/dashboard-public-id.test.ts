import { beforeEach, expect, it, vi } from "vitest";
import pool from "@/lib/database/db";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * The Recent scans rows carry the scan's public id and no numeric one.
 *
 * The widget links to /history?scan=<id>, and the History page now opens that
 * scan through the v4 history item, which takes only the 32 character public
 * id. A faked pool returns whatever column the test hands it; that the real
 * query selects public_id, and that it is the value the column holds, is
 * Postgres's answer.
 */

const mockGetSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});

const { GET } = await import("@/app/api/internal/dashboard/route");

describeIntegration("GET /api/internal/dashboard, recent scan ids", () => {
  beforeEach(() => {
    mockGetSession.mockReset();
  });

  it("returns public_id, the value scan_history holds, and no numeric id", async () => {
    const user = await createUser();
    mockGetSession.mockResolvedValue({ userId: user.id });
    const site = `${unique("site")}.example.test`;
    const inserted = await pool.query<{ public_id: string }>(
      `INSERT INTO scan_history
         (user_id, url, status, summary, findings, findings_count, source,
          scan_type, scanned_at)
       VALUES ($1, $2, 'completed', '{}', '[]', 0, 'web', 'web', NOW())
       RETURNING public_id`,
      [user.id, `https://${site}/`],
    );

    const res = await GET();
    expect(res.status).toBe(200);
    const row = (await res.json()).recentScans[0];

    expect(row.public_id).toBe(inserted.rows[0].public_id);
    expect(row.public_id).toMatch(/^[0-9a-f]{32}$/);
    expect(row).not.toHaveProperty("id");
  });
});
