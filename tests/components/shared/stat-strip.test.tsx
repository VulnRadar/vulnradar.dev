// @vitest-environment jsdom
import "../../_helpers/dom";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { Users } from "lucide-react";
import {
  StatStrip,
  StatStripSkeleton,
  StatStrips,
  stripColumns,
} from "@/components/shared/stat-strip";

const item = (n: number) => ({
  label: `Stat ${n}`,
  value: n * 1000,
  icon: Users,
});

describe("stripColumns", () => {
  it("is five at most, and splits more evenly rather than leaving a hole", () => {
    expect([1, 2, 3, 4, 5].map(stripColumns)).toEqual([1, 2, 3, 4, 5]);
    expect([6, 7, 8, 9, 10, 11].map(stripColumns)).toEqual([3, 4, 4, 5, 5, 4]);
  });
});

describe("StatStrip", () => {
  it("draws every item as a tile, never a details list", () => {
    const { container } = render(
      <StatStrip items={[1, 2, 3, 4, 5, 6, 7].map(item)} />,
    );
    expect(container.querySelectorAll("svg")).toHaveLength(7);
    expect(container.querySelector("dl")).toBeNull();
    expect(screen.getByText("7,000")).toBeTruthy();
  });

  it("greys the icon of a zero and keeps the tone otherwise", () => {
    const { container } = render(
      <StatStrip
        items={[
          { label: "Bad", value: 0, icon: Users, tone: "destructive" },
          { label: "Good", value: 3, icon: Users, tone: "success" },
        ]}
      />,
    );
    const html = container.innerHTML;
    expect(html).toContain("bg-muted text-muted-foreground");
    expect(html).toContain("text-[hsl(var(--success))]");
    expect(html).not.toContain("text-destructive");
  });

  it("shows a short sub as a suffix and a long one as its own line", () => {
    render(
      <StatStrip
        items={[
          { ...item(1), label: "A", sub: "40%" },
          { ...item(2), label: "B", sub: "in the last 7 days" },
        ]}
      />,
    );
    expect(screen.getByText("40%").className).toContain("ml-1.5");
    expect(screen.getByText("in the last 7 days").className).not.toContain(
      "ml-1.5",
    );
  });

  it("makes an onClick tile a pressed-state button", () => {
    const onClick = vi.fn();
    render(<StatStrip items={[{ ...item(1), onClick, active: true }]} />);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("puts a heading over a group", () => {
    render(<StatStrips groups={[{ heading: "Usage", items: [item(1)] }]} />);
    expect(screen.getByText("Usage")).toBeTruthy();
  });
});

describe("StatStripSkeleton", () => {
  it("draws the same container and tile sizing as the loaded strip", () => {
    const loaded = renderToStaticMarkup(<StatStrip items={[1, 2].map(item)} />);
    const skeleton = renderToStaticMarkup(<StatStripSkeleton cells={2} />);
    for (const cls of [
      "rounded-xl border border-border bg-border",
      "basis-[",
    ]) {
      expect(loaded).toContain(cls);
      expect(skeleton).toContain(cls);
    }
    expect(skeleton.match(/h-7 w-7|height:28px/g)?.length ?? 0).toBeGreaterThan(
      0,
    );
  });

  it("draws one strip per group", () => {
    const html = renderToStaticMarkup(<StatStripSkeleton groups={[3, 4]} />);
    expect(
      html.match(/rounded-xl border border-border bg-border/g),
    ).toHaveLength(2);
  });
});
