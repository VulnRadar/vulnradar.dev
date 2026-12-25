import { describe, it, expect } from "vitest";
import { countByFile, ratchet, stripComments } from "./_source-files";

/**
 * "1 minute(s)" is a count the author did not want to pluralise. It reached
 * login, 2FA and delete-account errors, finding evidence and the PDF. The
 * words come from pluralize() and plural() in lib/ui/plural.ts, and retryIn()
 * in lib/api/retry-in.ts for a wait.
 *
 * A ratchet: BASELINE is what each file still carried when this was written.
 * A file may not exceed its count, an unlisted file may not add one, and a
 * count that dropped has to be lowered here so it cannot come back.
 */
const SCANNED = ["app/api", "lib/scanner", "lib/reports"];

const PAREN_PLURAL = /[a-z]\(s\)/;
const STRING_LITERAL =
  /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

const BASELINE: Record<string, number> = {
  "app/api/internal/admin/blocked-data/route.ts": 1,
  "app/api/internal/admin/cleanup/route.ts": 1,
  "app/api/internal/admin/features/route.ts": 1,
  "app/api/internal/admin/queue-status/route.ts": 1,
  "app/api/internal/admin/route.ts": 3,
  "app/api/internal/admin/staff-invites/route.ts": 1,
  "app/api/internal/admin/updater/apply/route.ts": 1,
  "app/api/internal/auth/resend-verification/route.ts": 1,
  "app/api/internal/auth/update/route.ts": 2,
  "app/api/internal/browser/sessions/route.ts": 2,
  "app/api/internal/contact/route.ts": 1,
  "app/api/internal/domains/route.ts": 1,
  "app/api/internal/domains/[id]/verify/route.ts": 1,
  "app/api/internal/support-tickets/route.ts": 1,
  "app/api/internal/support-tickets/[id]/route.ts": 2,
  "app/api/internal/support-tickets/[id]/translate/route.ts": 1,
  "app/api/v4/history/[id]/report/route.ts": 1,
  "app/api/v4/scan/bulk/route.ts": 1,
  "app/api/v4/scan/reputation/route.ts": 1,
  "app/api/v4/scan/verify/route.ts": 1,
  "app/api/v4/scan/verify-batch/route.ts": 1,
  "lib/scanner/async/active-web.ts": 1,
  "lib/scanner/async/dns.ts": 1,
  "lib/scanner/async/live-fetch.ts": 1,
  "lib/scanner/auth/login.ts": 1,
  "lib/scanner/auth/scan-session.ts": 1,
  "lib/scanner/checks/code.ts": 1,
  "lib/scanner/checks/content.ts": 1,
  "lib/scanner/checks/cookies.ts": 4,
  "lib/scanner/checks/dns.ts": 1,
  "lib/scanner/checks/page-checks/cookies.ts": 7,
  "lib/scanner/checks/page-checks/csp.ts": 1,
  "lib/scanner/checks/page-checks/forms.ts": 6,
  "lib/scanner/checks/page-checks/jwt.ts": 2,
  "lib/scanner/checks/page-checks/leaked-secrets.ts": 1,
  "lib/scanner/checks/page-checks/links.ts": 2,
  "lib/scanner/checks/page-checks/mixed-content.ts": 4,
  "lib/scanner/checks/page-checks/scripts.ts": 2,
  "lib/scanner/checks/secrets-extended.ts": 2,
  "lib/scanner/checks/supply-chain.ts": 3,
  "lib/scanner/ssl-grade.ts": 1,
  "lib/scanner/stale-scan-sweep.ts": 2,
  "lib/reports/pdf-report.ts": 1,
};

function countParenPlurals(src: string): number {
  const literals = stripComments(src).match(STRING_LITERAL) ?? [];
  return literals.filter((s) => PAREN_PLURAL.test(s)).length;
}

describe("no (s) plurals in strings", () => {
  it("counts string literals but not comments", () => {
    expect(
      countParenPlurals(
        `// 3 minute(s)\nconst a = "wait 3 minute(s)";\nconst b = \`\${n} scan(s)\`;\nconst c = "fine";`,
      ),
    ).toBe(2);
    expect(countParenPlurals(`/* item(s) */ const x = "don't";`)).toBe(0);
  });

  it("adds no new (s) plural", () => {
    const { over } = ratchet(
      countByFile(SCANNED, (src) => countParenPlurals(src)),
      BASELINE,
    );
    expect(over, "use pluralize() from lib/ui/plural.ts").toEqual([]);
  }, 120_000);

  it("keeps the baseline honest: a file that improved lowers its count", () => {
    const { stale } = ratchet(
      countByFile(SCANNED, (src) => countParenPlurals(src)),
      BASELINE,
    );
    expect(stale).toEqual([]);
  }, 120_000);
});
