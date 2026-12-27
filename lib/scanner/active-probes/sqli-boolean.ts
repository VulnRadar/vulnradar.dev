import { globalSingleton } from "@/lib/runtime/global-singleton";
import type { Vulnerability } from "../types";
import {
  comparableText,
  twoNumbers,
  type InjectionPoint,
  type ProbeContext,
} from "./context";
import { buildFinding } from "./shared";

/**
 * The ways a value usually sits in a WHERE clause. Each closes the value, adds
 * AND with a comparison of two numbers, and leaves the rest of the query
 * valid. AND can only narrow what a query matches, so even inside an UPDATE or
 * a DELETE it cannot reach a row the page's own link would not.
 */
const CONTEXTS: readonly ((
  v: string,
  and: "AND" | "AND NOT",
  a: number,
  b: number,
) => string)[] = [
  (v, and, a, b) => `${v}' ${and} '${a}'='${b}`,
  (v, and, a, b) => `${v} ${and} ${a}=${b}`,
  (v, and, a, b) => `${v}%' ${and} '${a}%'='${b}`,
];

/** What this probe proved, so sqli-time.ts does not report the same hole. */
export const provenByComparison = globalSingleton(
  "vulnradar.active-probes.proven-by-comparison",
  () => new WeakSet<InjectionPoint>(),
);

/**
 * Blind SQL injection that shows as a difference: with AND 7=7 the page is the
 * page, with AND 7=8 it is not. Both are sent twice with the numbers swapped,
 * in the order true, false, false, true. A search engine that reads the
 * payload as words sees one word more in the false requests, so the last
 * request, AND NOT 7=8, is true with every word a false one has: only something
 * that worked out the comparison answers it with the normal page.
 */
export async function checkSqlBooleanProbe(
  ctx: ProbeContext,
): Promise<Vulnerability[]> {
  const findings: Vulnerability[] = [];
  for (const point of ctx.claim("sqli-boolean")) {
    const [a, b] = twoNumbers();
    const payloads = CONTEXTS.map((of) => ({
      yes: of(point.value, "AND", a, a),
      no: of(point.value, "AND", a, b),
      noAgain: of(point.value, "AND", b, a),
      yesAgain: of(point.value, "AND", b, b),
      yesSameWords: of(point.value, "AND NOT", a, b),
    }));
    const sent = [
      point.value,
      ...payloads.flatMap((p) => Object.values<string>(p)),
    ];
    const read = async (value: string): Promise<string | null> => {
      const answer = await ctx.send("sqli-boolean", point, value);
      return answer && comparableText(answer, sent);
    };

    const page = await read(point.value);
    // A page that is different every time cannot be compared.
    if (page === null || (await read(point.value)) !== page) continue;

    for (const { yes, no, noAgain, yesAgain, yesSameWords } of payloads) {
      if ((await read(yes)) !== page) continue;
      const changed = await read(no);
      if (changed === null || changed === page) continue;
      // A firewall that refuses one of the two is not a query that read it.
      if (/^(?:401|403|406|5\d\d) /.test(changed)) continue;
      if ((await read(noAgain)) !== changed) continue;
      if ((await read(yesAgain)) !== page) continue;
      if ((await read(yesSameWords)) !== page) continue;

      const { origin, pathname } = new URL(point.url);
      const finding = buildFinding(
        "sql-injection-boolean",
        `${origin}${pathname}`,
        point.param,
        `Requesting ${origin}${pathname} with ${point.param}=${yes} returned the normal page, and with ${point.param}=${no} a different one. Both answers were the same again with the numbers swapped, and reversing the false one brought the normal page back, so the database is working out the comparison.`,
        95,
        "Active true and false comparison (GET parameter)",
      );
      if (finding) findings.push(finding);
      provenByComparison.add(point);
      break;
    }
  }
  return findings;
}
