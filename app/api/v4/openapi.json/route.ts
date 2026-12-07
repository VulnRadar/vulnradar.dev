import { NextResponse, type NextRequest } from "next/server";
import { buildOpenApiSpec } from "@/lib/api/openapi-spec";
import { versioned } from "@/lib/api/v4/wrap";
import { APP_URL } from "@/lib/config/constants";

// Rendered once at build, like the v3 document: APP_URL, the only input, is
// inlined by the compiler.
export const dynamic = "force-static";

/**
 * The OpenAPI 3.1 description of API v4. For now the v4 routes cut out of
 * the current document (buildOpenApiSpec's "v4"); the v4 schemas replace it
 * when they land. Unauthenticated and cached for an hour, like the v3 one.
 */
export const GET = versioned("openapi.get", async (_request: NextRequest) =>
  NextResponse.json(buildOpenApiSpec(APP_URL, "v4"), {
    headers: { "Cache-Control": "public, max-age=3600, must-revalidate" },
  }),
);
