import { describe, expect, it } from "vitest";

import { getAdapter } from "@/lib/api/v4/adapters";
import type { V4SchemaName } from "@/lib/api/v4/schemas";
import {
  OP_NAMES,
  type OpName,
  type V4AdapterResult,
} from "@/lib/api/v4/types";

import { schemaErrors, v3Cases, v3FixtureFiles, type V3Case } from "./_schema";

const REQUEST_ID = "req-test";

function adapt(op: OpName, c: V3Case): V4AdapterResult {
  return getAdapter(op)(structuredClone(c.body), {
    op,
    status: c.status,
    requestId: REQUEST_ID,
  });
}

/** Which operations answer with each fixture file, and the schema of the v4 answer. */
const SUCCESS_FIXTURES: Record<
  string,
  { ops: OpName[]; schema: V4SchemaName }
> = {
  "scan-status": { ops: ["scan.status"], schema: "ScanStatus" },
  "scan-cancel": { ops: ["scan.cancel"], schema: "ScanCancelled" },
  "scan-create": {
    ops: ["scan.create", "scan.createCrawl"],
    schema: "ScanCreated",
  },
  "history-detail": { ops: ["history.get"], schema: "Scan" },
  "history-update": { ops: ["history.update"], schema: "HistoryUpdate" },
  "history-list": { ops: ["history.list"], schema: "HistoryPage" },
  bulk: { ops: ["scan.createBulk"], schema: "BulkResult" },
  authenticated: {
    ops: ["scan.createAuthenticated"],
    schema: "AuthenticatedScan",
  },
  reputation: { ops: ["scan.reputation"], schema: "Reputation" },
  verify: { ops: ["scan.verify"], schema: "VerifyResult" },
  "auth-me": { ops: ["auth.me"], schema: "Me" },
};

describe("every fixture is used", () => {
  it("each v3 fixture file is mapped to its operations or is the error set", () => {
    expect(v3FixtureFiles().sort()).toEqual(
      [...Object.keys(SUCCESS_FIXTURES), "errors"].sort(),
    );
  });
});

describe("adapter output validates against the v4 schemas", () => {
  const rows = Object.entries(SUCCESS_FIXTURES).flatMap(
    ([file, { ops, schema }]) =>
      Object.entries(v3Cases(file)).flatMap(([name, c]) =>
        ops.map((op) => ({ label: `${op} ${file}/${name}`, op, schema, c })),
      ),
  );

  it.each(rows)("$label", ({ op, schema, c }) => {
    expect(schemaErrors(schema, adapt(op, c).body)).toEqual([]);
  });

  const errorRows = OP_NAMES.flatMap((op) =>
    Object.entries(v3Cases("errors")).map(([name, c]) => ({
      label: `${op} errors/${name}`,
      op,
      c,
    })),
  );

  it.each(errorRows)("$label", ({ op, c }) => {
    const out = adapt(op, c);
    expect(schemaErrors("Error", out.body)).toEqual([]);
    expect(out.status).toBeUndefined();
  });
});

describe("passing data through", () => {
  it("hands nested data on as the same values, never rewritten", () => {
    const c = v3Cases("scan-status").completed;
    const source = (c.body as { result: Record<string, unknown> }).result;
    const out = getAdapter("scan.status")(c.body, {
      op: "scan.status",
      status: 200,
      requestId: REQUEST_ID,
    }).body as { result: Record<string, unknown> };
    for (const key of [
      "findings",
      "responseHeaders",
      "dnsRecords",
      "subdomains",
      "portScan",
      "threatIntel",
      "softwareInventory",
      "redirect",
      "summary",
      "tags",
    ]) {
      expect(out.result[key], key).toBe(source[key]);
    }
    // A snake_case key inside data stays exactly as the engine wrote it.
    expect(
      JSON.stringify(out.result.softwareInventory).includes("cve_status"),
    ).toBe(true);
  });

  it("passes success bodies of operations without a projection through untouched", () => {
    const body = { types: [{ id: "x", snake_key: 1 }] };
    for (const op of [
      "findingTypes.list",
      "demoScan.create",
      "scan.discover",
      "scan.verifyBatch",
      "history.summarize",
    ] as const) {
      const out = getAdapter(op)(body, { op, status: 200, requestId: "r" });
      expect(out).toEqual({ body });
      expect(out.body).toBe(body);
    }
  });

  it("leaves a body that is not an object alone", () => {
    for (const op of OP_NAMES) {
      expect(
        getAdapter(op)("plain text", { op, status: 200, requestId: "r" }),
      ).toMatchObject({ body: "plain text" });
    }
  });
});

