/**
 * The v3 addresses an outside system still calls: one warning in the log per
 * address per hour, one upsert behind it, never a row for a path that is not
 * on the fixed list, and the token exchange repeating the address the
 * sign-in came back to.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calendar = vi.hoisted(() => ({ sunset: "" }));
vi.mock("@/lib/config/config-values", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/config-values")>()),
  get CONFIG_API_V3_SUNSET() {
    return calendar.sunset;
  },
}));

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/database/db", () => ({ default: { query } }));

const STRIPE_OLD = "/api/v3/webhooks/stripe";
const HOUR = 60 * 60 * 1000;

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetModules();
  // The once-an-hour memory lives on globalThis, so it outlives a module reset.
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("vulnradar.api.old-addresses.last-noted")
  ];
  calendar.sunset = "";
  query.mockReset().mockResolvedValue({ rows: [] });
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
});

const load = () => import("@/lib/api/old-addresses");

describe("noteOldAddress", () => {
  it("names the caller, the old and new address and what to change, and no secret", async () => {
    const { noteOldAddress } = await load();
    noteOldAddress(STRIPE_OLD, 0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe(
      "[old-address] Stripe is still calling /api/v3/webhooks/stripe: change the webhook endpoint URL in the Stripe dashboard to /api/webhooks/stripe before API v3 retires (see /docs/api/versioning).",
    );
  });

  it("gives the retirement day once the release sets it", async () => {
    calendar.sunset = "2027-06-01T00:00:00.000Z";
    const { oldAddressWarning } = await load();
    expect(oldAddressWarning("/api/v3/auth/oauth/github/callback")).toBe(
      "GitHub sign-in is still calling /api/v3/auth/oauth/github/callback: change the callback URL of the GitHub OAuth app to /api/auth/oauth/github/callback before 2027-06-01, when API v3 retires.",
    );
  });

  it("warns and writes once an hour per address, not once a request", async () => {
    const { noteOldAddress } = await load();
    noteOldAddress(STRIPE_OLD, 0);
    noteOldAddress(STRIPE_OLD, HOUR - 1);
    noteOldAddress("/api/v3/auth/discord/callback", 10);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledTimes(2);
    noteOldAddress(STRIPE_OLD, HOUR);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[0][0]).toMatch(
      /INSERT INTO old_address_use[\s\S]*ON CONFLICT \(address\) DO UPDATE/,
    );
    expect(query.mock.calls[0][1]).toEqual([STRIPE_OLD]);
  });

  it("records nothing for a path off the list, so a caller cannot add rows", async () => {
    const { noteOldAddress } = await load();
    noteOldAddress("/api/v3/auth/oauth/made-up-provider/callback", 0);
    noteOldAddress("/api/v3/auth/oauth/google/callback", 0);
    expect(warn).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it("never throws when the write fails", async () => {
    query.mockRejectedValueOnce(new Error("db down"));
    const { noteOldAddress } = await load();
    expect(() => noteOldAddress(STRIPE_OLD, 0)).not.toThrow();
  });
});

describe("readOldAddressUse", () => {
  it("returns the listed addresses with what to change, and drops any other row", async () => {
    query.mockResolvedValueOnce({
      rows: [
        {
          address: STRIPE_OLD,
          last_used_at: new Date("2026-12-18T10:00:00Z"),
        },
        {
          address: "/api/v3/something-else",
          last_used_at: new Date("2026-12-18T09:00:00Z"),
        },
      ],
    });
    const { readOldAddressUse } = await load();
    expect(await readOldAddressUse()).toEqual([
      {
        who: "Stripe",
        where: "the webhook endpoint URL in the Stripe dashboard",
        from: STRIPE_OLD,
        to: "/api/webhooks/stripe",
        lastUsedAt: "2026-12-18T10:00:00.000Z",
      },
    ]);
    expect(query.mock.calls[0][1]).toEqual([30]);
  });
});

describe("callbackPathFor", () => {
  it("is the old address, noted, only for a request that arrived at it", async () => {
    const { callbackPathFor } = await load();
    const at = (path: string) =>
      callbackPathFor(
        new Request(`https://x.test${path}?code=1`),
        "/api/auth/discord/callback",
        "/api/v3/auth/discord/callback",
      );
    expect(at("/api/v3/auth/discord/callback")).toBe(
      "/api/v3/auth/discord/callback",
    );
    expect(at("/api/auth/discord/callback")).toBe("/api/auth/discord/callback");
    expect(at("/api/v3/auth/discord/%63allback")).toBe(
      "/api/auth/discord/callback",
    ); // Only the sign-in that really came back to the old address is noted.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(
      "Discord (Profile connections) is still calling /api/v3/auth/discord/callback",
    );
  });
});
