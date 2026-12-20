import { excerpt } from "../check-types";
import { stripProse } from "../_helpers";
import { extractRootDomain } from "../root-domain";
import type {
  CheckPack,
  PackPageCheck,
  PathProbeCheck,
  ProbeResponse,
} from "./types";

/**
 * Check pack: exposed API descriptions and endpoints.
 *
 * Page checks read the response the scan already fetched. Path probes ask for
 * the places an API description or its tooling is usually served, and fire on
 * the document or the tool itself, never on a status code: the probe runner
 * has already dropped any answer that matches the site's own not-found page.
 *
 * Dropped against what the scanner already has (the existing check wins):
 * GraphiQL, GraphQL Playground, Apollo Sandbox and the Hasura console on the
 * scanned page (api-graphql-ide-exposed), OpenAPI servers naming internal
 * hosts (api-openapi-server-url-leak), a Postman collection being served at
 * all (api-postman-collection-exposed), WSDL, WADL and OData $metadata on the
 * scanned page (api-soap-wsdl-publicly-accessible, api-wadl-document-exposed,
 * api-odata-metadata-document-exposed), error stack traces (error-disclosure).
 * The path probes below are the deeper versions: they report a document or a
 * tool at a path the scan was not pointed at, which those checks cannot see.
 */

/** Most of a JSON body worth parsing; a bigger document is not read. */
const MAX_JSON_CHARS = 2_000_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(body: string): unknown {
  if (body.length > MAX_JSON_CHARS) return null;
  const text = body.trimStart();
  if (text[0] !== "{" && text[0] !== "[") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function mediaType(response: ProbeResponse): string {
  return (response.headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
}

const OPENAPI_HTTP_METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
];

const INTERNAL_TAG =
  /^(?:internal|private|admin|administration|debug|backoffice|back-office|staff)$/i;
const INTERNAL_PATH =
  /^\/(?:api\/)?(?:v\d{1,3}\/)?(?:_?internal|admin|private)(?:\/|$)/i;

/** One operation an OpenAPI document marks as internal, for the evidence. */
function internalOperations(doc: Record<string, unknown>): {
  total: number;
  internal: string[];
} {
  const paths = isRecord(doc.paths) ? doc.paths : {};
  let total = 0;
  const internal: string[] = [];
  for (const path of Object.keys(paths).slice(0, 5000)) {
    const item = paths[path];
    if (!isRecord(item)) continue;
    for (const method of OPENAPI_HTTP_METHODS) {
      const op = item[method];
      if (!isRecord(op)) continue;
      total++;
      const tags = Array.isArray(op.tags)
        ? op.tags.filter((t): t is string => typeof t === "string")
        : [];
      const tag = tags.find((t) => INTERNAL_TAG.test(t));
      const reason =
        op["x-internal"] === true || item["x-internal"] === true
          ? "x-internal"
          : tag
            ? `tag ${tag}`
            : INTERNAL_PATH.test(path)
              ? "path prefix"
              : null;
      if (reason) internal.push(`${method.toUpperCase()} ${path} (${reason})`);
    }
  }
  return { total, internal };
}

const PLACEHOLDER_VALUE =
  /^(?:<[^>]{0,60}>|\[[^\]]{0,60}\]|your[-_ ]|xxx|\*{3}|token$|changeme|example|placeholder|insert|replace)/i;

/** A credential value a Postman author typed, not a {{variable}} or a placeholder. */
function literalCredential(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().replace(/^(?:bearer|basic|token)\s+/i, "");
  if (v.length < 12 || v.includes("{{") || /\s/.test(v)) return null;
  if (PLACEHOLDER_VALUE.test(v) || /^(.)\1+$/.test(v)) return null;
  return v;
}

const CREDENTIAL_HEADER =
  /^(?:authorization|proxy-authorization|x-api-key|api-key|x-auth-token|x-access-token)$/i;

interface PostmanFinding {
  request: string;
  where: string;
  length: number;
  jwt: boolean;
}

function postmanCredentials(doc: Record<string, unknown>): PostmanFinding[] {
  const found: PostmanFinding[] = [];
  let visited = 0;
  const addAuth = (auth: unknown, request: string): void => {
    if (!isRecord(auth) || typeof auth.type !== "string") return;
    const list = auth[auth.type];
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      if (!isRecord(entry) || !/^(?:token|value)$/i.test(String(entry.key)))
        continue;
      const v = literalCredential(entry.value);
      if (v)
        found.push({
          request,
          where: `${auth.type} auth`,
          length: v.length,
          jwt: /^eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*$/.test(v),
        });
    }
  };
  const walk = (node: unknown, depth: number): void => {
    if (!isRecord(node) || depth > 8 || ++visited > 5000) return;
    const name = typeof node.name === "string" ? node.name : "(unnamed)";
    const request = isRecord(node.request) ? node.request : null;
    if (request) {
      addAuth(request.auth, name);
      if (Array.isArray(request.header)) {
        for (const h of request.header) {
          if (!isRecord(h) || h.disabled === true) continue;
          if (typeof h.key !== "string" || !CREDENTIAL_HEADER.test(h.key))
            continue;
          const v = literalCredential(h.value);
          if (v)
            found.push({
              request: name,
              where: `${h.key} header`,
              length: v.length,
              jwt: /^eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*$/.test(v),
            });
        }
      }
    }
    addAuth(node.auth, name);
    if (Array.isArray(node.item))
      for (const child of node.item) walk(child, depth + 1);
  };
  addAuth(doc.auth, "(collection)");
  if (Array.isArray(doc.item)) for (const child of doc.item) walk(child, 0);
  return found;
}

const VERB = "(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ANY|ALL)";
const METHOD_AND_PATH = new RegExp(
  `^${VERB}(?:\\s{0,3}[|,]\\s{0,3}${VERB}){0,8}\\s{1,4}/\\S{0,200}$`,
  "i",
);
const METHOD_ONLY = new RegExp(`^${VERB}$`, "i");
const ROUTE_LIST_KEY =
  /^(?:routes?|endpoints?|available_?(?:routes|endpoints)|route_?table|registered_?routes)$/i;
const ROUTE_PATH_KEY = /^(?:path|uri|url|pattern|route|rule)$/i;