describe("scan-create", () => {
  const cases = v3Cases("scan-create");

  it("answers 202 with Location and only id, status and quota", () => {
    for (const op of ["scan.create", "scan.createCrawl"] as const) {
      const out = adapt(op, cases.withKey);
      expect(out.status).toBe(202);
      expect(out.headers).toEqual({
        Location: "/api/v4/scan/status/3f2a9c4e8b1d4f6a9e0c7b5d2a1f8e63",
      });
      expect(out.body).toEqual({
        id: "3f2a9c4e8b1d4f6a9e0c7b5d2a1f8e63",
        status: "pending",
        quota: (cases.withKey.body as { quota: unknown }).quota,
      });
    }
  });

  it("spells the 999999 key budget as null", () => {
    const body = adapt("scan.create", cases.unlimitedKey).body as {
      quota: { requests: { limit: unknown; remaining: unknown } };
    };
    expect(body.quota.requests).toMatchObject({ limit: null, remaining: null });
  });

  it("leaves quota out when the handler could not read it", () => {
    expect(adapt("scan.create", cases.quotaUnreadable).body).toEqual({
      id: "feedfacefeedfacefeedfacefeedface",
      status: "pending",
    });
  });
});

describe("scan-status", () => {
  const cases = v3Cases("scan-status");

  it("names the scan by its public id and drops v3's numeric ids", () => {
    const body = adapt("scan.status", cases.completed).body as {
      id: string;
      result: Record<string, unknown>;
    };
    expect(body.id).toBe("3f2a9c4e8b1d4f6a9e0c7b5d2a1f8e63");
    expect(body.result.id).toBe(body.id);
    for (const gone of [
      "scanHistoryId",
      "scanPublicId",
      "erroredChecks",
      "safetyRating",
      "page",
    ]) {
      expect(body.result).not.toHaveProperty(gone);
    }
  });

  it("keeps partial findings on a running scan", () => {
    const body = adapt("scan.status", cases.running).body as Record<
      string,
      unknown
    >;
    expect(body.partialFindings).toEqual(
      (cases.running.body as Record<string, unknown>).partialFindings,
    );
    expect(body).not.toHaveProperty("outcome");
  });

  it("sends the failure as errorMessage and never as error", () => {
    const body = adapt("scan.status", cases.failedCancelled).body as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      status: "failed",
      errorMessage: "Cancelled",
      failureKind: "cancelled",
    });
    expect(body).not.toHaveProperty("error");
    expect(body).not.toHaveProperty("outcome");
  });

  it("reshapes crawl page rows: no numeric row id, findingsCount in camelCase", () => {
    const body = adapt("scan.status", cases.completedCrawl).body as {
      result: { crawl: { pages: Record<string, unknown>[] } };
    };
    expect(body.result.crawl.pages[0]).toEqual({
      url: "https://example.com/",
      findings: [],
      findingsCount: 0,
      summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
      duration: 5100,
    });
  });

  it("keeps the scan diff without the earlier scan's numeric id", () => {
    const body = adapt("scan.status", cases.completed).body as {
      result: { diffAgainst: unknown };
    };
    expect(body.result.diffAgainst).toEqual({
      newIds: ["missing-csp"],
      fixedIds: ["hsts-missing"],
      previousScannedAt: "2026-11-13T09:02:11.000Z",
    });
  });

  it("cancel answers id, failed and cancelled, without v3's cancelled flag", () => {
    const out = adapt("scan.cancel", v3Cases("scan-cancel").cancelled);
    expect(out.body).toEqual({
      id: "3f2a9c4e8b1d4f6a9e0c7b5d2a1f8e63",
      status: "failed",
      failureKind: "cancelled",
    });
    expect(out.status).toBeUndefined();
  });
});

