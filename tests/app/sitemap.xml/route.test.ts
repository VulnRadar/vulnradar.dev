import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { GET, dynamic } from "@/app/sitemap.xml/route";
import { APP_URL } from "@/lib/config/constants";
import { PUBLIC_ROUTES } from "@/lib/seo/routes";

describe("GET /sitemap.xml", () => {
  it("is rendered at run time and serves XML with the cache header the metadata route sent", async () => {
    expect(dynamic).toBe("force-dynamic");
    const response = GET();
    expect(response.headers.get("Content-Type")).toBe(
      "application/xml; charset=utf-8",
    );
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=0, must-revalidate",
    );
  });

  it("lists every public route once, with the stylesheet instruction", async () => {
    const body = await GET().text();
    expect(body).toContain(
      '<?xml-stylesheet type="text/css" href="/sitemap.css"?>',
    );
    expect(body.match(/<loc>/g)).toHaveLength(PUBLIC_ROUTES.length);
    expect(body).toContain(`<loc>${APP_URL}/</loc>`);
  });

  it("is the only thing that serves /sitemap.xml: the metadata route is gone", () => {
    expect(existsSync(join(process.cwd(), "app", "sitemap.ts"))).toBe(false);
    expect(existsSync(join(process.cwd(), "public", "sitemap.css"))).toBe(true);
  });
});
