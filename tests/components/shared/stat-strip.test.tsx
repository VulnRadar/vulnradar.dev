// @vitest-environment jsdom
import "../../_helpers/dom";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  StatStrip,
  StatStripSkeleton,
  type StatStripItem,
} from "@/components/shared/stat-strip";
import { Search } from "lucide-react";

/**
 * The calm stat line (ledger 6k17): 15px semibold foreground numbers, muted
 * labels, no per-number colour, no icon in a coloured square.
 */
describe("StatStrip", () => {
  it("ignores textTone and iconTone and draws no icon", () => {
    const items: StatStripItem[] = [
      {
        value: 12,
        label: "Critical",
        textTone: "text-[hsl(var(--severity-critical))]",
        iconTone: "destructive",
        icon: Search,
      },
    ];
    const { container } = render(<StatStrip items={items} />);
    expect(container.innerHTML).not.toContain("severity-critical");
    expect(container.innerHTML).not.toContain("bg-destructive");
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.getByText("12").className).toContain("text-foreground");
  });

  it("formats numbers and prints strings verbatim", () => {
    render(
      <StatStrip
        items={[
          { value: 12345, label: "Scans" },
          { value: "A+", label: "Grade" },
        ]}
      />,
    );
    expect(screen.getByText("12,345")).toBeTruthy();
    expect(screen.getByText("A+")).toBeTruthy();
  });

  it("keeps onClick with aria-pressed", () => {
    const onClick = vi.fn();
    render(
      <StatStrip
        items={[
          { value: 3, label: "Failed", onClick, active: true },
          { value: 9, label: "Sent" },
        ]}
      />,
    );
    const button = screen.getByRole("button", { name: /Failed/ });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
    // a count without onClick is not a control
    expect(screen.queryByRole("button", { name: /Sent/ })).toBeNull();
  });

  it("drops the hairline when not bordered", () => {
    const a = renderToStaticMarkup(<StatStrip items={[]} />);
    const b = renderToStaticMarkup(<StatStrip items={[]} bordered={false} />);
    expect(a).toContain("border-b");
    expect(b).not.toContain("border-b");
  });

  it("matches the placeholder's line shape", () => {
    const loaded = renderToStaticMarkup(
      <StatStrip items={[{ value: 1, label: "a" }]} />,
    );
    const skeleton = renderToStaticMarkup(<StatStripSkeleton cells={1} />);
    const lineClasses = loaded.match(/class="([^"]*grid-cols-2[^"]*)"/)?.[1];
    expect(lineClasses).toBeTruthy();
    expect(skeleton).toContain(lineClasses);
  });

  it("links a count that has an href and prints its note beneath it", () => {
    render(
      <StatStrip
        items={[
          {
            value: 3,
            label: "Critical and high",
            note: "latest scan per host",
            href: "/history?severity=high",
          },
          { value: 9, label: "Scans" },
        ]}
      />,
    );
    const link = screen.getByRole("link", { name: /Critical and high/ });
    expect(link.getAttribute("href")).toBe("/history?severity=high");
    expect(link.textContent).toContain("latest scan per host");
    expect(screen.queryByRole("link", { name: /Scans/ })).toBeNull();
  });

  it("reserves the note line in the placeholder when asked", () => {
    const plain = renderToStaticMarkup(<StatStripSkeleton cells={2} />);
    const noted = renderToStaticMarkup(
      <StatStripSkeleton cells={2} withNote />,
    );
    expect(noted.length).toBeGreaterThan(plain.length);
    expect(noted.match(/flex min-w-0 flex-col gap-0.5/g)).toHaveLength(2);
  });
});
