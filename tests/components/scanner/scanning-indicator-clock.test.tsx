// @vitest-environment jsdom
/**
 * The scan page's elapsed clock and its findings timing. The clock counts real
 * time from the moment the page mounted, in whole seconds, and the list says
 * how long ago each finding first showed up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  render as baseRender,
  screen,
  within,
} from "@testing-library/react";
import "../../_helpers/dom";
import { ScanningIndicator } from "@/components/scanner/scanning-indicator";
import { Intl } from "../../_helpers/intl";
const render = (
  ui: Parameters<typeof baseRender>[0],
  options?: Parameters<typeof baseRender>[1],
) => baseRender(ui, { wrapper: Intl, ...options });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the elapsed clock", () => {
  it("starts at 0:00 and counts the seconds the scan has been running", () => {
    render(
      <ScanningIndicator
        url="https://example.test/"
        categoriesCompleted={2}
        categoriesTotal={10}
      />,
    );
    expect(screen.getByText("0:00")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(42_000);
    });
    expect(screen.getByText("0:42")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText("1:12")).toBeTruthy();
  });

  it("keeps counting before the first poll has real progress", () => {
    render(<ScanningIndicator url="https://example.test/" />);
    act(() => {
      vi.advanceTimersByTime(9_000);
    });
    expect(screen.getByText("0:09")).toBeTruthy();
  });
});

describe("how long ago a finding showed up", () => {
  it("says now, then counts minutes from the poll that brought it", () => {
    render(
      <ScanningIndicator
        url="https://example.test/"
        categoriesCompleted={1}
        categoriesTotal={10}
        partialFindings={[
          { severity: "low", title: "Cookie Missing SameSite" },
        ]}
      />,
    );
    expect(screen.getByText("now")).toBeTruthy();

    act(() => {
      // The shared formatter says "now" for anything under a minute.
      vi.advanceTimersByTime(125_000);
    });
    expect(screen.getByText("2 min. ago")).toBeTruthy();
  });
});

describe("the check families list", () => {
  it("moves each family from queued to running to done as the scan reaches it", () => {
    render(
      <ScanningIndicator
        url="https://example.test/"
        categoriesCompleted={2}
        categoriesTotal={17}
        currentCategory="tls"
      />,
    );
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    const aside = screen.getByRole("complementary", { name: "Check families" });
    for (const group of ["Running", "Queued", "Done"]) {
      expect(within(aside).getByText(group)).toBeTruthy();
    }
    expect(
      within(aside).getByText(/^2 done, 1 running, \d+ queued$/),
    ).toBeTruthy();
  });
});
