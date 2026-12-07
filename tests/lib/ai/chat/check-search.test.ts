/**
 * find_checks ranks the real registry, so these run against it unmocked: a
 * renamed check or a retuned weight shows up here rather than as an assistant
 * that quietly stops finding things.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";

import cases from "@/tests/fixtures/ai-chat/cases-checks.json";
import { allCheckDefs, getCheckDef } from "@/lib/scanner/registry";
import { getCheckEmission } from "@/lib/scanner/check-emission";
import {
  FIND_CHECKS_MAX,
  findChecks,
  similarCheckIds,
} from "@/lib/ai/chat/check-search";
import { buildKnowledgeTools } from "@/lib/ai/chat/knowledge-tools";

const ids = (query: string, extra: Record<string, string> = {}, limit = 15) =>
  findChecks({ query, ...extra }, limit).map((r) => r.id);

describe("findChecks", () => {
  it("finds the cookie checks for the plural a reader types", () => {
    const found = ids("cookies");
    expect(found).toContain("cookie-secure-missing");
    expect(found).toContain("cookie-httponly-missing");
  });

  it("matches inflections both ways", () => {
    expect(ids("header")).toContain(ids("headers")[0]);
    for (const q of ["redirect", "redirects"])
      expect(ids(q)).toContain("vibe-open-redirect");
  });

  it("puts an exact id first", () => {
    expect(ids("hsts-missing")[0]).toBe("hsts-missing");
  });

  it("finds by what a check says, not only by its id", () => {
    const found = ids("strict transport security");
    expect(found).toContain("hsts-missing");
  });

  it("filters by category and by severity", () => {
    const email = findChecks({ category: "email" }, FIND_CHECKS_MAX);
    expect(email.length).toBeGreaterThan(0);
    expect(email.every((r) => r.category === "email")).toBe(true);

    const critical = findChecks({ severity: "critical" }, FIND_CHECKS_MAX);
    expect(critical.length).toBeGreaterThan(0);
    expect(critical.every((r) => r.severity === "critical")).toBe(true);

    const both = findChecks(
      { query: "missing", category: "headers", severity: "high" },
      FIND_CHECKS_MAX,
    );
    expect(
      both.every((r) => r.category === "headers" && r.severity === "high"),
    ).toBe(true);
  });

  it("lists the worst severity first when only filters are given", () => {
    const order = ["critical", "high", "medium", "low", "info"];
    const rows = findChecks({ category: "headers" }, FIND_CHECKS_MAX);
    const ranks = rows.map((r) => order.indexOf(r.severity));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it("never returns more than 15 rows, whatever limit is asked for", () => {
    expect(findChecks({ query: "scan" }, 500).length).toBeLessThanOrEqual(15);
    expect(findChecks({}, 0).length).toBe(1);
  });

  it("returns only id, title, severity and category", () => {
    const [row] = findChecks({ query: "hsts" }, 1);
    expect(Object.keys(row).sort()).toEqual([
      "category",
      "id",
      "severity",
      "title",
    ]);
  });

  it("returns nothing for words no check uses", () => {
    expect(findChecks({ query: "zzqxv qqqzzx" })).toEqual([]);
  });

  it("leaves out write-ups no scan reports, unless the query names the id", () => {
    const docOnly = allCheckDefs
      .map((d) => d.id)
      .filter((id) => getCheckEmission(id).documentationOnly);
    expect(docOnly.length).toBeGreaterThan(0);
    for (const id of docOnly) {
      expect(
        findChecks({ query: id.replace(/-/g, " ") }, 15),
      ).not.toContainEqual(expect.objectContaining({ id }));
      expect(findChecks({ query: id }, 15)[0]?.id).toBe(id);
    }
  });

  it("only returns ids that exist", () => {
    for (const q of ["tls", "csp", "dns", "cors", "jwt", "secret"])
      for (const id of ids(q)) expect(getCheckDef(id), id).toBeTruthy();
  });
});

describe("similarCheckIds", () => {
  it("turns a near miss into real ids", () => {
    expect(similarCheckIds("hsts")).toContain("hsts-missing");
    expect(similarCheckIds("csp-missin")).toContain("csp-missing");
    expect(similarCheckIds("cookies")).toContain("cookie-secure-missing");
  });
});

interface Case {
  id: string;
  question: string;
  plan: { tool: string; args: Record<string, unknown> }[];
  mustInclude?: string[];
  mustNotInclude?: string[];
  maxChars: number;
}

describe("check and release cases (tests/fixtures/ai-chat/cases-checks.json)", () => {
  const tools = buildKnowledgeTools() as unknown as Record<
    string,
    {
      inputSchema: z.ZodType;
      execute: (input: unknown) => Promise<unknown>;
    }
  >;

  for (const c of cases.cases as Case[]) {
    it(`${c.id}: ${c.question}`, async () => {
      let text = "";
      for (const step of c.plan) {
        const t = tools[step.tool];
        expect(t, `unknown tool ${step.tool}`).toBeTruthy();
        // The planned call must satisfy the tool's real input schema, so a
        // renamed argument fails here instead of in production.
        const input = t.inputSchema.parse(step.args);
        text += JSON.stringify(await t.execute(input));
      }
      for (const want of c.mustInclude ?? []) expect(text).toContain(want);
      for (const bad of c.mustNotInclude ?? []) expect(text).not.toContain(bad);
      expect(text.length).toBeLessThanOrEqual(c.maxChars);
    });
  }
});
