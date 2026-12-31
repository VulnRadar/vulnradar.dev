import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { allCheckDefs, getCheckDef } from "@/lib/scanner/registry";
import { withFakes } from "./_probe-fixtures";

/**
 * The false-positive corpus: stored responses every check runs over, with no
 * network. tests/fixtures/scanner-corpus/README.md has the case format and
 * the rules for making one.
 *
 * What runs a case is a kind (./kinds/*.ts). The page kind is the registry's
 * synchronous detectors and every PageCheck through the engine's page-context
 * builder; a path-probe, DNS or TLS pack is one more file in ./kinds, found
 * by the glob below, and this file does not change for it.
 */

export const CORPUS_ROOT = path.resolve(
  __dirname,
  "../../../fixtures/scanner-corpus",
);

/** Bodies larger than this are refused: a case is a reduced response. */
export const MAX_BODY_BYTES = 256 * 1024;

export interface CorpusResponse {
  url: string;
  status: number;
  /** A repeated header (Set-Cookie) is an array, one entry per header line. */
  headers: Record<string, string | string[]>;
  body?: string;
  /** A file beside response.json holding the body, for anything long. */
  bodyFile?: string;
  /** Why a secret-shaped value in this response is fake. */
  comment?: string;
  /** Fake credentials in halves, joined into the body's {{fakeN}} (README.md). */
  fakes?: Record<string, string[]>;
}

export interface CorpusExpect {
  kind: "true-positive" | "look-alike";
  mustFire: string[];
  /** "*" means nothing above info may fire except the allow list. */
  mustNotFire: string[] | "*";
  allow?: { checkId: string; reason: string }[];
  /** Grow the body to 256 KB and hold the engine to a time ceiling. */
  linear?: boolean;
  note?: string;
}

export interface CorpusCase {
  /** `<group>/<case>`, the name known-fp.json and failures use. */
  id: string;
  dir: string;
  response: CorpusResponse;
  headers: Headers;
  body: string;
  expect: CorpusExpect;
  /** Recorded answers for path probes: request path to a file in the case. */
  probes?: Record<string, string>;
  /** The shapes the async layer reads, for the kinds that run them. */
  dns?: unknown;
  tls?: unknown;
}

/** One check that fired on a case. */
export interface Firing {
  checkId: string;
  severity: string;
  evidence: string;
  excerpt?: string;
  /** Set when deduplication folded this check into another check's finding. */
  foldedInto?: string;
}

export interface KindResult {
  fired: Firing[];
  /** Checks that threw on the case: they reached no conclusion at all. */
  errored: string[];
}

export interface CorpusKind {
  name: string;
  /** Every check this kind can run, so a case cannot claim a check it never ran. */
  checkIds: ReadonlySet<string>;
  /** Whether this kind has anything to run for the case. */
  applies(c: CorpusCase): boolean;
  /** Whether the check runs on the case at all; absent means every id in checkIds. */
  runsCheck?(c: CorpusCase, checkId: string): boolean;
  run(c: CorpusCase, body?: string): KindResult;
}

export interface KnownFp {
  checkId: string;
  case: string;
  note: string;
}

const kindModules = import.meta.glob<CorpusKind>("./kinds/*.ts", {
  eager: true,
  import: "kind",
});

export const KINDS: readonly CorpusKind[] = Object.keys(kindModules)
  .sort()
  .map((file) => kindModules[file]!);

export const CHECK_IDS: ReadonlySet<string> = new Set(
  allCheckDefs.map((d) => d.id),
);

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

function optionalJson<T>(file: string): T | undefined {
  return existsSync(file) ? readJson<T>(file) : undefined;
}

function toHeaders(response: CorpusResponse, id: string): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.headers)) {
    for (const v of Array.isArray(value) ? value : [value])
      headers.append(name, withFakes(v, response, id));
  }
  return headers;
}

function subdirs(dir: string): string[] {
  return readdirSync(dir)
    .filter((e) => statSync(path.join(dir, e)).isDirectory())
    .sort();
}

export function loadCase(dir: string, id: string): CorpusCase {
  const response = readJson<CorpusResponse>(path.join(dir, "response.json"));
  if (response.body !== undefined && response.bodyFile !== undefined)
    throw new Error(`${id}: response.json has both body and bodyFile`);
  const body = withFakes(
    response.bodyFile !== undefined
      ? readFileSync(path.join(dir, response.bodyFile), "utf8")
      : (response.body ?? ""),
    response,
    id,
  );
  if (Buffer.byteLength(body) > MAX_BODY_BYTES)
    throw new Error(
      `${id}: body is ${Buffer.byteLength(body)} bytes, over the ${MAX_BODY_BYTES} limit; reduce it`,
    );
  return {
    id,
    dir,
    response,
    headers: toHeaders(response, id),
    body,
    expect: readJson<CorpusExpect>(path.join(dir, "expect.json")),
    probes: optionalJson(path.join(dir, "probes.json")),
    dns: optionalJson(path.join(dir, "dns.json")),
    tls: optionalJson(path.join(dir, "tls.json")),
  };
}

/** Every case, as `<group>/<case>` directories holding an expect.json. */
export function loadCorpus(root: string = CORPUS_ROOT): CorpusCase[] {
  const cases: CorpusCase[] = [];
  for (const group of subdirs(root)) {
    for (const name of subdirs(path.join(root, group))) {
      const dir = path.join(root, group, name);
      if (existsSync(path.join(dir, "expect.json")))
        cases.push(loadCase(dir, `${group}/${name}`));
    }
  }
  return cases;
}

