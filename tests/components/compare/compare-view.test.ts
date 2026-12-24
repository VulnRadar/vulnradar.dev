import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  resolveCompareRegion,
  resolveCompareUrlChange,
  type CompareRegionInput,
} from "@/components/compare/compare-view";

/**
 * /compare used to render an error and nothing else when a saved comparison's
 * scan had been deleted. These pin the two decisions that fix it, which the
 * page used to make inline: which region is on screen, and what a URL change
 * does to the host and the error.
 *
 * The page itself needs a DOM this tier does not have, so the second half
 * reads its source for the wiring that is easy to break and invisible in a
 * diff.
 */

const REGIONS: CompareRegionInput[] = [];
for (const deepLinkPending of [false, true]) {
  for (const hasDiff of [false, true]) {
    for (const hasGroup of [false, true]) {
      REGIONS.push({ deepLinkPending, hasDiff, hasGroup });
    }
  }
}

describe("resolveCompareRegion", () => {
  it("answers every combination of state with exactly one region", () => {
    for (const input of REGIONS) {
      expect(["skeleton", "hosts", "scans", "diff"]).toContain(
        resolveCompareRegion(input),
      );
    }
  });

  it("falls back to the host picker when no host group is selected and there is no diff", () => {
    // The stranded state: a saved comparison 404ed, the host was backfilled
    // from the scan that survived, and that host has fewer than two scans, so
    // there is no group behind it. Nothing used to render here.
    expect(
      resolveCompareRegion({
        deepLinkPending: false,
        hasDiff: false,
        hasGroup: false,
      }),
    ).toBe("hosts");
  });

  it("shows the host's scan picker only while it has a group", () => {
    expect(
      resolveCompareRegion({
        deepLinkPending: false,
        hasDiff: false,
        hasGroup: true,
      }),
    ).toBe("scans");
  });

  it("shows the diff over a group, and the skeleton over everything", () => {
    expect(
      resolveCompareRegion({
        deepLinkPending: false,
        hasDiff: true,
        hasGroup: true,
      }),
    ).toBe("diff");
    for (const hasDiff of [false, true]) {
      for (const hasGroup of [false, true]) {
        expect(
          resolveCompareRegion({ deepLinkPending: true, hasDiff, hasGroup }),
        ).toBe("skeleton");
      }
    }
  });
});

describe("resolveCompareUrlChange", () => {
  it("runs the comparison when the URL names two scans", () => {
    expect(
      resolveCompareUrlChange({
        a: "x1",
        b: "y2",
        pairWasInUrl: false,
        lastRun: null,
        entering: false,
      }),
    ).toEqual({
      run: { a: "x1", b: "y2" },
      clearResult: false,
      resetHost: false,
    });
  });

  it("clears a stale diff and error, and sends the page back to the host picker, when a full pair leaves the URL", () => {
    // The Compare nav link, or back off a saved comparison.
    expect(
      resolveCompareUrlChange({
        a: null,
        b: null,
        pairWasInUrl: true,
        lastRun: null,
        entering: false,
      }),
    ).toEqual({ run: null, clearResult: true, resetHost: true });
  });

  it("keeps the host when the reader picks the first scan of it", () => {
    // Choosing a scan writes ?a= with no b. Resetting the host here sent the
    // reader back to the host picker on every first pick.
    expect(
      resolveCompareUrlChange({
        a: "x1",
        b: null,
        pairWasInUrl: false,
        lastRun: null,
        entering: false,
      }),
    ).toEqual({ run: null, clearResult: true, resetHost: false });
  });

  it("keeps the host when the only picked scan is deselected", () => {
    expect(
      resolveCompareUrlChange({
        a: null,
        b: null,
        pairWasInUrl: false,
        lastRun: null,
        entering: false,
      }),
    ).toEqual({ run: null, clearResult: true, resetHost: false });
  });

  it("keeps the host when one half of a pair is deselected", () => {
    expect(
      resolveCompareUrlChange({
        a: null,
        b: "y2",
        pairWasInUrl: true,
        lastRun: null,
        entering: false,
      }),
    ).toEqual({ run: null, clearResult: true, resetHost: false });
    expect(
      resolveCompareUrlChange({
        a: "x1",
        b: null,
        pairWasInUrl: true,
        lastRun: null,
        entering: false,
      }),
    ).toEqual({ run: null, clearResult: true, resetHost: false });
  });

  it("does not run a pair that is already the one requested", () => {
    // Every unrelated location change re-enters the handler, and the host
    // picker's own click is followed by the URL write it makes. Each used to
    // fetch the same comparison again.
    expect(
      resolveCompareUrlChange({
        a: "x1",
        b: "y2",
        pairWasInUrl: true,
        lastRun: { a: "x1", b: "y2" },
        entering: false,
      }),
    ).toEqual({ run: null, clearResult: false, resetHost: false });
  });

  it("runs again when either half of the pair differs from the last run", () => {
    const lastRun = { a: "x1", b: "y2" };
    for (const [a, b] of [
      ["x1", "z3"],
      ["z3", "y2"],
      ["y2", "x1"],
    ]) {
      expect(
        resolveCompareUrlChange({
          a,
          b,
          pairWasInUrl: true,
          lastRun,
          entering: false,
        }).run,
      ).toEqual({ a, b });
    }
  });

  it("runs a lone ?b= on entry, as the scan against the one before it", () => {
    expect(
      resolveCompareUrlChange({
        a: null,
        b: "y2",
        pairWasInUrl: false,
        lastRun: null,
        entering: true,
      }),
    ).toEqual({
      run: { a: null, b: "y2" },
      clearResult: false,
      resetHost: false,
    });
  });

  it("does not run a lone ?b= written by the picker after entry", () => {
    // Deselecting the first scan writes exactly this URL.
    expect(
      resolveCompareUrlChange({
        a: null,
        b: "y2",
        pairWasInUrl: true,
        lastRun: null,
        entering: false,
      }).run,
    ).toBeNull();
  });

  it("does not run a lone ?b= twice", () => {
    expect(
      resolveCompareUrlChange({
        a: null,
        b: "y2",
        pairWasInUrl: false,
        lastRun: { a: null, b: "y2" },
        entering: true,
      }).run,
    ).toBeNull();
  });

  it("walks the failed deep link back to a usable page", () => {
    // ?a=&b= where one scan was deleted: the pair is read, the comparison is
    // run, then the nav link strips the query.
    const first = resolveCompareUrlChange({
      a: "gone",
      b: "kept",
      pairWasInUrl: false,
      lastRun: null,
      entering: false,
    });
    expect(first.run).toEqual({ a: "gone", b: "kept" });
    const second = resolveCompareUrlChange({
      a: null,
      b: null,
      pairWasInUrl: true,
      lastRun: null,
      entering: false,
    });
    expect(second.clearResult).toBe(true);
    expect(second.resetHost).toBe(true);
  });
});

