import type { Vulnerability } from "../types";
import type { ProbeContext } from "./context";
import { buildFinding } from "./shared";
import { provenByComparison } from "./sqli-boolean";

/**
 * A pause of so many seconds that is always true. The pause sits in a table of
 * its own that the rest of the query does not touch, so the database works it
 * out once and not once per row: SLEEP(2) next to a column would hold a big
 * table for hours. shortcut: SQL Server and Oracle go unseen. The first only
 * pauses in a statement of its own, which means cutting off the rest of the
 * site's query, and that could widen what it touches.
 */
export const SQL_PAUSES: readonly ((seconds: number) => string)[] = [
  (s) => `(SELECT 1 FROM (SELECT SLEEP(${s}))x)=1`,
  (s) => `(SELECT 1 FROM PG_SLEEP(${s}))=1`,
];

/** The places sqli-boolean.ts tries, with AND only, for the same reason. */
const PLACES: readonly ((value: string, pause: string) => string)[] = [
  (v, pause) => `${v}' AND ${pause} AND '1'='1`,
  (v, pause) => `${v} AND ${pause}`,
  (v, pause) => `${v}%' AND ${pause} AND '1%'='1`,
];

const FIRST = 1;
/** Asked for after the first pause worked, so chance has to follow all four. */
const THEN = [0, 2, 0, 1];
/** A page slower than this on its own cannot show a pause of one second. */
const QUICK_MS = 700;

const followed = (ms: number, seconds: number) =>
  // A little early is rounding in the two clocks, not a page that did not wait.
  ms >= seconds * 1000 - 50 && ms < seconds * 1000 + QUICK_MS;

/** A page often uses a value in two queries, a count and a list, so each pause
 *  may come once or twice, but then the same way every time. */
const QUERIES = [1, 2];

/**
 * Blind SQL injection on a page that looks the same whatever the query finds.
 * The value asks the database to wait, and only a page whose time follows the
 * number asked for, longer, shorter and not at all, is reported.
 */
export async function checkSqlTimeProbe(
  ctx: ProbeContext,
): Promise<Vulnerability[]> {
  const findings: Vulnerability[] = [];
  const points = ctx.claim("sqli-time", (p) => !provenByComparison.has(p));
  for (const point of points) {
    const time = async (value: string): Promise<number | null> =>
      (await ctx.send("sqli-time", point, value))?.ms ?? null;

    const usual = [await time(point.value), await time(point.value)];
    if (usual.some((ms) => ms === null || ms >= QUICK_MS)) continue;

    for (const payload of PLACES.flatMap((place) =>
      SQL_PAUSES.map(
        (pause) => (seconds: number) => place(point.value, pause(seconds)),
      ),
    )) {
      const took: number[] = [];
      let queries = QUERIES;
      for (const seconds of [FIRST, ...THEN]) {
        const ms = await time(payload(seconds));
        queries = queries.filter(
          (n) => ms !== null && followed(ms, seconds * n),
        );
        if (ms === null || queries.length === 0) break;
        took.push(ms);
      }
      if (took.length <= THEN.length) continue;

      const { origin, pathname } = new URL(point.url);
      const seconds = took.map((ms) => (ms / 1000).toFixed(1)).join(", ");
      const finding = buildFinding(
        "sql-injection-time",
        `${origin}${pathname}`,
        point.param,
        `Requesting ${origin}${pathname} with ${point.param}=${payload(FIRST)} made the page wait. Asked for pauses of ${[FIRST, ...THEN].join(", ")} seconds, it took ${seconds} seconds, so the database is carrying out what the parameter says.`,
        95,
        "Active pause measured in the response time (GET parameter)",
      );
      if (finding) findings.push(finding);
      break;
    }
  }
  return findings;
}
