import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import * as configValues from "@/lib/config/config-values";
import { SETTINGS_REGISTRY } from "@/lib/config/registry";

/**
 * Nobody's name, home address or phone number ships in this repository.
 *
 * They did: the operator of vulnradar.dev was a set of constants, so every
 * self-hosted copy published one person's address and number as its own legal
 * contact. They are settings now (lib/config/operator.ts), and this keeps them
 * from coming back.
 *
 * It looks for the shape of the thing and not for the values, because a test
 * that held them, or a hash of a phone number (ten digits, reversible in
 * seconds), would be the leak it is meant to stop. A hit is reported as file
 * and line, never with the text that matched.
 */
const ROOT = path.resolve(__dirname, "../..");

/** Tracked files and new ones not yet added, minus anything ignored. */
const files = [
  ...new Set(
    execFileSync("git", ["ls-files", "-z", "-co", "--exclude-standard"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }).split("\0"),
  ),
].filter((file) => file && existsSync(path.join(ROOT, file)));

const read = new Map<string, string>();

/** A file's text, read once, or "" for a binary one. */
function text(file: string): string {
  let src = read.get(file);
  if (src === undefined) {
    const bytes = readFileSync(path.join(ROOT, file));
    src = bytes.includes(0) ? "" : bytes.toString("utf8");
    read.set(file, src);
  }
  return src;
}

const STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY";

