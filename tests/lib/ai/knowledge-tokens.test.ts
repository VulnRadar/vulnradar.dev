import { describe, expect, it } from "vitest";

import { termFrequencies, tokenize } from "@/lib/ai/knowledge-tokens.mjs";

describe("tokenize", () => {
  it("keeps a hyphenated id whole and as its parts", () => {
    expect(tokenize("csp-missing")).toEqual(["csp-missing", "csp", "missing"]);
  });

  it("finds a release with or without its v", () => {
    expect(tokenize("v3.8.0")).toContain("3.8.0");
    expect(tokenize("v3.8.0")).toContain("v3.8.0");
    expect(tokenize("3.8.0")).toEqual(["3.8.0"]);
  });

  it("drops the words every section has, and only those", () => {
    expect(tokenize("how do I use the API")).toEqual(["use", "api"]);
    expect(tokenize("no agent, not a URL problem")).toEqual([
      "no",
      "agent",
      "not",
      "url",
      "problem",
    ]);
  });

  it("does not stem: a plural and its singular are different terms", () => {
    expect(tokenize("limits limit scans scanning")).toEqual([
      "limits",
      "limit",
      "scans",
      "scanning",
    ]);
  });

  it("splits on letters and digits in any script", () => {
    expect(tokenize("sécurité")).toEqual(["sécurité"]);
  });

  it("returns nothing for text with no words", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize("... --- ???")).toEqual([]);
  });
});

describe("termFrequencies", () => {
  it("counts repeats, including the parts of an id", () => {
    const tf = termFrequencies("csp csp-missing");
    expect(tf.get("csp")).toBe(2);
    expect(tf.get("csp-missing")).toBe(1);
  });
});
