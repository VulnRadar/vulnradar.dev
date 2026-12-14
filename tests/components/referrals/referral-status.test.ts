import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatCreditAmount,
  loadReferralStatus,
  parseReferralData,
} from "@/components/referrals/referral-status";
import { API } from "@/lib/config/client-constants";
import { createFormatters } from "@/lib/i18n/format";

const body = {
  eligible: true,
  joined: true,
  code: "ABCD2345",
  link: "https://vulnradar.dev/r/ABCD2345",
  termsVersion: "1.0",
  stats: {
    linkOpens: 30,
    signUps: 4,
    paidConversions: 2,
    pendingCents: 500,
    earnedCents: 750,
    notQualified: 1,
  },
  nextExpiry: "2028-01-03T00:00:00.000Z",
  program: { discountPercent: 50, rewardPercent: 50 },
};

function answer(status: number, json: unknown = {}) {
  return vi.fn(async () => new Response(JSON.stringify(json), { status }));
}

afterEach(() => vi.unstubAllGlobals());

describe("parseReferralData", () => {
  it("reads the route's answer", () => {
    const data = parseReferralData(body);
    expect(data?.code).toBe("ABCD2345");
    expect(data?.stats.earnedCents).toBe(750);
    expect(data?.program).toEqual({ discountPercent: 50, rewardPercent: 50 });
  });

  it("leaves the percent lines out when the route does not report them", () => {
    expect(parseReferralData({ ...body, program: undefined })?.program).toBe(
      undefined,
    );
  });

  it("refuses anything that is not that shape, and unknown refusal reasons", () => {
    expect(parseReferralData(null)).toBeNull();
    expect(parseReferralData({ eligible: true })).toBeNull();
    expect(
      parseReferralData({ ...body, eligible: false, reason: "made_up" })
        ?.reason,
    ).toBeUndefined();
  });
});

describe("loadReferralStatus", () => {
  it.each([401, 403, 404])("a %s means the program is off", async (code) => {
    vi.stubGlobal("fetch", answer(code));
    expect(await loadReferralStatus(true)).toEqual({ kind: "off" });
  });

  it("a server failure is an error, not off", async () => {
    vi.stubGlobal("fetch", answer(500));
    expect(await loadReferralStatus(true)).toEqual({ kind: "error" });
  });

  it("a network failure is an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    expect(await loadReferralStatus(true)).toEqual({ kind: "error" });
  });

  it("asks once for surfaces mounting together, and again when told it is stale", async () => {
    const fetchMock = answer(200, body);
    vi.stubGlobal("fetch", fetchMock);
    const [a, b] = await Promise.all([
      loadReferralStatus(true),
      loadReferralStatus(),
    ]);
    expect(a.kind).toBe("ready");
    expect(b).toBe(a);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(API.REFERRALS);
    await loadReferralStatus(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("formatCreditAmount", () => {
  it("formats a minor-unit amount in the reader's language", () => {
    expect(formatCreditAmount(createFormatters("en"), 750)).toBe("$7.50");
    expect(formatCreditAmount(createFormatters("de"), 750)).toMatch(/7,50/);
  });
});
