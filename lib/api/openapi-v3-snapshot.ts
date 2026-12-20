import { CONFIG_API_V3_SUNSET } from "@/lib/config/config-values";
import { MIGRATION_GUIDE_PATH } from "@/lib/api/deprecation";
import { PREFIX } from "@/lib/api/route-registry";
import { FROZEN } from "@/lib/api/frozen-paths";
import snapshot from "./openapi-v3.snapshot.json";

/**
 * The v3 OpenAPI document as /api/v3/openapi.json serves it from 4.0.0 on.
 *
 * The body is the document the v3 builder produced before the routes moved,
 * committed as openapi-v3.snapshot.json (scripts/maintenance/
 * snapshot-openapi-v3.mjs) and never regenerated: it has to keep describing
 * what v3 does, inaccuracies included, for Postman, Insomnia, Bruno, SDK
 * generators and bookmarks. The corrections live in the v4 document.
 *
 * Three things are added when it is served. Every operation is marked
 * deprecated, with x-sunset once the release sets the date, except
 * /finding-types, which keeps working for good (a permanent alias), so a
 * generator that acts on `deprecated` is never told to stop calling it.
 * /health retires with the rest and says where it moved. The description opens with the notice. And `servers` is
 * rebuilt the way the live builder writes it (AUDIT-014#apidoc-03): the first
 * entry relative, so a self-hosted instance points clients at itself, and
 * the second the origin this build was compiled with, not the one the
 * snapshot happened to be taken on.
 */

const PERMANENT_PATHS = new Set(["/finding-types"]);
const MOVED_PATHS: Record<string, string> = { "/health": FROZEN.HEALTH };
const OPERATION_KEYS = new Set([
  "get",
  "put",
  "post",
  "delete",
  "patch",
  "head",
  "options",
  "trace",
]);

export const V3_DEPRECATION_NOTICE = `Deprecated: API v3 is replaced by ${PREFIX.V4}. See ${MIGRATION_GUIDE_PATH} for what changed.`;
export const PERMANENT_URL_NOTICE =
  "Permanent URL: this operation keeps working at its v3 address after API v3 is retired.";

type Operation = Record<string, unknown> & { description?: string };

export function servedOpenApiV3(
  baseUrl: string,
  sunset: string = CONFIG_API_V3_SUNSET,
): Record<string, unknown> {
  const document = structuredClone(snapshot) as unknown as Record<
    string,
    unknown
  > & {
    info: { description?: string };
    paths: Record<string, Record<string, Operation>>;
  };

  document.info.description =
    `${V3_DEPRECATION_NOTICE} ${document.info.description ?? ""}`.trim();
  document.servers = [
    {
      url: PREFIX.V3,
      description: "This deployment, relative to where this spec is served",
    },
    {
      url: `${baseUrl}${PREFIX.V3}`,
      description: "The absolute origin this build was compiled with",
    },
  ];

  const sunsetTime = Date.parse(sunset);
  for (const [path, item] of Object.entries(document.paths)) {
    for (const [key, operation] of Object.entries(item)) {
      if (!OPERATION_KEYS.has(key)) continue;
      if (PERMANENT_PATHS.has(path)) {
        operation.description =
          `${PERMANENT_URL_NOTICE} ${operation.description ?? ""}`.trim();
        continue;
      }
      if (path in MOVED_PATHS) {
        operation.description =
          `Moved to ${MOVED_PATHS[path]}, which carries no API version. ${operation.description ?? ""}`.trim();
      }
      operation.deprecated = true;
      if (!Number.isNaN(sunsetTime)) {
        operation["x-sunset"] = new Date(sunsetTime).toISOString();
      }
    }
  }
  return document;
}
