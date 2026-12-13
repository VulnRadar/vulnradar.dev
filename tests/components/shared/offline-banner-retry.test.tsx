// @vitest-environment jsdom
/**
 * Retry now asks the server for one small answer. A reply is believed over
 * navigator.onLine, which can stay false behind a VPN that is in fact letting
 * requests through; a failure leaves the banner up and the button usable.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";

vi.mock("@/lib/hooks/use-online", () => ({ useOnline: () => false }));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) =>
    ({
      title: "You are offline.",
      body: "Nothing is current.",
      retry: "Retry now",
    })[key],
}));

import { OfflineBanner } from "@/components/shared/offline-banner";

afterEach(() => vi.unstubAllGlobals());

describe("OfflineBanner Retry now", () => {
  it("hides the banner when the server answers", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    render(<OfflineBanner />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/",
      expect.objectContaining({ method: "HEAD", cache: "no-store" }),
    );
    expect(screen.queryByText("You are offline.")).toBeNull();
  });

  it("keeps the banner and re-enables the button when nothing answers", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    render(<OfflineBanner />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    });
    expect(screen.getByText("You are offline.")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Retry now" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });
});
