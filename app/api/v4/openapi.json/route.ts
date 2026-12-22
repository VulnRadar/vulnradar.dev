import { NextResponse, type NextRequest } from "next/server";
import { buildOpenApiSpec } from "@/lib/api/openapi-spec";
import { versioned } from "@/lib/api/v4/wrap";
import { APP_URL } from "@/lib/config/constants";

// Rendered once per process, like the v3 document, and not at build: `servers`
// names this deployment's URL.
export const dynamic = "force-dynamic";

let document: ReturnType<typeof buildOpenApiSpec> | undefined;

/**
 * The OpenAPI 3.1 description of API v4 (lib/api/openapi-v4.ts), built from
 * the operation table and the v4 schemas the API itself runs on.
 * Unauthenticated and cached for an hour, like the v3 one.
 */
export const GET = versioned("openapi.get", async (_request: NextRequest) =>
  NextResponse.json((document ??= buildOpenApiSpec(APP_URL, "v4")), {
    headers: { "Cache-Control": "public, max-age=3600, must-revalidate" },
  }),
);
