import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * SQL injection (SECURITY.md threat model, T21). Request values reach
 * Postgres as `$n` parameters, never as SQL text. CodeQL's SQL query looks for
 * a request value flowing into a query, but it loses the trail through the
 * helpers this codebase builds WHERE clauses with, so this holds the rule at
 * the one place it can be read: every SQL text built with `${...}`.
 *
 * An interpolation needs no review when it is a placeholder (`$${n}`), a
 * literal, a SCREAMING_CASE constant or a property of one, or a call with only
 * literal arguments (`hostOfUrlSql("sh.url")`). Anything else (a joined list
 * of conditions, a column name picked from a map, a sort direction) has to
 * come from a fixed set, and the files that do it are listed below with how
 * they keep it fixed and the number of SQL templates they build that way. A
 * new one fails until someone reads it and adds it, and a count that no longer
 * matches fails too, so a site cannot be swapped for an unreviewed one.
 */

const ROOT = path.resolve(__dirname, "../../..");
const SCANNED = ["app", "lib", "middleware.ts", "instrumentation.ts"];

/**
 * Files that interpolate something other than a placeholder or a constant
 * into SQL text, each with the number of such templates and why every value
 * spliced in comes from a fixed set rather than from a request.
 */
const REVIEWED: Record<string, { sites: number; why: string }> = {
  // Request handlers.
  "app/api/internal/account/discord/route.ts": {
    sites: 1,
    why: "SET list of fixed `column = $n` strings pushed by the handler",
  },
  "app/api/internal/account/github/route.ts": {
    sites: 1,
    why: "SET list of fixed `column = $n` strings pushed by the handler",
  },
  "app/api/internal/account/notifications/route.ts": {
    sites: 1,
    why: "columns are the body keys that are in ALL_COLUMNS, values are $n",
  },
  "app/api/internal/account/ui-state/route.ts": {
    sites: 1,
    why: "the new value is one of three fixed jsonb expressions picked by the parsed change's kind; the tour id, state and flag are $n",
  },
  "app/api/internal/admin/audit-log/export/route.ts": {
    sites: 2,
    why: "WHERE from parseAuditFilters (fixed clauses, values bound as $n) plus a keyset of placeholders",
  },
  "app/api/internal/admin/content/route.ts": {
    sites: 4,
    why: "each picks between a fixed ILIKE clause on a placeholder and nothing; the search text is a bound LIKE pattern",
  },
  "app/api/internal/admin/email-logs/route.ts": {
    sites: 3,
    why: "conditions are fixed strings with $n placeholders; the search text is a bound LIKE pattern",
  },
  "app/api/internal/admin/error-logs/route.ts": {
    sites: 2,
    why: "WHERE from buildErrorLogWhere, fixed strings with $n placeholders",
  },
  "app/api/internal/admin/features/route.ts": {
    sites: 3,
    why: "audience JOIN and conditions from selectBroadcastAudience, a fixed is_active clause, and SET columns filtered through ALLOWED_COLUMNS",
  },
  "app/api/internal/admin/teams/route.ts": {
    sites: 1,
    why: "picks between a fixed LIKE clause on $1 and nothing",
  },
  "app/api/internal/ai/conversations/route.ts": {
    sites: 3,
    why: "conditions are fixed strings with $n; sort is one of two expressions and direction ASC or DESC",
  },
  "app/api/internal/assets/route.ts": {
    sites: 1,
    why: "retention clause is a fixed string on $3 or empty",
  },
  "app/api/internal/auth/reset-password/route.ts": {
    sites: 1,
    why: "column names come from OAUTH_IDENTITY_COLUMNS, picked by the stored auth_provider",
  },
  "app/api/internal/host/[hostname]/trend/route.ts": {
    sites: 1,
    why: "picks between two fixed scope clauses by whether a session exists",
  },
  "lib/scanner/schedule-service.ts": {
    sites: 1,
    why: "SET list built by set() with column names written in the handler",
  },
  "lib/webhooks/webhook-service.ts": {
    sites: 1,
    why: "SET list of fixed `column = $n` strings pushed by updateWebhook",
  },
  "app/api/account/unsubscribe/route.ts": {
    sites: 3,
    why: "the ?type= column is checked by isNotificationColumn before it is named; the rest come from UNSUBSCRIBABLE_COLUMNS",
  },
  "app/api/auth/oauth/[provider]/callback/route.ts": {
    sites: 3,
    why: "identity column from OAUTH_IDENTITY_COLUMNS, never the path segment itself",
  },
  "app/api/internal/public-scans/route.ts": {
    sites: 1,
    why: "a fixed WHERE clause and ownerVerifiedSql over the row's own columns; limit and offset are $n",
  },
  "app/api/webhooks/stripe/route.ts": {
    sites: 2,
    why: "ownership guard is empty or subscriptionOwnershipSql over literal placeholders",
  },
  "app/api/v4/history/route.ts": {
    sites: 1,
    why: "WHERE from buildHistoryFilter, fixed clauses with $n placeholders",
  },
  "app/api/v4/history/[id]/route.ts": {
    sites: 1,
    why: "SET list of fixed `column = $n` strings pushed by the handler",
  },
  "app/api/v4/scan/bulk/route.ts": {
    sites: 1,
    why: "VALUES tuples are placeholders only",
  },

  // Query builders the handlers call.
  "lib/admin/blocked-domain-scans.ts": {
    sites: 2,
    why: "host expression from hostOfUrlSql over a literal column; the domain is bound",
  },
  "lib/admin/broadcast-audience.ts": {
    sites: 1,
    why: "JOIN and conditions are fixed strings with $n; the plan and email filters are bound",
  },
  "lib/admin/error-log-filter.ts": {
    sites: 1,
    why: "conditions are fixed strings with $n placeholders",
  },
  "lib/admin/purge-user-scans.ts": {
    sites: 1,
    why: "the condition is written by its two callers, a literal and a hostOfUrlSql expression, with values bound",
  },
  "lib/admin/referrals.ts": {
    sites: 2,
    why: "ROW_SELECT and the WHERE are module constants; the state, hold and code filters and the page bounds are $n",
  },
  "lib/admin/user-detail.ts": {
    sites: 4,
    why: "jsonList and jsonRow are called with literal aliases and subqueries; the extra list is fixed subqueries picked by permission flags",
  },
  "lib/admin/users-query.ts": {
    sites: 4,
    why: "bind() returns $n; status and billing predicates and sort columns come from fixed maps, after the request value is checked against their keys",
  },
  "lib/audit/filters.ts": {
    sites: 1,
    why: "clauses are fixed strings around bind(), which returns $n",
  },
  "lib/audit/query.ts": {
    sites: 4,
    why: "WHERE from parseAuditFilters, joins from a constant, and fixed action clauses on $n",
  },
  "lib/audit/record.ts": {
    sites: 1,
    why: "column list is COLUMNS or LEGACY_COLUMNS; tuples are placeholders only",
  },
  "lib/auth/auth.ts": {
    sites: 1,
    why: "identity columns from OAUTH_IDENTITY_COLUMNS[provider], a closed map",
  },
  "lib/auth/authorization.ts": {
    sites: 1,
    why: "table is an OwnableResource key and the owner column comes from the OWNERSHIP map",
  },
  "lib/auth/creating-identity.ts": {
    sites: 1,
    why: "column from OAUTH_IDENTITY_COLUMNS, and nothing is queried when the provider is not in it",
  },
  "lib/badge/resolve.ts": {
    sites: 1,
    why: "fixed column list and join, plus conditions publishable-scan-sql.ts builds from column names written here; the token is $1",
  },
  "lib/billing/admin-credit-grant.ts": {
    sites: 1,
    why: "column from CREDIT_COLUMNS, and an unknown credit type throws first",
  },
  "lib/billing/credit-reversal-ledger.ts": {
    sites: 6,
    why: "table and column names from the LEDGERS map, keyed by credit kind",
  },
  "lib/billing/subscription-writes.ts": {
    sites: 3,
    why: "match clause is one of three fixed strings; stamp and ownership fragments are built over literal placeholders",
  },
  "lib/billing/trial-claims.ts": {
    sites: 1,
    why: "move() splices the SET tail its callers pass, each a literal in this file with $4 and $5 placeholders for the values",
  },
  "lib/billing/token-reservation.ts": {
    sites: 7,
    why: "usage table, balance column and kind clause come from two fixed ledger descriptions",
  },
  "lib/database/boot/safety-nets.ts": {
    sites: 1,
    why: "sequence, table and column names read from pg_catalog, already passed through quote_ident",
  },
  "lib/database/cleanup.ts": {
    sites: 1,
    why: "plan filter is one of the fixed retention plans written in this file",
  },
  "lib/database/schema/04-constraints.mjs": {
    sites: 4,
    why: "boot schema: table, column and constraint names from the fixed lists in this file",
  },
  "lib/database/schema/05-billing-ledger.mjs": {
    sites: 1,
    why: "boot schema: the frozen BILLING_EVENT_KINDS list",
  },
  "lib/database/schema/08-check-research.mjs": {
    sites: 1,
    why: "boot schema: the frozen instance check status and proposal lists in this file",
  },
  "lib/database/schema/applied-probe.mjs": {
    sites: 7,
    why: "boot schema probe: names from the schema steps quoted with sqlLiteral, and conditions this file builds from them (the seventh is columnDefaultIs, whose table goes through regclass and whose column and expected default go through sqlLiteral like its neighbours)",
  },
  "lib/database/schema/legacy-value-migration.mjs": {
    sites: 1,
    why: "table, column and values from the fixed LEGACY_VALUE_RULES written in this file",
  },
  "lib/database/schema/plan-id-migration.mjs": {
    sites: 2,
    why: "table and column names from the fixed lists of plan columns, ids from the fixed PLAN_ID_MAP, all written in this file",
  },
  "lib/domains/owner-control.ts": {
    sites: 1,
    why: "SET, precondition and purge are fixed strings picked by the action; the id filter is a placeholder",
  },
  "lib/history/list-filter.ts": {
    sites: 1,
    why: "filter clauses are fixed strings with $n; the search text and tag are bound",
  },
  "lib/history/scan-screenshot.ts": {
    sites: 1,
    why: "ownerVerifiedSql over $1 and $2, fixed text; the scan's owner and url are bound",
  },
  "lib/referrals/mailer.ts": {
    sites: 1,
    why: "CLAIMED takes a column expression, a kind and a key expression, every call site passes literals from this file",
  },
  "lib/scanner/access-rules.ts": {
    sites: 2,
    why: "ip condition is one of two fixed strings, by whether there is an address to test",
  },
  "lib/scanner/active-probes/sqli-time.ts": {
    sites: 2,
    why: "not a query of ours: text sent to the scanned site, and the value is a number of seconds from FIRST and THEN",
  },
  "lib/scanner/crawl-page-rows.ts": {
    sites: 1,
    why: "column list from COLUMNS; tuples are typed placeholders only",
  },
  "lib/scanner/host-reputation.ts": {
    sites: 1,
    why: "ownerVerifiedSql over the row's own user_id and url, fixed text; the url variants and the caller are $n",
  },
  "lib/shared/publishable-scan-sql.ts": {
    sites: 2,
    why: "wholeScanSql's column prefix is empty or the literal alias sh at its two call sites; ownerVerifiedSql's two arguments are column names, $n placeholders and hostOfUrlSql over one of those at every call site",
  },
  "lib/support/admin-ticket-list.ts": {
    sites: 2,
    why: "WHERE clauses are fixed strings around bind(), which returns $n",
  },
  "lib/support/contact-submissions.ts": {
    sites: 2,
    why: "WHERE clauses are fixed strings with $n placeholders",
  },
  "lib/tags/auto-tags.ts": {
    sites: 2,
    why: "VALUES tuples are placeholders only",
  },
  "lib/teams/scan-teams.ts": {
    sites: 1,
    why: "alias and placeholder are literals at the only call site",
  },
};

