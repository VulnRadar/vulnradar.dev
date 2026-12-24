// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  render,
} from "@testing-library/react";
import { LeavingNoticeMount } from "@/components/shared/leaving-notice-mount";
import { Intl } from "../../_helpers/intl";

const OUTSIDE = "https://owasp.org/www-project-top-ten/";

function setup(href: string, path = "/docs", untrusted = false) {
  window.history.replaceState(null, "", path);
  render(
    <Intl>
      <div {...(untrusted ? { "data-untrusted-links": "" } : {})}>
        <LeavingNoticeMount />
        <a href={href} target="_blank" rel="noopener noreferrer">
          the link
        </a>
      </div>
    </Intl>,
  );
  return screen.getByText("the link");
}
/** False when the browser was told not to follow the link. */
const click = (link: Element, init: MouseEventInit = {}) =>
  fireEvent.click(link, init);

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("the leaving notice", () => {
  it("shows where an outside link goes before following it", async () => {
    const link = setup("https://bank.example.com@evil.example.net/x?y=1");
    expect(click(link)).toBe(false);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.querySelector("[data-leaving-host]")?.textContent).toBe(
      "evil.example.net",
    );
    const go = screen.getByRole("link", { name: "Go to site" });
    expect(go.getAttribute("rel")).toBe("noopener noreferrer");
    expect(go.getAttribute("target")).toBe("_blank");
  });

  it("asks the same for Ctrl, middle and keyboard clicks, and leaves the right button alone", async () => {
    const link = setup(OUTSIDE);
    const aux = (button: number) =>
      fireEvent(
        link,
        new MouseEvent("auxclick", { button, bubbles: true, cancelable: true }),
      );
    expect(aux(2)).toBe(true);
    expect(click(link, { ctrlKey: true })).toBe(false);
    expect(aux(1)).toBe(false);
    await screen.findByRole("alertdialog");
  });

  it("says nothing about our own pages", () => {
    expect(click(setup("/pricing"))).toBe(true);
  });

  it("stops asking for a host on request, and only for that host", async () => {
    const link = setup(OUTSIDE);
    click(link);
    fireEvent.click(await screen.findByRole("checkbox"));
    expect(click(screen.getByRole("link", { name: "Go to site" }))).toBe(true);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(click(link)).toBe(true);
    cleanup();
    expect(click(setup("https://other.example.com/"))).toBe(false);
  });

  it("never offers that for an address out of a scan or an AI answer", async () => {
    localStorage.setItem("vr-leaving-ok", JSON.stringify(["owasp.org"]));
    for (const [path, marked] of [
      ["/history", false],
      ["/docs", true],
    ] as const) {
      expect(click(setup(OUTSIDE, path, marked))).toBe(false);
      await screen.findByText(/may be unsafe/);
      expect(screen.queryByRole("checkbox")).toBeNull();
      cleanup();
    }
  });

  it("warns about a name spelled with lookalike letters", async () => {
    click(setup("https://аpple.com/"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("xn--");
    expect(dialog.textContent).toContain("can imitate another website");
  });
});
