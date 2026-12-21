import { createElement } from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { Intl } from "../../_helpers/intl";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import {
  ScanningIndicator,
  familiesProgressText,
  formatElapsed,
} from "@/components/scanner/scanning-indicator";

function render(
  done: number,
  total: number,
  extra: Record<string, unknown> = {},
): string {
  return renderToStaticMarkup(
    createElement(
      Intl,
      null,
      createElement(ScanningIndicator, {
        url: "https://example.com/",
        categoriesCompleted: done,
        categoriesTotal: total,
        ...extra,
      }),
    ),
  );
}

const t = createTranslator({
  locale: "en",
  messages: CATALOG.en,
  namespace: "scan",
});

describe("the active probes step", () => {
  const probes = t("category.active-probes.label");

  it("is listed for a probe the active-probes branch runs", () => {
    expect(
      render(0, 0, { categories: ["headers", "active-probes:xss"] }),
    ).toContain(probes);
  });

  it("is not listed for the API quality probes, which run in that pass", () => {
    const html = render(0, 0, {
      categories: ["headers", "active-probes:api-methods"],
    });
    expect(html).not.toContain(probes);
  });
});

describe("familiesProgressText", () => {
  it("counts families, never checks", () => {
    expect(familiesProgressText(4, 20, t)).toBe("4 of 20 check families");
  });

  it("never reads past the total", () => {
    expect(familiesProgressText(25, 20, t)).toBe("20 of 20 check families");
  });
});

describe("formatElapsed", () => {
  it("reads as a clock", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(42_000)).toBe("0:42");
    expect(formatElapsed(65_400)).toBe("1:05");
    expect(formatElapsed(12 * 60_000 + 5_000)).toBe("12:05");
  });

  it("never goes negative", () => {
    expect(formatElapsed(-3_000)).toBe("0:00");
  });
});

describe("ScanningIndicator progress words", () => {
  it("prints the visible counter and the screen reader status with the same words", () => {
    const html = render(4, 20);
    expect(html).toContain("<b");
    expect(html).toMatch(/>4 of(?: |<!-- -->)*20<\/b>/);
    expect(html).toContain("check families done");
    expect(html).toContain("4 of 20 check families complete.");
  });

  it("no longer calls a family count a number of checks", () => {
    expect(render(4, 20)).not.toMatch(/4 of 20 checks/);
  });

  it("shows no family counter before the first poll has real progress", () => {
    const html = render(0, 0);
    expect(html).not.toContain("check families done");
    expect(html).toContain("Scan starting.");
  });
});

describe("ScanningIndicator layout", () => {
  it("heads the page with the host and holds the one h1", () => {
    const html = render(1, 5);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toMatch(/Scanning[\s\S]*font-mono[^>]*>example\.com</);
    expect(html).toContain(
      `Quick scan, ${ALL_CATEGORIES.length} check families. Started `,
    );
  });

  it("puts Cancel in the header only when the scan has an id to cancel", () => {
    expect(render(1, 5)).not.toContain("Cancel scan");
    const html = render(1, 5, { onCancel: () => {} });
    expect(html).toContain("Cancel scan");
    expect(html.indexOf("Cancel scan")).toBeLessThan(
      html.indexOf("Scan progress"),
    );
  });

  it("tells the reader they can leave, with the notification settings link", () => {
    const html = render(1, 5);
    expect(html).toContain("You can leave this page.");
    expect(html).toContain("/profile?tab=notifications");
  });

  it("lists findings newest first with a severity tally and a show-more control", () => {
    const partialFindings = [
      "one",
      "two",
      "three",
      "four",
      "five",
      "six",
      "seven",
      "eight",
    ].map((title, i) => ({
      severity: i === 0 ? "critical" : "low",
      title,
    }));
    const html = render(4, 18, { partialFindings });
    expect(html.indexOf(">eight<")).toBeLessThan(html.indexOf(">three<"));
    // Six listed, two behind the control.
    expect(html).toContain("Show 2 more");
    expect(html).not.toContain(">one<");
    expect(html).toContain("8</b>");
  });
});
