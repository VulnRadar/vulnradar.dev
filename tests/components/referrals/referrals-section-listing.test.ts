import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  PROFILE_REFERRALS_SECTION,
  PROFILE_SECTION_IDS,
  resolveProfileTab,
} from "@/components/profile/profile-sections";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { LOCALES } from "@/lib/i18n/config";

const page = readFileSync(
  path.resolve(__dirname, "../../../app/profile/page.tsx"),
  "utf8",
);

describe("the Referrals section of account settings", () => {
  it("is a valid ?tab= address, and not one of the nine always-listed sections", () => {
    expect(resolveProfileTab("referrals")).toEqual({
      kind: "section",
      id: "referrals",
    });
    expect(PROFILE_SECTION_IDS).not.toContain("referrals");
  });

  it("has its words in every language's profile catalog", () => {
    for (const locale of LOCALES) {
      const words = (
        CATALOG[locale].profile as unknown as {
          sections: Record<string, { label: string; description: string }>;
        }
      ).sections.referrals;
      expect(words.label.length, locale).toBeGreaterThan(0);
      expect(words.description.length, locale).toBeGreaterThan(0);
    }
  });

  it("uses no shield and no dash in its English description", () => {
    expect(PROFILE_REFERRALS_SECTION.icon.displayName ?? "").not.toMatch(
      /Shield/,
    );
    expect(PROFILE_REFERRALS_SECTION.description).not.toMatch(
      new RegExp(`[${String.fromCharCode(0x2013, 0x2014, 0xb7)}]`),
    );
  });

  it("is listed only once the route has answered yes, and held for a direct link until it says no", () => {
    expect(page).toContain('referral.status.kind === "ready"');
    expect(page).toContain('referral.status.kind !== "off"');
  });
});
