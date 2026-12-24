import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import { APP_URL } from "@/lib/config/constants";

/**
 * Nothing that prints this deployment's URL is rendered at `next build`.
 *
 * One image serves every self-hosted instance, so its build does not know the
 * URL: robots.txt, sitemap.xml, llms.txt, the feeds, the OpenAPI documents and
 * the Markdown twins used to be `force-static` and named https://vulnradar.dev
 * on all of them, whatever the operator had set.
 */

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("files rendered at build", () => {
  it("are the web manifest alone, which holds no absolute URL", () => {
    const baked = sources("app").filter((path) =>
      /^export const dynamic = "(?:force-static|error)"/m.test(
        readFileSync(path, "utf8"),
      ),
    );
    expect(baked).toEqual(["app/manifest.ts"]);
    expect(JSON.stringify(manifest())).not.toContain(APP_URL);
  });

  // Next renders a metadata route at build unless it opts out.
  it("do not include robots.txt", () => {
    expect(readFileSync("app/robots.ts", "utf8")).toContain(
      'export const dynamic = "force-dynamic"',
    );
  });
});

describe("the root layout", () => {
  it("hands the browser the server's URL on every <html> it writes", () => {
    const layout = readFileSync(join("app", "layout.tsx"), "utf8");
    const roots = layout.match(/^\s*<html$/gm) ?? [];
    expect(roots).toHaveLength(2);
    expect(layout.match(/data-app-url=\{APP_URL\}/g)).toHaveLength(
      roots.length,
    );
  });
});
