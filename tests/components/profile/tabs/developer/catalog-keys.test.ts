/**
 * Every profileDeveloper key the Developer surfaces ask for exists, in all six
 * languages. The parity suite proves the languages agree with each other; this
 * proves the code does not ask for a key none of them has (which would print
 * as the dotted key, or as English through the fallback).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import { SCHEDULE_FREQUENCIES } from "@/lib/scanner/schedule-timing";
import { LOCALES } from "@/lib/i18n/config";
import { flatten, loadLocale } from "../../../../lib/i18n/_messages";

const ROOT = path.resolve(__dirname, "../../../../..");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(ROOT, dir), {
    withFileTypes: true,
  })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sources(rel));
    else if (/\.tsx?$/.test(entry.name)) out.push(rel);
  }
  return out;
}

const FILES = [
  ...sources("components/profile/tabs/developer"),
  ...sources("app/alerts"),
  ...sources("app/schedules"),
];

/** Literal keys: t("a.b"), t.rich("a.b"), `labelKey: "a.b"` and the key tables. */
function literalKeys(source: string): string[] {
  const keys = new Set<string>();
  const call = /\bt(?:\.rich)?\(\s*["']([A-Za-z][\w.-]*)["']/g;
  const table = /["']((?:keys|webhooks|domains)\.[A-Za-z]\w*)["']/g;
  const status = /["'](status\.[A-Za-z]\w*)["']/g;
  for (const re of [call, table, status]) {
    for (const m of source.matchAll(re)) keys.add(m[1]);
  }
  return [...keys];
}

describe("the profileDeveloper keys the Developer surfaces use", () => {
  const used = new Map<string, string[]>();
  for (const file of FILES) {
    for (const key of literalKeys(
      readFileSync(path.join(ROOT, file), "utf8"),
    )) {
      used.set(key, [...(used.get(key) ?? []), file]);
    }
  }
  // The dynamic ones are built from a closed list, so each member is a key.
  for (const freq of SCHEDULE_FREQUENCIES)
    used.set(`frequency.${freq}`, ["frequency"]);
  for (const category of ALL_CATEGORIES)
    used.set(`categories.${category}`, ["categories"]);
  for (const id of ["slack", "discord", "teams"]) {
    for (const leaf of ["step1", "step2", "step3", "wrongUrl"]) {
      used.set(`presets.${id}.${leaf}`, ["presets"]);
    }
  }

  it("finds the surfaces", () => {
    expect(FILES.length).toBeGreaterThan(15);
    expect(used.size).toBeGreaterThan(150);
  });

  it.each(LOCALES)("%s has every one of them", (locale) => {
    const have = flatten(loadLocale(locale));
    const missing = [...used.keys()].filter(
      (key) => !have.has(`profileDeveloper.${key}`),
    );
    expect(missing).toEqual([]);
  });
});