/** "GET /users" for an entry that states both a method and a path, else null. */
function routeOf(entry: unknown, key?: string): string | null {
  if (key !== undefined && key.length <= 240 && METHOD_AND_PATH.test(key))
    return key;
  if (typeof entry === "string") {
    return entry.length <= 240 && METHOD_AND_PATH.test(entry) ? entry : null;
  }
  if (!isRecord(entry)) return null;
  const path = Object.entries(entry).find(
    ([k, v]) =>
      ROUTE_PATH_KEY.test(k) && typeof v === "string" && v.startsWith("/"),
  )?.[1] as string | undefined;
  if (!path) return null;
  const raw = entry.method ?? entry.methods ?? entry.verb;
  const methods = (Array.isArray(raw) ? raw : [raw]).filter(
    (m): m is string => typeof m === "string" && METHOD_ONLY.test(m),
  );
  return methods.length > 0
    ? `${methods.map((m) => m.toUpperCase()).join("|")} ${path.slice(0, 200)}`
    : null;
}

function routeTable(doc: unknown): string[] {
  const containers: unknown[] = [];
  if (Array.isArray(doc)) containers.push(doc);
  else if (isRecord(doc)) {
    for (const [k, v] of Object.entries(doc))
      if (ROUTE_LIST_KEY.test(k)) containers.push(v);
  }
  const routes = new Set<string>();
  for (const container of containers) {
    const entries: [unknown, string | undefined][] = Array.isArray(container)
      ? container.slice(0, 2000).map((e) => [e, undefined])
      : isRecord(container)
        ? Object.entries(container)
            .slice(0, 2000)
            .map(([k, v]) => [v, k])
        : [];
    for (const [entry, key] of entries) {
      const route = routeOf(entry, key);
      if (route) routes.add(route);
    }
  }
  return [...routes];
}

const REST_FRAMEWORK_ASSET = /\/rest_framework\/(?:css|js|img|docs)\//;

const API_DOC_NOTE = "Read from the API description the site itself serves.";
const TOOL_NOTE =
  "The scanner requested the path and recognised the tool's own page in the answer.";

