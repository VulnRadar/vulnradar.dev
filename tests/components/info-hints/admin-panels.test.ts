/**
 * The admin panels keep one short line visible and put the explanation behind
 * an InfoHint (hint-admin-panels, inventory rows AP-01 and AP-06 to AP-15).
 *
 * Source analysis, like the usage ratchet: for each row the file must use the
 * hint with the named label, and the opening words of the sentence that moved
 * must no longer be printed outside every hint. A subtitle is a string
 * attribute, which textOutsideHints does not read, so those rows are checked
 * against the file text with the hint's own text removed.
 */
import activity from "@/lib/i18n/messages/en/adminActivity.json";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ROOT,
  findInfoHintsInSource,
  textOutsideHintsInSource,
} from "../shared/_info-hint-ast";
import { englishSource } from "../profile/_english-source";
import en from "@/lib/i18n/messages/en/adminSystem.json";
import adminContent from "@/lib/i18n/messages/en/adminContent.json";

const F = "components/admin/features/";
const raw = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// A translated panel says t("key"): put the English message back in its place,
// so the rows below read what the reader reads.
const TRANSLATED: Record<string, object> = {
  [`${F}backup-manager.tsx`]: en.backup,
  [`${F}email-logs-manager.tsx`]: en.emailLogs,
};

function read(rel: string): string {
  // These two pass values and rich tags to t(), so their words go back through
  // the AST helper.
  if (/engine-feedback-manager|promoted-rules-panel/.test(rel)) {
    return englishSource(raw(rel), "adminContent");
  }
  const messages = TRANSLATED[rel];
  if (!messages) return raw(rel);
  return raw(rel).replace(/\bt\("([\w.]+)"\)/g, (call, key: string) => {
    const value = key
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown>)?.[part],
        messages,
      );
    return typeof value === "string" ? JSON.stringify(value) : call;
  });
}

const findInfoHints = (rel: string) => findInfoHintsInSource(read(rel));
const textOutsideHints = (rel: string) => textOutsideHintsInSource(read(rel));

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
    id: "AP-01",
    file: `${F}engine-feedback-manager.tsx`,
    label: "About engine feedback",
    moved: [
      "These are verdicts humans already submitted",
      "A row is flagged at",
    ],
    kept: ["Nothing needs retuning right now."],
  },
  {
    id: "AP-07",
    file: `${F}backup-manager.tsx`,
    label: "About database backups",
    moved: ["Uses pg_dump when it is installed"],
  },
  {
    id: "AP-08",
    file: `${F}backup-manager.tsx`,
    label: "About local backups",
    moved: ["An encrypted backup is stored as the dump"],
  },
  {
    id: "AP-09",
    file: `${F}email-logs-manager.tsx`,
    label: "About the stored copy",
    moved: [
      "The message as it was handed to the mail server",
      "This message was never sent",
    ],
    kept: ["Message body"],
  },
  {
    id: "AP-10",
    file: `${F}email-logs-manager.tsx`,
    label: "About remote images",
    moved: ["Remote images are loading", "Remote images are blocked"],
    kept: ["Remote content: on", "Remote content: off", "Remote content: none"],
  },
  {
    id: "AP-11",
    file: `${F}promoted-rules-panel.tsx`,
    label: "About promoted rules",
    moved: ["Each one tags every new scan"],
  },
];

describe.each(ROWS)("$id in $file", (row) => {
  const hints = findInfoHints(row.file);
  // Subtitles are attribute strings: read the raw file minus every hint body.
  const raw = read(row.file).replace(/<InfoHint[\s\S]*?<\/InfoHint>/g, "");

  it("has the hint, named for what it explains", () => {
    expect(hints.map((h) => h.label)).toContain(row.label);
  });

  it("no longer prints the moved sentence outside the hint", () => {
    const outside = textOutsideHints(row.file);
    for (const start of row.moved) {
      expect(outside).not.toContain(start);
      expect(raw).not.toContain(start);
    }
  });

  it("keeps the line that has to stay visible", () => {
    const outside = `${textOutsideHints(row.file)} ${raw}`;
    for (const text of row.kept ?? []) expect(outside).toContain(text);
  });
});

