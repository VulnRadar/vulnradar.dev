import { APP_URL } from "@/lib/config/constants";
import { PUBLIC_ROUTES } from "@/lib/seo/routes";
import { renderSitemap } from "@/lib/seo/sitemap-xml";

// Served at /sitemap.xml and referenced from robots.txt, so crawlers find it
// without the URL having to be submitted by hand. A route handler rather than
// app/sitemap.ts because MetadataRoute.Sitemap cannot write the stylesheet
// instruction. A route with no known date has no lastmod at all (see
// lib/seo/routes.ts): the hand-listed pages used to fall back to the build
// time, so every deploy told crawlers they had all changed that second.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(renderSitemap(PUBLIC_ROUTES, APP_URL), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      // What the metadata route sent.
      "Cache-Control": "public, max-age=0, must-revalidate",
    },
  });
}
