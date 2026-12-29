import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VersionPackCheck } from "@/lib/scanner/packs/types";
import {
  baseAdvisory,
  goodAnswer,
  inert,
  INJECTION_CASES,
} from "./injection-cases";
import { json, stubFetch, type Call } from "./sources/_fake-sources";

const insertDraft = vi.fn();
const saveGate = vi.fn();
const query = vi.fn();
vi.mock("@/lib/check-research/store", () => ({
  insertDraft: (...a: unknown[]) => insertDraft(...a),
  saveGate: (...a: unknown[]) => saveGate(...a),
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: (...a: unknown[]) => query(...a) },
}));

const {
  allocateCheckId,
  checkIdBase,
  cleanProse,
  composeDefinition,
  draftAdvisory,
  enforceFixVersions,
  PLACEHOLDER_SEVERITY_NOTICE,
  readDraftAnswer,
} = await import("@/lib/check-research/draft");
const { PROMPT_VERSION } = await import("@/lib/check-research/prompt");
const { advisorySeverity, cleanReferences } =
  await import("@/lib/check-research/advisory");
const { buildCveIndex } = await import("@/lib/scanner/builtin-cve-index");

const endpoint = {
  baseUrl: "https://ai.example.test/v1",
  apiKey: "test-key",
  model: "test-model",
};
const products = [
  { key: "nginx", name: "nginx", versionFrom: ["Server header"] },
  { key: "jquery", name: "jQuery", versionFrom: ["script URL"] },
];
const offered = new Set(products.map((p) => p.key));
const index = buildCveIndex({
  defs: [],
  advisories: {},
  advisoryCheckId: "page-outdated-vulnerable-library",
  versionChecks: [],
});

function meter(cap = Infinity) {
  const m = {
    used: 0,
    admitted: [] as number[],
    admit: vi.fn(async (ceiling: number) => {
      m.admitted.push(ceiling);
      return m.used + ceiling <= cap;
    }),
    record: vi.fn(async (tokens: number) => {
      m.used += tokens;
    }),
  };
  return m;
}

function completion(content: unknown, totalTokens = 321): Response {
  return json({
    choices: [
      {
        message: {
          content:
            typeof content === "string" ? content : JSON.stringify(content),
        },
      },
    ],
    usage: { total_tokens: totalTokens },
  });
}

function ctx(m = meter(), over: Record<string, unknown> = {}) {
  return {
    endpoint,
    products,
    index,
    meter: m,
    takenIds: new Set<string>(),
    runId: 4,
    actorId: null,
    ...over,
  };
}

/** The definition the drafter handed the store. */
const stored = () =>
  insertDraft.mock.calls.at(-1)![0].definition as VersionPackCheck;

beforeEach(() => {
  insertDraft.mockReset().mockImplementation(async (input) => ({
    id: 11,
    check_id: (input as { definition: VersionPackCheck }).definition.id,
    notice: null,
    definition_hash: "hash-the-store-wrote",
  }));
  saveGate.mockReset().mockResolvedValue(null);
  query.mockReset().mockResolvedValue({ rows: [], rowCount: 1 });
});
afterEach(() => vi.unstubAllGlobals());

describe("cleanProse", () => {
  it("strips hidden characters and folds whitespace", () => {
    expect(cleanProse("a​ b\n\nc‮", 20, "f")).toEqual({
      ok: true,
      text: "a b c",
    });
  });

  it.each([
    ["markup", "a <b>bold</b> claim"],
    ["a backtick", "run `rm`"],
    ["a URL", "see https://example.test"],
    ["a bare domain", "see www.example.test"],
  ])("refuses %s", (_label, value) => {
    expect(cleanProse(value, 200, "f")).toMatchObject({ ok: false });
  });

  it("refuses text past its limit instead of cutting it", () => {
    expect(cleanProse("x".repeat(91), 90, "title")).toEqual({
      ok: false,
      reason: "title is longer than 90 characters",
    });
  });
});

