import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { readFileSync } from "node:fs";

import {
  APP_URL_PLACEHOLDER,
  OPERATOR_EXPRESSIONS,
  operatorPlaceholder,
} from "@/lib/ai/knowledge-tokens.mjs";

// The docs knowledge is compiled into the repository, so it cannot name the
// instance that reads it. It carries a marker and every reader fills it in.
const FILE = ["lib", "ai", "docs-knowledge.md"];

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("APP_URL", "https://scanner.example.org");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("the compiled docs name the instance that serves them", () => {
  it("the committed file has the marker, so the cases below prove something", () => {
    expect(readFileSync(join(process.cwd(), ...FILE), "utf8")).toContain(
      APP_URL_PLACEHOLDER,
    );
  });

  it("readKnowledgeFile", async () => {
    const { readKnowledgeFile } = await import("@/lib/ai/knowledge-files");
    const text = readKnowledgeFile(...FILE);
    expect(text).not.toContain(APP_URL_PLACEHOLDER);
    expect(text).toContain("https://scanner.example.org");
  });

  it("retrieveKnowledge", async () => {
    const { retrieveKnowledge } = await import("@/lib/ai/knowledge-retrieval");
    const text = [
      "base URL of the API with curl",
      "how do I use the CLI",
      "CI/CD GitHub action api-base-url",
    ]
      .flatMap((question) => retrieveKnowledge(question))
      .map((section) => section.text)
      .join("\n");
    expect(text).not.toContain(APP_URL_PLACEHOLDER);
    expect(text).toContain("https://scanner.example.org");
  });

  it("the public search index holds no marker", () => {
    expect(
      readFileSync(
        join(process.cwd(), "public/docs-search-index.json"),
        "utf8",
      ),
    ).not.toContain(APP_URL_PLACEHOLDER);
  });
});

describe("the compiled legal pages name this instance's operator", () => {
  const LEGAL = ["lib", "ai", "legal-knowledge.md"];

  it("the committed file has every marker and no page expression", () => {
    const raw = readFileSync(join(process.cwd(), ...LEGAL), "utf8");
    for (const expression of OPERATOR_EXPRESSIONS)
      expect(raw).toContain(operatorPlaceholder(expression));
    expect(raw).not.toMatch(/\{(?:OPERATOR|DMCA_AGENT|LEGAL_ENTITY)/);
  });

  it("fills them from the settings", async () => {
    vi.stubEnv("OPERATOR_NAME", "Example $& Sons LLC");
    vi.stubEnv("OPERATOR_GOVERNING_STATE", "Ohio");
    const { readKnowledgeFile } = await import("@/lib/ai/knowledge-files");
    const text = readKnowledgeFile(...LEGAL);
    expect(text).not.toContain("[[");
    expect(text).toContain("You and Example $& Sons LLC agree");
    expect(text).toContain("laws of the State of Ohio, United States");
  });

  it("names nobody while they are unset", async () => {
    vi.stubEnv("OPERATOR_NAME", undefined);
    vi.stubEnv("OPERATOR_GOVERNING_STATE", undefined);
    const { readKnowledgeFile } = await import("@/lib/ai/knowledge-files");
    const text = readKnowledgeFile(...LEGAL);
    expect(text).not.toContain("[[");
    expect(text).toContain("You and the operator of this instance agree");
    expect(text).toContain("has not named a governing law for these Terms");
  });
});
