// @vitest-environment jsdom
/**
 * /badge as mocked (badge.html): the preview, embed code and settings in the
 * main column and Select a scan as the right rail, no shield anywhere (ledger
 * 6k18), and the shipped badge's own image as the preview.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render as rtlRender, screen } from "@testing-library/react";
import { Intl } from "../../_helpers/intl";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: Intl });
import { readFileSync } from "node:fs";
import path from "node:path";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";
import BadgePage from "@/app/badge/page";
import { BadgePreview } from "@/components/badge/badge-preview";
import { BadgeScanList } from "@/components/badge/badge-scan-list";
import type { ScanEntry } from "@/components/badge/badge-types";

vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

const read = (rel: string) =>
  readFileSync(path.resolve(__dirname, "../../..", rel), "utf8");

const TOKEN = "c".repeat(64);

function entry(id: number, url: string, findings: ScanEntry["findings"] = []) {
  return {
    id,
    url,
    share_token: null,
    site_badge_token: TOKEN,
    site_badge_scope: "user",
    findings,
    findings_count: findings.length,
    scanned_at: "2026-12-04T10:00:00.000Z",
  } as ScanEntry;
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("the preview", () => {
  it("falls back to the endpoint's own image when the badge's options cannot load", async () => {
    const scan = entry(1, "https://blog.fernway.test");
    const { container } = render(
      <BadgePreview selected={scan} token={TOKEN} generating={false} />,
    );
    await screen.findByText(/Could not load what this badge shows/);
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toContain(API.BADGE_IMAGE(TOKEN));
    expect(img?.getAttribute("alt")).toBe("Secured by VulnRadar");
  });

  it("orders the panels preview, embed code, settings", () => {
    render(
      <BadgePreview
        selected={entry(1, "https://a.test")}
        token={TOKEN}
        generating={false}
      />,
    );
    const heads = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(heads).toEqual(["Embed code", "Settings"]);
  });

  it("keeps Turn this badge off behind its confirmation, with a Turn it off button", () => {
    render(
      <BadgePreview
        selected={entry(1, "https://a.test")}
        token={TOKEN}
        generating={false}
      />,
    );
    expect(screen.getByText("Turn this badge off")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn it off" }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });
});

describe("Select a scan", () => {
  it("rates each row with a dot and a word, never a glyph", () => {
    const { container } = render(
      <BadgeScanList
        scans={[entry(1, "https://a.test"), entry(2, "https://b.test")]}
        selected={null}
        searchQuery=""
        onSearchChange={() => {}}
        onSelect={() => {}}
      />,
    );
    expect(screen.getAllByText("Clean").length).toBe(2);
    expect(container.querySelectorAll("button svg").length).toBe(0);
  });
});

describe("choosing a scan", () => {
  const scrollIntoView = vi.fn();
  const phone = (matches: boolean, previewTop: number) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width: 1024px") ? !matches : false,
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          scans: [entry(1, "https://a.test"), entry(2, "https://b.test")],
        }),
      ),
    );
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, previewTop, 390, 600),
    );
  };
  const row = async (host: string) =>
    (await screen.findByText(host)).closest("button")!;
  beforeEach(() => scrollIntoView.mockClear());
  afterEach(() => vi.restoreAllMocks());

  it("goes to the badge when that is off screen, and marks the row", async () => {
    phone(true, 1085);
    render(<BadgePage />);
    const chosen = await row("a.test");
    fireEvent.click(chosen);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "start",
      behavior: "smooth",
    });
    expect(document.activeElement).toBe(
      screen.getByRole("group", { name: "Badge preview" }),
    );
    expect(chosen.getAttribute("aria-pressed")).toBe("true");
    expect(chosen.querySelector("svg")).not.toBeNull();
    // The same row again, from the list the reader scrolled back up to.
    fireEvent.click(chosen);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("stays put when the badge is already in view", async () => {
    phone(true, 200);
    render(<BadgePage />);
    fireEvent.click(await row("a.test"));
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("stays put on a wide screen, where the two sit side by side", async () => {
    phone(false, 1085);
    render(<BadgePage />);
    fireEvent.click(await row("a.test"));
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});

describe("the badge surfaces", () => {
  it("uses no shield on the page or its components", () => {
    for (const rel of [
      "app/badge/page.tsx",
      "components/badge/badge-types.ts",
      "components/badge/badge-scan-list.tsx",
      "components/badge/badge-preview.tsx",
      "components/badge/badge-builder.tsx",
      "components/badge/badge-empty-state.tsx",
    ]) {
      expect(read(rel), rel).not.toMatch(/Shield(Alert|Check)?\b/);
    }
  });

  it("draws the preview with the image route's renderers, never a hand-written badge", () => {
    const builder = read("components/badge/badge-builder.tsx");
    expect(builder).toContain('from "@/lib/badge/svg"');
    expect(builder).toContain("renderBadgeSvg(");
    expect(builder).not.toMatch(/<svg|<rect|<text/);
    expect(read("components/badge/badge-preview.tsx")).not.toMatch(
      /<svg|<rect|<text/,
    );
  });

  it("puts the scan list first on a phone and in the rail from lg, with no inline columns", () => {
    const page = read("app/badge/page.tsx");
    expect(page).toContain("lg:grid-cols-[minmax(0,1fr)_320px]");
    expect(page).toContain("max-lg:order-first");
    expect(page).not.toContain("gridTemplateColumns");
  });

  it("keeps the scope switch and the revoke dialog the way they work today", () => {
    const preview = read("components/badge/badge-preview.tsx");
    expect(preview).toContain('t("scopeTitle")');
    expect(preview).toContain("<ConfirmDialog");
    expect(preview).toContain('method: "PATCH"');
    expect(preview).toContain('method: "DELETE"');
  });
});