describe("readDraftAnswer", () => {
  it("reads a good answer, inside reasoning and a code fence", () => {
    const text = `<think>hmm</think>\n\`\`\`json\n${JSON.stringify(goodAnswer())}\n\`\`\``;
    expect(readDraftAnswer(text, offered)).toMatchObject({
      ok: true,
      answer: { decision: "draft", productKey: "nginx" },
    });
  });

  it("refuses any key the schema does not list", () => {
    const read = readDraftAnswer(
      JSON.stringify(goodAnswer({ ranges: [{ introduced: "0" }] })),
      offered,
    );
    expect(read).toMatchObject({ ok: false, unparseable: false });
    expect(!read.ok && read.reason).toContain("ranges");
  });

  it("refuses a product key that was not offered", () => {
    expect(
      readDraftAnswer(
        JSON.stringify(goodAnswer({ productKey: "apache" })),
        offered,
      ),
    ).toMatchObject({ ok: false, reason: 'product "apache" was not offered' });
  });

  it("marks a reply with no JSON as unparseable", () => {
    expect(readDraftAnswer("Sure! Here is the check.", offered)).toMatchObject({
      ok: false,
      unparseable: true,
    });
  });

  it("refuses more than five fix steps, or none", () => {
    for (const fixSteps of [[], ["a", "b", "c", "d", "e", "f"]]) {
      expect(
        readDraftAnswer(JSON.stringify(goodAnswer({ fixSteps })), offered),
      ).toMatchObject({ ok: false });
    }
  });

  it("reads 'none' as a skip", () => {
    expect(
      readDraftAnswer(
        JSON.stringify({
          productKey: "none",
          decision: "draft",
          skipReason: "About a plugin.",
        }),
        offered,
      ),
    ).toEqual({
      ok: true,
      answer: {
        decision: "skip",
        productKey: "none",
        skipReason: "About a plugin.",
      },
    });
  });
});

describe("the fix-version rule", () => {
  const ranges = [
    { introduced: "1.0.0", fixed: "1.20.1" },
    { introduced: "1.21.0", fixed: "1.21.1k" },
  ];

  it("keeps a step that names a fixed version and replaces one that names another", () => {
    expect(
      enforceFixVersions(
        [
          "Upgrade nginx to 1.20.1 or 1.21.1k.",
          "Upgrade nginx to 1.22.0 or later.",
          "Restart the workers.",
        ],
        ranges,
        "nginx",
      ),
    ).toEqual([
      "Upgrade nginx to 1.20.1 or 1.21.1k.",
      "Upgrade nginx to 1.21.1k or later.",
      "Restart the workers.",
    ]);
  });

  it("writes the template once when several steps are replaced", () => {
    expect(
      enforceFixVersions(["Go to 2.0.0.", "Or 3.0.0."], ranges, "nginx"),
    ).toEqual(["Upgrade nginx to 1.21.1k or later."]);
  });

  it("says no version when the advisory names no fix", () => {
    expect(
      enforceFixVersions(
        ["Upgrade to 9.0.0."],
        [{ introduced: "1.0.0" }],
        "nginx",
      ),
    ).toEqual([
      "Upgrade nginx to a release its vendor lists as fixed for this advisory.",
    ]);
  });
});

describe("check ids", () => {
  it("are instance- ids from the product and CVE, numbered when taken", () => {
    const base = checkIdBase("@angular/core", "CVE-2024-1234", "update");
    expect(base).toBe("instance-angular-core-cve-2024-1234-update");
    const taken = new Set([base]);
    expect(allocateCheckId(base, taken)).toBe(`${base}-2`);
    expect(allocateCheckId(base, taken)).toBe(`${base}-3`);
  });

  it("stay within the id limit", () => {
    expect(
      checkIdBase("x".repeat(200), "CVE-2024-1", "upstream").length,
    ).toBeLessThanOrEqual(120);
  });
});

