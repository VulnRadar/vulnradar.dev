import { NextResponse } from "next/server";
import { servedOpenApiV3 } from "@/lib/api/openapi-v3-snapshot";
import { APP_URL } from "@/lib/config/constants";

// Rendered once at build. APP_URL, the only input, is inlined by the compiler
// (it reads NEXT_PUBLIC_APP_URL), so a per-request render could not differ.
export const dynamic = "force-static";

/**
 * The OpenAPI 3.1 description of API v3, kept at this URL for the API
 * clients, generators and bookmarks that hold it. It is the document v3
 * published when the routes moved, frozen, with its operations marked
 * deprecated (lib/api/openapi-v3-snapshot.ts). Unauthenticated: it documents
 * the API, it doesn't expose data. Cached for an hour.
 */
export function GET() {
  return NextResponse.json(servedOpenApiV3(APP_URL), {
    headers: { "Cache-Control": "public, max-age=3600, must-revalidate" },
  });
}
