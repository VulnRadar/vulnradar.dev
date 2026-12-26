/**
 * The legal pages go through the docs' translator. Here: English readers get
 * the page as it is written whatever the owner has set, and nothing an owner
 * set is ever part of a message. The translator itself is tested in
 * tests/components/docs/docs-translate.test.tsx.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { LEGAL_NAV_PAGES } from "@/components/legal/legal-pages";
import {
  EXAMPLE_OPERATOR,
  LEGAL_SETUPS,
} from "../../../scripts/docs/extract-translations.mjs";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);
vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
}));

const ROOT = path.resolve(__dirname, "../../..");
const html = (node: ReactNode) => renderToStaticMarkup(<>{node}</>);
const load = (file: string) =>
  import(/* @vite-ignore */ path.join(ROOT, file)) as Promise<
    Record<string, unknown>
  >;

const CLIENT_FILES = ["components/legal", "components/shared"]
  .flatMap((dir) =>
    readdirSync(path.join(ROOT, dir)).map((file) => `${dir}/${file}`),
  )
  .filter(
    (file) =>
      file.endsWith(".tsx") &&
      /^"use client"/m.test(readFileSync(path.join(ROOT, file), "utf8")),
  );

/** The operator's settings are read when the modules load, so all load again. */
async function setUp(setup: Record<string, string>) {
  for (const [key, value] of Object.entries(setup)) vi.stubEnv(key, value);
  vi.resetModules();
  // What Next's server does with a "use client" file: see docs-translate.test.
  const modules = await Promise.all(CLIENT_FILES.map(load));
  modules.push({ Link: (await import("next/link")).default });
  for (const component of modules.flatMap((module) => Object.values(module))) {
    if (typeof component !== "function" || "$$typeof" in component) continue;
    Object.defineProperty(component, "$$typeof", {
      value: Symbol.for("react.client.reference"),
    });
  }
}

type Body = ReactElement<{
  page: string;
  as: string;
  className: string;
  children: ReactNode;
}>;

async function legalPage(key: string) {
  const { default: Page } = await load(`app/legal/${key}/page.tsx`);
  const { translateDocsTree } =
    await import("@/components/docs/docs-translate");
  const body = (await (Page as () => unknown)()) as Body;
  return { body, translateDocsTree };
}

afterAll(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const OWN_VALUES = [
  ...Object.values(EXAMPLE_OPERATOR).flatMap((value) => value.split(" | ")),
  "scanner.example.org",
].map((value) => value.toLowerCase());

describe.each(LEGAL_SETUPS.map((setup, i) => ({ i, setup })))(
  "with the operator's settings, mix $i",
  ({ setup }) => {
    beforeAll(() => setUp(setup), 120_000);

    it.each(LEGAL_NAV_PAGES.map(({ key }) => key))(
      "%s is left as it was written, and lists nobody",
      async (key) => {
        const { body, translateDocsTree } = await legalPage(key);
        const { page, className, children } = body.props;
        expect(page).toBe(`legal-${key}`);

        const asWritten = html(
          <article className={className}>{children}</article>,
        );
        expect(html(body)).toBe(asWritten);

        const messages: string[] = [];
        const rebuilt = translateDocsTree(children, (english) => {
          messages.push(english);
          return undefined;
        });
        expect(html(<article className={className}>{rebuilt}</article>)).toBe(
          asWritten,
        );
        const listed = messages.join("\n").toLowerCase();
        expect(OWN_VALUES.filter((value) => listed.includes(value))).toEqual(
          [],
        );
      },
      30_000,
    );
  },
);

describe("with everything set", () => {
  beforeAll(() => setUp(LEGAL_SETUPS[LEGAL_SETUPS.length - 1]), 120_000);

  it("prints the values the messages leave out", async () => {
    const text =
      html((await legalPage("terms")).body) +
      html((await legalPage("dmca")).body);
    for (const name of [
      "OPERATOR_NAME",
      "OPERATOR_TRADE_NAME",
      "OPERATOR_DESCRIPTION",
      "OPERATOR_GOVERNING_STATE",
      "DMCA_AGENT_NAME",
      "DMCA_AGENT_PHONE",
      "DMCA_AGENT_EMAIL",
      "DMCA_DIRECTORY_NAMES",
      "LEGAL_EMAIL",
    ] as const) {
      expect(text, name).toContain(EXAMPLE_OPERATOR[name]);
    }
    expect(text).toContain("1 Example Street, Exampletown, EX 00000");
  });

  it("translates a clause and its contents entry alike, on the same anchor", async () => {
    const { body, translateDocsTree } = await legalPage("terms");
    const german: Record<string, string> = {
      "9. Indemnification": "9. Freistellung",
      "You and <1/> agree that any dispute will be resolved through binding arbitration, rather than in court, except for claims in small claims court. Before initiating arbitration, contact us at <2/> to attempt informal resolution.":
        "Schreiben Sie zuerst an <2/>. Streit mit <1/> geht vor ein Schiedsgericht.",
    };
    const shown = html(
      translateDocsTree(body.props.children, (english) => german[english]),
    );
    expect(shown).not.toContain("9. Indemnification");
    expect(shown).toContain('<a href="#indemnification"');
    expect(shown).toContain(">9. Freistellung</a>");
    expect(shown).toMatch(
      /<h2 id="indemnification-heading"[^>]*><a[^>]*>9<\/a><span[^>]*>Freistellung<\/span>/,
    );
    expect(shown).toContain(
      "Schreiben Sie zuerst an legal@example.com. Streit mit Example Operator LLC, doing business as ExampleTrade geht vor",
    );
  });
});
