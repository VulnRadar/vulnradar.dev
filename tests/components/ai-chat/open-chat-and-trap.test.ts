// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_CHAT_ASK_EVENT } from "@/lib/ai/chat-bridge";
import { openAiChat } from "@/components/ai-chat/open-chat";
import { trapTabKey } from "@/components/ai-chat/focus-trap";

describe("openAiChat", () => {
  it("dispatches the event the widget and its mount already listen for, with no prompt", () => {
    const seen: unknown[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(AI_CHAT_ASK_EVENT, listener);
    openAiChat();
    window.removeEventListener(AI_CHAT_ASK_EVENT, listener);
    expect(seen).toEqual([{ prompt: "" }]);
  });
});

describe("trapTabKey", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function sheet() {
    document.body.innerHTML = `
      <button id="outside">outside</button>
      <div id="sheet" tabindex="-1">
        <button id="first">first</button>
        <textarea id="mid"></textarea>
        <button id="gone" disabled>gone</button>
        <button id="last">last</button>
      </div>`;
    const el = (id: string) => document.getElementById(id)!;
    return {
      sheet: el("sheet"),
      first: el("first"),
      mid: el("mid"),
      last: el("last"),
      outside: el("outside"),
    };
  }

  const tab = (shiftKey = false) => ({
    key: "Tab",
    shiftKey,
    preventDefault: vi.fn(),
  });

  it("wraps from the last control to the first", () => {
    const { sheet: s, first, last } = sheet();
    last.focus();
    const e = tab();
    expect(trapTabKey(e, s)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(document.activeElement).toBe(first);
  });

  it("wraps from the first control to the last on Shift+Tab", () => {
    const { sheet: s, first, last } = sheet();
    first.focus();
    expect(trapTabKey(tab(true), s)).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it("leaves Tab alone between the two ends", () => {
    const { sheet: s, mid } = sheet();
    mid.focus();
    const e = tab();
    expect(trapTabKey(e, s)).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it("pulls focus that has escaped to the page back in", () => {
    const { sheet: s, first, last, outside } = sheet();
    outside.focus();
    expect(trapTabKey(tab(), s)).toBe(true);
    expect(document.activeElement).toBe(first);
    outside.focus();
    expect(trapTabKey(tab(true), s)).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it("ignores other keys", () => {
    const { sheet: s } = sheet();
    expect(
      trapTabKey({ key: "a", shiftKey: false, preventDefault: vi.fn() }, s),
    ).toBe(false);
  });

  it("holds focus on the sheet itself when nothing in it can take focus", () => {
    document.body.innerHTML = '<div id="s" tabindex="-1"><p>text</p></div>';
    const s = document.getElementById("s")!;
    const e = tab();
    expect(trapTabKey(e, s)).toBe(true);
    expect(document.activeElement).toBe(s);
  });
});