const pageChecks: readonly PackPageCheck[] = [
  {
    id: "api-openapi-internal-operations-listed",
    title: "OpenAPI document lists internal or admin operations",
    category: "api",
    severity: "low",
    method: "body-pattern",
    needs: ["body"],
    evidenceClass: "observed",
    evidenceNote: API_DOC_NOTE,
    description:
      "The OpenAPI or Swagger document served here marks some of its operations as internal, admin or private.",
    riskImpact:
      "Whoever reads the document learns the names, parameters and request shapes of operations the team did not mean for outsiders, which turns finding them into copying a path from a file.",
    explanation:
      "The document was parsed as JSON and its operations read. Each one listed was marked internal by an x-internal flag, by an internal, private, admin, debug or staff tag, or by an /internal/ or /admin/ path prefix. A public API reference that documents its own admin area is a choice, but a spec generated from the code is usually published with everything the framework found, and the internal routes in it are real routes. This check reports what the document says and cannot tell whether those routes check the caller, so the rating is low.",
    fixSteps: [
      "Generate the public document from an allow-list of operations, not from every route the framework registered.",
      "Keep internal and admin operations in a second document served only inside the network or behind login.",
      "Check that each operation listed as internal enforces authentication and authorisation on the server, whatever the document says.",
    ],
    codeExamples: [
      {
        label: "Hide internal operations from the generated document (FastAPI)",
        language: "python",
        code: '@app.get("/internal/reindex", include_in_schema=False)\nasync def reindex(): ...',
      },
      {
        label: "springdoc: group only the public API",
        language: "yaml",
        code: "springdoc:\n  group-configs:\n    - group: public\n      paths-to-match: /api/v1/**\n      paths-to-exclude: /api/v1/admin/**",
      },
    ],
    references: [
      "https://spec.openapis.org/oas/latest.html",
      "https://owasp.org/API-Security/editions/2023/en/0xa9-improper-inventory-management/",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    owasp: "A05:2021",
    seoDescription:
      "Finds an OpenAPI or Swagger document that lists operations flagged internal, private or admin, and what to remove from it.",
    run(ctx) {
      if (ctx.body.indexOf('"paths"') === -1) return null;
      const doc = parseJson(ctx.body);
      if (!isRecord(doc) || !isRecord(doc.paths)) return null;
      const versioned =
        (typeof doc.openapi === "string" && doc.openapi.startsWith("3.")) ||
        doc.swagger === "2.0";
      if (!versioned) return null;
      const { total, internal } = internalOperations(doc);
      if (internal.length === 0) return null;
      const shown = internal.slice(0, 3);
      return {
        evidence: `${ctx.url} is an OpenAPI document and ${internal.length} of its ${total} operations are marked internal or admin: ${shown.join("; ")}${internal.length > shown.length ? "; and more" : ""}.`,
        excerpts: shown.map((s) => excerpt("operation", s)),
      };
    },
  },
  {
    id: "api-postman-collection-literal-credential",
    title: "Postman collection carries a literal credential",
    category: "api",
    severity: "medium",
    method: "body-pattern",
    needs: ["body"],
    evidenceClass: "inferred",
    confidence: 70,
    evidenceNote:
      "A literal value sits where a Postman variable would, but the scanner cannot tell a live token from a leftover sample.",
    description:
      "A Postman collection served here has a request whose bearer token, API key or Authorization header is typed in, not a {{variable}}.",
    riskImpact:
      "If the value is live, anyone who downloads the collection can call the API as whoever the token belongs to, with every saved request next to it to show how.",
    explanation:
      "The collection was parsed and every request, folder and the collection itself were read for authorisation settings. A value counts only when it is at least 12 characters, has no {{variable}} in it and is not an obvious placeholder such as <token> or YOUR_TOKEN. The value is never shown in the finding, only which request carries it and how long it is. Collections are exported from the app while someone is testing, so a pasted token is common and often stays valid long after. The rating is medium because the scanner cannot tell a live token from a sample; a live one would be high.",
    fixSteps: [
      "Revoke the token or key named in the collection now, then issue a new one.",
      "Take the collection off the public path. Share it through a Postman workspace instead of a file on the web server.",
      "Replace every typed credential with a variable such as {{token}}, keep the value in an environment that is not exported, and export again.",
    ],
    codeExamples: [
      {
        label: "Authorization from a variable, not a value",
        language: "json",
        code: '{ "key": "Authorization", "value": "Bearer {{access_token}}", "type": "text" }',
      },
    ],
    references: [
      "https://learning.postman.com/docs/sending-requests/variables/variables/",
      "https://cwe.mitre.org/data/definitions/798.html",
      "https://owasp.org/Top10/A07_2021-Identification_and_Authentication_Failures/",
    ],
    cwe: "CWE-798",
    owasp: "A07:2021",
    seoDescription:
      "Finds a public Postman collection export with a bearer token, API key or Authorization header typed into a request.",
    run(ctx) {
      if (ctx.body.indexOf('"schema"') === -1) return null;
      const doc = parseJson(ctx.body);
      if (!isRecord(doc) || !isRecord(doc.info)) return null;
      const schema = doc.info.schema;
      if (
        typeof schema !== "string" ||
        !/schema\.(?:getpostman|postman)\.com\/json\/collection\//.test(schema)
      )
        return null;
      const found = postmanCredentials(doc);
      if (found.length === 0) return null;
      const shown = found.slice(0, 3);
      return {
        evidence: `${ctx.url} is a Postman collection with ${found.length} typed credential${found.length === 1 ? "" : "s"}: ${shown.map((f) => `"${f.request}" has a ${f.length}-character value in its ${f.where}`).join("; ")}.`,
        excerpts: shown.map((f) =>
          excerpt(
            "request",
            `${f.request}: ${f.where}, ${f.length} characters`,
          ),
        ),
        confidence: found.some((f) => f.jwt) ? 78 : undefined,
      };
    },
  },
  {
    id: "api-route-table-in-json-response",
    title: "JSON response lists the API's routes with their methods",
    category: "api",
    severity: "low",
    method: "body-pattern",
    needs: ["body"],
    evidenceClass: "observed",
    evidenceNote: "Read from the JSON the site itself returned.",
    description:
      "A JSON response names at least three routes together with the HTTP methods they answer.",
    riskImpact:
      "A map of every route, including the ones no page links to, saves an attacker the guessing and points them at the admin and debug routes first.",
    explanation:
      "The body was parsed as JSON and read for a routes, endpoints or available_routes list (or a top-level list) whose entries state both a method and a path, such as GET /users/:id, or an object with a method and a path field. Three of those had to be there. A root document that only links to resources by name or URL, the way many public APIs describe themselves, has no methods and does not match. This check cannot see whether the routes need a login, so the rating is low.",
    fixSteps: [
      "Stop returning the router's own list from the not-found handler or the root route.",
      "If a route listing is wanted, serve it only in development or behind authentication.",
      "Answer unknown routes with a short error body and no list.",
    ],
    codeExamples: [
      {
        label: "Not-found handler without a route list (Express)",
        language: "javascript",
        code: 'app.use((req, res) => {\n  res.status(404).json({ error: "not_found" });\n});',
      },
    ],
    references: [
      "https://cwe.mitre.org/data/definitions/200.html",
      "https://owasp.org/API-Security/editions/2023/en/0xa9-improper-inventory-management/",
      "https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html",
    ],
    cwe: "CWE-200",
    owasp: "A05:2021",
    seoDescription:
      "Finds a JSON response that dumps the API's route table, methods and paths included, often from a not-found handler.",
    run(ctx) {
      const routes = routeTable(parseJson(ctx.body));
      if (routes.length < 3) return null;
      const shown = routes.slice(0, 4);
      return {
        evidence: `${ctx.url} returns a JSON list of ${routes.length} routes with their methods: ${shown.join(", ")}${routes.length > shown.length ? ", and more" : ""}.`,
        excerpts: shown.map((r) => excerpt("route", r)),
      };
    },
  },
  {
    id: "api-django-rest-framework-browsable-api",
    title: "Django REST framework browsable API served",
    category: "api",
    severity: "low",
    method: "dom-structure",
    needs: ["html"],
    evidenceClass: "observed",
    evidenceNote:
      "Read from the page's stylesheet and script references, which load Django REST framework's own files.",
    description:
      "The page loads Django REST framework's browsable API stylesheet or script, so the framework's HTML renderer is on for this endpoint.",
    riskImpact:
      "The browsable API draws a form for every method the endpoint allows and links to the rest of the API, which gives anyone who opens it a ready-made client for the endpoint.",
    explanation:
      "The page links an asset under rest_framework/css, js, img or docs, which only the framework's browsable API and its schema docs page load. The check reads the page's link and script elements, not its text, so an article that mentions the framework does not match. The HTML renderer does not widen what a caller may do, but it is a development convenience that is easy to leave on, and the forms it draws make probing the endpoint easier.",
    fixSteps: [
      "Remove BrowsableAPIRenderer from DEFAULT_RENDERER_CLASSES in production, leaving JSONRenderer.",
      "Keep it for local development only, selected by an environment setting.",
      "Confirm each endpoint still enforces its permission classes, since the browsable API shows what an anonymous caller may try.",
    ],
    codeExamples: [
      {
        label: "JSON only in production (settings.py)",
        language: "python",
        code: 'REST_FRAMEWORK = {\n    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],\n}',
      },
    ],
    references: [
      "https://www.django-rest-framework.org/topics/browsable-api/",
      "https://www.django-rest-framework.org/api-guide/renderers/",
      "https://cwe.mitre.org/data/definitions/489.html",
    ],
    cwe: "CWE-489",
    owasp: "A05:2021",
    seoDescription:
      "Finds a Django REST framework browsable API left on in production, recognised by the framework's own CSS and script files.",
    run(ctx) {
      const refs = [
        ...ctx.stylesheets.map((s) => s.resolved ?? s.href),
        ...ctx.scripts.map((s) => s.resolved ?? s.src ?? ""),
      ];
      const asset = refs.find((u) => REST_FRAMEWORK_ASSET.test(u));
      if (!asset) return null;
      return {
        evidence: `${ctx.url} loads ${asset}, a file of Django REST framework's browsable API.`,
        excerpts: [excerpt("asset", asset)],
      };
    },
  },
];

/** The marker a GraphQL tool's page carries, and what it is called. */
const GRAPHQL_IDE_MARKERS: readonly (readonly [RegExp, string, boolean])[] = [
  [/<title>\s*GraphiQL/i, "GraphiQL", true],
  [
    /graphiql(?:\.min)?\.(?:js|css)\b|\bGraphiQL\.createFetcher\b/i,
    "GraphiQL",
    false,
  ],
  [/<title>\s*GraphQL Playground/i, "GraphQL Playground", true],
  [
    /graphql-playground[\w-]{0,20}\.(?:js|css)\b|\bGraphQLPlayground\.init\b/i,
    "GraphQL Playground",
    false,
  ],
  [/<title>\s*Altair GraphQL/i, "Altair GraphQL Client", true],
  [/\baltair-static\b|\baltair\.min\.js\b/i, "Altair GraphQL Client", false],
  [
    /graphql-voyager[\w-]{0,20}\.(?:js|css)\b|\bGraphQLVoyager\.init\b/i,
    "GraphQL Voyager",
    false,
  ],
  [
    /embeddable-sandbox[\w.-]{0,20}\.js\b|\bApolloServerPluginLandingPage\b/i,
    "Apollo Sandbox",
    false,
  ],
];

const API_DOC_UI_MARKERS: readonly (readonly [RegExp, string, boolean])[] = [
  [/<title>\s*Swagger UI/i, "Swagger UI", true],
  [
    /\bSwaggerUIBundle\s*\(|swagger-ui(?:-bundle|-standalone-preset)?(?:\.min)?\.(?:js|css)\b/i,
    "Swagger UI",
    false,
  ],
  [/<redoc\b|\bredoc(?:\.standalone)?(?:\.min)?\.js\b/i, "ReDoc", false],
  [/<rapi-doc\b|\brapidoc(?:-min)?\.js\b/i, "RapiDoc", false],
];

const TOOL_TARGET =
  /\b(?:initialEndpoint|endpoint|graphqlUrl|spec-?url|url)\s*[:=]\s*["'](https?:\/\/[^"'\s]{1,300})["']/gi;

/**
 * The tool a page of markup is, or null. A page that names the tool in prose
 * does not count (the title is read as text, every other marker only in
 * script and stylesheet references), and neither does one that embeds the
 * tool against a demo endpoint on another site: its own address is not the
 * thing exposed.
 */
function toolServed(
  response: ProbeResponse,
  markers: readonly (readonly [RegExp, string, boolean])[],
): string | null {
  if (mediaType(response) !== "text/html") return null;
  const code = stripProse(response.body);
  const hit = markers.find(([re, , inTitle]) =>
    re.test(inTitle ? response.body : code),
  );
  if (!hit) return null;
  const own = extractRootDomain(new URL(response.url).hostname);
  let targets = 0;
  let ownTargets = 0;
  for (const m of code.matchAll(TOOL_TARGET)) {
    if (++targets > 20) break;
    try {
      if (extractRootDomain(new URL(m[1]!).hostname) === own) ownTargets++;
    } catch {
      /* not a URL: not a target */
    }
  }
  return targets > 0 && ownTargets === 0 ? null : hit[1];
}

const OPENAPI_VERSION =
  /"(?:openapi\s*"\s*:\s*"3\.\d{1,2}(?:\.\d{1,2})?|swagger\s*"\s*:\s*"2\.0)"/;
const OPENAPI_TITLE = /"title"\s*:\s*"([^"\\]{1,80})"/;
const WSDL_ROOT = /<(?:[\w-]{1,20}:)?(?:definitions|description)\b/;
const WSDL_OPERATION =
  /<(?:[\w-]{1,20}:)?operation\s{1,4}name="([\w.-]{1,80})"/g;
