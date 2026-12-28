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
import { linkWithRel, readOpenApi } from "../openapi-doc";
import type { ApiAnswer } from "./items";

export const OPENAPI_WELL_KNOWN_PATHS = [
  "/openapi.json",
  "/swagger.json",
  "/v3/api-docs",
  "/.well-known/openapi.json",
] as const;

export const MAX_MATCHED_OPERATIONS = 5;

/** The most of a document the pass asks for, through the runner's Range. */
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

function mediaTypeOf(headers: Headers): string {
  return (headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
}

/** The RFC 8631 link to the API's description. */
export const describedByLink = (headers: Headers, base: string) =>
  linkWithRel(headers, ["service-desc", "describedby"], base);

const hasRequirement = (security: unknown): boolean =>
  Array.isArray(security) &&
  security.some((req) => isRecord(req) && Object.keys(req).length > 0);

/** At most this many of an operation's `produces` types are read. */
const MAX_MEDIA_TYPES = 50;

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
  for (const type of produces.slice(0, MAX_MEDIA_TYPES))
    if (typeof type === "string") mediaTypes.add(type.toLowerCase());
  return {
    statusClasses: [...statusClasses].sort(),
    mediaTypes: [...mediaTypes],
  };
}

/** The paths of the servers listed on this document's own origin. */
function serverPathsOf(servers: unknown, docUrl: string): string[] {
  if (!Array.isArray(servers)) return [];
  const out: string[] = [];
  for (const server of servers.slice(0, 10)) {
    if (!isRecord(server) || typeof server.url !== "string") continue;
    if (server.url.length > 2048) continue; // Longer than any real address.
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

interface Served {
  paths: string[];
  /** What an operation's path is appended to. */
  base: string;
  /**
   * Servers listed, none of them here: the operations live elsewhere, and
   * asking this origin for them would only report a mismatch that is not one.
   */
  elsewhere: boolean;
}

function servedAt(servers: unknown, docUrl: string): Served {
  const paths = serverPathsOf(servers, docUrl);
  return {
    paths,
    base: (paths[0] ?? "").replace(/(?<!\/)\/+$/, ""),
    elsewhere:
      Array.isArray(servers) && servers.length > 0 && paths.length === 0,
  };
}

/** The document in `body`, or null when it is not an OpenAPI or Swagger one. */
export function parseOpenApi(
  body: string,
  url: string,
): OpenApiDocument | null {
  const parsed = readOpenApi(body);
  if (!parsed) return null;
  const { doc, version } = parsed;
  const schemes = Object.entries(parsed.schemes)
    .slice(0, 10)
    .map(([name, s]) => {
      if (!isRecord(s)) return name;
      if (s.type === "apiKey" && typeof s.name === "string")
        return `${name} (API key in ${String(s.in)} ${s.name})`;
      if (s.type === "http" && typeof s.scheme === "string")
        return `${name} (HTTP ${s.scheme})`;
      return `${name} (${String(s.type)})`;
    });

  // Swagger 2.0 writes its one server as a basePath.
  const documentServer = servedAt(
    typeof doc.basePath === "string"
      ? [{ url: doc.basePath || "/" }]
      : doc.servers,
    url,
  );
  const globalSecurity = hasRequirement(doc.security);
  let declaresSecurity = globalSecurity;
  const publicGetPaths: string[] = [];
  const operations: OpenApiOperation[] = [];
  for (const { method, path, op: get, item } of parsed.operations) {
    if (!path.startsWith("/")) continue;
    if (hasRequirement(get.security)) declaresSecurity = true;
    if (method !== "get") continue;
    const secured =
      get.security !== undefined
        ? hasRequirement(get.security)
        : globalSecurity;
    if (secured) continue;
    // An operation's own servers, or its path's, replace the document's.
    const own = get.servers ?? item.servers;
    const { base, elsewhere } =
      own === undefined ? documentServer : servedAt(own, url);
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
    if (needsInput || elsewhere) continue;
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
    serverPaths: documentServer.paths,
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
