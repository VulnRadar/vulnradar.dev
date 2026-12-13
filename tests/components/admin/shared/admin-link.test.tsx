/**
 * AdminLink is the plain anchor unless the admin page has said it can switch
 * tabs itself, and then only for an ordinary left click.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, isValidElement, type ReactElement } from "react";

const { AdminLink, AdminNavProvider } =
  await import("@/components/admin/shared/admin-link");

const HREF = "/admin?tab=users&user=7";

/** The anchor AdminLink renders, with its click handler, no DOM needed. */
function anchorOf(navigate: ((href: string) => void) | null) {
  let node: unknown = null;
  // Call AdminLink inside a stand-in provider by reading its context value.
  const Capture = () => {
    node = AdminLink({ href: HREF, children: "Ada", target: undefined });
    return null;
  };
  renderToStaticMarkup(
    navigate
      ? createElement(
          AdminNavProvider,
          { value: navigate },
          createElement(Capture),
        )
      : createElement(Capture),
  );
  return node as ReactElement<{ onClick: (e: unknown) => void }>;
}

function click(
  navigate: ((href: string) => void) | null,
  event: Partial<{
    button: number;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
  }> = {},
) {
  const preventDefault = vi.fn();
  const el = anchorOf(navigate);
  expect(isValidElement(el)).toBe(true);
  el.props.onClick({
    button: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault,
    ...event,
  });
  return preventDefault;
}

describe("AdminLink", () => {
  it("renders a real anchor with the destination", () => {
    expect(
      renderToStaticMarkup(createElement(AdminLink, { href: HREF }, "Ada")),
    ).toBe(`<a href="/admin?tab=users&amp;user=7">Ada</a>`);
  });

  it("switches tabs in place on a plain click inside the page", () => {
    const navigate = vi.fn();
    const prevented = click(navigate);
    expect(navigate).toHaveBeenCalledWith(HREF);
    expect(prevented).toHaveBeenCalled();
  });

  it("leaves ctrl, meta, shift, alt and middle clicks to the browser", () => {
    for (const event of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      const navigate = vi.fn();
      const prevented = click(navigate, event);
      expect(navigate, JSON.stringify(event)).not.toHaveBeenCalled();
      expect(prevented).not.toHaveBeenCalled();
    }
  });

  it("is the plain anchor outside the provider", () => {
    const prevented = click(null);
    expect(prevented).not.toHaveBeenCalled();
  });
});
