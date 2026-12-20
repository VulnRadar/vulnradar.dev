// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import {
  encodeChatEvent,
  type ChatStreamEvent,
} from "@/lib/ai/chat/stream-protocol";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 1 }, isLoading: false }),
}));
vi.mock("@/components/shared/ai-info", () => ({
  fetchAiInfo: () =>
    Promise.resolve({ configured: true, provider: "Acme", model: "m" }),
}));
vi.mock("@/lib/tour/tour-chrome", () => ({
  useTourChromeSuppressed: () => false,
}));

const { ChatWidget } = await import("@/components/ai-chat/chat-widget");
const c = CATALOG.en.aiChat;

let push: (e: ChatStreamEvent) => void;
let close: () => void;

function openStream() {
  const enc = new TextEncoder();
  let ctl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(x) {
      ctl = x;
    },
  });
  push = (e) => ctl.enqueue(enc.encode(encodeChatEvent(e)));
  close = () => ctl.close();
  let used = false;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (!String(url).endsWith("/ai/chat") || used)
        return Promise.resolve(new Response("{}", { status: 200 }));
      used = true;
      return Promise.resolve(new Response(body, { status: 200 }));
    }),
  );
}

async function send() {
  render(
    <NextIntlClientProvider locale="en" messages={CATALOG.en} timeZone="UTC">
      <ChatWidget defaultOpen />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByText(c.starterRecent));
  await act(async () => {});
}

const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));
const working = () => screen.queryByTestId("chat-working");

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo = () => {};
  openStream();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("the still-working indicator", () => {
  it("shows before the first word, as a polite status region", async () => {
    await send();
    const el = working()!;
    expect(el).toBeTruthy();
    expect(el.getAttribute("role")).toBe("status");
    expect(el.getAttribute("aria-live")).toBe("polite");
    expect(el.textContent).toContain(c.statusWorking);
  });

  it("stays under the text, and between text and the next text", async () => {
    await send();
    push({ type: "text", text: "I will pull the latest release notes now." });
    await flush();
    expect(screen.getByText(/pull the latest release notes/)).toBeTruthy();
    expect(working()).toBeTruthy();
  });

  it("names the tool that is running, then drops the label on the next words", async () => {
    await send();
    push({ type: "text", text: "I will pull the latest release notes now." });
    push({ type: "tool", name: "get_release_notes" });
    await flush();
    expect(working()!.textContent).toBe(c.toolGetReleaseNotes);
    push({ type: "text", text: " Here is what changed." });
    await flush();
    expect(working()!.textContent).toBe(c.statusWorking);
  });

  it("falls back to the generic label for a tool it does not know", async () => {
    await send();
    push({ type: "tool", name: "something_new" });
    await flush();
    expect(working()!.textContent).toBe(c.toolFallback);
  });

  it("is gone when the reply finishes", async () => {
    await send();
    push({ type: "text", text: "Done and dusted, nothing else to add." });
    push({ type: "done" });
    close();
    await flush();
    expect(working()).toBeNull();
  });

  it("is gone when the request fails", async () => {
    await send();
    push({ type: "error", message: "x" });
    close();
    await flush();
    expect(working()).toBeNull();
  });

  it("only animates when motion is allowed", async () => {
    await send();
    const dots = working()!.querySelectorAll("span[aria-hidden]");
    expect(dots).toHaveLength(3);
    for (const d of dots) {
      expect(d.className).toContain("motion-safe:animate-pulse");
      expect(d.className.split(" ")).not.toContain("animate-pulse");
    }
  });
});
