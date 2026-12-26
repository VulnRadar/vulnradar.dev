import { randomBytes } from "node:crypto";
import type { Vulnerability } from "../types";
import type { ProbeContext } from "./context";
import { buildFinding } from "./shared";

const HEADER = "x-vulnradar-probe";

/** A line break as sent, as sent to something that decodes twice, and as two
 *  characters whose last bytes are CR and LF once a server drops the first. */
const LINE_BREAKS = ["\r\n", "%0d%0a", "\u560d\u560a"];

/**
 * Puts a line break and a header of our own in each parameter. The header name
 * and its random value coming back as a real response header is the flaw
 * itself, so this needs no baseline.
 */
export async function checkCrlfInjectionProbe(
  ctx: ProbeContext,
): Promise<Vulnerability[]> {
  const findings: Vulnerability[] = [];
  for (const point of ctx.claim("crlf-injection")) {
    for (const lineBreak of LINE_BREAKS) {
      const canary = randomBytes(6).toString("hex");
      const answer = await ctx.send(
        "crlf-injection",
        point,
        `${point.value}${lineBreak}${HEADER}: ${canary}`,
      );
      if (answer?.headers.get(HEADER)?.trim() !== canary) continue;
      const { origin, pathname } = new URL(point.url);
      const finding = buildFinding(
        "crlf-header-injection",
        `${origin}${pathname}`,
        point.param,
        `A line break in ${point.param} at ${origin}${pathname} added a header to the response: ${HEADER}: ${canary}.`,
        97,
        "Active header injection probe (GET parameter)",
      );
      if (finding) findings.push(finding);
      break;
    }
  }
  return findings;
}
