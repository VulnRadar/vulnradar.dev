// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * When ChatWidgetMount imports the chat widget.
 *
 * `loaded` is bumped by the mocked module's factory, which vitest runs on the
 * first import of it, so it counts dynamic imports that really happened.
 * Modules are reset per test so each one starts with a cold cache, and React
 * and Testing Library are imported after the reset so they share one copy.
 */

const h = vi.hoisted(() => ({
  loaded: 0,
  pathname: "/landing" as string | null,
  auth: { me: null as { userId: number } | null, isLoading: false },
}));

vi.mock("next/navigation", () => ({ usePathname: () => h.pathname }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => h.auth,
}));
async function mount() {
  const { render, screen, fireEvent, act, cleanup } =
    await import("@testing-library/react");
  const { ChatWidgetMount } =
    await import("@/components/shared/chat-widget-mount");
  const { NextIntlClientProvider } = await import("next-intl");
  const { CATALOG } = await import("@/lib/i18n/messages/catalog");
  const tree = () => (
    <NextIntlClientProvider locale="en" messages={CATALOG.en} timeZone="UTC">
      <ChatWidgetMount />
    </NextIntlClientProvider>
  );
  const utils = render(tree());
  return {
    ...utils,
    rerender: () => utils.rerender(tree()),
    screen,
    fireEvent,
    act,
    cleanup,
  };
}

/** Lets the idle callback and any pending import settle. */
async function settle(act: (cb: () => Promise<void>) => Promise<void>) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

beforeEach(() => {
  vi.resetModules();
  // doMock per test: a hoisted vi.mock runs its factory once per file, which
  // would stop counting after the first import.
  vi.doMock("@/components/ai-chat/chat-widget", async () => {
    h.loaded += 1;
    const { createElement } = await import("react");
    return {
      ChatWidget: ({ defaultOpen }: { defaultOpen?: boolean }) =>
        createElement("div", {
          "data-testid": "widget",
          "data-open": String(!!defaultOpen),
        }),
    };
  });
  h.loaded = 0;
  h.pathname = "/landing";
  h.auth = { me: null, isLoading: false };
  // jsdom has no requestIdleCallback; a near-immediate one stands in for
  // "the browser went idle".
  Object.defineProperty(window, "requestIdleCallback", {
    configurable: true,
    value: (cb: () => void) => window.setTimeout(cb, 0),
  });
  Object.defineProperty(window, "cancelIdleCallback", {
    configurable: true,
    value: (id: number) => window.clearTimeout(id),
  });
});

afterEach(async () => {
  (await import("@testing-library/react")).cleanup();
});