describe("AP-01 threshold sentence", () => {
  it("stays behind the thresholds having loaded, inside the hint", () => {
    const [hint] = findInfoHints(`${F}engine-feedback-manager.tsx`);
    expect(hint.childText.join(" ")).toContain("A row is flagged at");
    expect(read(`${F}engine-feedback-manager.tsx`)).toMatch(
      /thresholdPercent !== null && minSampleSize !== null && \(\s*<span/,
    );
  });
});

describe("AP-06 blocked data", () => {
  it("replaced the warning-icon card with a hint on the list header", () => {
    const src = read(`${F}blocked-data-manager.tsx`);
    expect(src).not.toContain("Blocked Data Management");
    expect(src).not.toContain("Info Card");
    expect(src).toMatch(/hint=\{\s*<InfoHint label=\{t\("aboutLabel"\)\}/);
  });
});

describe("AP-10 remote content state", () => {
  it("keeps the privacy state word visible and the hint beside it", () => {
    const [stored, remote] = ["About the stored copy", "About remote images"];
    const labels = findInfoHints(`${F}email-logs-manager.tsx`).map(
      (h) => h.label,
    );
    expect(labels).toEqual(expect.arrayContaining([stored, remote]));
  });
});

describe("AP-15 notifications FieldRow", () => {
  const rel = "components/admin/notifications/notifications-manager.tsx";
  const src = read(rel);

  it("renders hint beside the label and keeps short help as a visible line", () => {
    const row = src.slice(src.indexOf("function FieldRow"));
    const body = row.slice(0, row.indexOf("export function"));
    expect(body).toMatch(/\{hint && <InfoHint[^>]*>\{hint\}<\/InfoHint>\}/);
    expect(body).toMatch(/<p[^>]*>\s*\{help\}/);
  });

  it("keeps the hint out of the label element", () => {
    for (const h of findInfoHints(rel)) {
      expect(h.ancestors).not.toContain("Label");
      expect(h.ancestors).not.toContain("label");
    }
  });

  it("passes the five long strings as hint and leaves the short ones as help", () => {
    for (const [key, text] of [
      ["typeHint", "Where this shows up: the bell dropdown"],
      ["priorityHint", "Higher numbers are shown first"],
      ["pageFilterHint", "Only shows on matching pages."],
      ["reshowHint", "Hours until a dismissed notification reappears."],
      ["secondHint", "E.g. two install links"],
    ] as const) {
      expect(src).toContain(`hint={t("${key}")}`);
      expect(src).not.toContain(`help={t("${key}")}`);
      expect(activity.notif[key].startsWith(text)).toBe(true);
    }
    expect(src).toContain('help={t("audienceHelp")}');
    expect(src).toContain('help={t("activeHelp")}');
    expect(activity.notif.audienceHelp).toBe("Who sees this notification.");
    expect(activity.notif.activeHelp).toBe(
      "Turn off to hide it without deleting it.",
    );
  });
});

// AP-06, AP-12, AP-13 and AP-14 read their words from the catalog, so the label and the
// sentence are checked in the English message and the source for its key.
describe.each([
  {
    id: "AP-06",
    file: `${F}blocked-data-manager.tsx`,
    words: adminContent.blocked,
    label: ["aboutLabel", "About blocked data"],
    body: ["aboutBody", "This page shows all blocked URLs and IPs"],
    kept: ["listSubtitle", "Find and delete scan data for blocked entries"],
  },
  {
    id: "AP-12",
    file: `${F}ip-rules-manager.tsx`,
    words: adminContent.ipRules,
    label: ["aboutExpiryLabel", "About rule expiry"],
    body: ["aboutExpiryBody", "An expired rule stops being enforced"],
    kept: ["expires", "Expires"],
  },
  {
    id: "AP-13",
    file: `${F}support-inbox.tsx`,
    words: adminContent.support,
    label: ["aboutLabel", "About replying to tickets"],
    body: ["about", "Replying moves a ticket to"],
    kept: ["nothingWaiting", "Nothing is waiting on a staff reply right now."],
  },
  {
    id: "AP-14",
    file: `${F}contact-submissions-view.tsx`,
    words: adminContent.contact,
    label: ["aboutLabel", "About contact submissions"],
    body: ["about", "The email to staff only says a message came in"],
    kept: ["heading", "Contact form"],
  },
])("$id in $file", ({ file, words, label, body, kept }) => {
  const en = words as unknown as Record<string, string>;

  it("has the hint, named for what it explains, around the sentence", () => {
    expect(en[label[0]]).toBe(label[1]);
    expect(en[body[0]]).toContain(body[1]);
    expect(read(file)).toMatch(
      new RegExp(
        `<InfoHint label=\\{t\\("${label[0]}"\\)\\}>\\s*\\{t\\("${body[0]}"\\)\\}\\s*</InfoHint>`,
      ),
    );
  });

  it("keeps the line that has to stay visible", () => {
    const outside = read(file).replace(/<InfoHint[\s\S]*?<\/InfoHint>/g, "");
    expect(en[kept[0]]).toBe(kept[1]);
    expect(outside).toContain(`t("${kept[0]}")`);
    expect(outside).not.toContain(`t("${body[0]}")`);
  });
});
