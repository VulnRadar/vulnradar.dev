/**
 * PaginationControl is a navigation landmark whose arrows stay focusable at
 * the ends of the list (ux-a11y-5), and its range reads as words (ux-copy-6).
 * Static markup only: no DOM is needed for any of it.
 */
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PageArrowButton,
  PaginationControl,
} from "@/components/ui/pagination-control";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

function render(over: Partial<Parameters<typeof PaginationControl>[0]> = {}) {
  return renderToStaticMarkup(
    <PaginationControl
      currentPage={4}
      totalPages={4}
      onPageChange={() => {}}
      pageSize={25}
      onPageSizeChange={() => {}}
      totalItems={80}
      {...over}
    />,
  );
}

describe("PaginationControl markup", () => {
  it("is a labelled navigation landmark", () => {
    expect(render()).toMatch(/^<nav aria-label="Pagination"/);
  });

  it("labels the size group by its Show label and each size by what it does", () => {
    const html = render();
    const labelId = /<span id="([^"]+)"[^>]*>Show<\/span>/.exec(html)?.[1];
    expect(labelId).toBeTruthy();
    expect(html).toContain(`role="group" aria-labelledby="${labelId}"`);
    for (const size of [10, 25, 50, 100]) {
      expect(html).toContain(`aria-label="Show ${size} per page"`);
    }
  });

  it("announces the range in a status region, in words", () => {
    const html = render();
    expect(html).toMatch(
      /<span role="status" class="sr-only">76 to 80 of 80<\/span>/,
    );
    expect(html).not.toMatch(/\d–\d/);
  });

  it("keeps Next on the last page focusable: aria-disabled, never disabled", () => {
    const html = render();
    const next = /<button[^>]*aria-label="Next page"[^>]*>/.exec(html)?.[0];
    expect(next).toBeTruthy();
    expect(next).toContain('aria-disabled="true"');
    expect(next).toContain('type="button"');
    expect(next).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/);
  });

  it("leaves the arrows that can act enabled", () => {
    const html = render({ currentPage: 2 });
    const prev = /<button[^>]*aria-label="Previous page"[^>]*>/.exec(html)?.[0];
    expect(prev).toContain('aria-disabled="false"');
  });
});

describe("PageArrowButton", () => {
  function click(disabled: boolean) {
    const onActivate = vi.fn();
    const el = PageArrowButton({
      disabled,
      onActivate,
      label: "Next page",
      children: null,
    });
    expect(isValidElement(el)).toBe(true);
    (el as ReactElement<{ onClick: () => void }>).props.onClick();
    return onActivate;
  }

  it("does nothing when activated while aria-disabled", () => {
    expect(click(true)).not.toHaveBeenCalled();
  });

  it("changes the page when it can", () => {
    expect(click(false)).toHaveBeenCalledTimes(1);
  });
});

describe("PaginationControl on a phone", () => {
  const button = (html: string, label: string) =>
    new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`).exec(html)?.[0] ?? "";

  it("collapses the numbers to the current page and says how many there are", () => {
    const html = render({ currentPage: 3, totalPages: 9, totalItems: 214 });
    expect(button(html, "Page 3")).not.toContain("max-sm:hidden");
    for (const page of [1, 2, 4, 9]) {
      expect(button(html, `Page ${page}`)).toContain("max-sm:hidden");
    }
    expect(html).toMatch(/sm:hidden[^>]*>of 9</);
  });

  it("hides first and last page and the ellipsis, and keeps previous and next", () => {
    const html = render({ currentPage: 5, totalPages: 12, totalItems: 300 });
    expect(button(html, "First page")).toContain("max-sm:hidden");
    expect(button(html, "Last page")).toContain("max-sm:hidden");
    expect(button(html, "Previous page")).not.toContain("max-sm:hidden");
    expect(button(html, "Next page")).not.toContain("max-sm:hidden");
    expect(html).toMatch(/<span[^>]*max-sm:hidden[^>]*>\.\.\.<\/span>/);
  });

  it("keeps every phone control at 44px", () => {
    const html = render({ currentPage: 3, totalPages: 9, totalItems: 214 });
    expect(button(html, "Next page")).toContain("h-11 w-11");
    expect(button(html, "Page 3")).toContain("h-11 min-w-11");
  });
});