describe("app/compare/page.tsx wiring", () => {
  const page = readFileSync(
    path.resolve(__dirname, "../../../app/compare/page.tsx"),
    "utf8",
  );

  it("picks its region through resolveCompareRegion, not an inline conjunction", () => {
    expect(page).toContain("resolveCompareRegion(");
    // The gating that stranded the page. A host set with no group behind it
    // matched none of these three, so nothing rendered.
    expect(page).not.toMatch(/&&\s*!selectedHost\s*&&/);
    expect(page).not.toMatch(/&&\s*selectedHost\s*&&\s*selectedGroup/);
  });

  it("applies the URL handler's reset to the host and the error", () => {
    expect(page).toContain("resolveCompareUrlChange(");
    expect(page).toMatch(
      /change\.resetHost[\s\S]{0,40}setSelectedHost\(null\)/,
    );
    expect(page).toMatch(
      /change\.clearResult[\s\S]{0,600}setCompareError\(null\)/,
    );
  });

  it("sets the chosen host after writing the URL, so the handler's reset cannot undo the pick", () => {
    const body = page.slice(page.indexOf("function handleSelectHost"));
    const fn = body.slice(0, body.indexOf("function handleChangeHost"));
    const lastUrlWrite = fn.lastIndexOf("setQueryParams(");
    const hostWrite = fn.lastIndexOf("setSelectedHost(host)");
    expect(lastUrlWrite).toBeGreaterThan(-1);
    expect(hostWrite).toBeGreaterThan(lastUrlWrite);
    // And only the once: a second, earlier call is the order this guards.
    expect(fn.match(/setSelectedHost\(host\)/g)).toHaveLength(1);
  });

  it("lets the URL write run the diff, never a second explicit call after it", () => {
    const body = page.slice(page.indexOf("function handleSelectHost"));
    const fn = body.slice(0, body.indexOf("function handleChangeHost"));
    expect(fn).toContain("setQueryParams({ a: older.id, b: newer.id })");
    expect(fn).not.toMatch(/runCompare\(/);
  });

  it("applies a response only while it is the newest request", () => {
    expect(page).toContain("const ticket = ++requestRef.current");
    // The compare's answer and failure paths check it, or a slow error from a
    // pair the reader left would still land, and so does the lookup an old
    // numeric link waits on before it compares anything.
    expect(page.match(/ticket !== requestRef\.current/g)).toHaveLength(3);
  });

  it("builds the host list from the server, not from the first history page", () => {
    expect(page).toContain("?hosts=1");
    expect(page).not.toContain("API.HISTORY");
  });

  it("gives the host heading the panel-heading tier", () => {
    const picker = readFileSync(
      path.join(
        process.cwd(),
        "components/compare/compare-host-scan-picker.tsx",
      ),
      "utf8",
    );
    const h2 = picker.match(/<h2 className="([^"]+)"/);
    expect(h2).not.toBeNull();
    const classes = h2![1].split(/\s+/);
    expect(classes).toEqual(
      expect.arrayContaining([
        "text-base",
        "font-semibold",
        "tracking-tight",
        "text-foreground",
      ]),
    );
    // A hostname is one unbroken token and must still wrap on a phone.
    expect(picker).toMatch(
      /<span className="wrap-anywhere font-mono">\{host\}<\/span>/,
    );
  });
});