const SQL_KEYWORD =
  /(?<![\w-])(?:SELECT|INSERT INTO|UPDATE|DELETE FROM|FROM|WHERE|SET|VALUES|ORDER BY|JOIN|RETURNING|ON CONFLICT)(?![\w-])/;
const CONSTANT = /^[A-Z][A-Z0-9_]*$/;

function isLiteral(e: ts.Expression): boolean {
  return (
    ts.isStringLiteralLike(e) ||
    ts.isNumericLiteral(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword
  );
}

/** A value nobody outside the source can choose. */
function isFixed(e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e)) return isFixed(e.expression);
  if (isLiteral(e)) return true;
  if (ts.isIdentifier(e)) return CONSTANT.test(e.text);
  if (ts.isPropertyAccessExpression(e)) return isFixed(e.expression);
  if (ts.isCallExpression(e)) {
    const callee = e.expression;
    const fixedCallee =
      ts.isIdentifier(callee) ||
      (ts.isPropertyAccessExpression(callee) && isFixed(callee.expression));
    // A call with no arguments can return anything, so it is not fixed.
    return (
      fixedCallee && e.arguments.length > 0 && e.arguments.every(isLiteral)
    );
  }
  return false;
}

/** Line numbers of SQL templates in `source` that splice in a non-fixed value. */
export function unreviewedSqlTemplates(
  fileName: string,
  source: string,
): number[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isTemplateExpression(node)) {
      const texts = [
        node.head.text,
        ...node.templateSpans.map((s) => s.literal.text),
      ];
      if (texts.some((t) => SQL_KEYWORD.test(t))) {
        const spliced = node.templateSpans.some(
          (span, i) => !texts[i].endsWith("$") && !isFixed(span.expression),
        );
        if (spliced) {
          lines.push(
            sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

function sourceFiles(rel: string): string[] {
  const full = path.join(ROOT, rel);
  if (/\.(?:ts|tsx|mjs)$/.test(rel)) return [rel];
  const out: string[] = [];
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sourceFiles(child));
    else if (
      /\.(?:ts|tsx|mjs)$/.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    )
      out.push(child);
  }
  return out;
}

const found = new Map<string, number[]>();
for (const file of SCANNED.flatMap(sourceFiles)) {
  const lines = unreviewedSqlTemplates(
    file,
    readFileSync(path.join(ROOT, file), "utf8"),
  );
  if (lines.length > 0) found.set(file, lines);
}

describe("SQL text is built from fixed sets only", () => {
  it("every file that splices a value into SQL text has been reviewed", () => {
    const unreviewed = [...found]
      .filter(([file, lines]) => REVIEWED[file]?.sites !== lines.length)
      .map(
        ([file, lines]) =>
          `${file}: ${lines.length} SQL template(s) splice in a value (lines ${lines.join(", ")}), reviewed ${REVIEWED[file]?.sites ?? 0}`,
      );
    expect(unreviewed).toEqual([]);
  });

  it("lists no file that no longer builds SQL that way", () => {
    const stale = Object.keys(REVIEWED).filter((file) => !found.has(file));
    expect(stale).toEqual([]);
  });

  it("gives every reviewed file a reason", () => {
    for (const [file, entry] of Object.entries(REVIEWED)) {
      expect(entry.why.length, file).toBeGreaterThan(20);
    }
  });
});

describe("the detector itself", () => {
  const lines = (src: string) => unreviewedSqlTemplates("fixture.ts", src);

  it("flags a request value spliced into a query", () => {
    expect(
      lines(
        "export async function GET(request) {\n" +
          '  const id = request.nextUrl.searchParams.get("id");\n' +
          "  return pool.query(`SELECT * FROM scan_history WHERE id = ${id}`);\n" +
          "}\n",
      ),
    ).toEqual([3]);
  });

  it("flags a joined list of conditions and a sort picked at run time", () => {
    expect(lines("q(`SELECT 1 FROM t WHERE ${where.join(' AND ')}`);")).toEqual(
      [1],
    );
    expect(lines("q(`SELECT 1 FROM t ORDER BY ${sort} ${dir}`);")).toEqual([1]);
    expect(lines("q(`SELECT 1 FROM t WHERE ${buildWhere()}`);")).toEqual([1]);
  });

  it("passes placeholders, constants and literal-only helper calls", () => {
    expect(
      lines(
        "q(`SELECT ${COLUMNS} FROM t WHERE id = $${params.length} AND ${hostOfUrlSql('url')} = $1 LIMIT ${LIMITS.page}`);",
      ),
    ).toEqual([]);
  });

  it("ignores templates that are not SQL", () => {
    expect(
      lines("const m = `X-Frame-Options: ${xfo} uses ALLOW-FROM`;"),
    ).toEqual([]);
  });
});
