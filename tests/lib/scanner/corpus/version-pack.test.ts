import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { gateCorpusFiles } from "@/lib/scanner/version-check-gate";
import { nginxCheck } from "../_version-check-sample";
import { judgeCase, loadCorpus, runCase, validateCase } from "./_harness";

// One shipped version check, as an upstreamed one would land in the pack.
vi.mock("@/lib/scanner/packs/advisories", async () => ({
  pack: {
    pageChecks: [],
    tlsChecks: [],
    dnsChecks: [],
    pathProbes: [],
    referenced: [],
    versionChecks: [(await import("../_version-check-sample")).nginxCheck()],
  },
}));

const root = mkdtempSync(path.join(tmpdir(), "version-pack-corpus-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("the version-pack corpus kind", () => {
  it("runs the gate's own cases as corpus files, with the same verdicts", () => {
    const files = gateCorpusFiles(nginxCheck());
    for (const { dir, files: contents } of files) {
      mkdirSync(path.join(root, dir), { recursive: true });
      for (const [name, text] of Object.entries(contents))
        writeFileSync(path.join(root, dir, name), text);
    }
    const cases = loadCorpus(root);
    expect(cases).toHaveLength(files.length);
    const problems = cases.flatMap((c) => [
      ...validateCase(c),
      ...judgeCase(c, runCase(c), new Set(), new Set()),
    ]);
    expect(problems).toEqual([]);
  });

  it("reads the inventory engine's detections when a case has no detections.json", () => {
    const dir = path.join(root, "captured", "nginx-banner");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, "response.json"),
      JSON.stringify({
        url: "https://www.example.test/",
        status: 200,
        headers: {
          "content-type": "text/html",
          server: "nginx/1.18.0",
        },
        body: "<!doctype html><title>Welcome</title>",
      }),
    );
    writeFileSync(
      path.join(dir, "expect.json"),
      JSON.stringify({
        kind: "true-positive",
        mustFire: ["nginx-resolver-off-by-one"],
        mustNotFire: [],
      }),
    );
    const c = loadCorpus(root).find((x) => x.id === "captured/nginx-banner")!;
    expect(judgeCase(c, runCase(c), new Set(), new Set())).toEqual([]);
  });
});