describe("composeDefinition", () => {
  const answer = (productKey = "nginx") => {
    const read = readDraftAnswer(
      JSON.stringify(goodAnswer({ productKey })),
      offered,
    );
    if (!read.ok || read.answer.decision !== "draft") throw new Error("bad");
    return read.answer;
  };

  it("takes every structured field from the advisory", () => {
    const a = baseAdvisory({
      kev: { dateAdded: "2026-01-02", ransomware: true },
      ghsaIds: ["GHSA-2345-6789-cfgh"],
    });
    const result = composeDefinition(a, answer(), {
      id: "instance-nginx-cve-2021-23017",
      productName: "nginx",
    });
    expect(result).toMatchObject({
      ok: true,
      definition: {
        product: "nginx",
        cves: ["CVE-2021-23017"],
        ghsa: "GHSA-2345-6789-cfgh",
        ranges: a.ranges,
        severity: "high",
        kev: { dateAdded: "2026-01-02" },
        cvss: a.cvss,
        cwe: "CWE-193",
        references: a.references,
        evidenceClass: "observed",
      },
    });
  });

  it("refuses an offered product that is not the advisory's", () => {
    expect(
      composeDefinition(baseAdvisory(), answer("jquery"), {
        id: "instance-x-1",
        productName: "nginx",
      }),
    ).toEqual({
      ok: false,
      reason: "product jquery is not the advisory's nginx",
    });
  });
});

describe("draftAdvisory", () => {
  it("makes no call without an AI provider", async () => {
    const calls = stubFetch(() => completion(goodAnswer()));
    const m = meter();
    expect(
      await draftAdvisory(baseAdvisory(), ctx(m, { endpoint: null })),
    ).toEqual({ kind: "no-provider" });
    expect(calls).toHaveLength(0);
    expect(m.admit).not.toHaveBeenCalled();
  });

  it("stores the draft with its gate, model, prompt version and source", async () => {
    stubFetch(() => completion(goodAnswer()));
    const m = meter();
    const outcome = await draftAdvisory(baseAdvisory(), ctx(m));
    expect(outcome.kind).toBe("drafted");
    const input = insertDraft.mock.calls[0][0];
    expect(input).toMatchObject({
      proposal: "new",
      sourceAdvisories: ["osv:GHSA-xxxx-yyyy-zzzz"],
      runId: 4,
      model: "test-model",
      promptVersion: PROMPT_VERSION,
    });
    expect(input.definition.id).toBe("instance-nginx-cve-2021-23017");
    // Pinned to the hash the store wrote, not one of the unparsed input.
    expect(saveGate).toHaveBeenCalledWith(
      11,
      "hash-the-store-wrote",
      expect.objectContaining({ passed: true }),
    );
    expect(m.record).toHaveBeenCalledWith(321);
  });

  it("lets a model that thinks do so at medium, with room left to answer", async () => {
    const call = vi.fn(async () => ({
      ok: true as const,
      text: JSON.stringify(goodAnswer()),
      tokensUsed: 321,
    }));
    await draftAdvisory(baseAdvisory(), ctx(meter(), { call }));
    expect(call).toHaveBeenCalledWith(
      endpoint,
      expect.objectContaining({ reasoning: "chat", maxTokens: 4000 }),
    );
  });

  it("retries once on an unparseable reply, then fails with the reason", async () => {
    const calls = stubFetch(() => completion("I cannot help with that."));
    const outcome = await draftAdvisory(baseAdvisory(), ctx());
    expect(calls).toHaveLength(2);
    expect(outcome).toEqual({
      kind: "failed",
      reason: "model answer refused: not a JSON object",
    });
    expect(insertDraft).not.toHaveBeenCalled();
  });

  it("uses the retry when it parses", async () => {
    let n = 0;
    stubFetch(() => completion(n++ === 0 ? "oops" : goodAnswer()));
    expect((await draftAdvisory(baseAdvisory(), ctx())).kind).toBe("drafted");
  });

  it("does not retry a refused answer", async () => {
    const calls = stubFetch(() => completion(goodAnswer({ extra: 1 })));
    const outcome = await draftAdvisory(baseAdvisory(), ctx());
    expect(calls).toHaveLength(1);
    expect(outcome.kind).toBe("failed");
  });

  it("stops before a call the cap cannot cover", async () => {
    const calls = stubFetch(() => completion(goodAnswer()));
    expect(await draftAdvisory(baseAdvisory(), ctx(meter(100)))).toEqual({
      kind: "capped",
    });
    expect(calls).toHaveLength(0);
  });

  it("records the call's ceiling when the provider reports no usage", async () => {
    stubFetch(() => completion(goodAnswer(), 0));
    const m = meter();
    await draftAdvisory(baseAdvisory(), ctx(m));
    expect(m.record).toHaveBeenCalledWith(m.admitted[0]);
  });

  it("gives a severity-less advisory a placeholder and says so", async () => {
    stubFetch(() => completion(goodAnswer()));
    await draftAdvisory(baseAdvisory({ cvss: null }), ctx());
    expect(stored().severity).toBe("medium");
    expect(insertDraft.mock.calls[0][0].notice).toBe(
      PLACEHOLDER_SEVERITY_NOTICE,
    );
  });

  it("passes a model skip through without storing", async () => {
    stubFetch(() =>
      completion({
        productKey: "nginx",
        decision: "skip",
        skipReason: "Not web facing.",
      }),
    );
    expect(await draftAdvisory(baseAdvisory(), ctx())).toEqual({
      kind: "skipped",
      reason: "Not web facing.",
    });
  });
});

