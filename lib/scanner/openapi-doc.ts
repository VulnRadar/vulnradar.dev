/**
 * An API's own description and links, read once: the OpenAPI or Swagger
 * document in a response body, and the entries of a Link header (RFC 8288).
 *
 * The api-security pack and the API quality pass each wrote a parser of their
 * own in the same wave, with different rules for what counts as a document
 * and different size caps, so one could read a document the other refused.
 * Both read through here now. Pure, and like the packs it imports no Node
 * module.
 */

import { isRecord } from "./packs/_probe-helpers";

/** The most of a document that is parsed; a larger one is not read. */
export const MAX_OPENAPI_CHARS = 2_000_000;
const MAX_PATHS = 5000;

/** OpenAPI 3.x or Swagger 2.0; anything else is not read as a document. */
const VERSION = /^(?:3\.\d+(?:\.\d+)?|2\.0)$/;

const METHODS = [
  "get",
  "head",
  "options",
  "trace",
  "post",
  "put",
  "patch",
  "delete",
];

export interface OpenApiOperationEntry {
  method: string;
  path: string;
  op: Record<string, unknown>;
  /** The path item the operation sits in, for its shared parameters. */
  item: Record<string, unknown>;
}

export interface ParsedOpenApi {
  doc: Record<string, unknown>;
  /** "OpenAPI 3.1.0" or "Swagger 2.0". */
  version: string;
  /** Every operation in the first MAX_PATHS paths, in document order. */
  operations: OpenApiOperationEntry[];
  /** components.securitySchemes, or Swagger 2.0's securityDefinitions. */
  schemes: Record<string, unknown>;
}

/** The OpenAPI or Swagger JSON document in `body`, or null when it is not one. */
export function readOpenApi(body: string): ParsedOpenApi | null {
  if (body.length > MAX_OPENAPI_CHARS || body.indexOf('"paths"') === -1)
    return null;
  const text = body.trimStart();
  if (text[0] !== "{") return null;
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(doc) || !isRecord(doc.paths)) return null;
  const raw = typeof doc.openapi === "string" ? doc.openapi : doc.swagger;
  if (typeof raw !== "string" || !VERSION.test(raw)) return null;
  const operations: OpenApiOperationEntry[] = [];
  for (const [path, item] of Object.entries(doc.paths).slice(0, MAX_PATHS)) {
    if (!isRecord(item)) continue;
    for (const method of METHODS) {
      const op = item[method];
      if (isRecord(op)) operations.push({ method, path, op, item });
    }
  }
  const components = isRecord(doc.components) ? doc.components : {};
  return {
    doc,
    version: `${typeof doc.openapi === "string" ? "OpenAPI" : "Swagger"} ${raw}`,
    operations,
    schemes: isRecord(components.securitySchemes)
      ? components.securitySchemes
      : isRecord(doc.securityDefinitions)
        ? doc.securityDefinitions
        : {},
  };
}

export interface LinkEntry {
  /** The target as written, not yet resolved. */
  target: string;
  /** Its relations, lowercased: `rel="last next"` is ["last", "next"]. */
  rels: string[];
}

/**
 * The entries of a Link header that carry a relation, at most 20 from its
 * first 8000 characters. Split only before a `<`, since a target may hold a
 * comma.
 */
export function linkEntries(headers: Headers): LinkEntry[] {
  const link = headers.get("link");
  if (!link) return [];
  const out: LinkEntry[] = [];
  for (const part of link
    .slice(0, 8000)
    .split(/,(?=\s*<)/)
    .slice(0, 20)) {
    const target = /^\s*<([^>]{1,2048})>/.exec(part)?.[1];
    const rels = /;\s*rel\s*=\s*"?([^";]{1,200})"?/i.exec(part)?.[1];
    if (target && rels)
      out.push({ target, rels: rels.trim().toLowerCase().split(/\s+/) });
  }
  return out;
}

/** The first Link header target with relation `rel`, resolved against `base`. */
export function linkWithRel(
  headers: Headers,
  rel: string | readonly string[],
  base: string,
): string | null {
  const wanted = typeof rel === "string" ? [rel] : rel;
  for (const entry of linkEntries(headers)) {
    if (!entry.rels.some((r) => wanted.includes(r))) continue;
    try {
      return new URL(entry.target, base).href;
    } catch {
      continue;
    }
  }
  return null;
}
