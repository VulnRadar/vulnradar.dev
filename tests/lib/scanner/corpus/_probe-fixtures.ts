import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import {
  injectionPoints,
  type ProbeContext,
} from "@/lib/scanner/active-probes/context";
import { extractCheckId } from "@/lib/scanner/check-id";
import type { DnsRecords } from "@/lib/scanner/dns-records";
import type { DnsLookup, ProbeFetch } from "@/lib/scanner/probe-runner";
import type { ProbeResponse } from "@/lib/scanner/packs/types";
import type { Vulnerability } from "@/lib/scanner/types";
// Types only: the harness imports every kind, and the kinds import this file.
import type { CorpusResponse, Firing, KnownFp } from "./_harness";

/**
 * Stored answers for the kinds that make requests (path-probe, dns-pack,
 * referenced-resource), read straight from the case folders.
 *
 * Those kinds run the real runners, which are async, while the harness runs a
 * kind synchronously. So each kind runs its cases once, when it is imported,
 * and `run` hands back what it found. This file is outside ./kinds because
 * the harness imports every file in there as a kind.
 *
 * probes.json maps a request to a file in the case holding the answer, in
 * response.json's format (its url is ignored). The key is a path ("/.env"),
 * a full URL for another host ("https://bucket.s3.amazonaws.com/"), or "*"
 * for every request no other key names, which is how a catch-all answers the
 * random baseline paths too. "{{path}}" in a body becomes the requested path,
 * for an error page that echoes it. A request nothing answers gets a bare 404.
 *
 * dns.json maps a name to its records ({ "a": [...], "cname": [...] }, the
 * shapes lib/scanner/dns-records.ts holds). A name it does not list does not
 * exist, unless "*.example.test" answers for it; a type it does not list has no
 * records. "ds", "dnskey" and "tlsa" list what is published, and null means no
 * resolver answered.
 */

export const CORPUS_ROOT = path.resolve(
  __dirname,
  "../../../fixtures/scanner-corpus",
);

export interface StoredCase {
  /** `<group>/<case>`, as the harness names it. */
  id: string;
  dir: string;
  response: CorpusResponse;
  headers: Headers;
  body: string;
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

function toHeaders(raw: CorpusResponse["headers"]): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    for (const v of Array.isArray(value) ? value : [value])
      headers.append(name, v);
  }
  return headers;
}

/**
 * A body with its {{fakeN}} placeholders filled from the response's `fakes`.
 * A provider-shaped fake credential is committed as two halves, so no file in
 * the tree holds a whole token for a secret scanner or GitHub's push
 * protection to stop on, and the check still reads the whole value.
 */
export function withFakes(
  body: string,
  r: Pick<CorpusResponse, "fakes">,
  where: string,
): string {
  return body.replace(/\{\{(fake\d+)\}\}/g, (_, name: string) => {
    const halves = r.fakes?.[name];
    if (!halves) throw new Error(`${where}: {{${name}}} is not in "fakes"`);
    return halves.join("");
  });
}

function bodyOf(dir: string, r: CorpusResponse): string {
  return withFakes(
    r.bodyFile !== undefined
      ? readFileSync(path.join(dir, r.bodyFile), "utf8")
      : (r.body ?? ""),
    r,
    dir,
  );
}

function subdirs(dir: string): string[] {
  return readdirSync(dir)
    .filter((e) => statSync(path.join(dir, e)).isDirectory())
    .sort();
}

/** Every check case that has `file` beside its expect.json. */
export function casesWith(file: string): StoredCase[] {
  const out: StoredCase[] = [];
  for (const group of subdirs(CORPUS_ROOT)) {
    for (const name of subdirs(path.join(CORPUS_ROOT, group))) {
      const dir = path.join(CORPUS_ROOT, group, name);
      if (!existsSync(path.join(dir, "expect.json"))) continue;
      if (!existsSync(path.join(dir, file))) continue;
      const response = readJson<CorpusResponse>(
        path.join(dir, "response.json"),
      );
      out.push({
        id: `${group}/${name}`,
        dir,
        response,
        headers: toHeaders(response.headers),
        body: bodyOf(dir, response),
      });
    }
  }
  return out;
}

/** The case's probes.json as a fetch. */
export function storedFetch(
  c: StoredCase,
): (url: string) => Promise<ProbeResponse> {
  const map = readJson<Record<string, string>>(path.join(c.dir, "probes.json"));
  const origin = new URL(c.response.url).origin;
  return async (url) => {
    const u = new URL(url);
    const key =
      u.origin === origin
        ? [u.pathname + u.search, u.pathname, "*"].find((k) => k in map)
        : [u.href, "*"].find((k) => k in map);
    if (!key) {
      return {
        url,
        status: 404,
        headers: new Headers(),
        bytes: new Uint8Array(),
        body: "",
      };
    }
    const stored = readJson<CorpusResponse>(path.join(c.dir, map[key]!));
    const body = bodyOf(c.dir, stored).split("{{path}}").join(u.pathname);
    return {
      url,
      status: stored.status,
      headers: toHeaders(stored.headers),
      bytes: new TextEncoder().encode(body),
      body,
    };
  };
}

/** The same answers in the shape the probe runner's fetch takes. */
export function storedProbeFetch(c: StoredCase): ProbeFetch {
  const fetch = storedFetch(c);
  return (spec) => fetch(spec.url);
}

