import { describe, it, expect, vi, afterEach } from "vitest";
import {
  compareAnswers,
  cookieHeader,
  findKey,
  replay,
  replayRequests,
  seedAccount,
  shapeDiff,
} from "../../../scripts/ci/golden-replay.mjs";

/**
 * The golden replay's comparison (scripts/ci/golden-replay.mjs). The job that
 * runs it boots two images, which nothing here can do, so the comparison is
 * held to the rule it encodes: v3 changes only by addition. Every kind of
 * change a 3.9.1 client would trip over fails, and every kind the release is
 * allowed to make passes.
 */

type Res = {
  status: number;
  headers: Record<string, string>;
  rawHeaders: string[];
  body: string;
};

function res(
  status: number,
  body: unknown,
  headers: Record<string, string> = { "content-type": "application/json" },
): Res {
  return {
    status,
    headers,
    rawHeaders: Object.entries(headers).flat(),
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("shapeDiff", () => {
  const scan = {
    id: 7,
    url: "https://example.com/",
    findings_count: 1,
    summary: { high: 0 },
    findings: [{ id: "hsts-missing", title: "Old title", severity: "medium" }],
    notes: null,
  };

  it("accepts an added key, a changed catalogue value and a filled-in null", () => {
    const next = {
      ...scan,
      publicId: "abc",
      findings: [{ id: "hsts-missing", title: "New title", severity: "low" }],
      notes: "now set",
    };
    expect(shapeDiff(scan, next)).toEqual([]);
  });

  it("names a missing key, a changed type and a value that became null", () => {
    const next = {
      ...scan,
      summary: { high: "0" },
      notes: null,
      findings: [{ id: "hsts-missing", severity: "medium" }],
    } as Record<string, unknown>;
    delete next.findings_count;
    expect(shapeDiff(scan, next)).toEqual([
      "$.findings_count: missing",
      "$.summary.high: number became string",
      "$.findings[0].title: missing",
    ]);
    expect(shapeDiff({ a: "x" }, { a: null })).toEqual([
      "$.a: string became null",
    ]);
  });

  it("holds the seeded identity to its value outside arrays only", () => {
    expect(shapeDiff(scan, { ...scan, id: 8 })).toEqual(["$.id: 7 became 8"]);
    expect(shapeDiff(scan, { ...scan, url: "https://other.example/" })).toEqual(
      ['$.url: "https://example.com/" became "https://other.example/"'],
    );
    // Inside an array an id is a catalogue value (finding-types), free to change.
    expect(shapeDiff([{ id: "old-check" }], [{ id: "renamed-check" }])).toEqual(
      [],
    );
  });

  it("reads the category named email as a count, and still needs it there", () => {
    const old = { count: 1, categories: { email: 37, headers: 90 } };
    expect(
      shapeDiff(old, { count: 2, categories: { email: 58, headers: 80 } }),
    ).toEqual([]);
    expect(shapeDiff(old, { count: 1, categories: { headers: 90 } })).toEqual([
      "$.categories.email: missing",
    ]);
    expect(
      shapeDiff(
        { user: { email: "a@x.test" } },
        { user: { email: "b@x.test" } },
      ),
    ).toEqual(['$.user.email: "a@x.test" became "b@x.test"']);
  });

  it("ignores the request id and the other values that change every call", () => {
    expect(
      shapeDiff(
        { requestId: "a", last_used_at: "2026-01-01T00:00:00Z" },
        { other: 1 },
      ),
    ).toEqual([]);
  });

  it("fails an array that emptied, and a body that became an array", () => {
    expect(shapeDiff({ scans: [scan] }, { scans: [] })).toEqual([
      "$.scans: 1 items became none",
    ]);
    expect(shapeDiff({ scans: [] }, [])).toEqual(["$: object became array"]);
  });
});

describe("compareAnswers", () => {
  it("passes an answer that only grew", () => {
    expect(
      compareAnswers(
        res(401, { error: "Invalid API key" }),
        res(401, {
          error: "Invalid API key",
          code: "INVALID_API_KEY",
          requestId: "r",
        }),
      ),
    ).toEqual([]);
  });

  it("fails a changed status, content type or download name", () => {
    expect(compareAnswers(res(404, {}), res(400, {}))).toEqual([
      "status 404 became 400",
    ]);
    const sarif = { "content-type": "application/sarif+json" };
    expect(
      compareAnswers(
        res(200, {}, sarif),
        res(200, {}, { "content-type": "application/json" }),
      ),
    ).toEqual(["content type application/sarif+json became application/json"]);
    const named = (name: string) => ({
      "content-type": "application/json",
      "content-disposition": `attachment; filename="${name}"`,
    });
    expect(
      compareAnswers(
        res(200, {}, named("a.json")),
        res(200, {}, named("b.json")),
      ),
    ).toEqual([
      'content-disposition "attachment; filename=\\"a.json\\"" became "attachment; filename=\\"b.json\\""',
    ]);
  });

  it("fails a JSON body that stopped being JSON", () => {
    expect(compareAnswers(res(200, { a: 1 }), res(200, "<html>"))).toEqual([
      "the body is no longer JSON",
    ]);
  });

  it("compares a CSV by its header row, which is what a reader indexes by", () => {
    const csv = { "content-type": "text/csv; charset=utf-8" };
    const old = res(200, "﻿id,title,severity\nx,y,z", csv);
    expect(
      compareAnswers(old, res(200, "﻿id,title,severity,cwe\nx,Y,z,1", csv)),
    ).toEqual([]);
    expect(compareAnswers(old, res(200, "﻿id,severity\nx,z", csv))).toEqual([
      "CSV column title is gone",
    ]);
  });
});

describe("the replay", () => {
  const seed = { key: "vr_live_seeded", scanId: "abc123" };

  it("replays only reads, with the seeded key, through the v3 aliases", () => {
    const requests = replayRequests(seed);
    for (const r of requests) {
      expect(r.path.startsWith("/api/v3/")).toBe(true);
      expect(r).not.toHaveProperty("method");
    }
    const paths = requests.map((r) => r.path);
    expect(paths).toContain("/api/v3/history/abc123");
    expect(paths).toContain("/api/v3/history/abc123/report?format=sarif");
    expect(paths).toContain("/api/v3/finding-types");
    expect(
      requests.filter(
        (r) => r.headers?.Authorization === "Bearer vr_live_seeded",
      ).length,
    ).toBeGreaterThanOrEqual(6);
  });

  it("reports each request whose answers differ, and only those", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const send = async (base: string, spec: { path: string }) =>
      base === "http://new" && spec.path === "/api/v3/history"
        ? res(200, { scans: "gone" })
        : res(200, { scans: [] });
    const failures = await replay("http://old", "http://new", seed, send);
    expect(failures).toEqual([
      "GET /api/v3/history: $.scans: array became string",
    ]);
  });
});

describe("the seed's helpers", () => {
  it("signs up with a password 3.9.1 accepts for that name and email", () => {
    const { email, password, name } = seedAccount();
    const lower = password.toLowerCase();
    expect(lower).not.toContain(name.toLowerCase());
    expect(lower).not.toContain(email.split("@")[0].toLowerCase());
    expect(lower).not.toContain("vulnradar");
    expect(password).toMatch(/[a-z]/);
    expect(password).toMatch(/[A-Z]/);
    expect(password).toMatch(/\d/);
    expect(password).toMatch(/[^a-zA-Z0-9]/);
  });

  it("finds the raw key rather than its display prefix", () => {
    expect(
      findKey({
        key: { id: 1, key_prefix: "vr_live_ab12", raw_key: "vr_live_ab12cdef" },
      }),
    ).toBe("vr_live_ab12cdef");
    expect(findKey({ key: {} })).toBeNull();
  });

  it("turns Set-Cookie headers into one Cookie header", () => {
    const r = res(200, {});
    r.rawHeaders = [
      "Set-Cookie",
      "session=abc; Path=/; HttpOnly; Secure",
      "set-cookie",
      "device=xyz; Path=/",
    ];
    expect(cookieHeader(r)).toBe("session=abc; device=xyz");
  });
});
