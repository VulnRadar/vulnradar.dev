/**
 * Unit tests for the tag-scanning helpers the markup detectors were rewritten
 * onto. These used to sit at the bottom of _tag-scan-perf.test.ts, whose
 * execution-time half now lives in tests/lib/scanner/_perf-budget.test.ts with
 * the rest of the budget suite; the correctness half is here.
 *
 * The helpers exist for two reasons at once. Matching the tag first and then
 * testing attributes against that tag's own text is what removed the quadratic
 * `<tag[^>]{0,2000}ATTR[^>]{0,2000}>` shape, and it is also what stopped one
 * tag's name pairing with a later tag's attribute.
 */
import { describe, it, expect, vi } from "vitest";
import {
  anyOpenTags,
  hasTagWith,
  openTags,
  openingTagOf,
  tagElements,
  tagsWith,
  liveTagsAt,
} from "@/lib/scanner/checks/_tag-scan";

describe("_tag-scan helpers", () => {
  it("ends a comment at --!> too, as browsers do", () => {
    const body = "<!-- <meta a> --!><meta b><!-- <meta c> --><meta d>";
    expect(liveTagsAt(body, "meta").map(({ tag }) => tag)).toEqual([
      "<meta b>",
      "<meta d>",
    ]);
  });

  const page = `
    <form id="a" method="POST"><input type="password" name="p"></form>
    <form id="b"><input type="text"></form>
  `;

  it("openTags returns each opening tag, case-insensitively", () => {
    expect(openTags(page, "form")).toHaveLength(2);
    expect(openTags("<FORM ID=1>", "form")).toEqual(["<FORM ID=1>"]);
  });

  it("does not match a longer tag name that merely starts the same", () => {
    expect(openTags("<formfield x>", "form")).toEqual([]);
  });

  it("tagsWith requires every attribute pattern on the SAME tag", () => {
    // The bug the whole helper exists to remove: the old single-regex form
    // could pair one tag's name with a later tag's attribute.
    expect(tagsWith(page, "form", /method="POST"/i, /id="b"/i)).toHaveLength(0);
    expect(tagsWith(page, "form", /method="POST"/i)).toHaveLength(1);
  });

  it("tagsWith is not confused by a caller's global regex", () => {
    const g = /id=/gi;
    expect(tagsWith(page, "form", g)).toHaveLength(2);
    expect(tagsWith(page, "form", g)).toHaveLength(2);
  });

  it("hasTagWith answers the boolean form", () => {
    expect(hasTagWith(page, "input", /type="password"/i)).toBe(true);
    expect(hasTagWith(page, "input", /type="email"/i)).toBe(false);
  });

  it("tagElements pairs each opening tag with its own closing tag", () => {
    const els = tagElements(page, "form");
    expect(els).toHaveLength(2);
    expect(els[0]).toContain('type="password"');
    expect(els[1]).not.toContain('type="password"');
    expect(openingTagOf(els[0])).toBe('<form id="a" method="POST">');
  });

  it("tagElements stops when an opening tag has no closing tag after it", () => {
    expect(tagElements("<form><b></form><form>", "form")).toHaveLength(1);
  });

  it("returns nothing for an empty body", () => {
    expect(openTags("", "form")).toEqual([]);
    expect(tagElements("", "form")).toEqual([]);
  });

  describe("one-entry body cache", () => {
    /** How many times a scan went looking for a `<` in any string. */
    function countLtScans(run: () => void): number {
      const original = String.prototype.indexOf;
      let n = 0;
      const spy = vi
        .spyOn(String.prototype, "indexOf")
        .mockImplementation(function (this: string, ...args) {
          if (args[0] === "<") n++;
          return original.apply(this, args as [string, number?]);
        });
      try {
        run();
      } finally {
        spy.mockRestore();
      }
      return n;
    }

    it("walks a body once however many detectors ask about it", () => {
      const body = `<a href="/x"><form><input type="password"></form></a>`;
      const sweep = () => {
        openTags(body, "a");
        tagsWith(body, "input", /password/i);
        hasTagWith(body, "form", /./);
        tagElements(body, "form");
        anyOpenTags(body);
      };
      expect(countLtScans(sweep)).toBeGreaterThan(0);
      expect(countLtScans(sweep)).toBe(0);
    });

    it("re-indexes when the body changes, and again when it changes back", () => {
      const one = `<a href="1">`;
      const two = `<a href="2"><a href="3">`;
      expect(openTags(one, "a")).toEqual([`<a href="1">`]);
      expect(openTags(two, "a")).toEqual([`<a href="2">`, `<a href="3">`]);
      expect(openTags(one, "a")).toEqual([`<a href="1">`]);
    });

    it("answers a different tag name from the same cached body", () => {
      const body = `<a href="1"><img src="2">`;
      openTags(body, "a");
      expect(openTags(body, "IMG")).toEqual([`<img src="2">`]);
      expect(openTags(body, "p")).toEqual([]);
    });
  });
});
