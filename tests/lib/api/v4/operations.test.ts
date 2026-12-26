import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { V4_ROUTES } from "@/lib/api/route-registry";
import { getAdapter } from "@/lib/api/v4/adapters";
import { OPERATIONS, operation, routeFileOf } from "@/lib/api/v4/operations";
import { OP_NAMES, type OpName } from "@/lib/api/v4/types";

import { REPO_ROOT } from "../../../_helpers/api-routes";

const context = (op: OpName) => ({ op, status: 200, requestId: "req-test" });

const routeSource = (op: OpName) =>
  readFileSync(join(REPO_ROOT, routeFileOf(op)), "utf8");

describe("routeFileOf", () => {
  it("names the file under app/api/v4 that serves the operation", () => {
    expect(routeFileOf("history.get")).toBe("app/api/v4/history/[id]/route.ts");
    expect(routeFileOf("scan.discoverProgress")).toBe(
      "app/api/v4/scan/discover/progress/[requestId]/route.ts",
    );
  });
});

describe("OPERATIONS", () => {
  it("has every operation once", () => {
    expect(OPERATIONS.map((entry) => entry.op).sort()).toEqual(
      [...OP_NAMES].sort(),
    );
  });

  it("takes method and template from the route registry", () => {
    for (const route of V4_ROUTES) {
      for (const [method, op] of Object.entries(route.operations)) {
        const entry = operation(op as OpName);
        expect(entry.method).toBe(method);
        expect(entry.template).toBe(route.template);
      }
    }
  });

  it("marks exactly the operations whose path names a scan", () => {
    expect(
      OPERATIONS.filter((entry) => entry.pathId)
        .map((entry) => entry.op)
        .sort(),
    ).toEqual(
      [
        "history.get",
        "history.update",
        "history.delete",
        "history.report",
        "history.summarize",
        "history.share",
        "history.unshare",
        "history.addTag",
        "history.removeTag",
        "history.compare",
        "history.screenshot",
        "history.updateFinding",
        "scan.status",
        "scan.cancel",
      ].sort(),
    );
  });

  it.each(OP_NAMES)("%s: `projects` says what its adapter does", (op) => {
    const body = { marker: true };
    const projected = getAdapter(op)(body, context(op)).body !== body;
    expect(projected).toBe(operation(op).projects);
  });

  it.each(OP_NAMES)("%s: `creates202` says what its adapter does", (op) => {
    const status = getAdapter(op)({}, context(op)).status;
    expect(status === 202).toBe(operation(op).creates202);
  });

  it.each(OPERATIONS.map((entry) => [entry.op, entry] as const))(
    "%s: the route file asks a key for the scope the table names",
    (_op, entry) => {
      const route = V4_ROUTES.find((r) => r.template === entry.template)!;
      if (entry.scope === null) {
        // Anonymous, or auth/me, which any valid key may call.
        expect(route.bearer).not.toBe("optional");
        return;
      }
      expect(route.bearer).toBe("optional");
      const name = Object.entries(API_KEY_SCOPES).find(
        ([, value]) => value === entry.scope,
      )![0];
      expect(routeSource(entry.op)).toContain(`API_KEY_SCOPES.${name}`);
    },
  );

  it("throws for a name no route serves", () => {
    expect(() => operation("nope" as OpName)).toThrow(/nope/);
  });
});
