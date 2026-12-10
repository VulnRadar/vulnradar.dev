// @vitest-environment jsdom
/**
 * The header's "Tour this page" control: enabled only on a route that has a
 * tour, and it asks for the tour rather than navigating or starting one itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render as plainRender,
  screen,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { NextIntlClientProvider } from "next-intl";
import nav_en from "@/lib/i18n/messages/en/nav.json";
import nav_fr from "@/lib/i18n/messages/fr/nav.json";
import { tourSession } from "@/lib/tour/tour-session";

const render = (ui: ReactElement) =>
  plainRender(
    <NextIntlClientProvider locale="en" messages={{ nav: nav_en }}>
      {ui}
    </NextIntlClientProvider>,
  );

const nav = vi.hoisted(() => ({ pathname: "/dashboard" }));
const auth = vi.hoisted(() => ({ isStaff: false }));

vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ isStaff: auth.isStaff }),
}));

const { TourThisPage } =
  await import("@/components/shared/tour/tour-this-page");

function place(path: string, anchors: string[]) {
  const [pathname, search = ""] = path.split("?");
  nav.pathname = pathname;
  window.history.pushState({}, "", path);
  document.body.innerHTML = "";
  for (const anchor of anchors) {
    const el = document.createElement("div");
    el.setAttribute("data-tour", anchor);
    document.body.append(el);
  }
  return search;
}

beforeEach(() => {
  sessionStorage.clear();
  auth.isStaff = false;
  const box = { top: 0, left: 0, width: 10, height: 10, right: 10, bottom: 10 };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    box as DOMRect,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("Tour this page", () => {
  it("is labelled in the visitor's language", () => {
    place("/history", ["history-tabs"]);
    plainRender(
      <NextIntlClientProvider locale="fr" messages={{ nav: nav_fr }}>
        <TourThisPage />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(nav_fr.tourThisPage)).toBeTruthy();
  });

  it("is enabled on a route that declares a tour", () => {
    place("/history", ["history-tabs"]);
    render(<TourThisPage />);
    expect(
      (
        screen.getByRole("button", {
          name: /tour this page/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("is disabled on a route with no tour", () => {
    place("/shares", []);
    render(<TourThisPage />);
    expect(
      (
        screen.getByRole("button", {
          name: /tour this page/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("says why it is disabled, in text a screen reader is pointed at", () => {
    place("/shares", []);
    render(<TourThisPage />);
    const button = screen.getByRole("button", { name: /tour this page/i });
    const note = screen.getByText("This page has no tour");
    expect(button.getAttribute("aria-describedby")).toBe(note.id);
  });

  it("has no note on a page that has a tour", () => {
    place("/history", ["history-tabs"]);
    render(<TourThisPage />);
    expect(screen.queryByText("This page has no tour")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: /tour this page/i })
        .getAttribute("aria-describedby"),
    ).toBeNull();
  });

  it("is disabled on the admin route for someone who is not staff", () => {
    place("/admin", ["admin-nav"]);
    render(<TourThisPage />);
    expect(
      (
        screen.getByRole("button", {
          name: /tour this page/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("asks for the tour on this page, and closes the menu it was in", async () => {
    place("/history", ["history-tabs"]);
    const onStarted = vi.fn();
    render(<TourThisPage onStarted={onStarted} />);
    fireEvent.click(screen.getByRole("button", { name: /tour this page/i }));
    await vi.waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(tourSession.read()).toMatchObject({
      tour: "history",
      started: false,
    });
    expect(window.location.pathname).toBe("/history");
  });

  it("asks for nothing when the page has nothing on screen to point at", async () => {
    place("/history", []);
    const onStarted = vi.fn();
    render(<TourThisPage onStarted={onStarted} />);
    fireEvent.click(screen.getByRole("button", { name: /tour this page/i }));
    await vi.waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(tourSession.read()).toBeNull();
  });
});
