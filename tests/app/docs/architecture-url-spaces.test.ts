import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PERMALINKS, PREFIX } from "@/lib/api/route-registry";
import { API_VERSION_HEADER } from "@/lib/api/versions";
import {
  PERMANENT_URL_COLUMNS,
  PERMANENT_URL_ROWS,
} from "@/app/docs/architecture/permanent-urls";

/**
 * /docs/architecture describes the four URL spaces under /api, the order the
 * middleware decides in, the marker header, and the URLs that never change.
 * The table of permanent URLs is built from the same registry the middleware
 * reads, so these tests hold the page to it.
 */

const ROOT = path.resolve(__dirname, "../../..");
const page = readFileSync(
  path.join(ROOT, "app/docs/architecture/page.tsx"),
  "utf8",
);
const flat = page.replace(/\s+/g, " ");
const middlewareSource = readFileSync(path.join(ROOT, "middleware.ts"), "utf8");
// The constants above the function mention some of these names first.
const middleware = middlewareSource.slice(
  middlewareSource.indexOf("export function middleware("),
);

describe("the table of URLs that never change", () => {
  it("has a row for every permalink the middleware knows, in registry order", () => {
    expect(PERMANENT_URL_ROWS.map((row) => row.path)).toEqual(
      PERMALINKS.map((link) => link.template),
    );
  });

  it("says who holds each one", () => {
    for (const row of PERMANENT_URL_ROWS) {
      expect(row.heldBy.trim(), row.path).not.toBe("");
    }
  });

  it("is rendered on the page, with the count taken from the registry", () => {
    expect(page).toContain("PERMANENT_URL_ROWS");
    expect(page).toContain("{PERMANENT_URL_ROWS.length} URLs");
    expect(PERMANENT_URL_COLUMNS.map((c) => c.key)).toEqual(["path", "heldBy"]);
  });
});

describe("the four URL spaces", () => {
  it("names each space from the registry's prefixes, not a typed path", () => {
    for (const prefix of ["V4", "INTERNAL", "V3"]) {
      expect(page).toContain(`PREFIX.${prefix}`);
    }
    expect(PREFIX.V4).toBe("/api/v4");
    expect(PREFIX.INTERNAL).toBe("/api/internal");
    expect(flat).toContain("The four URL spaces under /api");
    expect(flat).toContain("Internal, unsupported");
    expect(flat).toContain('space: "Permanent URLs"');
  });

  it("keeps the section ids the sidebar and old links point at", () => {
    for (const id of ["api", "billing", "permissions", "lifecycle"]) {
      expect(page).toContain(`id="${id}"`);
    }
    expect(page).toContain('id="permanent-urls"');
    expect(page).toContain('id="api-marker"');
  });
});

describe("the middleware order", () => {
  it("lists the steps in the order middleware.ts runs them", () => {
    // Each pair is a phrase of the page and a distinctive line of the
    // middleware; the page's order has to be the file's order.
    const steps: [string, string][] = [
      ["Mint a request id", "crypto.randomUUID()"],
      ["Classify the path", "resolveApiPath(pathname"],
      ["escaped slashes", "isApiPath(decodedOrSelf(pathname))"],
      ["Plain HTTP", "!ALLOW_INSECURE_HTTP"],
      ["trusted request headers", "requestHeaders.set(API_VERSION_HEADER"],
      ["Maintenance mode", "isMaintenanceAllowed(r, decisionPath)"],
      ["body size cap", "MAX_REQUEST_BODY_BYTES"],
      ["v3 retirement", "API_V3_SUNSET_ENFORCE"],
      ["CSRF", "enforceCsrf(request"],
      ["Pages:", "const isPublicPath"],
    ];
    const pageAt = steps.map(([phrase]) => flat.indexOf(phrase));
    const codeAt = steps.map(([, needle]) => middleware.indexOf(needle));
    for (const [i, [phrase, needle]] of steps.entries()) {
      expect(pageAt[i], `the page has "${phrase}"`).toBeGreaterThan(-1);
      expect(codeAt[i], `middleware.ts has "${needle}"`).toBeGreaterThan(-1);
    }
    expect([...pageAt]).toEqual([...pageAt].sort((a, b) => a - b));
    expect([...codeAt]).toEqual([...codeAt].sort((a, b) => a - b));
  });
});

describe("the marker header", () => {
  it("is named from the code and described as shape only", () => {
    expect(API_VERSION_HEADER).toBe("x-vr-api-version");
    expect(page).toContain("{API_VERSION_HEADER}");
    expect(flat).toContain("Shape only");
    expect(flat).toContain("apiVersionOf()");
  });

  it("lists every marker value the middleware can set", () => {
    const body = middlewareSource.slice(
      middlewareSource.indexOf("function markerOf"),
    );
    for (const value of ["v3", "v4", "internal", "permalink"]) {
      expect(body.slice(0, 600)).toContain(`"${value}"`);
      expect(flat).toContain(`<InlineCode>${value}</InlineCode>`);
    }
  });
});
