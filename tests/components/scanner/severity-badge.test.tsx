/**
 * The badge has two forms and both always carry the word: the strong tinted
 * chip for headers and cells, and the quiet dot-and-word line for lists.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup as baseRenderToStaticMarkup } from "react-dom/server";
import {
  SEVERITY_ORDER,
  SeverityBadge,
} from "@/components/scanner/severity-badge";
import { Intl } from "../../_helpers/intl";
import { createElement, type ReactElement } from "react";
const renderToStaticMarkup = (node: ReactElement) =>
  baseRenderToStaticMarkup(createElement(Intl, null, node));

describe("SeverityBadge", () => {
  it.each(SEVERITY_ORDER)("%s names itself in both forms", (severity) => {
    for (const variant of ["strong", "quiet"] as const) {
      const html = renderToStaticMarkup(
        <SeverityBadge severity={severity} variant={variant} />,
      );
      expect(html.toLowerCase()).toContain(severity);
    }
  });

  it("is the tinted 24px chip by default, with no uppercase and no border", () => {
    const html = renderToStaticMarkup(<SeverityBadge severity="critical" />);
    expect(html).toContain("h-6");
    expect(html).toContain("bg-[hsl(var(--severity-critical))]/10");
    expect(html).toContain("text-[hsl(var(--severity-critical))]");
    expect(html).not.toContain("uppercase");
    expect(html).not.toMatch(/\bborder\b/);
  });

  it("is a dot and a foreground word with no surface when quiet", () => {
    const html = renderToStaticMarkup(
      <SeverityBadge severity="high" variant="quiet" />,
    );
    expect(html).toContain("text-foreground");
    expect(html).toContain("bg-[hsl(var(--severity-high))]");
    expect(html).not.toContain("/10");
    expect(html).not.toContain("h-6");
  });

  it("marks the dot decorative so the word is the only thing read", () => {
    expect(
      renderToStaticMarkup(<SeverityBadge severity="low" variant="quiet" />),
    ).toContain('aria-hidden="true"');
  });
});
