import { describe, it, expect } from "vitest";
import {
  CAMPAIGN_TEMPLATES,
  V3_SUNSET_STAGES,
  V3_SUNSET_STAGE_IDS,
  isV3SunsetStageId,
  v3SunsetNotice,
  formatSunsetDate,
  type V3SunsetKey,
} from "@/lib/email/campaigns";
import { MIGRATION_GUIDE_PATH } from "@/lib/api/deprecation";
import { APP_URL } from "@/lib/config/client-constants";

/**
 * The API v3 sunset notice. Key names are the owner's text and the client
 * string is whatever the caller sent in a header, so the property that
 * matters most is that neither can become markup.
 */

const SUNSET = "2027-06-01T00:00:00Z";
const key = (over: Partial<V3SunsetKey> = {}): V3SunsetKey => ({
  keyName: "ci",
  keyPrefix: "vr_abc123",
  lastUsedApiVersion: "v3",
  lastUsedClient: "vulnradar-cli/0.3.0",
  ...over,
});

describe("the v3 sunset stages", () => {
  it("are the four on the release calendar, release day first", () => {
    expect(V3_SUNSET_STAGES.map((s) => s.id)).toEqual([...V3_SUNSET_STAGE_IDS]);
    expect(V3_SUNSET_STAGES[0].audience).toBe("recent");
    expect(V3_SUNSET_STAGES.slice(1).every((s) => s.audience === "v3")).toBe(
      true,
    );
  });

  it("are not offered to the broadcast composer", () => {
    const ids = new Set(CAMPAIGN_TEMPLATES.map((t) => t.id));
    for (const id of V3_SUNSET_STAGE_IDS) expect(ids.has(id)).toBe(false);
  });

  it("recognises only its own ids", () => {
    expect(isV3SunsetStageId("t0")).toBe(true);
    expect(isV3SunsetStageId("t+6m")).toBe(false);
    expect(isV3SunsetStageId(undefined)).toBe(false);
  });
});

describe("v3SunsetNotice", () => {
  it("escapes a key name and a client string", () => {
    const hostile = `</li><script>alert(1)</script>"x`;
    const { html, subject } = v3SunsetNotice("t+2m", {
      sunset: SUNSET,
      keys: [key({ keyName: hostile, lastUsedClient: hostile })],
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(subject).not.toContain("<");
  });

  it("says key or keys to match how many the owner has", () => {
    const one = v3SunsetNotice("t+2m", { sunset: SUNSET, keys: [key()] }).html;
    const two = v3SunsetNotice("t+2m", {
      sunset: SUNSET,
      keys: [key(), key({ keyPrefix: "vr_def456" })],
    }).html;
    expect(one).toContain("Your key<");
    expect(one).not.toContain("Your keys");
    expect(two).toContain("Your keys");
  });

  it("names the sunset date in the subject of every stage", () => {
    for (const id of V3_SUNSET_STAGE_IDS) {
      const { subject } = v3SunsetNotice(id, { sunset: SUNSET, keys: [key()] });
      expect(subject, id).toContain("Jun 1, 2027");
    }
  });

  it("tells a key with no client name what that means", () => {
    const { html } = v3SunsetNotice("t+4m", {
      sunset: SUNSET,
      keys: [key({ lastUsedClient: null })],
    });
    expect(html).toContain("a client that did not name itself");
  });

  it("tells release-day readers already on v4 there is nothing to do", () => {
    const { html } = v3SunsetNotice("t0", {
      sunset: SUNSET,
      keys: [key({ lastUsedApiVersion: "v4", lastUsedClient: null })],
    });
    expect(html).toContain("already on v4");
    expect(html).toContain("there is nothing to do");
  });

  it("links to the migration guide on this deployment and nowhere else", () => {
    const { html } = v3SunsetNotice("t0", { sunset: SUNSET, keys: [key()] });
    expect(html).toContain(`${APP_URL}${MIGRATION_GUIDE_PATH}`);
    for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
      expect(href.startsWith(APP_URL) || href.startsWith("mailto:"), href).toBe(
        true,
      );
    }
  });

  it("carries a plain-text part, a preheader and a template name per stage", () => {
    const out = v3SunsetNotice("t-30d", { sunset: SUNSET, keys: [key()] });
    expect(out.text).toContain("vr_abc123");
    expect(out.text).not.toContain("<");
    expect(out.preheader.length).toBeGreaterThan(20);
    expect(out.template).toBe("v3-sunset-notice-t-30d");
  });

  it("uses no dash punctuation", () => {
    const banned = new RegExp(`[${String.fromCharCode(0x2014, 0x2013, 0xb7)}]`);
    for (const id of V3_SUNSET_STAGE_IDS) {
      const out = v3SunsetNotice(id, { sunset: SUNSET, keys: [key()] });
      expect(out.subject + out.text + out.preheader).not.toMatch(banned);
    }
    for (const stage of V3_SUNSET_STAGES) {
      expect(stage.label + stage.when).not.toMatch(banned);
    }
  });
});

describe("formatSunsetDate", () => {
  it("says the day the operator wrote, in no zone, whatever offset follows it", () => {
    expect(formatSunsetDate("2027-06-01T00:00:00Z")).toBe("Jun 1, 2027");
    expect(formatSunsetDate("2027-06-01T23:30:00-05:00")).toBe("Jun 1, 2027");
    expect(formatSunsetDate("2027-06-01")).toBe("Jun 1, 2027");
  });

  it("prints no time and no zone", () => {
    expect(formatSunsetDate("2027-06-01T08:00:00Z")).not.toMatch(
      /UTC|GMT|\d:\d/,
    );
  });
});
