/**
 * The scan form and the results explain themselves behind InfoHint
 * (hint-scanner-ui, inventory rows SC-01 to SC-09).
 *
 * Source analysis, like the profile-tabs suite: the hint has to exist with the
 * right label, and a sentence that moved must no longer be printed outside it.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ROOT,
  findInfoHintsInSource,
  handRolledHintsInSource,
  textOutsideHintsInSource,
} from "../shared/_info-hint-ast";
import { withEnglish } from "../scanner/_english";

const SUMMARY = "components/scanner/scan-summary.tsx";
const FORM = "components/scanner/scan-form.tsx";
const INVENTORY = "components/scanner/software-inventory-panel.tsx";
const AUTH = "components/scanner/inline-auth-form.tsx";
const LOOKUPS = "components/scanner/third-party-lookups-panel.tsx";

const raw = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
// The scanner reads its words from the catalog; put the English back first.
const read = (rel: string) => withEnglish(raw(rel));
const findInfoHints = (rel: string) => findInfoHintsInSource(read(rel));
const textOutsideHints = (rel: string) => textOutsideHintsInSource(read(rel));

describe("SC-01 and SC-02: the grade readouts", () => {
  const hints = findInfoHints(SUMMARY);

  it("uses two InfoHints and no hand-rolled Popover hint", () => {
    expect(hints).toHaveLength(2);
    expect(handRolledHintsInSource(read(SUMMARY))).toEqual([]);
    expect(read(SUMMARY)).not.toContain("HelpCircle");
  });

  it("sizes both for the grade grid", () => {
    expect(hints.map((h) => h.size)).toEqual(["lg", "lg"]);
  });

  it("keeps the translated labels", () => {
    const src = raw(SUMMARY);
    expect(src).toContain('label={t("siteGradeHelp")}');
    expect(src).toContain('label={t("sslGradeHelp")}');
  });

  it("does not use the faded glyph colour that failed contrast", () => {
    expect(read(SUMMARY)).not.toContain("text-muted-foreground/60");
  });
});

describe("SC-03 to SC-06: the scan form's lines are printed, not hinted", () => {
  const src = raw(FORM);
  const panel = raw("components/scanner/scan-options-panel.tsx");

  it("needs no hint button: every option's line is on screen in the Options panel", () => {
    // The old form hid these four lines on a phone behind an (i). The options
    // now live in one panel (inline from sm up, a sheet below it) that has
    // room for the sentence under each switch, so nothing is hidden.
    expect(findInfoHints(FORM)).toHaveLength(0);
    expect(
      findInfoHints("components/scanner/scan-options-panel.tsx"),
    ).toHaveLength(0);
    expect(src).not.toContain("<InfoHint");
  });

  it("prints the mode line, the privacy line, the cost line and the port line", () => {
    expect(src).toContain("{modeHint}");
    expect(src).toContain("privacyHint={privacyHint}");
    expect(panel).toContain("description={props.privacyHint}");
    expect(panel).toContain('t("captureScreenshotHint")');
    expect(panel).toContain('tf("portSweepHint"');
  });

  it("says why the screenshot and the sweep are off on a scan that signs in", () => {
    const hits = panel.match(/tf\("notWithLogin"\)/g) ?? [];
    expect(hits.length).toBeGreaterThanOrEqual(2);
  });

  it("never hides a line below sm", () => {
    expect(panel).not.toContain("hidden sm:block");
  });
});

describe("SC-07: software inventory", () => {
  it("moves the caveat into a hint on the summary row", () => {
    expect(findInfoHints(INVENTORY).map((h) => h.label)).toEqual([
      "About this inventory",
    ]);
    expect(textOutsideHints(INVENTORY)).not.toContain("Fingerprinted from");
  });

  it("keeps the hint out of the full-width header button", () => {
    const src = read(INVENTORY);
    expect(src.indexOf("<InfoHint")).toBeGreaterThan(src.indexOf("</button>"));
  });
});

describe("SC-08: sign-in details", () => {
  const outside = textOutsideHints(AUTH);

  it("keeps the promise visible", () => {
    expect(outside).toContain(
      "Used once, for this scan only, and never saved.",
    );
  });

  it("moves the how into the hint, in full", () => {
    expect(outside).not.toContain("never reaches a database");
    const [hint] = findInfoHints(AUTH);
    expect(hint.label).toBe("About how sign-in details are handled");
    const text = hint.childText.join(" ").replace(/\s+/g, " ");
    expect(text).toContain(
      "never reaches a database, a log line, or the saved result",
    );
    expect(text).toContain("Nothing is stored on our side either");
  });
});

describe("SC-09: third-party lookups", () => {
  it("deletes the hover-only title; the footnote already says it in view", () => {
    const src = read(LOOKUPS);
    expect(src).not.toContain('title="This service fetches the target itself"');
    expect(src).toContain("Marked services fetch the target themselves");
  });
});

describe("one aboutLabel, in every locale", () => {
  it.each(["en", "es", "fr", "de", "pt-BR", "ja"])("%s has it once", (loc) => {
    const raw = read(`lib/i18n/messages/${loc}/common.json`);
    expect(raw.match(/"aboutLabel"/g)).toHaveLength(1);
    expect(raw).toContain("{topic}");
  });
});
