// @vitest-environment jsdom
/**
 * Ledger 6k5: the schedule editor's category list. "and 12 more" sat off the
 * checkboxes' line and miscounted; it is a "Show N more" control on the same
 * row now, and N is the length of the list it hides.
 */
import "../../../../_helpers/dom";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  ScannerCategories,
  SCANNER_PREVIEW_COUNT,
} from "@/components/profile/tabs/developer/schedules-section";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import { Intl } from "./_intl";

function mount(chosen: readonly string[] = ALL_CATEGORIES, all = true) {
  const onToggle = vi.fn();
  render(
    <Intl>
      <ScannerCategories
        idPrefix="t"
        chosen={chosen}
        all={all}
        onToggle={onToggle}
      />
    </Intl>,
  );
  return onToggle;
}

const boxes = () => screen.getAllByRole("checkbox");

describe("the category list's Show more control", () => {
  it("shows the first few and counts exactly the ones it hides", () => {
    mount();
    expect(boxes()).toHaveLength(SCANNER_PREVIEW_COUNT);
    const hidden = ALL_CATEGORIES.length - boxes().length;
    expect(hidden).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: `Show ${hidden} more` }),
    ).toBeTruthy();
  });

  it("sits on the checkboxes' own row, not under them", () => {
    mount();
    const button = screen.getByRole("button", { name: /Show \d+ more/ });
    const row = button.parentElement as HTMLElement;
    expect(row.contains(boxes()[0])).toBe(true);
    expect(row.className).toContain("flex-wrap");
    expect(row.className).toContain("items-center");
    expect(button.className).toContain("self-center");
  });

  it("opens to every category, and the control then offers Show fewer", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Show \d+ more/ }));
    expect(boxes()).toHaveLength(ALL_CATEGORIES.length);
    const fewer = screen.getByRole("button", { name: "Show fewer" });
    expect(fewer.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(fewer);
    expect(boxes()).toHaveLength(SCANNER_PREVIEW_COUNT);
  });

  it("says how many are on in words, and reports a toggle for a hidden one too", () => {
    const onToggle = mount(ALL_CATEGORIES.slice(0, 5), false);
    expect(
      screen.getByText(
        `5 of ${ALL_CATEGORIES.length} selected. At least one stays on.`,
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Show \d+ more/ }));
    fireEvent.click(boxes()[ALL_CATEGORIES.length - 1]);
    expect(onToggle).toHaveBeenCalledWith(
      ALL_CATEGORIES[ALL_CATEGORIES.length - 1],
      true,
    );
  });

  it("states the all-on case without a count", () => {
    mount();
    expect(
      screen.getByText(
        `All ${ALL_CATEGORIES.length} selected. Untick to narrow it (at least one stays on).`,
      ),
    ).toBeTruthy();
  });
});
