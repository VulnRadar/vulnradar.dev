import { readFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { extractCheckId } from "@/lib/scanner/check-id";
import configChecks from "@/lib/scanner/checks-data/configuration.json";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, KindResult } from "../_harness";
import { casesWith, recordFirings, storedFetch } from "../_probe-fixtures";

/**
 * The security.txt check over the answers a case's probes.json stores for it.
 * Its findings carry the async layer's ids, so each is read back to the check
 * that documents it, as the tls-certificate kind does.
 */
let answer: ReturnType<typeof storedFetch>;
vi.doMock("@/lib/scanner/async/pinned", async (original) => ({
  ...(await original<typeof import("@/lib/scanner/async/pinned")>()),
  validateAndPinOrigin: async () => ({ safe: true }),
  fetchFollowingSameHostRedirect: async (url: string) => {
    const { status, headers, body } = await answer(url);
    return new Response(body, { status, headers });
  },
}));
vi.doMock("@/lib/config/runtime-config", () => ({ getSetting: vi.fn() }));
const { checkSecurityTxt } = await import("@/lib/scanner/async/live-fetch");
vi.doUnmock("@/lib/config/runtime-config");
vi.doUnmock("@/lib/scanner/async/pinned");

const ID = "security-txt";
const documented = new Set(
  (configChecks as { id: string; emittedAs?: string[] }[]).find(
    (check) => check.id === ID,
  )?.emittedAs,
);

const results = new Map<string, KindResult>();
for (const c of casesWith("probes.json")) {
  const stored = readFileSync(path.join(c.dir, "probes.json"), "utf8");
  if (!stored.includes("security.txt")) continue;
  answer = storedFetch(c);
  const findings = await checkSecurityTxt(new URL(c.response.url).origin);
  results.set(c.id, {
    fired: recordFirings(
      c.id,
      findings
        .filter((f) => documented.has(extractCheckId(f.id)))
        .map((f) => ({
          checkId: ID,
          severity: f.severity,
          evidence: f.evidence,
        })),
    ),
    errored: [],
  });
}

export const kind: CorpusKind = {
  name: ID,
  checkIds: new Set([ID]),
  applies: (c: CorpusCase) => results.has(c.id),
  run: (c: CorpusCase) => results.get(c.id) ?? { fired: [], errored: [] },
};
