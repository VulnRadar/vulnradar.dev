/**
 * The API quality report's OpenAPI item: find the API's description and say
 * whether the API serves what it describes.
 *
 * The document is the scanned answer itself when it is one, else the one a
 * Link header points at (rel="service-desc" or "describedby", RFC 8631),
 * else the first of OPENAPI_WELL_KNOWN_PATHS that answers with one. Then at
 * most MAX_MATCHED_OPERATIONS of its GET operations that need no parameter and
 * no security are requested, and each is compared with what the document
 * declares for it: the status class and the content type.
 *
 * Pure: the requests are made by ./index.ts through the probe runner.
 */

import { isRecord } from "../packs/_probe-helpers";
import type { ApiAnswer } from "./items";

export const OPENAPI_WELL_KNOWN_PATHS = [
  "/openapi.json",
  "/swagger.json",
  "/v3/api-docs",
  "/.well-known/openapi.json",
] as const;

export const MAX_MATCHED_OPERATIONS = 5;

/** The most of a document that is parsed; a larger one is not read. */
export const MAX_DOCUMENT_CHARS = 1_000_000;

export interface OpenApiOperation {
  /** The path as the document writes it, e.g. "/v1/status". */
  path: string;
  /** Where it is served: the path under the document's server. */
  url: string;
  /** Status classes the document declares (2 for "200" or "2XX"); empty means any. */
  statusClasses: number[];
  /** Media types the document declares; empty means any. */
  mediaTypes: string[];
}

export interface OpenApiDocument {
  url: string;
  /** "OpenAPI 3.1.0" or "Swagger 2.0". */
  version: string;
  /** Names and kinds of securitySchemes (or Swagger 2 securityDefinitions). */
  schemes: string[];
  /** Whether anything in the document asks for a credential. */
  declaresSecurity: boolean;
  /** Paths whose GET the document marks as needing no credential. */
  publicGetPaths: string[];
  /** Every GET that needs no parameter and no security, in document order. */
  operations: OpenApiOperation[];
  /** The servers' URL paths, e.g. "/v1", for the versioning item. */
  serverPaths: string[];
}

export interface OperationMatch {
  path: string;
  url: string;
  status: number | null;
  contentType: string;
  matches: boolean;
  why: string;
}

const VERSION = /^(?:3\.\d+(?:\.\d+)?|2\.0)$/;

function mediaTypeOf(headers: Headers): string {
  return (headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
}

function parseJson(body: string): unknown {
  if (body.length > MAX_DOCUMENT_CHARS) return null;
  const text = body.trimStart();
  if (text[0] !== "{") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The first Link header target with relation `rel`, resolved against `base`. */
export function linkWithRel(
  headers: Headers,
  rel: string | readonly string[],
  base: string,
): string | null {
  const link = headers.get("link");
  if (!link) return null;
  const wanted = typeof rel === "string" ? [rel] : rel;
  for (const part of link.split(",").slice(0, 20)) {
    const target = /^\s*<([^>]{1,2048})>/.exec(part)?.[1];
    const rels = /;\s*rel\s*=\s*"?([^";]{1,200})"?/i.exec(part)?.[1];
    if (!target || !rels) continue;
    if (
      !rels
        .toLowerCase()
        .split(/\s+/)
        .some((r) => wanted.includes(r))
    )
      continue;
    try {
      return new URL(target, base).href;
    } catch {
      continue;
    }
  }
  return null;
}

/** The RFC 8631 link to the API's description. */
export const describedByLink = (headers: Headers, base: string) =>
  linkWithRel(headers, ["service-desc", "describedby"], base);

const hasRequirement = (security: unknown): boolean =>
  Array.isArray(security) &&
  security.some((req) => isRecord(req) && Object.keys(req).length > 0);

function declaredResponses(
  op: Record<string, unknown>,
  doc: Record<string, unknown>,
): { statusClasses: number[]; mediaTypes: string[] } {
  const responses = isRecord(op.responses) ? op.responses : {};
  const statusClasses = new Set<number>();
  const mediaTypes = new Set<string>();
  for (const [code, response] of Object.entries(responses)) {
    const cls = /^([1-5])(?:\d\d|XX)$/i.exec(code)?.[1];
    // "default" covers whatever is not listed, so it constrains nothing.
    if (!cls) continue;
    statusClasses.add(Number(cls));
    if (Number(cls) === 2 && isRecord(response) && isRecord(response.content))
      for (const type of Object.keys(response.content))
        mediaTypes.add(type.toLowerCase());
  }
  if ("default" in responses) statusClasses.clear();
  const produces = Array.isArray(op.produces)
    ? op.produces
    : Array.isArray(doc.produces)
      ? doc.produces
      : [];
  for (const type of produces)
    if (typeof type === "string") mediaTypes.add(type.toLowerCase());
  return {
    statusClasses: [...statusClasses].sort(),
    mediaTypes: [...mediaTypes],
  };
}

function serverPathsOf(doc: Record<string, unknown>, docUrl: string): string[] {
  if (typeof doc.basePath === "string") return [doc.basePath];
  if (!Array.isArray(doc.servers)) return [];
  const out: string[] = [];
  for (const server of doc.servers.slice(0, 10)) {
    if (!isRecord(server) || typeof server.url !== "string") continue;
    // A templated server URL ({region}) names no single place to ask.
    if (server.url.includes("{")) continue;
    try {
      const url = new URL(server.url, docUrl);
      if (url.origin === new URL(docUrl).origin) out.push(url.pathname);
    } catch {
      continue;
    }
  }
  return out;
}

