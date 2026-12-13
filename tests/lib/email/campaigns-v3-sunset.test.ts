import { describe, it, expect, vi } from "vitest";
import {
  CAMPAIGN_TEMPLATES,
  V3_SUNSET_STAGES,
  V3_SUNSET_STAGE_IDS,
  isV3SunsetStageId,
  formatSunsetDate,
  type V3SunsetKey,
  type V3SunsetStageId,
} from "@/lib/email/campaigns";
import { v3SunsetNotice } from "@/lib/email/v3-sunset-email";
import { MIGRATION_GUIDE_PATH } from "@/lib/api/deprecation";
import { LOCALES, type Locale } from "@/lib/i18n/config";

vi.mock("@/lib/config/server-app-url", () => ({
  serverAppUrl: async () => APP,
}));
const APP = "https://scan.example.com";

// The translator reaches the recipient lookup, which loads the pool.
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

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

const notice = (
  id: V3SunsetStageId,
  keys: V3SunsetKey[] = [key()],
  locale: Locale = "en",
) => v3SunsetNotice(id, { sunset: SUNSET, keys }, locale);

describe("v3SunsetNotice", () => {
  it("escapes a key name and a client string", async () => {
    const hostile = `</li><script>alert(1)</script>"x`;
    const { html, subject } = await notice("t+2m", [
      key({ keyName: hostile, lastUsedClient: hostile }),
    ]);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(subject).not.toContain("<");
  });

  it("says key or keys to match how many the owner has", async () => {
    const one = (await notice("t+2m")).html;
    const two = (await notice("t+2m", [key(), key({ keyPrefix: "vr_def456" })]))
      .html;
    expect(one).toContain("Your key<");
    expect(one).not.toContain("Your keys");
    expect(two).toContain("Your keys");
  });

  it("names the sunset date in the subject of every stage", async () => {
    for (const id of V3_SUNSET_STAGE_IDS) {
      expect((await notice(id)).subject, id).toContain("Jun 1, 2027");
    }
  });

  it("tells a key with no client name what that means", async () => {
    const { html } = await notice("t+4m", [key({ lastUsedClient: null })]);
    expect(html).toContain("a client that did not name itself");
  });

  it("tells release-day readers already on v4 there is nothing to do", async () => {
    const { html } = await notice("t0", [
      key({ lastUsedApiVersion: "v4", lastUsedClient: null }),
    ]);
    expect(html).toContain("already on v4");
    expect(html).toContain("there is nothing to do");
  });

  it("links to the migration guide on this deployment and nowhere else", async () => {
    const { html } = await notice("t0");
    expect(html).toContain(`${APP}${MIGRATION_GUIDE_PATH}`);
    for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
      expect(href.startsWith(APP) || href.startsWith("mailto:"), href).toBe(
        true,
      );
    }
  });

  it("carries a plain-text part, a preheader and a template name per stage", async () => {
    const out = await notice("t-30d");
    expect(out.text).toContain("vr_abc123");
    expect(out.text).not.toContain("<");
    expect(out.preheader.length).toBeGreaterThan(20);
    expect(out.template).toBe("v3-sunset-notice-t-30d");
    expect(out.locale).toBe("en");
  });

  it("uses no dash punctuation", async () => {
    const banned = new RegExp(`[${String.fromCharCode(0x2014, 0x2013, 0xb7)}]`);
    for (const id of V3_SUNSET_STAGE_IDS) {
      const out = await notice(id);
      expect(out.subject + out.text + out.preheader).not.toMatch(banned);
    }
    for (const stage of V3_SUNSET_STAGES) {
      expect(stage.label + stage.when).not.toMatch(banned);
    }
  });

  it("reads every string from the recipient's catalog and formats the date for them", async () => {
    const de = await notice(
      "t+2m",
      [key(), key({ keyPrefix: "vr_def456", lastUsedApiVersion: "v4" })],
      "de",
    );
    expect(de.locale).toBe("de");
    expect(de.subject).toContain("Erinnerung: Dein");
    expect(de.subject).toContain("2027");
    expect(de.subject).not.toContain("Jun 1");
    expect(de.html).toContain("Deine Schlüssel");
    expect(de.html).toContain("bereits auf v4");
    expect(de.html).toContain("Migrationsleitfaden lesen");
    expect(de.html).not.toContain("Reminder");
    expect(de.preheader).toContain("endet am");
  });
});

describe("v3SunsetNotice in every language", () => {
  const cases = LOCALES.flatMap((locale) =>
    V3_SUNSET_STAGE_IDS.map((id) => [locale, id] as const),
  );
  it.each(cases)("renders %s %s from the catalog", async (locale, id) => {
    const out = await notice(
      id,
      [key(), key({ lastUsedClient: null }), key({ lastUsedApiVersion: null })],
      locale,
    );
    for (const part of [out.subject, out.preheader, out.text, out.html]) {
      expect(part).not.toMatch(/emailDigest|\{|undefined/);
    }
    expect(out.subject).toContain("2027");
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
