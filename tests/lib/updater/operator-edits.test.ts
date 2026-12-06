import { describe, it, expect } from "vitest";
import { mergeThreeWay } from "@/lib/updater/operator-edits";

/**
 * The merge that keeps an operator's config-values.ts edits across an
 * update. A wrong "clean" merge here silently drops someone's branding or
 * ships a stale version string, so the conflict cases matter as much as the
 * clean ones.
 */
const text = (...lines: string[]) => lines.join("\n") + "\n";

describe("mergeThreeWay", () => {
  const base = text("name = A", "slug = a", "keep", "version = 1");

  it("takes the operator's line and the release's line when they are apart", () => {
    expect(
      mergeThreeWay(
        base,
        text("name = Mine", "slug = a", "keep", "version = 1"),
        text("name = A", "slug = a", "keep", "version = 2"),
      ),
    ).toBe(text("name = Mine", "slug = a", "keep", "version = 2"));
  });

  it("keeps lines the release added and lines the operator added", () => {
    expect(
      mergeThreeWay(
        base,
        text("// mine", "name = A", "slug = a", "keep", "version = 1"),
        text("name = A", "slug = a", "keep", "version = 1", "added = 1"),
      ),
    ).toBe(
      text(
        "// mine",
        "name = A",
        "slug = a",
        "keep",
        "version = 1",
        "added = 1",
      ),
    );
  });

  it("takes a line the release removed out, when the operator left it alone", () => {
    expect(
      mergeThreeWay(
        base,
        text("name = Mine", "slug = a", "keep", "version = 1"),
        text("name = A", "slug = a", "version = 1"),
      ),
    ).toBe(text("name = Mine", "slug = a", "version = 1"));
  });

  it("is a conflict when both change the same line differently", () => {
    expect(
      mergeThreeWay(
        base,
        text("name = A", "slug = a", "keep", "version = 1-mine"),
        text("name = A", "slug = a", "keep", "version = 2"),
      ),
    ).toBeNull();
  });

  it("is a conflict when the changes touch adjacent lines", () => {
    expect(
      mergeThreeWay(
        base,
        text("name = A", "slug = a", "kept differently", "version = 1"),
        text("name = A", "slug = a", "keep", "version = 2"),
      ),
    ).toBeNull();
  });

  it("accepts the same change made on both sides", () => {
    const both = text("name = A", "slug = b", "keep", "version = 1");
    expect(mergeThreeWay(base, both, both)).toBe(both);
  });

  it("reads CRLF from an editor on Windows as the same lines", () => {
    expect(
      mergeThreeWay(
        base,
        text("name = Mine", "slug = a", "keep", "version = 1").replace(
          /\n/g,
          "\r\n",
        ),
        text("name = A", "slug = a", "keep", "version = 2"),
      ),
    ).toBe(text("name = Mine", "slug = a", "keep", "version = 2"));
  });
});

describe("the shipped config-values.ts", () => {
  it("lets an operator rename the assistant while the release bumps the version", async () => {
    const { readFileSync } = await import("node:fs");
    const base = readFileSync("lib/config/config-values.ts", "utf8");
    const ours = base.replace(
      /CONFIG_AI_BOT_NAME = "[^"]*"/,
      'CONFIG_AI_BOT_NAME = "Orbit"',
    );
    const theirs = base.replace(
      /CONFIG_APP_VERSION = "[^"]*"/,
      'CONFIG_APP_VERSION = "99.0.0"',
    );
    expect(ours).not.toBe(base);
    expect(theirs).not.toBe(base);
    const merged = mergeThreeWay(base, ours, theirs);
    expect(merged).toContain('CONFIG_AI_BOT_NAME = "Orbit"');
    expect(merged).toContain('CONFIG_APP_VERSION = "99.0.0"');
  });
});
