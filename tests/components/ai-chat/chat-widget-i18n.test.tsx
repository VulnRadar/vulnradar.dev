// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { AI_BOT_NAME, APP_NAME } from "@/lib/config/client-constants";
import {
  TOOL_ACTIVITY_LABELS,
  encodeChatEvent,
  type ChatStreamEvent,
} from "@/lib/ai/chat/stream-protocol";

/**
 * The chat panel's own words come from the aiChat catalog, not from the
 * component. Rendered in German, so a literal left in the JSX shows as English
 * here.
 */
const h = vi.hoisted(() => ({
  me: null as { userId: number } | null,
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: h.me, isLoading: false }),
}));
vi.mock("@/components/shared/ai-info", () => ({
  fetchAiInfo: () =>
    Promise.resolve({ configured: true, provider: "Acme", model: "m" }),
}));
vi.mock("@/lib/tour/tour-chrome", () => ({
  useTourChromeSuppressed: () => false,
}));

const { ChatWidget } = await import("@/components/ai-chat/chat-widget");

function mount(locale: "de" | "ja") {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={CATALOG[locale]}
      timeZone="UTC"
    >
      <ChatWidget defaultOpen />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo = () => {};
});

afterEach(() => {
  cleanup();
  h.me = null;
  localStorage.clear();
});

describe("the chat panel in German", () => {
  it("shows the sign-in gate from the catalog", () => {
    mount("de");
    const panel = screen.getByRole("dialog");
    expect(panel.getAttribute("aria-label")).toBe(
      CATALOG.de.aiChat.panelLabel.replace("{name}", AI_BOT_NAME),
    );
    expect(screen.getByText(CATALOG.de.aiChat.gateTitle)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: CATALOG.de.aiChat.signIn }),
    ).toBeTruthy();
    expect(screen.getByText(CATALOG.de.aiChat.role)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: CATALOG.de.aiChat.launcherClose }),
    ).toBeTruthy();
    expect(screen.queryByText("Sign in")).toBeNull();
  });

  it("shows the greeting, starters, composer and footer from the catalog", () => {
    h.me = { userId: 1 };
    mount("de");
    const c = CATALOG.de.aiChat;
    expect(
      screen.getByText(
        c.welcome.replace("{name}", AI_BOT_NAME).replace("{app}", APP_NAME),
      ),
    ).toBeTruthy();
    expect(screen.getByText(c.starterRecent)).toBeTruthy();
    expect(screen.getByText(c.starterRelease)).toBeTruthy();
    expect(
      screen.getByText(c.starterSelfHost.replace("{app}", APP_NAME)),
    ).toBeTruthy();
    expect(screen.getByPlaceholderText(c.composerPlaceholder)).toBeTruthy();
    expect(screen.getByRole("button", { name: c.send })).toBeTruthy();
    expect(screen.getByText(c.disclaimer)).toBeTruthy();
    expect(
      screen.getByRole("separator", { name: c.resizeWidthLabel }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: c.copyMessage })).toBeTruthy();
  });

  it("asks in German before clearing, and the failure is German too", async () => {
    h.me = { userId: 1 };
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response('{"error":"Too many AI requests."}', {
          status: 429,
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    mount("de");
    const c = CATALOG.de.aiChat;
    fireEvent.click(screen.getByText(c.starterRecent));
    expect(await screen.findByText(c.errorRateLimited)).toBeTruthy();
    expect(screen.queryByText(/Too many/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: c.clearConversation }));
    expect(screen.getByText(c.clearPrompt)).toBeTruthy();
    expect(screen.getByRole("button", { name: c.clearCancel })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it.each([
    ["a reply that broke off", {}, "errorStopped", "errorCutOff"],
    [
      "a reply that hit its length limit",
      { reason: "length" },
      "errorCutOff",
      "errorStopped",
    ],
  ] as const)("names %s honestly", async (_label, extra, shown, notShown) => {
    h.me = { userId: 1 };
    const body = (
      [
        { type: "text", text: "Starte das Docker-Image." },
        { type: "error", message: "English text", ...extra },
        { type: "done" },
      ] as ChatStreamEvent[]
    )
      .map(encodeChatEvent)
      .join("");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(body, { status: 200 }))),
    );
    mount("de");
    const c = CATALOG.de.aiChat;
    fireEvent.click(screen.getByText(c.starterRecent));
    expect(await screen.findByText(c[shown])).toBeTruthy();
    expect(screen.queryByText(c[notShown])).toBeNull();
    expect(screen.queryByText(/English text/)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("keeps the assistant's name in Japanese too", () => {
    mount("ja");
    expect(screen.getByText(CATALOG.ja.aiChat.gateTitle)).toBeTruthy();
  });
});

describe("every key the chat names exists in English", () => {
  const files = [
    "components/ai-chat/chat-widget.tsx",
    "components/ai-chat/chat-launcher.tsx",
    "components/shared/chat-widget-mount.tsx",
  ];
  const root = path.resolve(__dirname, "../../..");
  const keys = new Set<string>(Object.keys(CATALOG.en.aiChat));

  it.each(files)("%s", (file) => {
    const src = fs.readFileSync(path.join(root, file), "utf8");
    const used = [...src.matchAll(/\bt\(\s*"(\w+)"/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    for (const key of used) expect(keys.has(key), key).toBe(true);
  });

  // The error keys are picked in ternaries, which the t("...") scan above misses.
  it("names every failure message the widget can show", () => {
    const src = fs.readFileSync(
      path.join(root, "components/ai-chat/chat-widget.tsx"),
      "utf8",
    );
    const errors = [...src.matchAll(/"(error[A-Z]\w*)"/g)].map((m) => m[1]);
    expect(errors.length).toBeGreaterThan(5);
    for (const key of errors) expect(keys.has(key), key).toBe(true);
  });

  it("covers every tool name the server sends", () => {
    const src = fs.readFileSync(
      path.join(root, "components/ai-chat/chat-widget.tsx"),
      "utf8",
    );
    for (const [, key] of src.matchAll(/: "(tool[A-Z]\w+)",/g)) {
      expect(keys.has(key), key).toBe(true);
    }
    for (const name of Object.keys(TOOL_ACTIVITY_LABELS)) {
      expect(src, name).toContain(`${name}: "tool`);
    }
  });
});
