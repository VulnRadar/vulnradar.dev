// @vitest-environment jsdom
import "../../_helpers/dom";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { StatCards, StatCardsSkeleton } from "@/components/shared/stat-cards";

const item = (n: number) => ({ label: `Stat ${n}`, value: n * 1000 });

describe("StatCards", () => {
  it("puts at most four cards in a row, two on a phone", () => {
    const html = renderToStaticMarkup(
      <StatCards items={[1, 2, 3, 4].map(item)} />,
    );
    expect(html).toContain("grid-cols-2 sm:grid-cols-4");
    expect(html).not.toMatch(/sm:grid-cols-[5-9]/);
  });

  it("uses three columns for exactly three cards", () => {
    const html = renderToStaticMarkup(
      <StatCards items={[1, 2, 3].map(item)} />,
    );
    expect(html).toContain("sm:grid-cols-3");
  });

  it("sends everything past four to one details list", () => {
    const { container } = render(
      <StatCards items={[1, 2, 3, 4, 5, 6].map(item)} />,
    );
    expect(container.querySelectorAll("dl")).toHaveLength(1);
    expect(container.querySelectorAll("dt")).toHaveLength(2);
    expect(screen.getByText("Stat 6")).toBeTruthy();
    // four cards, so the grid still holds four
    expect(container.querySelector(".grid")?.children).toHaveLength(4);
  });

  it("adds grouped details with headings that are not H2s", () => {
    const { container } = render(
      <StatCards
        items={[item(1)]}
        details={[
          { heading: "Usage", rows: [{ label: "Keys", value: 7, sub: "50%" }] },
        ]}
      />,
    );
    expect(screen.getByText("Usage").tagName).toBe("P");
    expect(container.querySelector("h2")).toBeNull();
    expect(container.querySelector("dd")?.textContent).toBe("7" + "50%");
  });

  it("formats numbers and prints strings verbatim", () => {
    render(
      <StatCards
        items={[
          { value: 12345, label: "Scans" },
          { value: "A+", label: "Grade", sub: "of 10" },
        ]}
      />,
    );
    expect(screen.getByText("12,345")).toBeTruthy();
    expect(screen.getByText("A+")).toBeTruthy();
    expect(screen.getByText("of 10")).toBeTruthy();
  });

  it("makes an onClick card a button with aria-pressed", () => {
    const onClick = vi.fn();
    render(
      <StatCards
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
    expect(screen.queryByRole("button", { name: /Sent/ })).toBeNull();
  });

  it("draws no icon and no flex-wrap line, and uses the nested tone on request", () => {
    const html = renderToStaticMarkup(
      <StatCards nested items={[1, 2, 3, 4, 5].map(item)} />,
    );
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("flex-wrap");
    expect(html).toContain("border-border/50 bg-card/50");
  });

  it("has a skeleton with the same grid class", () => {
    const loaded = renderToStaticMarkup(<StatCards items={[1, 2].map(item)} />);
    const skeleton = renderToStaticMarkup(<StatCardsSkeleton cards={2} />);
    expect(loaded).toContain("grid-cols-2");
    expect(skeleton).toContain("grid-cols-2");
  });

  it("links a card that has an href and prints its sub line inside the link", () => {
    render(
      <StatCards
        items={[
          {
            value: 3,
            label: "Critical and high",
            sub: "latest scan per host",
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

  it("reserves the sub line in the placeholder when asked", () => {
    const plain = renderToStaticMarkup(<StatCardsSkeleton cards={2} />);
    const withSub = renderToStaticMarkup(<StatCardsSkeleton cards={2} sub />);
    expect(withSub.match(/mt-0\.5/g)).toHaveLength(2);
    expect(plain).not.toContain("mt-0.5");
  });
});
