/**
 * The profile tabs keep one short line visible and put the rest behind an
 * InfoHint (hint-profile-tabs, inventory rows PT-01 to PT-12).
 *
 * Source analysis, like the usage ratchet: for each row the file must use the
 * hint with the named label, and the opening words of the sentence that moved
 * must no longer be printed outside every hint.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ROOT,
  findInfoHintsInSource,
  textOutsideHintsInSource,
} from "../shared/_info-hint-ast";
import { englishSource } from "@/tests/components/profile/_english-source";

/** A surface's source, with the profile catalogs' words put back in the JSX. */
const findInfoHints = (rel: string) =>
  findInfoHintsInSource(
    englishSource(fs.readFileSync(path.join(ROOT, rel), "utf8")),
  );

const GENERAL = "components/profile/tabs/profile-general-tab.tsx";
const PRIVACY = "components/profile/tabs/profile-privacy-tab.tsx";
const NOTIFICATIONS = "components/profile/tabs/profile-notifications-tab.tsx";
const SOCIAL = "components/profile/tabs/profile-social-tab.tsx";
const SCHEDULES = "components/profile/tabs/developer/schedules-section.tsx";
const WEBHOOKS = "components/profile/tabs/developer/webhooks-section.tsx";
const API_KEYS = "components/profile/tabs/developer/api-keys-section.tsx";

interface Row {
  id: string;
  file: string;
  label: string;
  /** Opening words of a sentence that now lives only inside the hint. */
  moved: string[];
  /** A sentence that must stay visible. */
  kept?: string[];
}

const ROWS: Row[] = [
  {
    id: "PT-03",
    file: GENERAL,
    label: "About page tours",
    moved: ["Each tour belongs to one page"],
    kept: ["Short walkthroughs, one per page"],
  },
  {
    id: "PT-04",
    file: PRIVACY,
    label: "About public scans by default",
    moved: ["You can still make a single scan public", "Turn this off to keep"],
    kept: ["New scans skip the public page", "We could not load this setting"],
  },
  {
    id: "PT-05",
    file: PRIVACY,
    label: "About listing new shares",
    moved: ["Unlist any single share", "The link itself still works"],
    kept: ["A new share link is listed at /public-scans"],
  },
  {
    id: "PT-06",
    file: NOTIFICATIONS,
    label: "About the posture digest",
    moved: ["New critical and high findings"],
    kept: ["A periodic summary across every site", "Off by default."],
  },
  {
    id: "PT-07",
    file: SOCIAL,
    label: "About repo access",
    moved: ["Works on any repo"],
    // The permission-scope disclosure stays on screen.
    kept: ["GitHub only grants read and write access together"],
  },
  {
    id: "PT-08",
    file: SOCIAL,
    label: "About linking Discord",
    moved: ["If you join our server you get verified"],
    kept: ["Sign in with Discord instead of typing a password."],
  },
  {
    id: "PT-09/10",
    file: SCHEDULES,
    label: "About recurring scans",
    moved: ["Scheduled scans run automatically", "Share one with a team"],
    kept: ["Re-scan a URL on a schedule"],
  },
  {
    id: "PT-11",
    file: WEBHOOKS,
    label: "About webhooks",
    moved: ["Every delivery is signed so you can verify", "Hand one to a team"],
    kept: ["Send finished scans to Discord, Slack"],
  },
  {
    id: "PT-12",
    file: API_KEYS,
    label: "About legacy keys",
    moved: ["Created before scopes existed"],
    kept: ["All scopes (legacy key)"],
  },
];

describe.each(ROWS)("$id in $file", (row) => {
  const source = englishSource(
    fs.readFileSync(path.join(ROOT, row.file), "utf8"),
  );
  const hints = findInfoHintsInSource(source);
  const outside = textOutsideHintsInSource(source);

  it("has the hint, named for what it explains", () => {
    expect(
      hints.map((h) => h.label),
      row.label,
    ).toContain(row.label);
  });

  it("no longer prints the moved sentence outside the hint", () => {
    for (const start of row.moved) expect(outside).not.toContain(start);
  });

  it("keeps the line that has to stay visible", () => {
    for (const text of row.kept ?? []) expect(outside).toContain(text);
  });
});

describe("conditions that gate team copy", () => {
  it("keeps the team sentence inside the hint, behind teams.assignable", () => {
    for (const file of [SCHEDULES, WEBHOOKS]) {
      const hint = findInfoHints(file)[0];
      expect(hint.childText.join(" ")).toMatch(/team/);
    }
    for (const file of [SCHEDULES, WEBHOOKS]) {
      expect(fs.readFileSync(path.join(ROOT, file), "utf8")).toMatch(
        /teams\.assignable\.length > 0 && \(\s*<span/,
      );
    }
  });
});

describe("the Language hint is translated", () => {
  it("builds its label from common.aboutLabel, not an English literal", () => {
    const [hint] = findInfoHints(GENERAL);
    expect(hint.hasLabel).toBe(true);
    expect(hint.label).toBeNull();
  });
});
