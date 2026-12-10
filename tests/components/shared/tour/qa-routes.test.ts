/**
 * The route list wave 8g's gate loads for this cluster: valid JSON in the
 * agreed shape, every state names a mockup that exists in the mockup set's
 * naming (a .html file), and the retired hint is not among them.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const file = path.resolve(
  __dirname,
  "../../../e2e/routes/ui-refresh-first-run.json",
);

describe("tests/e2e/routes/ui-refresh-first-run.json", () => {
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as {
    cluster: string;
    routes: {
      path: string;
      auth: string;
      seed: string;
      states: { name: string; open: string; mockup: string }[];
    }[];
  };

  it("names its cluster and lists routes with a seed and states", () => {
    expect(data.cluster).toBe("ui-refresh-first-run");
    expect(data.routes.length).toBeGreaterThan(0);
    for (const route of data.routes) {
      expect(route.path.startsWith("/")).toBe(true);
      expect(["anonymous", "user", "staff"]).toContain(route.auth);
      expect(route.seed.length).toBeGreaterThan(20);
      expect(route.states.length).toBeGreaterThan(0);
      for (const state of route.states) {
        expect(state.name).toBeTruthy();
        expect(state.open).toBeTruthy();
        expect(state.mockup).toMatch(/\.html$/);
      }
    }
  });

  it("does not list the retired tour hint", () => {
    expect(JSON.stringify(data)).not.toContain("tour-hint");
  });
});
