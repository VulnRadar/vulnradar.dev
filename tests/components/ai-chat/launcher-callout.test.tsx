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
  CALLOUT_DELAY_MS,
  CALLOUT_STORAGE_KEY,
  LauncherCallout,
} from "@/components/ai-chat/launcher-callout";
import { LAUNCHER_CLASS } from "@/components/ai-chat/chat-launcher";

function tree(open: boolean, onOpen = () => {}) {
  return (
    <NextIntlClientProvider locale="en" messages={CATALOG.en} timeZone="UTC">
      <LauncherCallout open={open} onOpen={onOpen} style={{ bottom: "20px" }} />
    </NextIntlClientProvider>
  );
}

const TEXT = "Questions about VulnRadar? Ask Vera.";
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the launcher", () => {
  it("is a solid 48px brand circle that does not move on hover", () => {
    expect(LAUNCHER_CLASS).toContain("h-12 w-12");
    expect(LAUNCHER_CLASS).toContain("bg-primary");
    expect(LAUNCHER_CLASS).toContain("text-primary-foreground");
    expect(LAUNCHER_CLASS).not.toMatch(/scale|translate/);
  });
});

describe("the launcher callout", () => {
  it("is not there on first paint, and shows after the delay", () => {
    render(tree(false));
    expect(screen.queryByText(TEXT)).toBeNull();
    wait(CALLOUT_DELAY_MS - 1);
    expect(screen.queryByText(TEXT)).toBeNull();
    wait(1);
    expect(screen.getByText(TEXT)).toBeTruthy();
  });

  it("does not come back once closed", () => {
    const first = render(tree(false));
    wait(CALLOUT_DELAY_MS);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(TEXT)).toBeNull();
    first.unmount();
    expect(localStorage.getItem(CALLOUT_STORAGE_KEY)).toBe("1");
    render(tree(false));
    wait(CALLOUT_DELAY_MS * 2);
    expect(screen.queryByText(TEXT)).toBeNull();
  });

  it("never shows while the chat is open, and opening it ends the greeting", () => {
    const view = render(tree(true));
    wait(CALLOUT_DELAY_MS * 2);
    expect(screen.queryByText(TEXT)).toBeNull();
    expect(localStorage.getItem(CALLOUT_STORAGE_KEY)).toBe("1");
    view.unmount();
  });

  it("opens the chat when its text is clicked", () => {
    const onOpen = vi.fn();
    render(tree(false, onOpen));
    wait(CALLOUT_DELAY_MS);
    fireEvent.click(screen.getByRole("button", { name: TEXT }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
