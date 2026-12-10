// @vitest-environment jsdom
/**
 * perf-client-2: the search box handed the page every keystroke, so each
 * character re-filtered the list, re-rendered the page and wrote the address
 * bar. It keeps the typing itself and tells the page after a 250 ms pause.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { HistoryFilters } from "@/components/history/history-filters";
import {
  DEFAULT_HISTORY_QUERY,
  type HistoryQuery,
} from "@/components/history/history-filter-utils";

function box() {
  return screen.getByLabelText(
    "Filter scan history by URL",
  ) as HTMLInputElement;
}

function mount(query: HistoryQuery, onChange = vi.fn()) {
  const view = render(
    <Intl>
      <HistoryFilters
        query={query}
        onChange={onChange}
        allTags={[]}
        showDropdowns={false}
      />
    </Intl>,
  );
  const again = (next: HistoryQuery) =>
    view.rerender(
      <Intl>
        <HistoryFilters
          query={next}
          onChange={onChange}
          allTags={[]}
          showDropdowns={false}
        />
      </Intl>,
    );
  return { onChange, again };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the history search box", () => {
  it("shows every keystroke at once and reports once, after the pause", () => {
    const { onChange } = mount(DEFAULT_HISTORY_QUERY);
    for (let i = 1; i <= 20; i++) {
      fireEvent.change(box(), { target: { value: "x".repeat(i) } });
      act(() => void vi.advanceTimersByTime(10));
    }
    expect(box().value).toBe("x".repeat(20));
    expect(onChange).not.toHaveBeenCalled();

    act(() => void vi.advanceTimersByTime(250));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ search: "x".repeat(20) });
  });

  it("starts from the search the URL carried", () => {
    mount({ ...DEFAULT_HISTORY_QUERY, search: "example.com" });
    expect(box().value).toBe("example.com");
  });

  it("takes a search that was changed from outside, and drops what was waiting", () => {
    const { onChange, again } = mount({
      ...DEFAULT_HISTORY_QUERY,
      search: "old",
    });
    fireEvent.change(box(), { target: { value: "typed" } });
    again(DEFAULT_HISTORY_QUERY);
    expect(box().value).toBe("");

    act(() => void vi.advanceTimersByTime(1000));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not overwrite what is being typed when its own write comes back", () => {
    const { onChange, again } = mount(DEFAULT_HISTORY_QUERY);
    fireEvent.change(box(), { target: { value: "ab" } });
    act(() => void vi.advanceTimersByTime(250));
    expect(onChange).toHaveBeenCalledWith({ search: "ab" });

    fireEvent.change(box(), { target: { value: "abc" } });
    again({ ...DEFAULT_HISTORY_QUERY, search: "ab" });
    expect(box().value).toBe("abc");

    act(() => void vi.advanceTimersByTime(250));
    expect(onChange).toHaveBeenLastCalledWith({ search: "abc" });
  });
});
