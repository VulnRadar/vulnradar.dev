import { describe, it, expect } from "vitest";
import { forEachSource, ratchet, stripComments } from "./_source-files";

/**
 * A route that answers a signed-out caller with the bare word "Unauthorized"
 * leaves the UI nothing to show but that word, and a signed-in user whose
 * session ran out sees the same word. The answer comes from
 * ApiResponse.unauthorized() in lib/api, which says what to do next.
 *
 * A ratchet keyed by file and handler: BASELINE is how many bare literals each
 * handler still carried when this was written, and the owner of a route lowers
 * its entry when they move it over. A handler may not exceed its count, an
 * unlisted one may not add one, and a count that dropped has to be lowered so
 * it cannot come back. A sentence that merely begins with the word
 * ("Unauthorized. Provide an API key...") is not bare and is not counted.
 *
 * The client half, reading a 401 as an expired session, lives in
 * lib/api/client.ts and is not checked here.
 */
const SCANNED = ["app/api"];

const BARE = /(["'`])Unauthorized\1/g;
const HANDLER =
  /export\s+(?:async\s+)?function\s+(\w+)|export\s+const\s+(\w+)\s*=|^(?:async\s+)?function\s+(\w+)|^const\s+(\w+)\s*=/gm;

/** Bare literals per enclosing top-level function or const, as "handler: n". */
function bareByHandler(src: string): Record<string, number> {
  const code = stripComments(src);
  const handlers = [...code.matchAll(HANDLER)].map((m) => ({
    at: m.index,
    name: m[1] ?? m[2] ?? m[3] ?? m[4],
  }));
  const found: Record<string, number> = {};
  for (const m of code.matchAll(BARE)) {
    const owner = handlers.filter((h) => h.at < m.index).at(-1)?.name;
    const key = owner ?? "(module)";
    found[key] = (found[key] ?? 0) + 1;
  }
  return found;
}

/** file::handler -> count, over every scanned file. */
function actualCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  forEachSource(SCANNED, (src, file) => {
    for (const [handler, n] of Object.entries(bareByHandler(src))) {
      out[`${file}::${handler}`] = n;
    }
  });
  return out;
}

const BASELINE: Record<string, number> = {
  "app/api/internal/admin/activity/route.ts::POST": 1,
  "app/api/internal/admin/blocked-data/route.ts::POST": 1,
  "app/api/internal/admin/content/route.ts::refusal": 1,
  "app/api/internal/admin/features/route.ts::POST": 1,
  "app/api/internal/admin/notifications/route.ts::GET": 1,
  "app/api/internal/admin/notifications/route.ts::POST": 1,
  "app/api/internal/admin/notifications/[id]/route.ts::PUT": 1,
  "app/api/internal/admin/notifications/[id]/route.ts::DELETE": 1,
  "app/api/internal/auth/discord/route.ts::GET": 1,
  "app/api/internal/auth/discord/route.ts::POST": 1,
  "app/api/internal/auth/oauth/[provider]/route.ts::linkingSession": 1,
  "app/api/internal/badge/scans/route.ts::GET": 1,
  "app/api/internal/badge/site/route.ts::POST": 1,
  "app/api/internal/badge/site/route.ts::PATCH": 1,
  "app/api/internal/badge/site/route.ts::DELETE": 1,
  "app/api/internal/checkout/verify-subscription/route.ts::GET": 1,
  "app/api/internal/scan/feedback/route.ts::POST": 1,
  "app/api/internal/scan/feedback/route.ts::GET": 1,
  "app/api/internal/scan/github/history/route.ts::GET": 1,
  "app/api/internal/scan/github/route.ts::POST": 1,
  "app/api/internal/scan/import-spec/route.ts::POST": 1,
  "app/api/internal/scan/remediation/bulk/route.ts::POST": 1,
  "app/api/internal/scan/remediation/route.ts::POST": 1,
  "app/api/internal/scan/remediation/route.ts::DELETE": 1,
  "app/api/internal/scan/remediation/route.ts::GET": 1,
  "app/api/internal/shares/route.ts::GET": 1,
  "app/api/internal/support-tickets/[id]/route.ts::GET": 1,
  "app/api/internal/support-tickets/[id]/route.ts::POST": 1,
  "app/api/internal/support-tickets/[id]/route.ts::PATCH": 1,
  "app/api/internal/support-tickets/[id]/shares/route.ts::GET": 1,
  "app/api/internal/support-tickets/[id]/shares/route.ts::POST": 1,
  "app/api/internal/support-tickets/[id]/shares/route.ts::DELETE": 1,
  "app/api/internal/support-tickets/[id]/translate/route.ts::POST": 1,
  "app/api/v4/scan/crawl/discover/route.ts::handler": 1,
  "app/api/v4/scan/discover/progress/[requestId]/route.ts::handler": 1,
  "app/api/v4/scan/discover/route.ts::handler": 1,
};

describe("no bare Unauthorized in route handlers", () => {
  it("counts the exact word per handler, not a sentence that starts with it or a comment", () => {
    const src = [
      `// "Unauthorized"`,
      `export async function GET() {`,
      `  return json({ error: "Unauthorized" });`,
      `}`,
      `export const POST = wrap(async () => {`,
      `  a({ error: 'Unauthorized' });`,
      `  b({ error: "Unauthorized. Provide an API key." });`,
      `  c({ error: "Unauthorized" });`,
      `});`,
    ].join("\n");
    expect(bareByHandler(src)).toEqual({ GET: 1, POST: 2 });
  });

  it("adds no bare Unauthorized", () => {
    const { over } = ratchet(actualCounts(), BASELINE);
    expect(
      over,
      "use ApiResponse.unauthorized() from lib/api instead of the bare word",
    ).toEqual([]);
  }, 120_000);

  it("keeps the baseline honest: a handler that improved lowers its count", () => {
    const { stale } = ratchet(actualCounts(), BASELINE);
    expect(stale).toEqual([]);
  }, 120_000);
});
