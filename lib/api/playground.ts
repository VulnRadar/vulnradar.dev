// Pure helpers for the API playground (app/docs/api/playground). Kept apart
// from the page so the request-building and example logic can be unit-tested
// without rendering React or hitting the network.

import type { OperationAuth } from "@/lib/api/code-samples";

/** Replace `{name}` segments in an OpenAPI path with the caller's values. */
export function substitutePathParams(
  path: string,
  params: Record<string, string>,
): string {
  return path.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const v = params[name];
    return v ? encodeURIComponent(v) : `{${name}}`;
  });
}

/** Build the full request URL from a base, an OpenAPI path, and params. */
export function buildRequestUrl(
  baseUrl: string,
  path: string,
  pathParams: Record<string, string>,
  queryParams: Record<string, string>,
): string {
  const base = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  const withPath = substitutePathParams(path, pathParams);
  const qs = Object.entries(queryParams)
    .filter(([, v]) => v !== "" && v != null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return `${base}${withPath}${qs ? `?${qs}` : ""}`;
}

/** The `{name}` path parameters declared in an OpenAPI path template. */
export function pathParamNames(path: string): string[] {
  return [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
}

type Json = unknown;

/**
 * Resolve a possibly-relative server URL (the spec's `/api/v3`) against the
 * page's origin. fetch() takes either, but a code sample with a relative URL
 * cannot be run by anyone who copies it.
 */
export function absoluteBaseUrl(base: string, origin: string): string {
  try {
    return new URL(base, origin).href.replace(/\/$/, "");
  } catch {
    return base;
  }
}

/**
 * Who can call an operation, read off its `security` list. An empty list is a
 * public operation; a list with no `apiKey` alternative (only the cookie) is
 * session only, which is what every operation the web app owns advertises. An
 * operation with no `security` of its own inherits the document's.
 */
export function operationAuth(
  operation: Json,
  documentSecurity: Json = [],
): OperationAuth {
  const own = (operation as { security?: unknown } | null)?.security;
  const list = Array.isArray(own)
    ? own
    : Array.isArray(documentSecurity)
      ? documentSecurity
      : [];
  if (list.length === 0) return "public";
  const acceptsKey = list.some(
    (alt) => alt && typeof alt === "object" && "apiKey" in alt,
  );
  return acceptsKey ? "key" : "session";
}

/**
 * A body is sent when the spec declares one for the operation, whatever the
 * verb: DELETE /teams and DELETE /webhooks take a JSON body, so a rule keyed on
 * the method dropped it. GET never has one.
 */
export function hasRequestBody(method: string, declared: boolean): boolean {
  return declared && method.toLowerCase() !== "get";
}

/**
 * The id a "Try it" link carries in `?op=`: the method, then the path with
 * `{name}` read as `name`, joined with dashes (`get-history-id-report`). The
 * reference's cards use the same words, but some of them leave the parameter
 * out (`post-keys-rotate` for `/keys/{id}/rotate`), so `dropParams` builds
 * that spelling too.
 */
export function operationSlug(
  method: string,
  path: string,
  dropParams = false,
): string {
  const segments = path
    .split("/")
    .filter(Boolean)
    .filter((seg) => !(dropParams && /^\{[^}]+\}$/.test(seg)))
    .map((seg) => seg.replace(/[{}]/g, ""));
  return [method.toLowerCase(), ...segments].join("-");
}

/** The operation `?op=` names: an exact slug first, then the parameter-less
 *  spelling when exactly one operation has it. */
export function findOperationBySlug<T extends { method: string; path: string }>(
  ops: readonly T[],
  wanted: string | null | undefined,
): T | undefined {
  if (!wanted) return undefined;
  const id = wanted.trim().toLowerCase();
  const exact = ops.find((op) => operationSlug(op.method, op.path) === id);
  if (exact) return exact;
  const loose = ops.filter(
    (op) => operationSlug(op.method, op.path, true) === id,
  );
  return loose.length === 1 ? loose[0] : undefined;
}

/** Follow a local `#/components/...` $ref within the spec. Returns undefined
 *  for a non-local or unresolvable ref. */
export function resolveRef(spec: Json, ref: string): Json {
  if (typeof ref !== "string" || !ref.startsWith("#/")) return undefined;
  let node: Json = spec;
  for (const seg of ref.slice(2).split("/")) {
    if (node && typeof node === "object") {
      node = (node as Record<string, Json>)[seg];
    } else {
      return undefined;
    }
  }
  return node;
}

/**
 * Example instance for a JSON Schema (resolving one $ref layer at a time),
 * used to prefill a request-body editor. The prefill is a body someone may
 * send as it stands, and sending can cost a scan, so it is the smallest valid
 * one: a property is written only when it is required, carries a `default`,
 * or carries an `example`; everything else is left for the developer to add.
 * Two exceptions follow from the same rule. An optional boolean never takes its
 * value from `example`, because those mark an opt-in switch (`portScan`) and an
 * example of `true` would turn it on for a request that then needs a verified
 * domain. And `teamId` and `teamIds` are one field in two spellings, so a body
 * never carries both. Guards against $ref cycles with a depth cap.
 */
export function buildExample(spec: Json, schema: Json, depth = 0): Json {
  if (!schema || typeof schema !== "object" || depth > 8) return null;
  const s = schema as Record<string, Json>;

  if (typeof s.$ref === "string") {
    return buildExample(spec, resolveRef(spec, s.$ref), depth + 1);
  }
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;

  // Composition. Neither of these carries `type` or `properties`, so without
  // handling them the switch below falls through to `default: null` and the
  // editor prefills the literal `null` for the whole body: a prefilled body
  // that looks like a valid request, is not, and costs the developer a real
  // scan to discover.
  //
  // allOf: merge every branch, later branches winning, which is what the
  // keyword means for the object case this spec uses it for.
  if (Array.isArray(s.allOf)) {
    const merged: Record<string, Json> = {};
    for (const branch of s.allOf as Json[]) {
      const part = buildExample(spec, branch, depth + 1);
      if (part && typeof part === "object" && !Array.isArray(part)) {
        Object.assign(merged, part);
      }
    }
    return withoutDuplicateTeamField(merged);
  }
  // oneOf/anyOf: an example can only be one of them, so take the first. For a
  // discriminated union that is the primary variant, which is the one a
  // developer most likely wants prefilled.
  const variants = (s.oneOf ?? s.anyOf) as Json[] | undefined;
  if (Array.isArray(variants) && variants.length > 0) {
    return buildExample(spec, variants[0], depth + 1);
  }

  if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0];

  switch (s.type) {
    case "object": {
      const props = (s.properties as Record<string, Json>) || {};
      const required = new Set(Array.isArray(s.required) ? s.required : []);
      const out: Record<string, Json> = {};
      for (const [key, propSchema] of Object.entries(props)) {
        if (required.has(key) || isPrefilledWhenOptional(spec, propSchema)) {
          out[key] = buildExample(spec, propSchema, depth + 1);
        }
      }
      return withoutDuplicateTeamField(out);
    }
    case "array":
      return s.items ? [buildExample(spec, s.items, depth + 1)] : [];
    case "integer":
    case "number":
      return 0;
    case "boolean":
      return false;
    case "string":
      return "";
    default:
      return null;
  }
}

function isPrefilledWhenOptional(spec: Json, propSchema: Json): boolean {
  const resolved =
    propSchema && typeof propSchema === "object" && "$ref" in propSchema
      ? resolveRef(spec, (propSchema as { $ref: string }).$ref)
      : propSchema;
  if (!resolved || typeof resolved !== "object") return false;
  const p = resolved as Record<string, Json>;
  if (p.default !== undefined) return true;
  return p.example !== undefined && p.type !== "boolean";
}

function withoutDuplicateTeamField(obj: Record<string, Json>) {
  if ("teamId" in obj && "teamIds" in obj) delete obj.teamId;
  return obj;
}
