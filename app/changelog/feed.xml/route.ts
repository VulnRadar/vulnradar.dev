import { APP_NAME, APP_URL } from "@/lib/config/constants";
import { CHANGELOG } from "@/lib/changelog/data";
import { buildChangelogFeed } from "@/components/changelog/changelog-feed";

// Served at /changelog/feed.xml and advertised by every changelog page's head.
//
// Not force-static: every link carries this deployment's URL, which an image
// learns when it starts, not when it is built. Rendered once per process.
export const dynamic = "force-dynamic";

let body: string | undefined;

export function GET(): Response {
  body ??= buildChangelogFeed(CHANGELOG, APP_URL, APP_NAME);
  return new Response(body, {
    headers: {
      "Content-Type": "application/atom+xml; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=3600",
    },
  });
}