/**
 * The case's params.json as the active probes' request context: a list of
 * [pattern, answer file, seconds it takes], read against the value put in the
 * parameter, first match wins. Nothing really waits. {{0}}, {{1}} and on, in a header or a body, become what the
 * pattern matched, for a server that sends part of a value back.
 */
export function storedProbeContext(c: StoredCase): ProbeContext {
  const rules = readJson<[string, string, string?][]>(
    path.join(c.dir, "params.json"),
  );
  const points = injectionPoints(c.body, c.response.url);
  return {
    incomplete: false,
    claim: (_probe, accepts = () => true) => points.filter(accepts),
    send: async (_probe, _point, value) => {
      for (const [pattern, file, seconds = "0"] of rules) {
        const match = new RegExp(pattern, "s").exec(value);
        if (!match) continue;
        const stored = readJson<CorpusResponse>(path.join(c.dir, file));
        const fill = (text: string) =>
          text.replace(/\{\{(\d)\}\}/g, (_, n: string) => match[+n] ?? "");
        const headers = new Headers();
        for (const [name, sent] of toHeaders(stored.headers))
          headers.append(name, fill(sent));
        return {
          status: stored.status,
          headers,
          body: fill(bodyOf(c.dir, stored)),
          ms: Number(fill(seconds)) * 1000 + 40,
        };
      }
      throw new Error(`${c.id}: params.json answers nothing for ${value}`);
    },
  };
}

type DnsFixture = Record<
  string,
  Partial<Omit<DnsRecords, "hostname" | "resolvedAt">> & {
    ds?: string[] | null;
    dnskey?: string[] | null;
    tlsa?: string[] | null;
    nsec3param?: string[] | null;
    /** The zone writes its "no such name" answers per question, as Cloudflare does. */
    deniesOnTheFly?: boolean;
    /** Whether a validating resolver accepts the name, or null for an outage. */
    validated?: boolean | null;
    /** What an mta-sts host answers for its policy file. */
    policy?: { status: number; body: string };
    /** A zone transfer from this server: how many records each message holds. */
    axfr?: number[];
  }
>;

/** The case's dns.json as the scanned host's records and a resolver. */
export function storedDns(c: StoredCase): {
  records: DnsRecords;
  lookup: DnsLookup;
  /** Whether a DNSSEC record is published, or null for no answer. */
  hasAnswer: (name: string, type: string) => Promise<boolean | null>;
  /** The case's whole table, by name. */
  table: DnsFixture;
} {
  const table = readJson<DnsFixture>(path.join(c.dir, "dns.json"));
  const host = new URL(c.response.url).hostname;
  const own = table[host] ?? {};
  const records: DnsRecords = {
    hostname: host,
    resolvedAt: "2026-01-01T00:00:00.000Z",
    a: own.a ?? [],
    aaaa: own.aaaa ?? [],
    cname: own.cname ?? [],
    mx: own.mx ?? [],
    ns: own.ns ?? [],
    txt: own.txt ?? [],
    caa: own.caa ?? [],
    soa: own.soa ?? null,
  };
  const lookup = (async (name: string, type: keyof DnsFixture[string]) => {
    const entry =
      table[name.toLowerCase()] ?? table[name.replace(/^[^.]+/, "*")];
    if (!entry) throw Object.assign(new Error(name), { code: "ENOTFOUND" });
    const value = entry[type];
    if (value === undefined)
      throw Object.assign(new Error(name), { code: "ENODATA" });
    if (value === null)
      throw Object.assign(new Error(name), { code: "ESERVFAIL" });
    return value;
  }) as DnsLookup;
  const hasAnswer = async (name: string, type: string) => {
    const published =
      table[name]?.[type.toLowerCase() as "ds" | "dnskey" | "tlsa"];
    return published === null ? null : (published ?? []).length > 0;
  };
  return { records, lookup, hasAnswer, table };
}

/** A per-scan memo in which every lookup is already answered by dns.json. */
export class StoredAnswers extends Map<string, Promise<unknown>> {
  constructor(private answer: ReturnType<typeof storedDns>["lookup"]) {
    super();
  }
  override get(key: string) {
    const [, type, name] = /^(\w+):(.*)$/.exec(key)!;
    const stored = this.answer(name, type as "txt");
    // dns.json holds a record whole; the resolver hands it over in pieces.
    return type === "txt"
      ? stored.then((records) => (records as string[]).map((r) => [r]))
      : stored;
  }
}

export function firingsOf(findings: Vulnerability[]): Firing[] {
  return findings.map((f) => ({
    checkId: extractCheckId(f.id),
    severity: f.severity,
    evidence: f.evidence,
  }));
}

/**
 * Pairs a request kind still fires on a look-alike, with why the finding is
 * wrong. The same rule as known-fp.json: the kinds leave exactly these out,
 * and known-fp-probes.test.ts fails on an entry that no longer fires, so the
 * list only shrinks.
 */
export const KNOWN_FP_PROBES: readonly KnownFp[] = readJson<KnownFp[]>(
  path.join(__dirname, "known-fp-probes.json"),
);

const knownFpKeys = new Set(
  KNOWN_FP_PROBES.map((e) => `${e.checkId} ${e.case}`),
);

/** Every firing on the case, before the known false positives are left out. */
export const rawFirings = new Map<string, Firing[]>();

export function recordFirings(caseId: string, fired: Firing[]): Firing[] {
  rawFirings.set(caseId, [...(rawFirings.get(caseId) ?? []), ...fired]);
  return fired.filter((f) => !knownFpKeys.has(`${f.checkId} ${caseId}`));
}