describe("ChatWidgetMount", () => {
  it.each(["/docs", "/docs/api", "/admin", "/admin/users", "/browser/abc"])(
    "never imports the widget on %s, signed in or not",
    async (path) => {
      h.pathname = path;
      for (const me of [null, { userId: 7 }]) {
        h.auth = { me, isLoading: false };
        const { act, screen, unmount } = await mount();
        await settle(act);
        expect(h.loaded).toBe(0);
        expect(screen.queryByRole("button")).toBeNull();
        expect(screen.queryByTestId("widget")).toBeNull();
        unmount();
      }
    },
  );

  it("does not import on /docs even when an Ask event arrives", async () => {
    h.pathname = "/docs/api";
    const { act } = await mount();
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("vr:ai-chat-ask", { detail: { prompt: "why?" } }),
      );
    });
    await settle(act);
    expect(h.loaded).toBe(0);
  });

  it("waits for auth before deciding: nothing renders or loads while it is loading", async () => {
    h.auth = { me: null, isLoading: true };
    const { act, screen } = await mount();
    await settle(act);
    expect(h.loaded).toBe(0);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a static launcher to an anonymous visitor and imports nothing yet", async () => {
    const { act, screen } = await mount();
    await settle(act);
    expect(screen.getByRole("button", { name: /^open /i })).toBeTruthy();
    expect(h.loaded).toBe(0);
  });

  it("warms the module on hover and focus but keeps the launcher until it is clicked", async () => {
    const { act, screen, fireEvent } = await mount();
    const launcher = screen.getByRole("button", { name: /^open /i });
    fireEvent.pointerEnter(launcher);
    await settle(act);
    expect(h.loaded).toBe(1);
    expect(screen.queryByTestId("widget")).toBeNull();
    expect(screen.getByRole("button", { name: /^open /i })).toBe(launcher);
  });

  it("imports on click and mounts the widget open", async () => {
    const { act, screen, fireEvent } = await mount();
    fireEvent.click(screen.getByRole("button", { name: /^open /i }));
    await settle(act);
    expect(h.loaded).toBe(1);
    expect(screen.getByTestId("widget").getAttribute("data-open")).toBe("true");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("imports for a signed-in account once the browser is idle, closed", async () => {
    h.auth = { me: { userId: 7 }, isLoading: false };
    const { act, screen } = await mount();
    await settle(act);
    expect(h.loaded).toBe(1);
    expect(screen.getByTestId("widget").getAttribute("data-open")).toBe(
      "false",
    );
  });

  it("an Ask event forces the import for an anonymous visitor and replays on the next frame", async () => {
    const { act, screen } = await mount();
    const seen: unknown[] = [];
    window.addEventListener("vr:ai-chat-ask", (e) =>
      seen.push((e as CustomEvent).detail),
    );
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("vr:ai-chat-ask", { detail: { prompt: "explain" } }),
      );
    });
    await settle(act);
    expect(h.loaded).toBe(1);
    expect(screen.getByTestId("widget")).toBeTruthy();
    // The original dispatch plus the replay once the widget is mounted.
    expect(seen).toEqual([{ prompt: "explain" }, { prompt: "explain" }]);
  });

  it("the static launcher is the 48px button with the Ask AI tooltip", async () => {
    const { screen } = await mount();
    const launcher = screen.getByRole("button", { name: /^open /i });
    expect(launcher.className).toContain("bottom-(--vr-launcher-bottom-phone)");
    expect(launcher.className).toContain("h-12 w-12");
    expect(launcher.className).not.toContain("h-14");
    expect(launcher.textContent).toBe("Ask AI");
    // The tooltip is decoration: the button's own label is its name.
    expect(launcher.querySelector("span[aria-hidden]")?.textContent).toBe(
      "Ask AI",
    );
    expect(launcher.style.getPropertyValue("--vr-launcher-bottom")).toContain(
      "--vr-cookie-right-h",
    );
    expect(
      launcher.style.getPropertyValue("--vr-launcher-bottom-phone"),
    ).toContain("--vr-tab-bar-h");
  });

  it("openAiChat loads the widget for a visitor with no button on screen and replays the request", async () => {
    const { act, screen } = await mount();
    const { openAiChat } = await import("@/components/ai-chat/open-chat");
    const seen: unknown[] = [];
    window.addEventListener("vr:ai-chat-ask", (e) =>
      seen.push((e as CustomEvent).detail),
    );
    await act(async () => {
      openAiChat();
    });
    await settle(act);
    expect(h.loaded).toBe(1);
    expect(screen.getByTestId("widget")).toBeTruthy();
    expect(seen).toEqual([{ prompt: "" }, { prompt: "" }]);
  });

  it("openAiChat does nothing on /docs, where the chat is not offered", async () => {
    h.pathname = "/docs";
    const { act } = await mount();
    const { openAiChat } = await import("@/components/ai-chat/open-chat");
    await act(async () => {
      openAiChat();
    });
    await settle(act);
    expect(h.loaded).toBe(0);
  });

  it("keeps a loaded widget mounted across a trip through /docs", async () => {
    h.auth = { me: { userId: 7 }, isLoading: false };
    const { act, screen, rerender } = await mount();
    await settle(act);
    expect(screen.getByTestId("widget")).toBeTruthy();
    h.pathname = "/docs";
    rerender();
    expect(screen.getByTestId("widget")).toBeTruthy();
  });
});
