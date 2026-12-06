import { createElement } from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ScanningIndicator,
  familiesProgressText,
} from "@/components/scanner/scanning-indicator";

function render(done: number, total: number): string {
  return renderToStaticMarkup(
    createElement(ScanningIndicator, {
      url: "example.com",
      categoriesCompleted: done,
      categoriesTotal: total,
    }),
  );
}

describe("familiesProgressText", () => {
  it("counts families, never checks", () => {
    expect(familiesProgressText(4, 20)).toBe("4 of 20 check families");
  });

  it("never reads past the total", () => {
    expect(familiesProgressText(25, 20)).toBe("20 of 20 check families");
  });
});

describe("ScanningIndicator progress words", () => {
  it("prints the visible counter and the screen reader status with the same words", () => {
    const html = render(4, 20);
    expect(html).toContain(">4 of 20 check families<");
    expect(html).toContain("4 of 20 check families complete.");
  });

  it("no longer calls a family count a number of checks", () => {
    expect(render(4, 20)).not.toMatch(/4 of 20 checks/);
  });

  it("shows no counter before the first poll has real progress", () => {
    const html = render(0, 0);
    expect(html).not.toContain("check families<");
    expect(html).toContain("Scan starting.");
  });
});