const SHAPES: Record<string, RegExp> = {
  "phone number":
    /(?<![\w./-])(?:\+?1[-. ])?(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[-. ])[2-9]\d{2}[-. ]\d{4}(?![\w-]|\.\d)/g,
  "international phone number":
    /(?<![\w+)\]])\+[1-9]\d{0,2}[ .-]?\(?\d{1,4}\)?(?:[ .-]?\d{2,4}){2,4}(?!\w)/g,
  "labelled phone number":
    /\b(?:phone|tel|telephone|mobile|fax)\b[^\n\dA-Za-z]{0,10}\d{10,13}\b/gi,
  "street address":
    /\b\d{1,6} (?:[A-Z][\w.'-]* ){0,4}(?:Street|St\.|Road|Rd\.?|Avenue|Ave\.?|Boulevard|Blvd\.?|Highway|Hwy\.?|Lane|Ln\.?|Drive|Court|Ct\.|Parkway|Pkwy\.?|Terrace)(?!\w)/g,
  "state and ZIP code": new RegExp(
    `\\b(?:${STATES}),? \\d{5}(?:-\\d{4})?\\b`,
    "g",
  ),
};

/** 555 numbers and "Example Street" are what fixtures are meant to use. */
function isFictional(match: string): boolean {
  return (
    /^\+?1?[2-9]\d{2}555|^\+?1?555/.test(match.replace(/[^\d+]/g, "")) ||
    / Example /.test(match) ||
    match.endsWith(" 00000")
  );
}

/** Public pages of other sites, saved as scanner fixtures. Exact counts. */
const ALLOWED: Record<string, number> = {
  "tests/fixtures/inventory/laravel-statamic/body.html: state and ZIP code": 1,
};

function detailsIn(src: string): { kind: string; line: number }[] {
  return Object.entries(SHAPES).flatMap(([kind, shape]) =>
    [...src.matchAll(shape)]
      .filter((m) => !isFictional(m[0]))
      .map((m) => ({ kind, line: src.slice(0, m.index).split("\n").length })),
  );
}

/** Adds every two neighbouring words, lower-cased, that `seen` lacks. */
function newWordPairs(src: string, seen: Set<string>): string[] {
  const added: string[] = [];
  let previous = "";
  for (const [word] of src.toLowerCase().matchAll(/\p{L}+/gu)) {
    const pair = `${previous} ${word}`;
    if (previous && !seen.has(pair)) {
      seen.add(pair);
      added.push(pair);
    }
    previous = word;
  }
  return added;
}

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** sha256 of the maintainer's name, lower-cased. The public handle is fine. */
const NAME = "d57a7d7b884fca0b0c59139bd0e031c22f67c801112eff1304b7a76068faa54f";

const SETTINGS = [
  "OPERATOR_NAME",
  "OPERATOR_TRADE_NAME",
  "OPERATOR_DESCRIPTION",
  "OPERATOR_ADDRESS",
  "OPERATOR_GOVERNING_STATE",
  "DMCA_AGENT_NAME",
  "DMCA_AGENT_ADDRESS",
  "DMCA_AGENT_PHONE",
  "DMCA_AGENT_EMAIL",
  "DMCA_DIRECTORY_NAMES",
  "HOSTING_PROVIDER_NAME",
  "HOSTING_PROVIDER_URL",
] as const;

describe("the operator's details", () => {
  it("ship empty, as a constant and as a setting", () => {
    const shipped: Record<string, unknown> = { ...configValues };
    for (const key of SETTINGS) {
      expect(shipped[`CONFIG_${key}`], key).toBe("");
      expect(SETTINGS_REGISTRY[key].default, key).toBe("");
    }
  });

  it("are not filled in by .env.example or a compose file", () => {
    const set = new RegExp(
      `^\\s*(?:- )?(?:${SETTINGS.join("|")})\\s*[:=]\\s*\\S`,
      "m",
    );
    for (const file of files.filter((f) =>
      /^(?:\.env\.example|docker-compose.*\.yml|Dockerfile)$/.test(f),
    )) {
      expect(set.test(text(file)), file).toBe(false);
    }
  });

  it("appear in no file, by shape", { timeout: 120_000 }, () => {
    const found: string[] = [];
    const allowed: Record<string, number> = {};
    for (const file of files) {
      for (const { kind, line } of detailsIn(text(file))) {
        const key = `${file}: ${kind}`;
        if (key in ALLOWED) allowed[key] = (allowed[key] ?? 0) + 1;
        else found.push(`${file}:${line} ${kind}`);
      }
    }
    expect(found).toEqual([]);
    expect(allowed).toEqual(ALLOWED);
  });

  it("include no personal name", { timeout: 120_000 }, () => {
    // The first file to hold a pair answers for it, so each is hashed once.
    const seen = new Set<string>();
    const holders = files.filter((file) =>
      newWordPairs(text(file), seen).some((pair) => sha256(pair) === NAME),
    );
    expect(holders).toEqual([]);
  });
});

describe("the company behind vulnradar.dev", () => {
  it("is named by nothing a self-hosted copy runs or serves", () => {
    const named = files.filter(
      (file) =>
        /^(?:app|components|lib|public)\//.test(file) &&
        /wslatl/i.test(text(file)),
    );
    expect(named).toEqual([]);
  });
});

describe("the detector", () => {
  // Assembled here, so this file does not trip the scan it runs.
  const digits = (...parts: string[]) => parts.join("-");

  it.each([
    ["phone number", digits("212", "867", "5309")],
    ["phone number", `(212) ${digits("867", "5309")}`],
    [
      "international phone number",
      `+${["44", "20", "7946", "0958"].join(" ")}`,
    ],
    ["labelled phone number", `phone: "${["212", "867", "5309"].join("")}"`],
    ["street address", `742 ${"Evergreen"} Terrace`],
    ["street address", `99 ${"County"} Road 7`],
    ["state and ZIP code", `Springfield, OR ${"97477"}`],
  ])("sees a %s", (kind, sample) => {
    expect(detailsIn(`x\n${sample}`)).toContainEqual({ kind, line: 2 });
  });

  it("lets the fictional ones through", () => {
    for (const sample of [
      "212-555-0100",
      "+15551234567",
      "1 Example Street",
      "Springfield, OH 00000",
    ]) {
      expect(detailsIn(sample), sample).toEqual([]);
    }
  });

  it("pairs words across punctuation and line breaks", () => {
    expect(newWordPairs("By Ada\n  Lovelace, 1843", new Set())).toContain(
      "ada lovelace",
    );
  });
});