/** The document in `body`, or null when it is not an OpenAPI or Swagger one. */
export function parseOpenApi(
  body: string,
  url: string,
): OpenApiDocument | null {
  const doc = parseJson(body);
  if (!isRecord(doc) || !isRecord(doc.info) || !isRecord(doc.paths))
    return null;
  const raw = typeof doc.openapi === "string" ? doc.openapi : doc.swagger;
  if (typeof raw !== "string" || !VERSION.test(raw)) return null;
  const version = `${doc.openapi ? "OpenAPI" : "Swagger"} ${raw}`;

  const components = isRecord(doc.components) ? doc.components : {};
  const schemeTable = isRecord(components.securitySchemes)
    ? components.securitySchemes
    : isRecord(doc.securityDefinitions)
      ? doc.securityDefinitions
      : {};
  const schemes = Object.entries(schemeTable)
    .slice(0, 10)
    .map(([name, s]) => {
      if (!isRecord(s)) return name;
      if (s.type === "apiKey" && typeof s.name === "string")
        return `${name} (API key in ${String(s.in)} ${s.name})`;
      if (s.type === "http" && typeof s.scheme === "string")
        return `${name} (HTTP ${s.scheme})`;
      return `${name} (${String(s.type)})`;
    });

  const serverPaths = serverPathsOf(doc, url);
  const base = (serverPaths[0] ?? "").replace(/\/+$/, "");
  // Servers listed, none of them here: the operations live elsewhere, and
  // asking this origin for them would only report a mismatch that is not one.
  const servedElsewhere =
    Array.isArray(doc.servers) &&
    doc.servers.length > 0 &&
    serverPaths.length === 0;
  const globalSecurity = hasRequirement(doc.security);
  let declaresSecurity = globalSecurity;
  const publicGetPaths: string[] = [];
  const operations: OpenApiOperation[] = [];
  for (const [path, item] of Object.entries(doc.paths).slice(0, 5000)) {
    if (!isRecord(item) || !path.startsWith("/")) continue;
    for (const method of ["get", "put", "post", "patch", "delete"]) {
      if (isRecord(item[method]) && hasRequirement(item[method].security))
        declaresSecurity = true;
    }
    const get = item.get;
    if (!isRecord(get)) continue;
    const secured =
      get.security !== undefined
        ? hasRequirement(get.security)
        : globalSecurity;
    if (secured) continue;
    publicGetPaths.push(`${base}${path}`);
    const params = [
      ...(Array.isArray(item.parameters) ? item.parameters : []),
      ...(Array.isArray(get.parameters) ? get.parameters : []),
    ];
    const needsInput =
      path.includes("{") ||
      params.some(
        // A $ref parameter may be required, and a request without it says
        // nothing about the document.
        (p) =>
          isRecord(p) &&
          ("$ref" in p || p.required === true || p.in === "path"),
      );
    if (needsInput || servedElsewhere) continue;
    operations.push({
      path,
      url: `${base}${path}`,
      ...declaredResponses(get, doc),
    });
  }
  return {
    url,
    version,
    schemes,
    declaresSecurity: declaresSecurity || schemes.length > 0,
    publicGetPaths,
    operations,
    serverPaths,
  };
}

/** The operations to request: the first few, never the document's own path. */
export function operationsToMatch(doc: OpenApiDocument): OpenApiOperation[] {
  let docPath = "";
  try {
    docPath = new URL(doc.url).pathname;
  } catch {
    /* compare nothing */
  }
  return doc.operations
    .filter((op) => op.url !== docPath)
    .slice(0, MAX_MATCHED_OPERATIONS);
}

/**
 * Whether `answer` is what the document declares for `op`. A null answer is
 * one the probe runner held back because it looked like the site's own
 * not-found page, or one that never came.
 */
export function matchOperation(
  op: OpenApiOperation,
  answer: ApiAnswer | null,
  status: number | null,
): OperationMatch {
  const base = { path: op.path, url: op.url, status };
  if (!answer)
    return {
      ...base,
      contentType: "",
      matches: false,
      why:
        status === null
          ? "no answer"
          : `answered ${status} like a path that does not exist`,
    };
  const contentType = mediaTypeOf(answer.headers);
  const cls = Math.floor(answer.status / 100);
  if (op.statusClasses.length > 0 && !op.statusClasses.includes(cls))
    return {
      ...base,
      status: answer.status,
      contentType,
      matches: false,
      why: `answered ${answer.status}, the document declares ${op.statusClasses.map((c) => `${c}xx`).join(" or ")}`,
    };
  if (
    cls === 2 &&
    op.mediaTypes.length > 0 &&
    !op.mediaTypes.includes(contentType) &&
    !op.mediaTypes.includes("*/*")
  )
    return {
      ...base,
      status: answer.status,
      contentType,
      matches: false,
      why: `served ${contentType || "no content type"}, the document declares ${op.mediaTypes.join(" or ")}`,
    };
  return {
    ...base,
    status: answer.status,
    contentType,
    matches: true,
    why: `answered ${answer.status}${contentType ? ` ${contentType}` : ""} as declared`,
  };
}
