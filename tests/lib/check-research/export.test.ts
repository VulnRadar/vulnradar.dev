import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { InstanceCheckRow } from "@/lib/check-research/store";
import type { VersionPackCheck } from "@/lib/scanner/packs/types";
import {
  judgeCase,
  loadCorpus,
  runCase,
  validateCase,
} from "../scanner/corpus/_harness";
import { nginxCheck } from "../scanner/_version-check-sample";

// The exported entry as it would land in the advisories pack once accepted.
vi.mock("@/lib/scanner/packs/advisories", async () => ({
  pack: {
    pageChecks: [],
    tlsChecks: [],
    dnsChecks: [],
    pathProbes: [],
    referenced: [],
    versionChecks: [
      (await import("../scanner/_version-check-sample")).nginxCheck({
        id: "nginx-cve-2021-23017",
      }),
    ],
  },
}));

const { exportUpstream, upstreamId } =
  await import("@/lib/check-research/export");
const { buildCveIndex } = await import("@/lib/scanner/builtin-cve-index");
const { hashDefinition } = await import("@/lib/check-research/definition");

const emptyIndex = () =>
  buildCveIndex({
    defs: [],
    advisories: {},
    advisoryCheckId: "page-outdated-vulnerable-library",
    versionChecks: [],
  });

function row(
  change: Partial<InstanceCheckRow> = {},
  def?: VersionPackCheck,
): InstanceCheckRow {
  const definition =
    def ??
    nginxCheck({ id: change.check_id ?? "instance-nginx-cve-2021-23017" });
  return {
    id: 1,
    check_id: definition.id,
    status: "enabled",
    proposal: "new",
    target_check_id: null,
    product: "nginx",
    cve_ids: [...definition.cves],
    definition,
    definition_version: 1,
    definition_hash: hashDefinition(definition),
    gate: null,
    gate_hash: null,
    source_advisories: ["osv:GHSA-xxxx-yyyy-zzzz"],
    run_id: 3,
    model: "test-model",
    prompt_version: 1,
    created_by: null,
    approved_by: 2,
    enabled_by: 2,
    superseded_by: null,
    superseded_in: null,
    notice: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...change,
  };
}

const root = mkdtempSync(path.join(tmpdir(), "check-research-export-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("exportUpstream", () => {
  it("refuses a draft, a rejected check and an update proposal", () => {
    for (const change of [
      { status: "draft" as const },
      { status: "rejected" as const },
      {
        proposal: "update" as const,
        target_check_id: "instance-x",
        status: "draft" as const,
      },
    ]) {
      expect(exportUpstream(row(change), { index: emptyIndex })).toMatchObject({
        ok: false,
      });
    }
  });

  it("prints the pack entry as JSON that reads back as the definition", () => {
    const result = exportUpstream(row(), { index: emptyIndex });
    if (!result.ok) throw new Error(result.reason);
    expect(result.export.checkId).toBe("nginx-cve-2021-23017");
    expect(JSON.parse(result.export.packEntry)).toEqual(
      nginxCheck({ id: "nginx-cve-2021-23017" }),
    );
  });

  it("writes corpus files the version-pack corpus kind passes", () => {
    const result = exportUpstream(row(), { index: emptyIndex });
    if (!result.ok) throw new Error(result.reason);
    const prefix = "tests/fixtures/scanner-corpus/";
    for (const file of result.export.corpusFiles) {
      expect(
        file.path.startsWith(`${prefix}advisories/nginx-cve-2021-23017-`),
      ).toBe(true);
      const target = path.join(root, file.path.slice(prefix.length));
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    const cases = loadCorpus(root);
    expect(cases.length).toBeGreaterThan(0);
    const kinds = new Set(
      result.export.corpusFiles
        .filter((f) => f.path.endsWith("expect.json"))
        .map((f) => (JSON.parse(f.content) as { kind: string }).kind),
    );
    expect(kinds).toEqual(new Set(["true-positive", "look-alike"]));
    const problems = cases.flatMap((c) => [
      ...validateCase(c),
      ...judgeCase(c, runCase(c), new Set(), new Set()),
    ]);
    expect(problems).toEqual([]);
  });

  it("writes the pull request in the repository's voice", () => {
    const result = exportUpstream(row(), { index: emptyIndex });
    if (!result.ok) throw new Error(result.reason);
    const { title, body } = result.export.pullRequest;
    expect(title).toBe(
      "feat(scanner): CVE-2021-23017 on nginx had no version check",
    );
    expect(body).toContain("- osv:GHSA-xxxx-yyyy-zzzz");
    expect(body).toContain("affected from 0.6.18 up to, not including, 1.20.1");
    expect(body).toMatch(/Passed: \d+ must-fire and \d+ look-alike cases/);
    expect(body).toContain(
      "Drafted by this server's AI (test-model, prompt version 1) from the advisories above, and approved by an admin of the server.",
    );
    expect(body).not.toMatch(/—/);
  });

  it("exports an upstream proposal under the built-in id it replaces", () => {
    const def = nginxCheck({ id: "instance-nginx-cve-2021-23017-upstream" });
    const result = exportUpstream(
      row(
        {
          proposal: "upstream",
          status: "draft",
          target_check_id: "nginx-cve-2021-23017",
          approved_by: null,
          model: null,
          notice: "The affected range changed.",
        },
        def,
      ),
      { index: emptyIndex },
    );
    if (!result.ok) throw new Error(result.reason);
    expect(result.export.checkId).toBe("nginx-cve-2021-23017");
    expect(result.export.pullRequest.title).toBe(
      "fix(scanner): nginx-cve-2021-23017 is out of date for CVE-2021-23017",
    );
    expect(result.export.pullRequest.body).toContain(
      "## Why\n\nThe affected range changed.",
    );
    // Nothing in the panel approves an upstream proposal: exporting it is the review.
    expect(result.export.pullRequest.body).toContain(
      ", and exported by an admin of the server.",
    );
    expect(result.export.pullRequest.body).not.toContain(
      "no admin has approved it yet",
    );
  });
});

describe("upstreamId", () => {
  it("drops the instance prefix, and an upstream proposal's suffix when its target is not a version check", () => {
    expect(
      upstreamId(
        {
          check_id: "instance-jquery-cve-2020-11023-upstream-2",
          proposal: "upstream",
          target_check_id: "page-outdated-vulnerable-library",
        },
        [],
      ),
    ).toBe("jquery-cve-2020-11023");
    expect(
      upstreamId(
        { check_id: "instance-a-b", proposal: "new", target_check_id: null },
        [],
      ),
    ).toBe("a-b");
  });
});
