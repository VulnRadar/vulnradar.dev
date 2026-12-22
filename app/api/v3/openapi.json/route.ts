import { NextResponse } from "next/server";
import { servedOpenApiV3 } from "@/lib/api/openapi-v3-snapshot";
import { APP_URL } from "@/lib/config/constants";

// Not force-static: `servers` names this deployment's URL, which an image
// learns when it starts, not when it is built. Rendered once per process.
export const dynamic = "force-dynamic";

let document: ReturnType<typeof servedOpenApiV3> | undefined;

/**
 * The OpenAPI 3.1 description of API v3, kept at this URL for the API
 * clients, generators and bookmarks that hold it. It is the document v3
 * published when the routes moved, frozen, with its operations marked
 * deprecated (lib/api/openapi-v3-snapshot.ts). Unauthenticated: it documents
 * the API, it doesn't expose data. Cached for an hour.
 */
export function GET() {
  document ??= servedOpenApiV3(APP_URL);
  return NextResponse.json(document, {
    headers: { "Cache-Control": "public, max-age=3600, must-revalidate" },
  });
}
