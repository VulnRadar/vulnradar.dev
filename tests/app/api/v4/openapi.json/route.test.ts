import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { inSpace } from "../_contract";

import * as route from "@/app/api/v4/openapi.json/route";
import { V4_ROUTES } from "@/lib/api/route-registry";

/* eslint-disable @typescript-eslint/no-explicit-any -- the document is an
   untyped OpenAPI object; the test walks it structurally. */

async function document(): Promise<any> {
  const res = await route.GET(
    new NextRequest("http://localhost/api/v4/openapi.json", {
      headers: { "x-vr-api-version": "v4" },
    }),
  );
  expect(res.status).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe(
    "public, max-age=3600, must-revalidate",
  );
  return res.json();
}

describe("GET /api/v4/openapi.json", () => {
  it("is rendered at run time: a build does not know the instance's URL", () => {
    expect(route.dynamic).toBe("force-dynamic");
  });

  it("points clients at /api/v4, relative first", async () => {
    const doc = await document();
    expect(doc.openapi).toMatch(/^3\.1/);
    expect(doc.servers[0].url).toBe("/api/v4");
    expect(doc.servers[1].url).toMatch(/\/api\/v4$/);
  });

  it("lists only operations that live under /api/v4, plus the two permanent health URLs", async () => {
    const doc = await document();
    // Parameter names are the document's to choose: the discovery progress
    // segment is a progressToken there and :requestId in the route file.
    const shape = (template: string) => template.replace(/:\w+|\{\w+\}/g, "*");
    const templates = new Set(V4_ROUTES.map((r) => shape(r.template)));
    expect(doc.paths["/api/health/ready"].servers[0].url).toBe("/");
    expect(doc.paths["/api/health"].servers[0].url).toBe("/");
    for (const path of Object.keys(doc.paths)) {
      if (path === "/api/health/ready" || path === "/api/health") continue;
      expect(templates.has(shape(path)), path).toBe(true);
    }
    expect(doc.paths["/scan"]?.post).toBeTruthy();
    expect(doc.paths["/keys"]).toBeUndefined();
    expect(doc.paths["/webhooks"]).toBeUndefined();
  });
});

describe("GET /api/v4/openapi.json - the v4 contract", () => {
  it("serves the document as it is built, with or without the marker", async () => {
    const request = new NextRequest("http://localhost/api/v4/openapi.json");
    const marked = await route.GET(await inSpace(request, "v4"));
    const unmarked = await route.GET(
      await inSpace(request, "v4 without marker"),
    );
    expect(marked.status).toBe(200);
    expect(await marked.text()).toBe(await unmarked.text());
  });
});
