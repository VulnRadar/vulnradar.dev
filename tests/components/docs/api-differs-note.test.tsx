import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) =>
    createElement("a", { href }, children as never),
}));

import {
  CHANGE_TITLES,
  DiffersFromV3,
  MigrationText,
  changeAnchor,
} from "@/components/docs/api-differs-note";
import { OPS_IN_V3, V3_TO_V4 } from "@/lib/api/migration";
import { OP_NAMES, type OpName } from "@/lib/api/v4/types";

const render = (op: OpName) =>
  renderToStaticMarkup(createElement(DiffersFromV3, { op }));

describe("DiffersFromV3", () => {
  it.each(OPS_IN_V3.map((op) => [op] as const))(
    "renders exactly the rows that list %s",
    (op) => {
      const html = render(op);
      const rows = V3_TO_V4.filter((change) => change.ops.includes(op));
      expect(html).toContain("Differs from v3");
      for (const change of rows) {
        expect(html).toContain(
          `href="/docs/api/migrate-v4#${changeAnchor(change.id)}"`,
        );
        expect(html).toContain(CHANGE_TITLES[change.id]);
      }
      const links = html.match(/href="\/docs\/api\/migrate-v4#/g) ?? [];
      expect(links).toHaveLength(rows.length);
    },
  );

  it("shows the v4 behaviour first and the v3 one second", () => {
    const html = render("history.list");
    expect(html.indexOf("findingsCount")).toBeGreaterThan(-1);
    expect(html.indexOf("findingsCount")).toBeLessThan(
      html.indexOf("findings_count"),
    );
  });

  it("gives every operation v3 had at least the error-shape note", () => {
    for (const op of OPS_IN_V3) expect(render(op)).toContain("One error shape");
  });

  it("says nothing about v3 on an operation v3 never had", () => {
    const added = OP_NAMES.filter((op) => !OPS_IN_V3.includes(op));
    expect(added).toContain("badges.create");
    for (const op of added) expect(render(op), op).toBe("");
  });

  it("renders nothing for an operation no row mentions", () => {
    expect(render("not.an.operation" as OpName)).toBe("");
  });
});

describe("MigrationText", () => {
  it("turns text between backticks into code and leaves the rest alone", () => {
    expect(
      renderToStaticMarkup(
        createElement(MigrationText, { text: "Read `id`, not `scanId`." }),
      ),
    ).toMatch(
      /<span>Read <\/span><code[^>]*>id<\/code><span>, not <\/span><code[^>]*>scanId<\/code><span>\.<\/span>/,
    );
  });
});