describe("history", () => {
  it("detail adds notes, authenticated, isPublic and teamIds, never userId or teamId", () => {
    const body = adapt("history.get", v3Cases("history-detail").owner)
      .body as Record<string, unknown>;
    expect(body).toMatchObject({
      id: "3f2a9c4e8b1d4f6a9e0c7b5d2a1f8e63",
      notes: "Checked after the deploy.",
      authenticated: false,
      isPublic: true,
      teamIds: [3, 8],
      aiSummary:
        "Two findings, one of them a session cookie that can leak over HTTP.",
    });
    for (const gone of [
      "userId",
      "teamId",
      "publicId",
      "safetyRating",
      "page",
    ]) {
      expect(body).not.toHaveProperty(gone);
    }
    expect(typeof body.id).toBe("string");
  });

  it("detail names the target without engine context and lists set-aside findings by id, title and reason", () => {
    const owner = v3Cases("history-detail").owner;
    const body = adapt("history.get", {
      ...owner,
      body: {
        ...(owner.body as Record<string, unknown>),
        target: {
          type: "rest-api",
          confidence: 90,
          evidenceClass: "observed",
          label: "high",
          source: "detected",
          evidence: [{ signal: "JSON", detail: "The body parses as JSON." }],
          runnerUp: { type: "website", confidence: 40 },
          note: "engine only",
        },
        notApplicable: [
          {
            finding: { id: "csp-missing", title: "No CSP", severity: "medium" },
            reason: "JSON is never rendered.",
          },
        ],
      },
    }).body as Record<string, unknown>;
    expect(body.target).toEqual({
      type: "rest-api",
      confidence: 90,
      label: "high",
      source: "detected",
      evidence: [{ signal: "JSON", detail: "The body parses as JSON." }],
    });
    expect(body.notApplicable).toEqual([
      { id: "csp-missing", title: "No CSP", reason: "JSON is never rendered." },
    ]);
    expect(schemaErrors("Scan", body)).toEqual([]);
  });

  it("detail of an unfinished scan sends neither its progress nor where it hung", () => {
    const cases = v3Cases("history-detail");
    expect(adapt("history.get", cases.running).body).not.toHaveProperty(
      "partialFindings",
    );
    expect(adapt("history.get", cases.timedOut).body).not.toHaveProperty(
      "timedOutIn",
    );
  });

  it("list rows are camelCase and the envelope keeps its keys", () => {
    const body = adapt("history.list", v3Cases("history-list").page).body as {
      scans: Record<string, unknown>[];
      total: number;
    };
    expect(body.scans[1]).toEqual({
      id: "deadbeefdeadbeefdeadbeefdeadbeef",
      url: "https://down.example.com/",
      summary: {},
      findingsCount: 0,
      duration: 8000,
      scannedAt: "2026-11-19T09:00:00.000Z",
      source: "web",
      status: "failed",
      errorMessage:
        "The site did not respond. Check the address and try again.",
      incomplete: false,
      tags: [],
      targetType: null,
      crawlPage: false,
    });
    expect(body.total).toBe(41);
    expect(body).toHaveProperty("type", null);
  });

  it("update drops the single-team alias", () => {
    expect(
      adapt("history.update", v3Cases("history-update").notesAndTeams).body,
    ).toEqual({
      notes: "Fixed in release 12.",
      isPublic: false,
      teamIds: [3, 8],
    });
  });
});