/** Whether a kind that applies to the case runs the check at all. */
export function runsOn(c: CorpusCase, checkId: string): boolean {
  return KINDS.some(
    (k) =>
      k.checkIds.has(checkId) &&
      k.applies(c) &&
      (k.runsCheck?.(c, checkId) ?? true),
  );
}

/** Format problems in a case's own files, before anything runs. */
export function validateCase(c: CorpusCase): string[] {
  const problems: string[] = [];
  const { expect: e } = c;
  const unknown = (id: string) => {
    if (!CHECK_IDS.has(id)) problems.push(`${c.id}: unknown check id ${id}`);
    else if (!runsOn(c, id))
      problems.push(
        `${c.id}: no kind runs ${id} on this case; add a kind under tests/lib/scanner/corpus/kinds/ first`,
      );
  };
  if (e.kind !== "true-positive" && e.kind !== "look-alike")
    problems.push(`${c.id}: kind must be true-positive or look-alike`);
  if (e.kind === "true-positive" && e.mustFire.length === 0)
    problems.push(`${c.id}: a true-positive case names what must fire`);
  if (
    e.kind === "look-alike" &&
    e.mustNotFire !== "*" &&
    e.mustNotFire.length === 0
  )
    problems.push(`${c.id}: a look-alike case names what must stay quiet`);
  e.mustFire.forEach(unknown);
  if (e.mustNotFire !== "*") e.mustNotFire.forEach(unknown);
  for (const a of e.allow ?? []) {
    unknown(a.checkId);
    if (!a.reason?.trim())
      problems.push(`${c.id}: allow entry ${a.checkId} has no reason`);
  }
  if (e.allow?.length && e.mustNotFire !== "*")
    problems.push(`${c.id}: allow only applies to mustNotFire "*"`);
  try {
    new URL(c.response.url);
  } catch {
    problems.push(`${c.id}: response.url is not a URL`);
  }
  return problems;
}

/** Every check that fired on the case, across every kind that applies. */
export function runCase(c: CorpusCase, body?: string): KindResult {
  const fired: Firing[] = [];
  const errored: string[] = [];
  for (const kind of KINDS) {
    if (!kind.applies(c)) continue;
    const r = kind.run(c, body);
    fired.push(...r.fired);
    errored.push(...r.errored);
  }
  return { fired, errored };
}

/** The severity a check is declared with. */
export function declaredSeverity(checkId: string): string {
  return String(getCheckDef(checkId)?.severity ?? "info").toLowerCase();
}

function describeFiring(f: Firing): string {
  const parts = [`evidence: ${f.evidence}`];
  if (f.excerpt) parts.push(`excerpt: ${f.excerpt}`);
  if (f.foldedInto) parts.push(`folded into ${f.foldedInto}`);
  return parts.join("; ");
}

/**
 * The checks that broke the case's expectations, as sentences, with the pairs
 * known-fp.json records left out. `skipped` collects the recorded pairs that
 * did fire, so the caller can tell a stale entry from a live one.
 */
export function judgeCase(
  c: CorpusCase,
  result: KindResult,
  knownFp: ReadonlySet<string>,
  skipped: Set<string>,
): string[] {
  const problems: string[] = [];
  // One firing per check; a hit above info wins over an info one, since a
  // check can raise its own severity for one hit.
  const byId = new Map<string, Firing>();
  for (const f of result.fired) {
    const prev = byId.get(f.checkId);
    if (!prev || (prev.severity === "info" && f.severity !== "info"))
      byId.set(f.checkId, f);
  }

  for (const id of result.errored)
    problems.push(`${c.id}: ${id} threw instead of reaching a conclusion`);
  for (const id of c.expect.mustFire) {
    if (!byId.has(id)) problems.push(`${c.id}: ${id} must fire and did not`);
  }

  const allowed = new Set((c.expect.allow ?? []).map((a) => a.checkId));
  const forbidden = (f: Firing) =>
    c.expect.mustNotFire === "*"
      ? f.severity !== "info" &&
        !allowed.has(f.checkId) &&
        !c.expect.mustFire.includes(f.checkId)
      : c.expect.mustNotFire.includes(f.checkId);

  for (const f of byId.values()) {
    if (!forbidden(f)) continue;
    const key = `${f.checkId} ${c.id}`;
    if (knownFp.has(key)) {
      skipped.add(key);
      continue;
    }
    problems.push(
      `${c.id}: ${f.checkId} (${f.severity}) fired on a look-alike; ${describeFiring(f)}`,
    );
  }
  for (const id of allowed) {
    if (!byId.has(id))
      problems.push(
        `${c.id}: allow entry ${id} no longer fires; remove it from expect.json`,
      );
  }
  return problems;
}

export function knownFpKey(entry: KnownFp): string {
  return `${entry.checkId} ${entry.case}`;
}

/**
 * Whether the case proves `checkId` stays quiet. A "*" case only constrains
 * what is above info and what its kinds ran, and a recorded false positive
 * proves nothing.
 */
export function lookAlikeCovers(
  c: CorpusCase,
  checkId: string,
  knownFp: ReadonlySet<string>,
): boolean {
  if (c.expect.kind !== "look-alike") return false;
  if (knownFp.has(`${checkId} ${c.id}`)) return false;
  if (!runsOn(c, checkId)) return false;
  if (c.expect.mustNotFire === "*") {
    return (
      declaredSeverity(checkId) !== "info" &&
      !(c.expect.allow ?? []).some((a) => a.checkId === checkId) &&
      !c.expect.mustFire.includes(checkId)
    );
  }
  return c.expect.mustNotFire.includes(checkId);
}
