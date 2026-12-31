import { it, expect, vi, afterAll } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { describeIntegration, createUser } from "./_db";

/**
 * POST and PATCH /api/v3/schedules against the real scheduled_scans table.
 *
 * What a faked pool cannot say: that the JSONB scanners parameter binds, that
 * the options land in the columns the worker reads, that an edit of the
 * cadence moves next_run_at while saving the form untouched does not, and that
 * a new address clears the last outcome and the failure streak.
 */

let sessionUserId = 0;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getSession: async () => ({
      userId: sessionUserId,
      email: "schedules-edit@example.test",
    }),
  };
});
// The route reads the client IP through next/headers, which only works inside
// a request scope. Calling the handler directly has none, so it gets empty
// request headers, the same as a request with no forwarding headers.
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: async () => ({ safe: true }),
}));
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: async () => undefined,
}));

const { POST, PATCH } = await import("@/app/api/internal/schedules/route");

const created: number[] = [];

function call(
  handler: typeof POST,
  method: "POST" | "PATCH",
  body: unknown,
): Promise<Response> {
  return handler(
    new NextRequest("http://localhost/api/v3/schedules", {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

interface Row {
  url: string;
  frequency: string;
  next_run_at: Date;
  is_public: boolean | null;
  mode: string;
  scanners: string[] | null;
  port_scan: boolean;
  capture_screenshot: boolean;
  last_outcome: string | null;
  consecutive_failures: number;
  skipped_streak: number;
}

async function read(id: number): Promise<Row> {
  const { rows } = await pool.query<Row>(
    `SELECT url, frequency, next_run_at, is_public, mode, scanners, port_scan,
            capture_screenshot, last_outcome, consecutive_failures, skipped_streak
       FROM scheduled_scans WHERE id = $1`,
    [id],
  );
  return rows[0];
}

afterAll(async () => {
  if (created.length > 0) {
    await pool.query("DELETE FROM scheduled_scans WHERE id = ANY($1::int[])", [
      created,
    ]);
  }
});

describeIntegration("schedules route, against scheduled_scans", () => {
  it("stores the scan options a schedule is created with", async () => {
    sessionUserId = (await createUser()).id;

    const res = await call(POST, "POST", {
      url: "https://options.example.test/",
      mode: "deep",
      isPublic: false,
      scanners: ["headers", "ssl"],
      captureScreenshot: true,
    });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: number };
    created.push(id);

    expect(await read(id)).toMatchObject({
      mode: "deep",
      is_public: false,
      scanners: ["headers", "ssl"],
      port_scan: false,
      capture_screenshot: true,
    });
  });

  it("stores no visibility, which the worker reads as private, when none is given", async () => {
    sessionUserId = (await createUser()).id;

    const res = await call(POST, "POST", {
      url: "https://quiet.example.test/",
    });
    const { id } = (await res.json()) as { id: number };
    created.push(id);

    expect(await read(id)).toMatchObject({
      is_public: null,
      mode: "quick",
      scanners: null,
    });
  });

  it("moves next_run_at when the cadence changes and clears the last outcome", async () => {
    sessionUserId = (await createUser()).id;
    const res = await call(POST, "POST", {
      url: "https://cadence.example.test/",
      frequency: "weekly",
    });
    const { id } = (await res.json()) as { id: number };
    created.push(id);
    await pool.query(
      `UPDATE scheduled_scans
          SET last_outcome = 'plan_gated', skipped_streak = 3, consecutive_failures = 2
        WHERE id = $1`,
      [id],
    );
    const before = await read(id);

    const patched = await call(PATCH, "PATCH", {
      id,
      frequency: "daily",
      // The new schedule took the current hour, so move half a day away.
      preferredHourUtc: (before.next_run_at.getUTCHours() + 12) % 24,
    });
    expect(patched.status).toBe(200);

    const after = await read(id);
    expect(after.frequency).toBe("daily");
    expect(after.next_run_at.getTime()).not.toBe(before.next_run_at.getTime());
    expect(after.last_outcome).toBeNull();
    expect(after.skipped_streak).toBe(0);
    // The failure streak belongs to the site, not the cadence.
    expect(after.consecutive_failures).toBe(2);
  });

  it("leaves next_run_at alone when the form is saved with the stored values", async () => {
    sessionUserId = (await createUser()).id;
    const res = await call(POST, "POST", {
      url: "https://same.example.test/",
      frequency: "daily",
      preferredHourUtc: 6,
    });
    const { id } = (await res.json()) as { id: number };
    created.push(id);
    const before = await read(id);

    await call(PATCH, "PATCH", {
      id,
      frequency: "daily",
      preferredHourUtc: 6,
    });

    expect((await read(id)).next_run_at.getTime()).toBe(
      before.next_run_at.getTime(),
    );
  });

  it("clears the failure streak when the address changes", async () => {
    sessionUserId = (await createUser()).id;
    const res = await call(POST, "POST", { url: "https://old.example.test/" });
    const { id } = (await res.json()) as { id: number };
    created.push(id);
    await pool.query(
      "UPDATE scheduled_scans SET consecutive_failures = 4 WHERE id = $1",
      [id],
    );

    await call(PATCH, "PATCH", { id, url: "https://new.example.test/" });

    expect(await read(id)).toMatchObject({
      url: "https://new.example.test/",
      consecutive_failures: 0,
    });
  });

  it("replaces the scanner list and can set it back to the defaults", async () => {
    sessionUserId = (await createUser()).id;
    const res = await call(POST, "POST", {
      url: "https://scanners.example.test/",
    });
    const { id } = (await res.json()) as { id: number };
    created.push(id);

    await call(PATCH, "PATCH", { id, scanners: ["dns", "email"] });
    expect((await read(id)).scanners).toEqual(["dns", "email"]);

    await call(PATCH, "PATCH", { id, scanners: null });
    expect((await read(id)).scanners).toBeNull();
  });
});
