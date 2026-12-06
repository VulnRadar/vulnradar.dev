/**
 * Every English message key is read by something.
 *
 * A key nobody references is a sentence somebody translated into five
 * languages for nothing, and it hides the opposite fault: a component that
 * still prints the English literal beside it (the scan form, the dashboard and
 * the scan summary all did, with the translated words sitting unused in
 * lib/i18n/messages). tests/lib/i18n/key-parity.test.ts lists the unreferenced
 * keys as a report; this is the gate on it.
 *
 * AWAITING_A_READER is the baseline: keys added ahead of the component work
 * that reads them (wave 4b adds the keys first, and the surfaces that print
 * them land after). The list is only ever allowed to shrink. A key that
 * gains a reader may stay on it without failing anything, since the cluster
 * that wires it does not own this file, but the integrator empties the list
 * once the surfaces have landed, and from then on a key nothing reads fails
 * CI. A key that will not get a reader is deleted from every language, not
 * added here.
 *
 * Like the report, it reads source text and errs toward "used".
 */
import { describe, it, expect } from "vitest";
import { DEFAULT_LOCALE } from "@/lib/i18n/config";
import { flatten, loadLocale } from "../lib/i18n/_messages";
import { loadIsReferenced } from "../lib/i18n/_references";

const AWAITING_A_READER: readonly string[] = [];

const english = [...flatten(loadLocale(DEFAULT_LOCALE)).keys()];
const isReferenced = loadIsReferenced();

function referenced(key: string): boolean {
  const [namespace, ...rest] = key.split(".");
  return isReferenced(namespace, rest.join("."));
}

describe("English message keys are read by something", () => {
  it("finds the keys the app does use, and not one it does not", () => {
    // A scanner that matched nothing would make the test below pass for the
    // wrong reason, or fail on every key.
    expect(referenced("nav.scanner")).toBe(true);
    expect(referenced("scan.heading")).toBe(true);
    expect(referenced("nav.noSuchKeyAnywhere")).toBe(false);
  });

  it("has no key that nothing reads, apart from the baseline", () => {
    const waiting = new Set(AWAITING_A_READER);
    const dead = english.filter((key) => !referenced(key) && !waiting.has(key));
    expect(
      dead,
      "these keys exist in en.json and no file reads them: use them, or delete them from every language",
    ).toEqual([]);
  });

  it("keeps the baseline to keys that exist", () => {
    const have = new Set(english);
    expect(
      AWAITING_A_READER.filter((key) => !have.has(key)),
      "deleted from the messages: remove them from AWAITING_A_READER",
    ).toEqual([]);
  });

  it("has no duplicate in the baseline", () => {
    expect(new Set(AWAITING_A_READER).size).toBe(AWAITING_A_READER.length);
  });
});
