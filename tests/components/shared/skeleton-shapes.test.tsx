// @vitest-environment jsdom
/**
 * A loading region is busy to a screen reader, holds the size of the real rows,
 * and after eight seconds says in words that it is still waiting.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("./_intl")).englishIntl(await importOriginal()),
);

import { act, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import {
  SkeletonLines,
  SkeletonRegion,
  SkeletonRows,
} from "@/components/shared/skeleton-shapes";
import { STILL_LOADING_MS } from "@/components/shared/still-loading";

afterEach(() => vi.useRealTimers());

describe("SkeletonRegion", () => {
  it("is a labelled, busy status region", () => {
    render(
      <SkeletonRegion label="Loading your scans">
        <SkeletonRows rows={2} />
      </SkeletonRegion>,
    );
    const region = screen.getByRole("status", { name: "Loading your scans" });
    expect(region.getAttribute("aria-busy")).toBe("true");
  });

  it("says it is still loading only after eight seconds", () => {
    vi.useFakeTimers();
    render(
      <SkeletonRegion label="Loading your scans">
        <SkeletonRows rows={1} />
      </SkeletonRegion>,
    );
    expect(STILL_LOADING_MS).toBe(8000);
    act(() => vi.advanceTimersByTime(STILL_LOADING_MS - 1));
    expect(screen.queryByText(/Still loading/)).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText(/Still loading/)).toBeTruthy();
  });
});

describe("skeleton shapes", () => {
  it("draws the 36px mark a row that starts with a grade has", () => {
    const { container } = render(<SkeletonRows rows={3} mark />);
    expect(container.querySelectorAll(".size-9")).toHaveLength(3);
    expect(
      render(<SkeletonRows rows={3} />).container.querySelector(".size-9"),
    ).toBeNull();
  });

  it("gives a panel body lines of different lengths", () => {
    const { container } = render(<SkeletonLines />);
    const widths = [
      ...(container.firstElementChild as HTMLElement).children,
    ].map((el) => (el as HTMLElement).style.width);
    expect(widths).toEqual(["70%", "55%", "80%", "40%"]);
  });
});

describe("the primitives SkeletonRegion", () => {
  it("says it is still loading after eight seconds, outside the hidden drawing", async () => {
    const { SkeletonRegion: Region, SkeletonBlock } =
      await import("@/components/shared/skeleton");
    vi.useFakeTimers();
    render(
      <Region label="Loading scan history">
        <SkeletonBlock height={19} />
      </Region>,
    );
    expect(screen.queryByText(/Still loading/)).toBeNull();
    act(() => vi.advanceTimersByTime(STILL_LOADING_MS));
    const line = screen.getByText(/Still loading/);
    expect(line.closest("[aria-hidden]")).toBeNull();
    expect(line.closest("[role=status]")).toBeTruthy();
  });
});
