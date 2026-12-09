/**
 * The getting-started checklist: each step reads its own column, and a step
 * whose feature this deployment has switched off is left out rather than
 * shown undone. The SQL itself runs against Postgres in
 * tests/integration/getting-started-status.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const flags: Record<string, boolean> = {};
vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: async (keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, flags[k] ?? true])),
}));

const { getGettingStarted, GETTING_STARTED_ITEMS } =
  await import("@/lib/account/getting-started");

const nothingDone = Object.fromEntries(
  GETTING_STARTED_ITEMS.map((id) => [id, false]),
);

beforeEach(() => {
  mockQuery.mockReset();
  for (const key of Object.keys(flags)) delete flags[key];
});

describe("getGettingStarted", () => {
  it("lists every step, none done, for an account that has done nothing", async () => {
    mockQuery.mockResolvedValue({ rows: [nothingDone] });
    expect(await getGettingStarted(7)).toEqual(
      GETTING_STARTED_ITEMS.map((id) => ({ id, done: false })),
    );
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][1]).toEqual([7]);
  });

  it.each(GETTING_STARTED_ITEMS)("marks %s done on its own", async (item) => {
    mockQuery.mockResolvedValue({ rows: [{ ...nothingDone, [item]: true }] });
    const items = await getGettingStarted(7);
    expect(items.filter((i) => i.done).map((i) => i.id)).toEqual([item]);
  });

  it.each([
    ["FEATURE_SCHEDULED_SCANS", "watching"],
    ["FEATURE_WEBHOOKS", "alertChannel"],
    ["FEATURE_DOMAIN_VERIFICATION", "verifiedDomain"],
    ["FEATURE_API_KEYS", "apiOrCi"],
  ])("leaves the step out when %s is off", async (flag, item) => {
    flags[flag] = false;
    mockQuery.mockResolvedValue({ rows: [nothingDone] });
    const ids = (await getGettingStarted(7)).map((i) => i.id);
    expect(ids).not.toContain(item);
    expect(ids).toHaveLength(GETTING_STARTED_ITEMS.length - 1);
  });

  it("answers every step undone when the account row is gone", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const items = await getGettingStarted(7);
    expect(items.every((i) => !i.done)).toBe(true);
  });
});
