import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  PRODUCT_FACT_TOPICS,
  PRODUCT_FACTS_MAX_CHARS,
  getProductFacts,
} from "@/lib/ai/product-facts";
import { allCheckDefs, getCategoryCounts } from "@/lib/scanner/registry";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import { ACTIVE_PROBE_OPTIONS } from "@/lib/scanner/active-probe-catalog";
import { getDangerScore, getSafetyRating } from "@/lib/scanner/safety-rating";
import { GRADE_RULES } from "@/lib/scanner/grade-rules";
import { APP_REPO } from "@/lib/config/constants";

const read = (...path: string[]) =>
  readFileSync(join(process.cwd(), ...path), "utf8");
const finding = (severity: string, checkId: string) => ({
  id: `${checkId}--t`,
  severity,
});

describe("every topic", () => {
  it.each(PRODUCT_FACT_TOPICS)("%s fits the per-topic budget", (topic) => {
    const text = getProductFacts(topic);
    expect(text.length).toBeGreaterThan(100);
    expect(text.length).toBeLessThanOrEqual(PRODUCT_FACTS_MAX_CHARS);
  });

  it.each(PRODUCT_FACT_TOPICS)(
    "%s has no em dash, en dash or middle dot",
    (topic) => {
      expect(getProductFacts(topic)).not.toMatch(/[—–·]/);
    },
  );
});

describe("scanner", () => {
  it("states the registry's own counts", () => {
    const text = getProductFacts("scanner");
    const counts = getCategoryCounts();
    const keys = Object.keys(CATEGORY_META) as (keyof typeof counts)[];
    const total = keys.reduce((sum, k) => sum + (counts[k] ?? 0), 0);
    expect(total).toBe(allCheckDefs.length);
    expect(text).toContain(
      `${keys.length} scanner categories, ${total} checks`,
    );
    for (const key of keys)
      expect(text).toContain(
        `| ${CATEGORY_META[key].label} | ${counts[key] ?? 0} |`,
      );
  });
});

describe("scan-results", () => {
  const text = getProductFacts("scan-results");

  it("uses the safety bars the engine applies", () => {
    // Two exploitable highs are unsafe and one is caution; the typed prompt
    // had the single high as the unsafe bar.
    expect(
      getSafetyRating([
        finding("high", "sql-injection-patterns"),
        finding("high", "path-traversal"),
      ]),
    ).toBe("unsafe");
    expect(getSafetyRating([finding("high", "sql-injection-patterns")])).toBe(
      "caution",
    );
    expect(text).toContain(
      "Unsafe: 1+ exploitable critical or 2+ exploitable high",
    );
  });

  it("describes the danger score bands the engine produces", () => {
    const safe = getDangerScore([finding("low", "xcto-missing")]);
    const caution = getDangerScore([finding("high", "sql-injection-patterns")]);
    const unsafe = getDangerScore([
      finding("critical", "sql-injection-error-based"),
    ]);
    expect(safe).toBeLessThanOrEqual(4);
    expect(caution).toBeGreaterThanOrEqual(5);
    expect(caution).toBeLessThanOrEqual(7);
    expect(unsafe).toBeGreaterThanOrEqual(8);
    expect(text).toContain(
      "safe tops out at 4, caution is 5 to 7, unsafe is 8 to 10",
    );
  });

  it("lists every site grade with the rules that open it", () => {
    for (const grade of ["D", "C", "B", "A", "A+"])
      expect(text).toContain(`For ${grade}: `);
    for (const rule of GRADE_RULES) expect(text).toContain(rule.title);
    expect(text).not.toMatch(/Site grade, from the danger score/);
  });

  it("covers SSL grade, DNS, subdomains, every export format and history ids", () => {
    for (const needle of [
      "result_meta.sslGrade",
      "not graded",
      "CAA and SOA",
      "Subdomains:",
      "CSV",
      "SARIF",
      "PDF",
      "Markdown",
      "compliance",
      "random ids",
    ])
      expect(text, needle).toContain(needle);
  });
});

describe("active-probes", () => {
  const text = getProductFacts("active-probes");

  it("names every probe by its scanners token, and the count", () => {
    expect(text).toContain(
      `${ACTIVE_PROBE_OPTIONS.length} individually selectable`,
    );
    for (const p of ACTIVE_PROBE_OPTIONS)
      expect(text).toContain(`active-probes:${p.id}`);
  });

  it("lists the finding ids the registry files under active-probes", () => {
    const ids = allCheckDefs
      .filter((d) => d.category === "active-probes")
      .map((d) => d.id);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(text).toContain(id);
  });

  it("says they are opt-in and need a verified domain", () => {
    expect(text).toContain("OFF by default");
    expect(text).toContain("verified domain");
  });
});

describe("self-hosting", () => {
  const text = getProductFacts("self-hosting");

  it("keeps the guardrails no docs page states", () => {
    for (const needle of [
      "no helm chart",
      "no install.sh",
      "super_admin",
      "Pterodactyl",
      "Render",
      "1 CPU and 512 MB",
      `https://github.com/${APP_REPO}`,
    ])
      expect(text, needle).toContain(needle);
  });

  it("is still true: nothing shipped, and the sizes match the compose file and docs", () => {
    expect(existsSync(join(process.cwd(), "install.sh"))).toBe(false);
    expect(existsSync(join(process.cwd(), "Chart.yaml"))).toBe(false);
    const compose = read("docker-compose.yml");
    expect(compose).toContain("memory: 512M");
    expect(compose).toContain('cpus: "1.0"');
    const docs = read("lib", "ai", "docs-knowledge.md");
    expect(docs).toContain("| Demo / personal use | 1 vCPU | 1 GB |");
    expect(docs).toContain("| Small team (10 users) | 2 vCPU | 2 GB |");
    expect(text).toContain("1 vCPU and 1 GB");
    expect(text).toContain("2 vCPU and 2 GB");
  });
});

describe("about", () => {
  it("keeps the origin note", () => {
    const text = getProductFacts("about");
    for (const needle of [
      "RejectModders",
      "rejectmodders.dev",
      "Zero-Trace",
      "GPL-3.0",
    ])
      expect(text, needle).toContain(needle);
  });
});
