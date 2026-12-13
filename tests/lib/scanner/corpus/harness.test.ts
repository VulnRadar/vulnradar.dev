import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CORPUS_ROOT,
  MAX_BODY_BYTES,
  judgeCase,
  loadCase,
  lookAlikeCovers,
  validateCase,
  type CorpusCase,
  type CorpusExpect,
  type Firing,
} from "./_harness";

/** The harness's own failure paths, which a passing corpus never takes. */

function fakeCase(expect: Partial<CorpusExpect>): CorpusCase {
  return {
    id: "group/case",
    dir: "",
    response: { url: "https://www.example.test/", status: 200, headers: {} },
    headers: new Headers(),
    body: "",
    expect: {
      kind: "look-alike",
      mustFire: [],
      mustNotFire: "*",
      ...expect,
    },
  };
}

const fire = (checkId: string, severity = "high"): Firing => ({
  checkId,
  severity,
  evidence: `${checkId} evidence`,
  excerpt: `${checkId} excerpt`,
});

describe("judgeCase", () => {
  it("names the check, the case, the evidence and the excerpt", () => {
    const problems = judgeCase(
      fakeCase({}),
      { fired: [fire("csp-missing", "medium")], errored: [] },
      new Set(),
      new Set(),
    );
    expect(problems).toEqual([
      "group/case: csp-missing (medium) fired on a look-alike; evidence: csp-missing evidence; excerpt: csp-missing excerpt",
    ]);
  });

  it('lets info, the allow list and mustFire through a "*" case', () => {
    const c = fakeCase({
      mustFire: ["hsts-missing"],
      allow: [{ checkId: "csp-missing", reason: "true here" }],
    });
    const result = {
      fired: [
        fire("hsts-missing"),
        fire("csp-missing"),
        fire("coop-missing", "info"),
      ],
      errored: [],
    };
    expect(judgeCase(c, result, new Set(), new Set())).toEqual([]);
  });

  it("only checks the listed ids when mustNotFire is a list", () => {
    const c = fakeCase({ mustNotFire: ["csp-missing"] });
    const result = {
      fired: [fire("hsts-missing"), fire("csp-missing")],
      errored: [],
    };
    expect(judgeCase(c, result, new Set(), new Set())).toHaveLength(1);
  });

  it("skips a recorded pair and reports that it fired", () => {
    const skipped = new Set<string>();
    const problems = judgeCase(
      fakeCase({}),
      { fired: [fire("csp-missing")], errored: [] },
      new Set(["csp-missing group/case"]),
      skipped,
    );
    expect(problems).toEqual([]);
    expect([...skipped]).toEqual(["csp-missing group/case"]);
  });

  it("fails a missing mustFire, a thrown check and a stale allow entry", () => {
    const c = fakeCase({
      kind: "true-positive",
      mustFire: ["hsts-missing"],
      allow: [{ checkId: "csp-missing", reason: "true here" }],
    });
    expect(
      judgeCase(
        c,
        { fired: [], errored: ["xcto-missing"] },
        new Set(),
        new Set(),
      ),
    ).toEqual([
      "group/case: xcto-missing threw instead of reaching a conclusion",
      "group/case: hsts-missing must fire and did not",
      "group/case: allow entry csp-missing no longer fires; remove it from expect.json",
    ]);
  });
});

describe("validateCase", () => {
  it("refuses unknown ids, empty expectations and a misplaced allow", () => {
    const problems = validateCase(
      fakeCase({
        kind: "true-positive",
        mustNotFire: ["no-such-check"],
        allow: [{ checkId: "csp-missing", reason: "" }],
      }),
    );
    expect(problems).toEqual([
      "group/case: a true-positive case names what must fire",
      "group/case: unknown check id no-such-check",
      "group/case: allow entry csp-missing has no reason",
      'group/case: allow only applies to mustNotFire "*"',
    ]);
  });
});

describe("lookAlikeCovers", () => {
  it('counts "*" for checks above info that are not allowed or recorded', () => {
    const c = fakeCase({ allow: [{ checkId: "hsts-missing", reason: "r" }] });
    expect(lookAlikeCovers(c, "csp-missing", new Set())).toBe(true);
    expect(lookAlikeCovers(c, "hsts-missing", new Set())).toBe(false);
    expect(lookAlikeCovers(c, "coop-missing", new Set())).toBe(false);
    expect(
      lookAlikeCovers(c, "csp-missing", new Set(["csp-missing group/case"])),
    ).toBe(false);
  });

  it("never counts a check no kind runs, or a true-positive case", () => {
    expect(
      lookAlikeCovers(fakeCase({}), "tls-protocol-version", new Set()),
    ).toBe(false);
    expect(
      lookAlikeCovers(
        fakeCase({ kind: "true-positive" }),
        "csp-missing",
        new Set(),
      ),
    ).toBe(false);
  });

  it("never counts a check the engine skips on the response", () => {
    const challenge = loadCase(
      path.join(CORPUS_ROOT, "pages/cloudflare-challenge"),
      "pages/cloudflare-challenge",
    );
    const json = fakeCase({});
    json.headers = new Headers({ "content-type": "application/json" });
    expect(lookAlikeCovers(challenge, "hsts-missing", new Set())).toBe(false);
    expect(lookAlikeCovers(json, "csp-missing", new Set())).toBe(false);
    expect(lookAlikeCovers(json, "hsts-missing", new Set())).toBe(true);
  });
});

describe("loadCase", () => {
  it("refuses a body over the size limit", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "corpus-case-"));
    writeFileSync(
      path.join(dir, "response.json"),
      JSON.stringify({
        url: "https://www.example.test/",
        status: 200,
        headers: {},
        bodyFile: "body.html",
      }),
    );
    writeFileSync(path.join(dir, "body.html"), "a".repeat(MAX_BODY_BYTES + 1));
    writeFileSync(
      path.join(dir, "expect.json"),
      JSON.stringify({ kind: "look-alike", mustFire: [], mustNotFire: "*" }),
    );
    expect(() => loadCase(dir, "group/case")).toThrow(/over the 262144 limit/);
  });
});
