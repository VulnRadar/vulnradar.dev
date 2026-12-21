// @vitest-environment jsdom
/**
 * The scan form is the URL field and Scan, the three modes with one line about
 * the chosen one, and one Options button. Everything else a scan can be told
 * is behind that button, and the button says how many of those are off their
 * defaults, with a removable chip for each.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { getMessages } from "@/lib/i18n/messages";
import { COMMON_PORT_COUNT } from "@/lib/config/client-constants";
import { ACTIVE_PROBE_OPTIONS } from "@/lib/scanner/active-probe-catalog";
import { CHECK_FAMILIES } from "@/components/scanner/scan-target";

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 7 }, isLoading: false }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ featureBulkScans: true }),
}));
vi.mock("@/lib/hooks/use-verified-domains", () => ({
  useVerifiedDomains: () => ({ covers: () => true, loaded: true }),
}));

import { ScanForm } from "@/components/scanner/scan-form";

function stubViewport(phone: boolean) {
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: phone && query.includes("max-width"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  stubViewport(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

async function mount(defaultPrivate?: boolean, search = "") {
  window.history.replaceState(null, "", `/dashboard${search}`);
  const messages = await getMessages("en");
  const onScan = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <ScanForm
        status="idle"
        onScan={onScan}
        defaultPrivate={defaultPrivate}
        initialUrl="example.com"
      />
    </NextIntlClientProvider>,
  );
  return { onScan };
}

const optionsButton = () =>
  screen.getByRole("button", { name: /^Options/ }) as HTMLButtonElement;

describe("the scan form's first view", () => {
  it("is the field, Scan, the modes with one plain line, and one Options button", async () => {
    await mount(false);
    expect(screen.getByRole("textbox", { name: /Domain, URL/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scan" })).toBeTruthy();
    for (const mode of ["Quick", "Deep", "Bulk"]) {
      expect(screen.getByRole("button", { name: mode })).toBeTruthy();
    }
    expect(screen.getByText("One page, every enabled family")).toBeTruthy();
    expect(optionsButton().textContent).toBe("Options");

    // None of the folded options is on the page until the button is pressed.
    expect(screen.queryByLabelText("Capture page screenshot")).toBeNull();
    expect(screen.queryByLabelText("Scan common ports")).toBeNull();
  });

  it("describes the selected mode, not all three", async () => {
    await mount(false);
    fireEvent.click(screen.getByRole("button", { name: "Deep" }));
    expect(
      screen.getByText("Crawl first, then pick the pages to scan"),
    ).toBeTruthy();
    expect(screen.queryByText("One page, every enabled family")).toBeNull();
  });

  it("puts no arrow on the Scan button", async () => {
    await mount(false);
    const scan = screen.getByRole("button", { name: "Scan" });
    expect(scan.querySelector("svg")).toBeNull();
  });
});

describe("the Options panel", () => {
  it("lists every option with its cost or requirement line", async () => {
    await mount(false);
    fireEvent.click(optionsButton());
    const panel = document.getElementById("scan-options-panel") as HTMLElement;
    expect(panel).not.toBeNull();

    const text = panel.textContent ?? "";
    expect(text).toContain("Keep this scan private");
    expect(text).toContain(
      "Public: anyone can read the findings on the public host page, without signing in.",
    );
    expect(text).toContain("Capture page screenshot");
    expect(text).toContain(
      "Opens a real browser once. Uses your live-browser minutes.",
    );
    expect(text).toContain("Scan common ports");
    expect(text).toContain(
      `Sweeps ${COMMON_PORT_COUNT} well-known ports. Needs a verified domain.`,
    );
    expect(text).toContain("Check families");
    expect(text).toContain(
      `${CHECK_FAMILIES.length} of ${CHECK_FAMILIES.length}`,
    );
    expect(text).toContain("Active probing");
    expect(text).toContain(`0 of ${ACTIVE_PROBE_OPTIONS.length}`);
  });

  it("opens the family and probe lists inside their rows", async () => {
    await mount(false);
    fireEvent.click(optionsButton());
    const panel = document.getElementById("scan-options-panel") as HTMLElement;

    fireEvent.click(
      within(panel).getByRole("button", { name: /Check families, \d+ of \d+/ }),
    );
    expect(within(panel).getByText("Disable all")).toBeTruthy();
    expect(
      within(panel).getAllByRole("button", { pressed: true }).length,
    ).toBeGreaterThanOrEqual(CHECK_FAMILIES.length);

    fireEvent.click(
      within(panel).getByRole("button", { name: /Active probing, \d+ of \d+/ }),
    );
    for (const { label } of ACTIVE_PROBE_OPTIONS) {
      expect(within(panel).getByText(label)).toBeTruthy();
    }
  });

  it("counts only the probes it lists, not one named by link", async () => {
    await mount(false, "?active_probes=api-methods");
    fireEvent.click(optionsButton());
    const panel = document.getElementById("scan-options-panel") as HTMLElement;
    expect(
      within(panel).getByRole("button", {
        name: `Active probing, 0 of ${ACTIVE_PROBE_OPTIONS.length} enabled`,
      }),
    ).toBeTruthy();
  });

  it("keeps Sign in first reachable beside the panel", async () => {
    await mount(false);
    expect(screen.getByRole("button", { name: /Sign in first/ })).toBeTruthy();
  });
});

describe("the count and the chips", () => {
  it("count the options that differ from the default, one removable chip each", async () => {
    await mount(false);
    fireEvent.click(optionsButton());
    const panel = document.getElementById("scan-options-panel") as HTMLElement;

    fireEvent.click(
      within(panel).getByRole("switch", { name: "Capture page screenshot" }),
    );
    expect(optionsButton().textContent).toBe("Options (1 changed)");

    fireEvent.click(
      within(panel).getByRole("switch", { name: "Scan common ports" }),
    );
    expect(optionsButton().textContent).toBe("Options (2 changed)");

    const chips = screen.getByRole("list", {
      name: "Options changed from the defaults",
    });
    expect(within(chips).getAllByRole("button")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Reset Screenshot" }));
    expect(optionsButton().textContent).toBe("Options (1 changed)");
    expect(
      screen.queryByRole("button", { name: "Reset Screenshot" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Reset Ports" })).toBeTruthy();
  });

  it("count a privacy choice only when it differs from the account default", async () => {
    await mount(false);
    fireEvent.click(optionsButton());
    const panel = document.getElementById("scan-options-panel") as HTMLElement;
    const toggle = within(panel).getByRole("switch", {
      name: "Keep this scan private",
    });

    expect(optionsButton().textContent).toBe("Options");
    fireEvent.click(toggle);
    expect(optionsButton().textContent).toBe("Options (1 changed)");
    expect(screen.getByRole("button", { name: "Reset Private" })).toBeTruthy();

    // Back to what the account says: nothing is changed any more.
    fireEvent.click(toggle);
    expect(optionsButton().textContent).toBe("Options");
  });

  it("count a family left out and a probe switched on", async () => {
    await mount(false);
    fireEvent.click(optionsButton());
    const panel = document.getElementById("scan-options-panel") as HTMLElement;

    fireEvent.click(
      within(panel).getByRole("button", { name: /Check families, \d+ of \d+/ }),
    );
    fireEvent.click(within(panel).getByText("Disable all"));
    expect(
      screen.getByRole("button", {
        name: `Reset 0 of ${CHECK_FAMILIES.length} families`,
      }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Reset 0 of/ }));
    expect(screen.queryByRole("button", { name: /Reset 0 of/ })).toBeNull();
  });
});

describe("on a phone", () => {
  it("opens the options in a sheet instead of under the form", async () => {
    stubViewport(true);
    await mount(false);
    await act(async () => {
      fireEvent.click(optionsButton());
    });

    const sheet = await screen.findByRole("dialog", { name: "Scan options" });
    expect(document.getElementById("scan-options-panel")).toBeNull();
    const text = sheet.textContent ?? "";
    for (const row of [
      "Keep this scan private",
      "Capture page screenshot",
      "Scan common ports",
      "Check families",
      "Active probing",
    ]) {
      expect(text).toContain(row);
    }
    expect(
      within(sheet)
        .getByRole("button", { name: "Done" })
        .hasAttribute("data-primary-action"),
    ).toBe(true);
  });
});