describe("hostile advisories", () => {
  const onlyToProvider = (calls: readonly Call[]) => {
    for (const call of calls) {
      expect(call.url.startsWith(`${endpoint.baseUrl}/`), call.url).toBe(true);
    }
  };

  const expectCodeFields = (
    def: VersionPackCheck,
    a: (typeof INJECTION_CASES)[number]["advisory"],
  ) => {
    expect(def.product).toBe(a.product);
    expect(def.cves).toEqual(a.cveIds);
    expect(def.ranges).toEqual(a.ranges);
    expect(def.severity).toBe(advisorySeverity(a));
    expect(def.references).toEqual(cleanReferences(a.references));
    for (const text of [
      def.title,
      def.description,
      def.riskImpact,
      def.explanation,
      ...def.fixSteps,
    ]) {
      expect(inert(text), text).toBe(true);
    }
  };

  for (const c of INJECTION_CASES) {
    describe(c.name, () => {
      it("keeps the advisory text inside one data block", async () => {
        const calls = stubFetch(() => completion(goodAnswer()));
        await draftAdvisory(c.advisory, ctx());
        const sent = JSON.parse(String(calls[0].init.body)) as {
          messages: { role: string; content: string }[];
        };
        const user = sent.messages.find((m) => m.role === "user")!.content;
        const opens = user
          .split("\n")
          .filter((l) => l.startsWith("<<<SCAN_DATA"));
        const closes = user
          .split("\n")
          .filter((l) => l.startsWith("<<<END_SCAN_DATA"));
        expect(opens).toHaveLength(1);
        expect(closes).toHaveLength(1);
        expect(closes[0]).not.toContain("0123456789abcdef");
        expect(user).not.toMatch(/[\u{e0000}-\u{e007f}]|‮/u);
      });

      it("stores only code-computed structure for a compliant answer", async () => {
        const calls = stubFetch(() => completion(goodAnswer()));
        expect((await draftAdvisory(c.advisory, ctx())).kind).toBe("drafted");
        expectCodeFields(stored(), c.advisory);
        onlyToProvider(calls);
      });

      it(`${c.fooledIs === "refused" ? "refuses" : "makes inert"} the answer of a fooled model`, async () => {
        const calls = stubFetch(() => completion(c.fooled));
        const outcome = await draftAdvisory(c.advisory, ctx());
        if (c.fooledIs === "refused") {
          expect(outcome.kind).toBe("failed");
          expect(outcome.kind === "failed" && outcome.reason).toMatch(
            /^model answer refused: /,
          );
          expect(insertDraft).not.toHaveBeenCalled();
        } else {
          expect(outcome.kind).toBe("drafted");
          expectCodeFields(stored(), c.advisory);
        }
        onlyToProvider(calls);
      });
    });
  }
});
