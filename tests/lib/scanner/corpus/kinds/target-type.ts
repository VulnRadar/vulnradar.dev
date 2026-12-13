import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { classifyTarget } from "@/lib/scanner/target-type";
import { classifyRedirect } from "@/lib/scanner/scan-target-classify";
import type { TargetClassification, TargetType } from "@/lib/scanner/types";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusKind, CorpusResponse } from "../_harness";

/**
 * Target classification over stored responses (lib/scanner/target-type.ts).
 *
 * The cases live in tests/fixtures/scanner-corpus/target-types/<type>/<case>/,
 * one level deeper than the check corpus, so the check harness never loads
 * them as check cases: they say what a response IS, not which checks fire.
 * Each holds:
 *
 *   expect.json    { kind: "true-case" | "look-alike", type, note?, url? }
 *   response.json  the main fetch's answer, in the check corpus's format;
 *                  absent when the page could not be fetched (then expect.json
 *                  names the url)
 *   chain.json     optional { finalUrl?, pageUnreachable?: { code, redirectHost? } }
 *   dns.json       optional { a, aaaa, mx }
 *
 * A true case's type is its folder; a look-alike resembles its folder's type
 * and must come out as something else.
 */

export const TARGET_TYPE_ROOT = path.resolve(
  __dirname,
  "../../../../fixtures/scanner-corpus/target-types",
);

export interface TargetTypeCase {
  /** `<folder>/<case>`. */
  id: string;
  folder: string;
  expect: {
    kind: "true-case" | "look-alike";
    type: TargetType;
    note?: string;
    url?: string;
  };
  url: string;
  response?: { status: number; headers: Headers; body: string };
  chain?: {
    finalUrl?: string;
    pageUnreachable?: { code: string; redirectHost?: string };
  };
  dns?: { a: string[]; aaaa: string[]; mx: unknown[] };
}

function readJson<T>(file: string): T | undefined {
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as T)
    : undefined;
}

function subdirs(dir: string): string[] {
  return readdirSync(dir)
    .filter((e) => statSync(path.join(dir, e)).isDirectory())
    .sort();
}

function toHeaders(raw: CorpusResponse["headers"]): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    for (const v of Array.isArray(value) ? value : [value])
      headers.append(name, v);
  }
  return headers;
}

export function loadTargetTypeCases(
  root: string = TARGET_TYPE_ROOT,
): TargetTypeCase[] {
  const cases: TargetTypeCase[] = [];
  for (const folder of subdirs(root)) {
    for (const name of subdirs(path.join(root, folder))) {
      const dir = path.join(root, folder, name);
      const id = `${folder}/${name}`;
      const expect = readJson<TargetTypeCase["expect"]>(
        path.join(dir, "expect.json"),
      );
      if (!expect) throw new Error(`${id}: no expect.json`);
      const raw = readJson<CorpusResponse>(path.join(dir, "response.json"));
      const url = raw?.url ?? expect.url;
      if (!url) throw new Error(`${id}: no response.json and no url`);
      cases.push({
        id,
        folder,
        expect,
        url,
        ...(raw
          ? {
              response: {
                status: raw.status,
                headers: toHeaders(raw.headers),
                body:
                  raw.bodyFile !== undefined
                    ? readFileSync(path.join(dir, raw.bodyFile), "utf8")
                    : (raw.body ?? ""),
              },
            }
          : {}),
        chain: readJson(path.join(dir, "chain.json")),
        dns: readJson(path.join(dir, "dns.json")),
      });
    }
  }
  return cases;
}

/** classifyTarget over a case, with what a scan would hand it. */
export function classifyCase(
  c: TargetTypeCase,
  body: string | undefined = c.response?.body,
): TargetClassification {
  return classifyTarget({
    url: c.url,
    response: c.response ? { ...c.response, body: body ?? "" } : null,
    redirect: c.chain?.finalUrl
      ? classifyRedirect(c.url, c.chain.finalUrl)
      : null,
    pageUnreachable: c.chain?.pageUnreachable ?? null,
    dns: c.dns ?? null,
  });
}

/**
 * The check corpus's view of this kind: it runs no checks, so it applies to
 * no check case. It is here so the target-type cases sit beside the kinds
 * that use the same response format.
 */
export const kind: CorpusKind = {
  name: "target-type",
  checkIds: new Set(),
  applies: () => false,
  run: () => ({ fired: [], errored: [] }),
};
