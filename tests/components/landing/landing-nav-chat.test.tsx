// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { AI_BOT_NAME } from "@/lib/config/client-constants";

/**
 * The public navbar's phone menu is how a visitor reaches the chat on a phone:
 * a public page has no tab bar or More sheet, and the floating launcher is gone
 * below 640px.
 */
const h = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("next/navigation", () => ({ usePathname: () => h.pathname }));
vi.mock("@/components/shared/themed-logo", () => ({
  ThemedLogo: () => null,
}));

const { LandingNav } = await import("@/components/landing/landing-nav");

function open() {
  render(
    <NextIntlClientProvider locale="en" messages={CATALOG.en} timeZone="UTC">
      <LandingNav />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
}

afterEach(() => {
  cleanup();
  h.pathname = "/";
});

describe("the phone menu's chat item", () => {
  it("is there, phone only, and opens the chat and closes the menu", () => {
    const seen: unknown[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener("vr:ai-chat-ask", listener);
    open();
    const item = screen.getByRole("button", { name: `Ask ${AI_BOT_NAME}` });
    expect(item.className).toContain("sm:hidden");
    fireEvent.click(item);
    window.removeEventListener("vr:ai-chat-ask", listener);
    expect(seen).toEqual([{ prompt: "" }]);
    expect(document.getElementById("landing-nav-mobile")).toBeNull();
  });

  it.each(["/docs", "/docs/api", "/admin", "/browser/abc"])(
    "is left out on %s, where the chat is not offered",
    (path) => {
      h.pathname = path;
      open();
      expect(
        screen.queryByRole("button", { name: `Ask ${AI_BOT_NAME}` }),
      ).toBeNull();
    },
  );
});
