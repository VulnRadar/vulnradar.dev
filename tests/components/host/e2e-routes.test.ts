import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The QA hook for wave 8g: the gate loads each route and state below at 320,
 * 390 and 1440px in both themes. A state without a selector to open it, or a
 * route without a seed, is a state the gate cannot reach.
 */
const spec = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../e2e/routes/ui-refresh-reports.json"),
    "utf8",
  ),
) as {
  cluster: string;
  routes: {
    path: string;
    auth: string;
    seed: string;
    states: { name: string; open: string; mockup: string | null }[];
  }[];
};

describe("tests/e2e/routes/ui-refresh-reports.json", () => {
  it("names its cluster", () => {
    expect(spec.cluster).toBe("ui-refresh-reports");
  });

  it("covers the shares list, the shared scan, the host report and the result's actions menu", () => {
    const paths = spec.routes.map((r) => r.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "/shares",
        "/shared/{token}",
        "/host/{hostname}",
        "/history?scan={scanId}",
        "/assets",
      ]),
    );
  });

  it.each(spec.routes.map((r) => [r.path, r] as const))(
    "%s has an auth level, a seed and openable states",
    (_path, route) => {
      expect(["anonymous", "user", "staff"]).toContain(route.auth);
      expect(route.seed.length).toBeGreaterThan(20);
      expect(route.states.length).toBeGreaterThan(0);
      for (const state of route.states) {
        expect(state.name).toBeTruthy();
        expect(state.open).toBeTruthy();
        expect(state.mockup === null || state.mockup.endsWith(".html")).toBe(
          true,
        );
      }
    },
  );

  it("has every mocked state of the cluster: menu, dialog, revoke, actions, export, share", () => {
    const names = spec.routes.flatMap((r) => r.states.map((s) => s.name));
    for (const name of [
      "row-menu",
      "share-dialog",
      "revoke-confirm",
      "actions-menu",
      "export-formats",
      "notes-tab",
      "host-tab",
    ]) {
      expect(names).toContain(name);
    }
  });
});