const WADL_NAMESPACE =
  /xmlns(?::[\w-]{1,20})?="http:\/\/wadl\.dev\.java\.net\/2009\/02"/;
const WADL_RESOURCE =
  /<(?:[\w-]{1,20}:)?resource\s{1,4}[^>]{0,300}path="([^"]{1,120})"/g;
const ODATA_EDMX =
  /<(?:[\w-]{1,20}:)?Edmx\b[^>]{0,500}(?:docs\.oasis-open\.org\/odata\/ns\/edmx|schemas\.microsoft\.com\/ado\/2007\/06\/edmx)/;
const ODATA_ENTITY_SET = /<EntitySet\s{1,4}Name="([\w.-]{1,80})"/g;
const SDL_QUERY = /^[ \t]*type\s+Query\s*(?:implements\s+[\w\s&]{1,80})?\{/m;
const SDL_SUPPORT =
  /^[ \t]*(?:type\s+Mutation\s*\{|schema\s*\{|input\s+\w{1,60}\s*\{|enum\s+\w{1,60}\s*\{)/m;
const HAL_BROWSER_TITLE =
  /<title>\s*(?:The )?HAL (?:Browser|Explorer)\s*<\/title>/i;
const SPRING_PROFILE_LINK = /\/profile\/[\w-]{1,80}$/;

/** A WSDL 1.1 or 2.0 root element, read from its opening tag alone. */
function isWsdl(head: string): boolean {
  const root = WSDL_ROOT.exec(head);
  if (!root) return false;
  const tag = head.slice(root.index, head.indexOf(">", root.index) + 1);
  return (
    tag.includes("schemas.xmlsoap.org/wsdl/") ||
    tag.includes("www.w3.org/ns/wsdl")
  );
}

function names(re: RegExp, body: string, limit = 400): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(re)) {
    if (!out.includes(m[1]!)) out.push(m[1]!);
    if (out.length >= limit) break;
  }
  return out;
}

const listed = (items: string[], n = 3): string =>
  `${items.slice(0, n).join(", ")}${items.length > n ? ", and more" : ""}`;

const API_DOC = {
  category: "api",
  owasp: "A05:2021",
} as const;

const pathProbes: readonly PathProbeCheck[] = [
  {
    id: "api-openapi-document-at-well-known-path",
    title: "OpenAPI document served at a well-known path",
    ...API_DOC,
    severity: "low",
    evidenceClass: "proof",
    evidenceNote:
      "The scanner fetched the document and it is the API description itself.",
    description:
      "An OpenAPI or Swagger JSON document answers at a path frameworks use by default, such as /openapi.json or /v3/api-docs.",
    riskImpact:
      "The document is the API's full contract: every path, parameter, request body and response shape, including operations no page links to.",
    explanation:
      "The scanner asked for the usual locations of a generated API description and one answered with JSON that declares an OpenAPI 3 or Swagger 2.0 version and an info block. A site that answered every path the same way is excluded before this check runs. Many APIs publish their description on purpose, so the rating is low; it rises in practice when the document lists internal operations or private servers, which api-openapi-internal-operations-listed and api-openapi-server-url-leak report when the scan lands on the document itself.",
    fixSteps: [
      "Decide whether the description is meant to be public. If not, turn off the endpoint in production or put it behind authentication.",
      "If it is public, publish a trimmed document that lists only the public operations.",
      "Serve any full description over an internal address only.",
    ],
    codeExamples: [
      {
        label: "Turn off the document in production (springdoc)",
        language: "yaml",
        code: "springdoc:\n  api-docs:\n    enabled: false",
      },
      {
        label: "Turn off the document in production (FastAPI)",
        language: "python",
        code: 'app = FastAPI(openapi_url=None if PRODUCTION else "/openapi.json")',
      },
    ],
    references: [
      "https://spec.openapis.org/oas/latest.html",
      "https://springdoc.org/#how-can-i-disable-the-springdoc-openapi-endpoints",
      "https://fastapi.tiangolo.com/tutorial/metadata/#docs-urls",
      "https://owasp.org/API-Security/editions/2023/en/0xa9-improper-inventory-management/",
    ],
    cwe: "CWE-200",
    dedupeGroup: "openapi-document-exposed",
    seoDescription:
      "Finds an OpenAPI or Swagger document served at /openapi.json, /swagger.json or /v3/api-docs and what to do about it.",
    paths: [
      "/openapi.json",
      "/swagger.json",
      "/v3/api-docs",
      "/v2/api-docs",
      "/api-docs",
    ],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200 || mediaType(response) === "text/html")
        return null;
      const body = response.body.trimStart();
      if (body[0] !== "{" || !OPENAPI_VERSION.test(body)) return null;
      if (body.indexOf('"info"') === -1) return null;
      const title = OPENAPI_TITLE.exec(body)?.[1];
      return {
        evidence: `${response.url} answers with an OpenAPI description${title ? ` titled "${title}"` : ""}.`,
        excerpts: [excerpt("document start", body.slice(0, 160))],
      };
    },
  },
  {
    id: "api-graphql-ide-path-served",
    dedupeGroup: "graphql-ide",
    title: "GraphQL IDE served at a well-known path",
    ...API_DOC,
    severity: "medium",
    evidenceClass: "observed",
    evidenceNote: TOOL_NOTE,
    description:
      "GraphiQL, GraphQL Playground, Altair, GraphQL Voyager or Apollo Sandbox is served at /graphiql, /playground, /altair or /voyager.",
    riskImpact:
      "The tool comes wired to this site's endpoint, so anyone can browse the schema, build queries and run them without writing a client.",
    explanation:
      "The scanner asked for the places these tools are mounted and one answered with its own page: the tool's title, or its script or stylesheet. The check does not match a page that only writes the tool's name, and it stays quiet when the page embeds the tool against an endpoint on another site, which is how documentation demos work. It does not send a query, so whether introspection answers is a separate, opt-in probe. Serving the IDE is a development setting that production rarely needs.",
    fixSteps: [
      "Turn the IDE off in production. Most servers have one switch for it.",
      "If a public playground is wanted, point it at a separate endpoint with its own limits.",
      "Disable introspection in production as well, so the schema is not one query away.",
    ],
    codeExamples: [
      {
        label: "Apollo Server: no landing page in production",
        language: "javascript",
        code: "import { ApolloServerPluginLandingPageDisabled } from '@apollo/server/plugin/disabled';\nnew ApolloServer({ typeDefs, resolvers, plugins: [ApolloServerPluginLandingPageDisabled()] });",
      },
      {
        label: "graphql-http / Express: mount GraphiQL only outside production",
        language: "javascript",
        code: "if (process.env.NODE_ENV !== 'production') app.use('/graphiql', graphiqlHandler);",
      },
    ],
    references: [
      "https://graphql.org/learn/introspection/",
      "https://www.apollographql.com/docs/apollo-server/api/plugin/landing-pages",
      "https://cheatsheetseries.owasp.org/cheatsheets/GraphQL_Cheat_Sheet.html",
    ],
    cwe: "CWE-489",
    seoDescription:
      "Finds GraphiQL, GraphQL Playground, Altair, Voyager or Apollo Sandbox served at the paths they are usually mounted on.",
    paths: [
      "/graphiql",
      "/playground",
      "/graphql/playground",
      "/altair",
      "/voyager",
    ],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200) return null;
      const tool = toolServed(response, GRAPHQL_IDE_MARKERS);
      return tool
        ? { evidence: `${tool} is served at ${response.url}.` }
        : null;
    },
  },
  {
    id: "api-spring-data-rest-profile-exposed",
    title: "Spring Data REST profile document exposed",
    ...API_DOC,
    severity: "low",
    evidenceClass: "proof",
    evidenceNote:
      "The scanner fetched /profile and it is the HAL index of the repository descriptions itself.",
    description:
      "/profile answers with a HAL document that links to one description for every Spring Data repository the application exports.",
    riskImpact:
      "Each linked description names an entity, its fields and the operations on it, so the data model of the whole repository layer is readable, including repositories nothing else links to.",
    explanation:
      "Spring Data REST serves ALPS metadata under /profile. The scanner read the answer as JSON and required a self link ending in /profile and at least one link to /profile/<name>, which an ordinary user-profile route does not return. The document holds names and shapes, not records, so the rating is low; it matters most when repositories that were never meant to be exported are in the list.",
    fixSteps: [
      "Export only the repositories that should be reachable, with @RepositoryRestResource(exported = false) on the others.",
      "Put the profile and the repository endpoints behind authentication in the security configuration.",
      "Set a base path so the endpoints do not sit at the root: spring.data.rest.base-path.",
    ],
    codeExamples: [
      {
        label: "Do not export a repository",
        language: "java",
        code: "@RepositoryRestResource(exported = false)\ninterface AuditLogRepository extends JpaRepository<AuditLog, Long> {}",
      },
    ],
    references: [
      "https://docs.spring.io/spring-data/rest/reference/metadata.html",
      "https://datatracker.ietf.org/doc/html/draft-kelly-json-hal",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    seoDescription:
      "Finds the Spring Data REST /profile document, which lists a description for every exported repository and its fields.",
    paths: ["/profile"],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200 || !/json/.test(mediaType(response)))
        return null;
      const doc = parseJson(response.body);
      const links = isRecord(doc) && isRecord(doc._links) ? doc._links : null;
      if (!links) return null;
      const href = (v: unknown): string =>
        isRecord(v) && typeof v.href === "string"
          ? v.href.split("{")[0]!.replace(/\/$/, "")
          : "";
      if (!href(links.self).endsWith("/profile")) return null;
      const described = Object.entries(links)
        .filter(([k, v]) => k !== "self" && SPRING_PROFILE_LINK.test(href(v)))
        .map(([k]) => k);
      if (described.length === 0) return null;
      return {
        evidence: `${response.url} is a Spring Data REST profile linking ${described.length} repository description${described.length === 1 ? "" : "s"}: ${listed(described)}.`,
        excerpts: [excerpt("links", described.join(", "))],
      };
    },
  },
  {
    id: "api-swagger-ui-path-served",
    dedupeGroup: "api-docs-ui",
    title: "API documentation UI served at a well-known path",
    ...API_DOC,
    severity: "low",
    evidenceClass: "observed",
    evidenceNote: TOOL_NOTE,
    description:
      "Swagger UI, ReDoc or RapiDoc is served at a path such as /swagger-ui/index.html, /docs or /redoc.",
    riskImpact:
      "The page renders the whole API as a clickable reference and, with Swagger UI, a Try it out button that sends real requests to the API.",
    explanation:
      "The scanner asked for the usual mount points of an API documentation page and one answered with the tool's own title, script or stylesheet. Prose that names the tool does not match, and a page that points the tool at a demo spec on another site, such as the Petstore, is ignored. Public API references are common and often intended, so the rating is low.",
    fixSteps: [
      "Turn the documentation page off in production unless the API is meant to be public.",
      "If it is public, remove the Try it out button for production servers and list only public operations.",
      "Otherwise put the page behind authentication.",
    ],
    codeExamples: [
      {
        label: "FastAPI: no interactive docs in production",
        language: "python",
        code: "app = FastAPI(docs_url=None, redoc_url=None)",
      },
      {
        label: "springdoc: turn Swagger UI off",
        language: "yaml",
        code: "springdoc:\n  swagger-ui:\n    enabled: false",
      },
    ],
    references: [
      "https://swagger.io/docs/open-source-tools/swagger-ui/usage/configuration/",
      "https://fastapi.tiangolo.com/tutorial/metadata/#docs-urls",
      "https://owasp.org/API-Security/editions/2023/en/0xa9-improper-inventory-management/",
    ],
    cwe: "CWE-200",
    seoDescription:
      "Finds Swagger UI, ReDoc or RapiDoc served at /docs, /redoc or /swagger-ui/index.html, with how to switch each one off.",
    paths: [
      "/swagger-ui/index.html",
      "/swagger-ui.html",
      "/swagger/index.html",
      "/docs",
      "/redoc",
    ],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200) return null;
      const tool = toolServed(response, API_DOC_UI_MARKERS);
      return tool
        ? { evidence: `${tool} is served at ${response.url}.` }
        : null;
    },
  },
  {
    id: "api-swagger-resources-index-exposed",
    title: "Springfox swagger-resources index exposed",
    ...API_DOC,
    severity: "low",
    evidenceClass: "proof",
    evidenceNote:
      "The scanner fetched /swagger-resources and it is the list of the API's documents itself.",
    description:
      "/swagger-resources answers with a JSON list that names each API document the application publishes and where to fetch it.",
    riskImpact:
      "It points to every group's document, including groups that nothing links to, so the full API description is one more request away.",
    explanation:
      "Springfox and the Swagger UI it ships answer /swagger-resources with a list of entries that carry a name, a location or url and a swaggerVersion. The scanner required a JSON array with at least one entry of that shape. The list holds locations, not the contract itself, so the rating is low.",
    fixSteps: [
      "Disable Springfox or springdoc in production, or restrict /swagger-resources/** to authenticated users.",
      "Move to springdoc and turn the document endpoints off in the production profile.",
    ],
    codeExamples: [
      {
        label: "Block the endpoints in Spring Security",
        language: "java",
        code: 'http.authorizeHttpRequests(a -> a\n    .requestMatchers("/swagger-resources/**", "/v2/api-docs", "/v3/api-docs/**").hasRole("ADMIN"));',
      },
    ],
    references: [
      "https://springdoc.org/#migrating-from-springfox",
      "https://cwe.mitre.org/data/definitions/200.html",
      "https://owasp.org/API-Security/editions/2023/en/0xa9-improper-inventory-management/",
    ],
    cwe: "CWE-200",
    dedupeGroup: "openapi-document-exposed",
    seoDescription:
      "Finds the Springfox /swagger-resources index, which lists where each of the application's API documents is served.",
    paths: ["/swagger-resources"],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200 || !/json/.test(mediaType(response)))
        return null;
      const doc = parseJson(response.body);
      if (!Array.isArray(doc)) return null;
      const entries = doc
        .slice(0, 200)
        .filter(
          (e) =>
            isRecord(e) &&
            typeof e.name === "string" &&
            typeof e.swaggerVersion === "string" &&
            (typeof e.location === "string" || typeof e.url === "string"),
        ) as Record<string, string>[];
      if (entries.length === 0) return null;
      const where = entries.map((e) => `${e.name} at ${e.location ?? e.url}`);
      return {
        evidence: `${response.url} lists ${entries.length} API document${entries.length === 1 ? "" : "s"}: ${listed(where, 2)}.`,
        excerpts: [excerpt("entry", where[0]!)],
      };
    },
  },
  {
    id: "api-hal-browser-path-served",
    title: "HAL Browser served at a well-known path",
    ...API_DOC,
    severity: "low",
    evidenceClass: "observed",
    evidenceNote: TOOL_NOTE,
    description:
      "The HAL Browser or HAL Explorer, a page for clicking through a HAL API, is served at /browser/index.html or /explorer/index.html.",
    riskImpact:
      "The page walks the API link by link and sends GET, POST, PUT and DELETE requests from forms, so it is a ready-made client for every resource the root links to.",
    explanation:
      "Spring Data REST projects ship the HAL Browser as a convenience for development. The scanner asked for its two usual paths and required the tool's own page title in the answer, not a mention of it in text. The page alone grants nothing the API does not already, so the rating is low.",
    fixSteps: [
      "Remove the spring-data-rest-hal-explorer or hal-browser dependency from production builds.",
      "Or restrict /browser/** and /explorer/** to administrators.",
    ],
    codeExamples: [
      {
        label: "Keep the explorer in a development-only Maven profile",
        language: "xml",
        code: "<profile>\n  <id>dev</id>\n  <dependencies>\n    <dependency>\n      <groupId>org.springframework.data</groupId>\n      <artifactId>spring-data-rest-hal-explorer</artifactId>\n    </dependency>\n  </dependencies>\n</profile>",
      },
    ],
    references: [
      "https://docs.spring.io/spring-data/rest/reference/tools.html",
      "https://github.com/mikekelly/hal-browser",
      "https://cwe.mitre.org/data/definitions/489.html",
    ],
    cwe: "CWE-489",
    seoDescription:
      "Finds the HAL Browser or HAL Explorer served at /browser/index.html or /explorer/index.html, a client for the whole API.",
    paths: ["/browser/index.html", "/explorer/index.html"],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200 || mediaType(response) !== "text/html")
        return null;
      const title = HAL_BROWSER_TITLE.exec(response.body.slice(0, 8192));
      return title
        ? {
            evidence: `${/explorer/i.test(title[0]) ? "The HAL Explorer" : "The HAL Browser"} is served at ${response.url}.`,
          }
        : null;
    },
  },
  {
    id: "api-wsdl-document-at-service-path",
    dedupeGroup: "wsdl-document",
    title: "WSDL document served at a common service path",
    ...API_DOC,
    severity: "medium",
    evidenceClass: "proof",
    evidenceNote:
      "The scanner fetched the WSDL and it is the service description itself.",
    description:
      "A WSDL document answers at /?wsdl, /service?wsdl, /services?wsdl, /ws?wsdl or /Service.asmx?WSDL.",
    riskImpact:
      "The WSDL names every operation, its parameters and its endpoint, which is enough to build a working SOAP client or a request for each operation without reading any other documentation.",
    explanation:
      "The scanner asked for the places SOAP stacks publish their description and one answered with a WSDL: a definitions or description element in the WSDL namespace. The names of the operations it lists are in the evidence. It is the same exposure as api-soap-wsdl-publicly-accessible, found at a path the scan was not pointed at. Public SOAP services often publish the WSDL on purpose, so check that the operations are meant to be reachable.",
    fixSteps: [
      "Serve the WSDL only to the partners who need it: restrict it by network or authentication.",
      "Disable the ?wsdl handler in production if no client needs it.",
      "Make sure every operation listed enforces authentication on its own, since the description does not.",
    ],
    codeExamples: [
      {
        label: "ASP.NET: remove the documentation protocol",
        language: "xml",
        code: '<webServices>\n  <protocols>\n    <remove name="Documentation" />\n  </protocols>\n</webServices>',
      },
    ],
    references: [
      "https://www.w3.org/TR/wsdl/",
      "https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/12-API_Testing/",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    seoDescription:
      "Finds a WSDL service description served at /?wsdl, /service?wsdl or /Service.asmx?WSDL and the operations it lists.",
    paths: [
      "/?wsdl",
      "/service?wsdl",
      "/services?wsdl",
      "/ws?wsdl",
      "/Service.asmx?WSDL",
    ],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200 || mediaType(response) === "text/html")
        return null;
      const head = response.body.slice(0, 8192);
      if (!isWsdl(head)) return null;
      const operations = names(WSDL_OPERATION, response.body);
      return {
        evidence: `${response.url} is a WSDL document${operations.length > 0 ? ` listing ${operations.length} operation${operations.length === 1 ? "" : "s"}: ${listed(operations)}` : ""}.`,
        excerpts: operations.slice(0, 3).map((o) => excerpt("operation", o)),
      };
    },
  },
  {
    id: "api-wadl-document-at-application-path",
    dedupeGroup: "wadl-document",
    title: "WADL document served at application.wadl",
    ...API_DOC,
    severity: "low",
    evidenceClass: "proof",
    evidenceNote:
      "The scanner fetched the WADL and it is the service description itself.",
    description:
      "A WADL document answers at /application.wadl, the path Jersey and other JAX-RS stacks generate it on.",
    riskImpact:
      "The document lists every resource path, method and parameter of the REST service, including resources nothing links to.",
    explanation:
      "The scanner asked for application.wadl under the usual roots and one answered with a document in the WADL 2009 namespace. The resource paths it lists are in the evidence. It is the same exposure as api-wadl-document-exposed, found at a path the scan was not pointed at. Jersey generates it by default, so it is often on without anyone choosing it.",
    fixSteps: [
      "Turn off WADL generation in production.",
      "Or restrict /application.wadl to administrators.",
    ],
    codeExamples: [
      {
        label: "Jersey: disable WADL generation",
        language: "java",
        code: "resourceConfig.property(ServerProperties.WADL_FEATURE_DISABLE, true);",
      },
    ],
    references: [
      "https://www.w3.org/submissions/wadl/",
      "https://eclipse-ee4j.github.io/jersey.github.io/documentation/latest/wadl.html",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    seoDescription:
      "Finds a WADL service description served at /application.wadl, which Jersey generates by default, and how to turn it off.",
    paths: [
      "/application.wadl",
      "/api/application.wadl",
      "/rest/application.wadl",
      "/services/application.wadl",
    ],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200 || mediaType(response) === "text/html")
        return null;
      if (!WADL_NAMESPACE.test(response.body.slice(0, 4096))) return null;
      const resources = names(WADL_RESOURCE, response.body);
      return {
        evidence: `${response.url} is a WADL document${resources.length > 0 ? ` listing ${resources.length} resource${resources.length === 1 ? "" : "s"}: ${listed(resources)}` : ""}.`,
        excerpts: resources.slice(0, 3).map((r) => excerpt("resource", r)),
      };
    },
  },
  {
    id: "api-odata-metadata-at-well-known-path",
    dedupeGroup: "odata-metadata",
    title: "OData $metadata served at a well-known path",
    ...API_DOC,
    severity: "low",
    evidenceClass: "proof",
    evidenceNote:
      "The scanner fetched $metadata and it is the entity model itself.",
    description:
      "An OData $metadata document answers at /$metadata, /odata/$metadata or /api/odata/$metadata.",
    riskImpact:
      "The document is the full entity model: every entity set, property and type, and the functions and actions that can be called, which is the map for querying the service.",
    explanation:
      "The scanner asked for the usual $metadata locations and one answered with an EDMX document in the OData or Microsoft namespace. The entity sets it lists are in the evidence. It is the same exposure as api-odata-metadata-document-exposed, found at a path the scan was not pointed at. OData services publish $metadata by design, so the question is whether the model is meant to be public.",
    fixSteps: [
      "Require authentication for the service root and $metadata unless the model is public on purpose.",
      "Remove entity sets and properties from the model that clients do not need.",
    ],
    codeExamples: [
      {
        label: "ASP.NET Core OData: authorise the whole service",
        language: "csharp",
        code: "[Authorize]\npublic class ProductsController : ODataController { /* ... */ }",
      },
    ],
    references: [
      "https://docs.oasis-open.org/odata/odata/v4.01/odata-v4.01-part1-protocol.html",
      "https://www.odata.org/documentation/",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    seoDescription:
      "Finds an OData $metadata document served at /$metadata or /odata/$metadata, which lists every entity set and property.",
    paths: ["/$metadata", "/odata/$metadata", "/api/odata/$metadata"],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200 || mediaType(response) === "text/html")
        return null;
      if (!ODATA_EDMX.test(response.body.slice(0, 4096))) return null;
      const sets = names(ODATA_ENTITY_SET, response.body);
      return {
        evidence: `${response.url} is an OData $metadata document${sets.length > 0 ? ` with ${sets.length} entity set${sets.length === 1 ? "" : "s"}: ${listed(sets)}` : ""}.`,
        excerpts: sets.slice(0, 3).map((s) => excerpt("entity set", s)),
      };
    },
  },
  {
    id: "api-graphql-schema-sdl-at-well-known-path",
    dedupeGroup: "graphql-schema-sdl",
    title: "GraphQL schema file served at a well-known path",
    ...API_DOC,
    severity: "low",
    evidenceClass: "proof",
    evidenceNote:
      "The scanner fetched the file and it is the GraphQL schema itself.",
    description:
      "A GraphQL schema in SDL form answers at /schema.graphql, /schema.gql or /graphql/schema.graphql.",
    riskImpact:
      "Every type, field and argument the API defines is readable without a query, and introspection being switched off does not change that.",
    explanation:
      "The scanner asked for the file names build tools write a schema to and one answered with plain text that opens a Query type and defines at least one more type, input, enum or schema block. A response that is HTML is not read, so a tutorial that shows a schema does not match. It is the same exposure as api-graphql-schema-sdl-exposed, found at a path the scan was not pointed at. A schema file in the web root usually got there by accident, copied in with the build output.",
    fixSteps: [
      "Remove the schema file from the directory the web server serves.",
      "Write generated schemas to a build-only directory, not public/ or static/.",
      "Keep introspection off in production as well.",
    ],
    codeExamples: [
      {
        label: "Write the schema outside the served directory",
        language: "javascript",
        code: "writeFileSync('build/schema.graphql', printSchema(schema)); // not public/schema.graphql",
      },
    ],
    references: [
      "https://graphql.org/learn/schema/",
      "https://cheatsheetseries.owasp.org/cheatsheets/GraphQL_Cheat_Sheet.html",
      "https://cwe.mitre.org/data/definitions/538.html",
    ],
    cwe: "CWE-538",
    seoDescription:
      "Finds a GraphQL schema file left at /schema.graphql or /schema.gql, readable without introspection.",
    paths: [
      "/schema.graphql",
      "/graphql/schema.graphql",
      "/schema.gql",
      "/api/schema.graphql",
    ],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200 || mediaType(response) === "text/html")
        return null;
      if (!SDL_QUERY.test(response.body) || !SDL_SUPPORT.test(response.body))
        return null;
      const types = names(
        /^[ \t]*(?:type|input|enum)\s+(\w{1,60})/gm,
        response.body,
      );
      return {
        evidence: `${response.url} is a GraphQL schema in SDL form with ${types.length} named type${types.length === 1 ? "" : "s"} including ${listed(types)}.`,
        excerpts: [excerpt("schema start", response.body.slice(0, 160))],
      };
    },
  },
];

/** Every pattern this pack runs over a body, for the linear-time test. */
export const API_EXPOSURE_PATTERNS: readonly RegExp[] = [
  INTERNAL_TAG,
  INTERNAL_PATH,
  PLACEHOLDER_VALUE,
  METHOD_AND_PATH,
  ROUTE_LIST_KEY,
  REST_FRAMEWORK_ASSET,
  WSDL_ROOT,
  OPENAPI_VERSION,
  OPENAPI_TITLE,
  WSDL_OPERATION,
  WADL_NAMESPACE,
  WADL_RESOURCE,
  ODATA_EDMX,
  ODATA_ENTITY_SET,
  SDL_QUERY,
  SDL_SUPPORT,
  HAL_BROWSER_TITLE,
  SPRING_PROFILE_LINK,
  TOOL_TARGET,
  ...GRAPHQL_IDE_MARKERS.map(([re]) => re),
  ...API_DOC_UI_MARKERS.map(([re]) => re),
];

export const pack: CheckPack = {
  pageChecks,
  tlsChecks: [],
  dnsChecks: [],
  pathProbes,
  referenced: [],
};
