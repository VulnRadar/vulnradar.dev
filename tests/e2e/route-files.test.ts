/**
 * The layout gate's inputs, checked without a browser: every route list and
 * the core route table sign in as an account the seed creates, name only
 * values the seed sets, and spell their steps, intercepts and skips in the
 * shapes tests/e2e/lib/harness.mjs reads. A list that drifts from the seed
 * fails here, in the unit run, instead of an hour into the site checks.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ONE_PER_RUN,
  PERSONAS,
  RUN_THEMES,
  RUN_WIDTHS,
  VALUES,
  ownAccountKey,
} from "./lib/personas.mjs";
import { ADMIN_TABS, ALL_ROUTES } from "./lib/core-routes.mjs";
import { VALID_TABS } from "@/components/admin/nav";
import { assertFreshDatabase, assertLocalDatabase } from "./lib/seed-guard.mjs";

interface Step {
  fill?: string;
  value?: string;
  click?: string;
  press?: string;
  select?: string;
}
interface Intercept {
  url: string;
  method?: string | string[];
  delayMs?: number;
  status?: number;
  abort?: boolean;
  body?: unknown;
  patch?: Record<string, unknown>;
}
interface State {
  name: string;
  open: null | string | { see: string } | (string | { see: string })[];
  as?: string;
  after?: string;
  skip?: string;
  widths?: number[];
  steps?: Step[];
  intercept?: Intercept[];
  offline?: boolean;
}
interface Route {
  path: string;
  auth: "anonymous" | "user" | "staff";
  as?: string;
  skip?: string;
  intercept?: Intercept[];
  states: State[];
}

const DIR = path.join(__dirname, "routes");
const SEED = fs.readFileSync(path.join(__dirname, "lib", "seed.mjs"), "utf8");
const lists = fs
  .readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((file) => ({
    file,
    routes: (
      JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8")) as {
        routes: Route[];
      }
    ).routes,
  }));
const personas = Object.keys(PERSONAS as Record<string, string>);
const values = VALUES as string[];

function checkIntercepts(list: Intercept[] | undefined, where: string) {
  for (const i of list ?? []) {
    expect(i.url, where).toMatch(/^\*\*\/api\//);
    for (const m of [i.method ?? []].flat()) {
      expect(["GET", "POST", "PUT", "PATCH", "DELETE"], where).toContain(m);
    }
    expect(
      i.delayMs !== undefined ||
        i.status !== undefined ||
        i.abort ||
        i.body !== undefined ||
        i.patch !== undefined,
      `${where}: an intercept that does nothing`,
    ).toBe(true);
    if (typeof i.body === "string")
      expect(i.body, where).toMatch(/^{fixture:demoScan}$/);
  }
}

describe("the layout gate's route lists", () => {
  it("found them", () => {
    expect(lists.length).toBeGreaterThanOrEqual(10);
  });

  it.each(lists)("$file signs in only as seeded accounts", ({ routes }) => {
    for (const route of routes) {
      expect(["anonymous", "user", "staff"], route.path).toContain(route.auth);
      if (route.auth === "anonymous") {
        expect(route.as, `${route.path} is signed out`).toBeUndefined();
        continue;
      }
      if (route.skip) continue;
      for (const state of route.states.length
        ? route.states
        : [{ name: "loaded" } as State]) {
        if (state.skip) continue;
        const who =
          state.as ??
          route.as ??
          (route.auth === "staff" ? "staff" : undefined);
        expect(
          who,
          `${route.path} ${state.name} names an account`,
        ).toBeDefined();
        expect(personas, `${route.path} ${state.name}`).toContain(who);
      }
    }
  });

  it.each(lists)("$file names only values the seed sets", ({ routes }) => {
    for (const route of routes.filter((r) => !r.skip)) {
      for (const [, key] of route.path.matchAll(/{([a-zA-Z]+)}/g)) {
        expect(values, route.path).toContain(key);
      }
    }
  });

  it.each(lists)(
    "$file spells its states the way the harness reads them",
    ({ routes }) => {
      for (const route of routes) {
        checkIntercepts(route.intercept, route.path);
        if (route.skip !== undefined)
          expect(route.skip.length, route.path).toBeGreaterThan(20);
        for (const state of route.states) {
          const where = `${route.path} ${state.name}`;
          for (const step of [state.open ?? []].flat()) {
            if (typeof step !== "string")
              expect(Object.keys(step), where).toEqual(["see"]);
          }
          for (const step of state.steps ?? []) {
            expect(typeof step, `${where}: steps are objects, not prose`).toBe(
              "object",
            );
            const kinds = ["fill", "click", "press", "select", "see"].filter(
              (k) => k in step,
            );
            expect(kinds.length, where).toBe(1);
            if (step.fill || step.select)
              expect(typeof step.value, where).toBe("string");
          }
          checkIntercepts(state.intercept, where);
          for (const w of state.widths ?? [320, 390, 1440])
            expect([320, 390, 1440], where).toContain(w);
          if (state.after) {
            expect(
              route.states.map((s) => s.name),
              where,
            ).toContain(state.after);
          }
          if (state.skip !== undefined)
            expect(state.skip.length, where).toBeGreaterThan(20);
        }
      }
    },
  );
});

describe("hooks a state opens on", () => {
  const sources = ["components", "app"]
    .flatMap((dir) =>
      (
        fs.readdirSync(path.join(__dirname, "..", "..", dir), {
          recursive: true,
          encoding: "utf8",
        }) as string[]
      )
        .filter((f) => f.endsWith(".tsx"))
        .map((f) => path.join(__dirname, "..", "..", dir, f)),
    )
    .map((f) => fs.readFileSync(f, "utf8"))
    .join("\n");

  it("every data-qa selector in a route list is rendered by a component", () => {
    const missing: string[] = [];
    for (const { file, routes } of lists) {
      for (const route of routes) {
        for (const state of route.states) {
          for (const step of [state.open ?? []].flat()) {
            const selector = typeof step === "string" ? step : step.see;
            for (const [, qa] of selector.matchAll(/data-qa="([^"]+)"/g)) {
              const literal = sources.includes(`data-qa="${qa}"`);
              const templated = [
                ...sources.matchAll(/data-qa=\{`([^`$]*)\$\{/g),
              ].some((m) => qa.startsWith(m[1]));
              if (!literal && !templated)
                missing.push(`${file}: ${route.path} ${state.name} ${qa}`);
            }
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("the admin referrals reverse button is reached through a row, not from the list", () => {
    const route = lists
      .flatMap((l) => l.routes)
      .find((r) => r.path === "/admin?tab=referrals");
    const reverse = route?.states.find((s) => s.name === "reverse confirm");
    expect(reverse?.after, "the button lives in the drawer").toBeDefined();
    const drawer = route?.states.find((s) => s.name === reverse?.after);
    expect(drawer?.open).toContain("referral-row");
  });
});

describe("the admin tabs the layout gate loads", () => {
  it("are the admin panel's own tabs, so a new tab cannot be left out", () => {
    expect([...(ADMIN_TABS as string[])].sort()).toEqual(
      [...VALID_TABS].sort(),
    );
  });
});

describe("an account whose state signs its other sessions out", () => {
  it("is never shared by two runs", () => {
    const runs = (RUN_THEMES as string[]).flatMap((theme) =>
      (RUN_WIDTHS as number[]).map((width) => [theme, width] as const),
    );
    expect(ONE_PER_RUN).toContain("profile-email");
    for (const as of ONE_PER_RUN as string[]) {
      const keys = runs.map(([theme, width]) =>
        ownAccountKey(as, theme, width),
      );
      expect(new Set(keys).size, as).toBe(runs.length);
    }
  });
});

describe("the seed", () => {
  it.each(personas)("creates the account %s", (key) => {
    expect(SEED).toContain(`user("${key}"`);
  });

  it.each(values)("sets the value %s", (key) => {
    expect(SEED).toMatch(new RegExp(`values\\.${key} =`));
  });

  it("is the only place the core routes' accounts come from", () => {
    for (const route of ALL_ROUTES as { path: string; as?: string }[]) {
      if (route.as) expect(personas, route.path).toContain(route.as);
      for (const [, key] of route.path.matchAll(/{([a-zA-Z]+)}/g)) {
        expect(values, route.path).toContain(key);
      }
    }
  });

  it("writes only to .test hosts, so nothing a page triggers reaches a real site", () => {
    const hosts = [...SEED.matchAll(/https?:\/\/([a-z0-9.-]+)/g)].map(
      (m) => m[1],
    );
    const named = [...SEED.matchAll(/"([a-z0-9-]+(?:\.[a-z0-9-]+)+)"/g)]
      .map((m) => m[1])
      .filter((h) => /\.(test|com|dev|net|org|io)$/.test(h));
    for (const host of [...hosts, ...named]) {
      // example.com only appears as the demo answer the browser is given.
      if (host === "example.com") continue;
      expect(host).toMatch(/\.test$/);
    }
  });
});

describe("the seed's target guard", () => {
  it.each([
    "postgresql://u:p@localhost:5432/db",
    "postgresql://u:p@127.0.0.1:54329/db",
    "postgresql://u:p@[::1]:5432/db",
  ])("accepts %s", (url) => {
    expect(() => assertLocalDatabase(url)).not.toThrow();
  });

  it.each([
    "postgresql://u:p@db.internal.example.com:5432/db",
    "postgresql://u:p@10.0.0.5:5432/db",
    "postgresql://u:p@localhost.evil.test/db",
    "not a url",
  ])("refuses %s", (url) => {
    expect(() => assertLocalDatabase(url)).toThrow(/fresh local database/);
  });

  it("refuses a database that already has an account the seed did not make", async () => {
    const count = (n: number) => async () => ({ rows: [{ n }] });
    await expect(assertFreshDatabase(count(0))).resolves.toBeUndefined();
    await expect(assertFreshDatabase(count(2))).rejects.toThrow(
      /2 real account/,
    );
  });

  it("asks only about accounts outside the seed's own domain", async () => {
    let sql = "";
    await assertFreshDatabase(async (text: string) => {
      sql = text;
      return { rows: [{ n: 0 }] };
    });
    expect(sql).toContain("NOT LIKE '%@layout-gate.test'");
  });
});
