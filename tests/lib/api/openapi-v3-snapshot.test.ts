import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  PERMANENT_URL_NOTICE,
  V3_DEPRECATION_NOTICE,
  servedOpenApiV3,
} from "@/lib/api/openapi-v3-snapshot";
import { REPO_ROOT } from "../../_helpers/api-routes";

/* eslint-disable @typescript-eslint/no-explicit-any -- the document is an
   untyped OpenAPI object; the test walks it structurally. */

const SNAPSHOT = join(REPO_ROOT, "lib", "api", "openapi-v3.snapshot.json");
const METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];

function operations(document: any): Array<[string, string, any]> {
  return Object.entries(document.paths as Record<string, any>).flatMap(
    ([path, item]) =>
      Object.entries(item as Record<string, any>)
        .filter(([key]) => METHODS.includes(key))
        .map(([method, op]) => [path, method, op] as [string, string, any]),
  );
}

describe("the frozen v3 document", () => {
  // If this fails the snapshot was edited or regenerated. It describes v3 as
  // it was when the routes moved and is never rebuilt: restore it from git.
  it("has not been edited since it was taken", () => {
    const text = readFileSync(SNAPSHOT, "utf8").replace(/\r\n/g, "\n");
    expect(createHash("sha256").update(text).digest("hex")).toBe(
      "36dc8195bf382ad0630aba72debb3ad53b6811b692eb30ede4f44ee8091aadbf",
    );
    const document = JSON.parse(text);
    expect(Object.keys(document.paths)).toHaveLength(34);
    expect(operations(document)).toHaveLength(54);
  });
});

describe("servedOpenApiV3", () => {
  const served = servedOpenApiV3("https://example.com", "") as any;

  it("points clients at the instance that served it first, the compiled origin second", () => {
    expect(served.servers).toEqual([
      expect.objectContaining({ url: "/api/v3" }),
      expect.objectContaining({ url: "https://example.com/api/v3" }),
    ]);
  });

  it("marks every operation deprecated except finding-types, and says where health moved", () => {
    for (const [path, method, op] of operations(served)) {
      if (path === "/health") {
        expect(op.description).toMatch(/^Moved to \/api\/health\/ready, /);
      }
      if (path === "/finding-types") {
        expect(op.deprecated, `${method} ${path}`).toBeUndefined();
        expect(op.description).toMatch(new RegExp(`^${PERMANENT_URL_NOTICE}`));
      } else {
        expect(op.deprecated, `${method} ${path}`).toBe(true);
      }
    }
    expect(served.info.description.startsWith(V3_DEPRECATION_NOTICE)).toBe(
      true,
    );
  });

  it("adds x-sunset only once the release sets the date", () => {
    expect(operations(served).some(([, , op]) => "x-sunset" in op)).toBe(false);
    const dated = servedOpenApiV3(
      "https://example.com",
      "2027-07-04T00:00:00Z",
    ) as any;
    for (const [path, , op] of operations(dated)) {
      if (path === "/finding-types") {
        expect(op["x-sunset"]).toBeUndefined();
      } else {
        expect(op["x-sunset"]).toBe("2027-07-04T00:00:00.000Z");
      }
    }
  });

  it("leaves the committed snapshot untouched between calls", () => {
    servedOpenApiV3("https://a.example");
    const again = servedOpenApiV3("https://b.example") as any;
    expect(again.servers[1].url).toBe("https://b.example/api/v3");
    expect(again.info.description.split(V3_DEPRECATION_NOTICE).length - 1).toBe(
      1,
    );
  });
});
