import { APP_NAME, APP_URL } from "@/lib/config/constants";
import { CHANGELOG } from "@/lib/changelog/data";
import { buildChangelogFeed } from "@/components/changelog/changelog-feed";

// Served at /changelog/feed.xml and advertised by every changelog page's head.
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(buildChangelogFeed(CHANGELOG, APP_URL, APP_NAME), {
    headers: {
      "Content-Type": "application/atom+xml; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=3600",
    },
  });
}
