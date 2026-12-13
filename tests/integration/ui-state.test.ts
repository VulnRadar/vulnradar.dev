import { it, expect, vi, afterAll, beforeAll } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { MAX_UI_STATE_TOURS } from "@/lib/account/ui-state";
import { describeIntegration, createUser } from "./_db";

/**
 * PATCH /api/internal/account/ui-state against the real users.ui_state column.
 *
 * What a faked pool cannot say: that jsonb_set on one path really lets two
 * tabs finishing two different tours at the same moment both persist, that
 * the map is created on a row still holding the column's '{}' default, and
 * that a change past the limits is refused by the same UPDATE, leaving the
 * stored value exactly as it was.
 */

let sessionUserId = 0;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getSession: async () => ({
      userId: sessionUserId,
      email: "ui-state@example.test",
    }),
  };
});

const { GET, PATCH } =
  await import("@/app/api/internal/account/ui-state/route");

function patch(body: unknown): Promise<Response> {
  return PATCH(
    new NextRequest("http://localhost/api/internal/account/ui-state", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function stored(): Promise<unknown> {
  const { rows } = await pool.query(
    "SELECT ui_state FROM users WHERE id = $1",
    [sessionUserId],
  );
  return rows[0].ui_state;
}

describeIntegration("users.ui_state through its route", () => {
  beforeAll(async () => {
    sessionUserId = (await createUser()).id;
  });

  afterAll(async () => {
    if (sessionUserId) {
      await pool.query("DELETE FROM users WHERE id = $1", [sessionUserId]);
    }
  });

  it("starts as the empty state", async () => {
    expect(await stored()).toEqual({});
    const res = await GET();
    expect((await res.json()).uiState).toEqual({
      tours: {},
      tourHints: {},
      checklistDismissed: false,
    });
  });

  it("keeps both of two concurrent changes to different tours", async () => {
    const results = await Promise.all([
      patch({ tour: "dashboard", state: "done" }),
      patch({ tour: "history", state: "dismissed" }),
      patch({ tourHint: "history" }),
      patch({ checklistDismissed: true }),
    ]);

    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(await stored()).toEqual({
      tours: { dashboard: "done", history: "dismissed" },
      tourHints: { history: true },
      checklistDismissed: true,
    });
  });

  it("refuses a change past the limits and leaves the stored value unchanged", async () => {
    const full = Object.fromEntries(
      Array.from({ length: MAX_UI_STATE_TOURS }, (_, i) => [
        `tour-${i}`,
        "done",
      ]),
    );
    await pool.query(
      "UPDATE users SET ui_state = jsonb_build_object('tours', $2::jsonb) WHERE id = $1",
      [sessionUserId, JSON.stringify(full)],
    );
    const before = await stored();

    const res = await patch({ tour: "one-too-many", state: "done" });

    expect(res.status).toBe(400);
    expect(await stored()).toEqual(before);

    // Changing a tour that is already there does not grow the map.
    const again = await patch({ tour: "tour-0", state: "dismissed" });
    expect(again.status).toBe(200);
  });

  it("refuses an unknown key without touching the row", async () => {
    const before = await stored();
    const res = await patch({ theme: "dark" });
    expect(res.status).toBe(400);
    expect(await stored()).toEqual(before);
  });
});
