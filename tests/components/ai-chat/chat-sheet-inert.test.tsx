// @vitest-environment jsdom
import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { useInertBackground } from "@/lib/hooks/use-modal-a11y";

/**
 * The chat sheet is mounted beside the page, as its own child of <body>, the
 * way the root layout mounts it. aria-modal on the sheet only holds if every
 * other body child leaves the accessibility tree and the tab order while it is
 * up, and comes back when it closes.
 */
function Sheet({ open }: { open: boolean }) {
  const ref = createRef<HTMLDivElement>();
  // The ref is attached before effects run, so reading it there is safe.
  useInertBackground(open, ref);
  return <div ref={ref} role="dialog" aria-modal="true" />;
}

function mountBesidePage(open: boolean) {
  document.body.innerHTML = `<main id="page"><a href="/x">page link</a></main><div id="host"></div>`;
  const host = document.getElementById("host")!;
  const view = render(<Sheet open={open} />, { container: host });
  return { view, host, page: document.getElementById("page")! };
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("the phone chat sheet hides the page behind it", () => {
  it("marks the page inert and aria-hidden while open, and leaves the sheet alone", () => {
    const { page, host } = mountBesidePage(true);
    expect(page.hasAttribute("inert")).toBe(true);
    expect(page.getAttribute("aria-hidden")).toBe("true");
    expect(host.hasAttribute("inert")).toBe(false);
    expect(host.hasAttribute("aria-hidden")).toBe(false);
  });

  it("gives the page back when the sheet closes", () => {
    const { view, page } = mountBesidePage(true);
    view.rerender(<Sheet open={false} />);
    expect(page.hasAttribute("inert")).toBe(false);
    expect(page.hasAttribute("aria-hidden")).toBe(false);
  });

  it("does nothing while the sheet is closed", () => {
    const { page } = mountBesidePage(false);
    expect(page.hasAttribute("inert")).toBe(false);
  });
});