describe("bulk", () => {
  it("answers 202, drops total and gives every refused row a code", () => {
    const out = adapt("scan.createBulk", v3Cases("bulk").mixed);
    expect(out.status).toBe(202);
    const body = out.body as {
      results: Record<string, unknown>[];
    } & Record<string, unknown>;
    expect(body).not.toHaveProperty("total");
    expect(body).toMatchObject({
      submitted: 6,
      queued: 2,
      failed: 3,
      skipped: 1,
    });
    expect(body.results[0]).toEqual({
      url: "https://a.example.com/",
      success: true,
      id: "11111111111111111111111111111111",
      status: "pending",
    });
    expect(body.results.slice(2).map((r) => r.code)).toEqual([
      "BLOCKED",
      "BLOCKED",
      "DAILY_LIMIT",
    ]);
    expect(body.results[3]).not.toHaveProperty("details");
  });

  it("keeps the kind of access rule on a refused row, so RULES_UNAVAILABLE can be retried", () => {
    const body = adapt("scan.createBulk", v3Cases("bulk").accessRefusals)
      .body as { results: Record<string, unknown>[] };
    expect(body.results).toEqual([
      {
        url: "https://paused.example.com/",
        success: false,
        error: "This target cannot be scanned.",
        code: "BLOCKED",
        reasonCode: "RULES_UNAVAILABLE",
      },
      {
        url: "https://owner-blocked.example.com/",
        success: false,
        error: "This target cannot be scanned.",
        code: "BLOCKED",
        reasonCode: "BLOCKED_BY_OWNER",
      },
    ]);

    const odd = structuredClone(v3Cases("bulk").accessRefusals);
    (odd.body as { results: Record<string, unknown>[] }).results[0].reasonCode =
      "SOMETHING_ELSE";
    expect(
      (adapt("scan.createBulk", odd).body as { results: object[] }).results[0],
    ).not.toHaveProperty("reasonCode");
  });

  it("reads the key budget refusal as API_QUOTA_EXCEEDED, and keeps a code the row names", () => {
    const fixture = v3Cases("bulk").keyBudgetRanOut;
    const body = adapt("scan.createBulk", fixture).body as {
      results: Record<string, unknown>[];
    };
    expect(body.results[1].code).toBe("API_QUOTA_EXCEEDED");

    const named = structuredClone(fixture);
    (named.body as { results: Record<string, unknown>[] }).results[1].code =
      "TARGET_RATE_LIMIT";
    expect(
      (adapt("scan.createBulk", named).body as { results: { code?: string }[] })
        .results[1].code,
    ).toBe("TARGET_RATE_LIMIT");
  });
});

describe("authenticated", () => {
  const cases = v3Cases("authenticated");

  it("is the Scan plus persisted, synchronous 200", () => {
    const out = adapt("scan.createAuthenticated", cases.persisted);
    expect(out.status).toBeUndefined();
    expect(out.body).toMatchObject({
      id: "abcdefabcdefabcdefabcdefabcdef01",
      persisted: true,
      outcome: "partial",
    });
  });

  it("has a null id and no raw save error when nothing was saved", () => {
    const body = adapt("scan.createAuthenticated", cases.notPersisted)
      .body as Record<string, unknown>;
    expect(body.id).toBeNull();
    expect(body.persisted).toBe(false);
    expect(body).not.toHaveProperty("persistError");
  });
});

describe("reputation, verify and auth/me", () => {
  it("reputation's scanId is the public id", () => {
    const body = adapt("scan.reputation", v3Cases("reputation").exact)
      .body as Record<string, unknown>;
    expect(body.scanId).toBe("3f2a9c4e8b1d4f6a9e0c7b5d2a1f8e63");
    expect(body).not.toHaveProperty("scanPublicId");
  });

  it("verify sends the findings and the AI outcome, without success", () => {
    const body = adapt("scan.verify", v3Cases("verify").verified).body;
    expect(body).toEqual({
      findings: (v3Cases("verify").verified.body as { findings: unknown })
        .findings,
      ai: { configured: true, verdicts: 1, attempted: 1 },
    });
  });

  it("auth/me spells unlimited bulk URLs as null and leaves an unread quota out", () => {
    const cases = v3Cases("auth-me");
    expect(
      (adapt("auth.me", cases.unlimited).body as { bulkScanUrls: unknown })
        .bulkScanUrls,
    ).toBeNull();
    expect(
      (adapt("auth.me", cases.limited).body as { bulkScanUrls: unknown })
        .bulkScanUrls,
    ).toBe(25);
    expect(adapt("auth.me", cases.quotaUnreadable).body).not.toHaveProperty(
      "quota",
    );
  });
});
