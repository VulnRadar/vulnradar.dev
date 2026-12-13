// @vitest-environment jsdom
/**
 * The live browser viewer in German (wave 8f3): the page's states, the clock's
 * buttons and the sentences a screen reader is told come from the catalog, and
 * the API's own English error never reaches the screen.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { CATALOG } from "@/lib/i18n/messages/catalog";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("url=https://example.com/"),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ browserbaseLogsPollIntervalMs: 2000 }),
}));
vi.mock("@/components/shared/themed-logo", () => ({
  ThemedLogo: () => null,
}));

const { default: BrowserViewerPage } = await import("@/app/browser/[id]/page");
const { SessionCountdown } =
  await import("@/components/browser/session-countdown");

const de = CATALOG.de.browser as Record<string, string>;

function inGerman(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
}

/** A promise React's use() reads without suspending. */
function resolved<T>(value: T): Promise<T> {
  return Object.assign(Promise.resolve(value), {
    status: "fulfilled" as const,
    value,
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("the viewer page in German", () => {
  it("reads its heading, loading state and safety notice from the catalog", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    await act(async () => {
      inGerman(<BrowserViewerPage params={resolved({ id: "s1" })} />);
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      de.pageTitle,
    );
    expect(screen.getByText(de.connecting)).toBeTruthy();
    expect(screen.getByText(de.booting)).toBeTruthy();
    expect(screen.getByText(de.notice)).toBeTruthy();
    expect(screen.getByRole("button", { name: de.dismissNotice })).toBeTruthy();
    expect(document.body.textContent).not.toContain("Connecting to browser");
  });

  it("shows the translated failure, not the sentence the API sent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "Session expired upstream" }), {
            status: 404,
          }),
      ),
    );
    await act(async () => {
      inGerman(<BrowserViewerPage params={resolved({ id: "s1" })} />);
    });
    await waitFor(() => expect(screen.getByText(de.unavailable)).toBeTruthy());
    expect(screen.getByText(de.loadFailed)).toBeTruthy();
    expect(screen.getByRole("button", { name: de.tryAgain })).toBeTruthy();
    expect(document.body.textContent).not.toContain("Session expired upstream");
  });

  it("says the server could not be reached in German", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      inGerman(<BrowserViewerPage params={resolved({ id: "s1" })} />);
    });
    await waitFor(() => expect(screen.getByText(de.unreachable)).toBeTruthy());
  });
});

describe("the session clock in German", () => {
  it("names the extend button and the timer in German", async () => {
    await act(async () => {
      inGerman(
        <SessionCountdown
          expiresAt={Date.now() + 90_000}
          canExtend
          minutesAllocated={2}
          maxMinutes={5}
          onExtend={() => {}}
        />,
      );
    });
    const button = screen.getByRole("button", { name: de.extendLabel });
    expect(button.textContent).toBe(de.extendButton);
    expect(button.getAttribute("title")).toBe(
      "1 Minute hinzufügen (2/5 Min. verbraucht)",
    );
    expect(screen.getByRole("timer").getAttribute("title")).toMatch(
      /^Verbleibende Sitzungszeit: 1:\d\d$/,
    );
  });

  it("announces an extension through the plural rule", async () => {
    await act(async () => {
      inGerman(
        <SessionCountdown
          expiresAt={Date.now() + 90_000}
          canExtend
          minutesAllocated={2}
          maxMinutes={5}
          onExtend={() => {}}
        />,
      );
    });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Sitzung auf 2 Minuten verlängert",
      ),
    );
  });

  it("announces the warning stage in German", async () => {
    await act(async () => {
      inGerman(
        <SessionCountdown
          expiresAt={Date.now() + 20_000}
          canExtend={false}
          minutesAllocated={1}
          maxMinutes={5}
          onExtend={() => {}}
        />,
      );
    });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Noch 30 Sekunden in dieser Sitzung",
      ),
    );
    expect(
      screen
        .getByRole("button", { name: de.extendLabel })
        .getAttribute("title"),
    ).toBe("Maximale Sitzungsdauer erreicht (5 Min. insgesamt)");
  });
});
