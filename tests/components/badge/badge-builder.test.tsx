// @vitest-environment jsdom
/**
 * The /badge builder (ui-refresh-tools tasks 11 and 12): controls drawn from
 * the lists lib/badge/options.ts exports, a preview drawn by the image route's
 * own renderer, a save bar that sends PATCH { url, options }, and a confirm
 * before switching scans throws a draft away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import {
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Intl } from "../../_helpers/intl";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: Intl });
import { readFileSync } from "node:fs";
import path from "node:path";
import "../../_helpers/dom";

vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

import { API } from "@/lib/config/client-constants";
import {
  BADGE_DATE_FORMATS,
  BADGE_LABELS,
  BADGE_PARTS,
  BADGE_PRESETS,
  BADGE_SIZES,
  BADGE_STYLES,
  BADGE_THEMES,
  parseBadgeOptions,
  type BadgeOptions,
} from "@/lib/badge/options";
import {
  renderBadgeSvg,
  renderExpiredBadge,
  renderLegacyBadgeFor,
} from "@/lib/badge/svg";
import { BadgePreview } from "@/components/badge/badge-preview";
import {
  badgeAltText,
  type BadgePreviewInfo,
} from "@/components/badge/badge-builder";
import type { ScanEntry } from "@/components/badge/badge-types";
import BadgePage from "@/app/badge/page";

const TOKEN = "d".repeat(64);
const PREVIEW: BadgePreviewInfo = {
  data: {
    status: "safe",
    grade: "A",
    scannedAt: "2026-12-04T10:00:00.000Z",
    dangerScore: 1.2,
    checksRun: 312,
    host: "blog.fernway.test",
  },
  scoreVersion: 3,
  // Drawn by the server, so it can differ from what this browser would draw.
  legacySvg: renderLegacyBadgeFor({
    status: "safe",
    grade: "A",
    scannedAt: "2026-12-04T10:00:00.000Z",
  }).replace("Dec 4, 2026", "Dec 4, 2026 (server)"),
};

function entry(id: number, url: string): ScanEntry {
  return {
    id,
    url,
    share_token: null,
    site_badge_token: TOKEN,
    site_badge_scope: "user",
    findings: [],
    findings_count: 0,
    scanned_at: "2026-12-04T10:00:00.000Z",
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const fetchMock = vi.fn();
let patchStatus = 200;
const patches: Record<string, unknown>[] = [];

function serve({
  options = BADGE_PRESETS["grade-date"] as BadgeOptions | null,
  preview = PREVIEW as BadgePreviewInfo | null,
  scans = [entry(1, "https://blog.fernway.test/")],
} = {}) {
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      patches.push(body);
      return patchStatus === 200
        ? json({ options: body.options, preset: null })
        : json({ error: "The database is busy" }, patchStatus);
    }
    if (url.startsWith(`${API.BADGE_SITE}?url=`)) {
      return json({ scope: "user", options, preset: null, preview });
    }
    if (url === API.BADGE_SCANS) return json({ scans });
    return json({}, 404);
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  patches.length = 0;
  patchStatus = 200;
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function renderBuilder(opts?: Parameters<typeof serve>[0]) {
  serve(opts);
  const view = render(
    <BadgePreview
      selected={entry(1, "https://blog.fernway.test/")}
      token={TOKEN}
      generating={false}
    />,
  );
  await screen.findByRole("button", { name: "Grade and date" });
  return view;
}

const option = (container: HTMLElement, key: string) => {
  const input = container.querySelector<HTMLInputElement>(
    `[data-badge-option='${key}'] input`,
  );
  if (!input) throw new Error(`no control ${key}`);
  return input;
};

const decode = (src: string | null) =>
  decodeURIComponent(
    String(src).replace("data:image/svg+xml;charset=utf-8,", ""),
  );

const previews = (container: HTMLElement) =>
  [...container.querySelectorAll("img[data-badge-preview]")].map((img) =>
    decode(img.getAttribute("src")),
  );

const saveBar = () => screen.queryByRole("region", { name: "Unsaved changes" });

describe("the controls", () => {
  it("render from the exported lists", async () => {
    const { container } = await renderBuilder();
    for (const [name, list] of [
      ["label", BADGE_LABELS],
      ["parts", BADGE_PARTS],
      ["date", BADGE_DATE_FORMATS],
      ["style", BADGE_STYLES],
      ["size", BADGE_SIZES],
      ["theme", BADGE_THEMES],
    ] as const) {
      const shown = [
        ...container.querySelectorAll(`[data-badge-option^='${name}:']`),
      ].map((el) => el.getAttribute("data-badge-option"));
      expect(shown).toEqual(list.map((v) => `${name}:${v}`));
    }
    const presets = [...container.querySelectorAll("[data-badge-preset]")].map(
      (el) => el.getAttribute("data-badge-preset"),
    );
    expect(presets).toEqual(Object.keys(BADGE_PRESETS));
  });

  it("a preset sets every control and the draft equals it", async () => {
    const { container } = await renderBuilder();
    fireEvent.click(screen.getByRole("button", { name: "Status" }));

    const status = BADGE_PRESETS.status;
    expect(option(container, `label:${status.label}`).checked).toBe(true);
    for (const part of BADGE_PARTS) {
      expect(option(container, `parts:${part}`).checked).toBe(
        (status.parts as readonly string[]).includes(part),
      );
    }
    expect(option(container, `style:${status.style}`).checked).toBe(true);
    expect(option(container, `size:${status.size}`).checked).toBe(true);
    expect(option(container, `theme:${status.theme}`).checked).toBe(true);
    expect(
      screen
        .getByRole("button", { name: "Status" })
        .getAttribute("aria-pressed"),
    ).toBe("true");

    fireEvent.click(
      within(saveBar()!).getByRole("button", { name: "Save changes" }),
    );
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toEqual({
      url: "https://blog.fernway.test/",
      options: status,
    });
  });

  it("shows Custom once a control changes after a preset", async () => {
    const { container } = await renderBuilder();
    expect(screen.queryByText("Custom")).toBeNull();
    fireEvent.click(option(container, "style:flat"));
    expect(screen.getByText("Custom")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Grade and date" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("will not untick the last part", async () => {
    const { container } = await renderBuilder({
      options: { ...BADGE_PRESETS.status },
    });
    expect(option(container, "parts:status").disabled).toBe(true);
    expect(screen.getByText("Last one, can't turn it off")).toBeTruthy();
    fireEvent.click(option(container, "parts:grade"));
    expect(option(container, "parts:status").disabled).toBe(false);
  });

  it("disables Large while Compact is chosen, and drops a large size on the switch", async () => {
    const { container } = await renderBuilder();
    fireEvent.click(option(container, "size:large"));
    expect(option(container, "size:large").checked).toBe(true);
    fireEvent.click(option(container, "style:compact"));
    expect(option(container, "size:large").disabled).toBe(true);
    expect(option(container, "size:default").checked).toBe(true);
    expect(screen.getByText("Compact has one size")).toBeTruthy();
  });
});

describe("the preview", () => {
  it("is renderBadgeSvg of the draft and the scan, as an image whose alt is its title", async () => {
    const { container } = await renderBuilder();
    expect(previews(container)).toEqual([
      renderBadgeSvg(BADGE_PRESETS["grade-date"], PREVIEW.data),
    ]);
    fireEvent.click(option(container, "style:minimal"));
    fireEvent.click(option(container, "parts:checks"));
    const draft = {
      ...BADGE_PRESETS["grade-date"],
      style: "minimal",
      parts: ["grade", "date", "checks"],
    } as BadgeOptions;
    expect(previews(container)).toEqual([renderBadgeSvg(draft, PREVIEW.data)]);
    const img = container.querySelector("img[data-badge-preview]");
    expect(img?.getAttribute("alt")).toBe(
      "Secured by VulnRadar: A - Dec 4, 2026 - 312 checks",
    );
  });

  it("draws both renderings for Match the page, labelled", async () => {
    const { container } = await renderBuilder();
    fireEvent.click(option(container, "theme:auto"));
    const draft = BADGE_PRESETS["grade-date"];
    expect(previews(container)).toEqual([
      renderBadgeSvg({ ...draft, theme: "light" }, PREVIEW.data),
      renderBadgeSvg({ ...draft, theme: "dark" }, PREVIEW.data),
    ]);
    expect(screen.getByText("On a light page")).toBeTruthy();
    expect(screen.getByText("On a dark page")).toBeTruthy();
  });

  it("draws the legacy badge for Use the original badge, and saves null", async () => {
    const { container } = await renderBuilder();
    fireEvent.click(
      screen.getByRole("button", { name: "Use the original badge" }),
    );
    expect(PREVIEW.legacySvg).toContain("(server)");
    expect(previews(container)).toEqual([PREVIEW.legacySvg]);
    fireEvent.click(
      within(saveBar()!).getByRole("button", { name: "Save changes" }),
    );
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].options).toBeNull();
  });
});

describe("saving", () => {
  it("shows the bar only while dirty and sends the draft as parseBadgeOptions returns it", async () => {
    const { container } = await renderBuilder();
    expect(saveBar()).toBeNull();
    fireEvent.click(option(container, "parts:risk"));
    fireEvent.click(option(container, "label:host"));
    expect(saveBar()).not.toBeNull();
    expect(within(saveBar()!).getByText("2 unsaved changes")).toBeTruthy();

    fireEvent.click(
      within(saveBar()!).getByRole("button", { name: "Save changes" }),
    );
    await waitFor(() => expect(patches).toHaveLength(1));
    const sent = patches[0].options;
    const parsed = parseBadgeOptions(sent);
    expect(parsed.ok && parsed.options).toEqual(sent);
    expect(sent).toMatchObject({
      label: "host",
      parts: ["grade", "date", "risk"],
    });
    expect(
      await screen.findByText(
        /Saved\. Embedded badges update within 5 minutes/,
      ),
    ).toBeTruthy();
    expect(saveBar()).toBeNull();
  });

  it("keeps the draft and shows the error when the save fails", async () => {
    const { container } = await renderBuilder();
    patchStatus = 503;
    fireEvent.click(option(container, "style:flat"));
    fireEvent.click(
      within(saveBar()!).getByRole("button", { name: "Save changes" }),
    );
    expect(
      (await within(saveBar()!).findByRole("alert")).textContent,
    ).toContain("The database is busy");
    expect(option(container, "style:flat").checked).toBe(true);
  });

  it("puts the label in the snippet's alt and the height of the style and size in its HTML, and never changes the image URL", async () => {
    const { container } = await renderBuilder();
    const code = () =>
      [...container.querySelectorAll("pre code")].map((c) => c.textContent);
    const imageUrl = `${window.location.origin}${API.BADGE_IMAGE(TOKEN)}`;

    expect(code()[1]).toContain('alt="Secured by VulnRadar" height="24"');
    fireEvent.click(option(container, "label:host"));
    fireEvent.click(option(container, "size:large"));
    expect(code()[0]).toContain(
      `[![blog.fernway.test security badge](${imageUrl})]`,
    );
    expect(code()[1]).toContain(
      'alt="blog.fernway.test security badge" height="32"',
    );
    fireEvent.click(option(container, "label:brand"));
    fireEvent.click(option(container, "style:compact"));
    expect(code()[1]).toContain('alt="VulnRadar" height="20"');
    expect(code()[2]).toBe(imageUrl);
  });
});

describe("what the GET answer says about the scan", () => {
  it("warns that a scan graded on the old scale has an old grade", async () => {
    await renderBuilder({ preview: { ...PREVIEW, scoreVersion: null } });
    expect(screen.getByText(/graded on the earlier scale/)).toBeTruthy();
  });

  it("says no public scan can be shown, and previews the expired badge", async () => {
    const { container } = await renderBuilder({ preview: null });
    expect(screen.getByText(/No public scan of this URL/)).toBeTruthy();
    expect(previews(container)).toEqual([renderExpiredBadge()]);
  });
});

describe("switching scans", () => {
  it("asks before throwing a draft away", async () => {
    serve({
      scans: [entry(1, "https://a.test/"), entry(2, "https://b.test/")],
    });
    const { container } = render(<BadgePage />);
    fireEvent.click(
      await waitFor(() => {
        const row = container.querySelector(
          "button[data-url='https://a.test/']",
        );
        if (!row) throw new Error("no row");
        return row;
      }),
    );
    await screen.findByRole("button", { name: "Grade and date" });
    fireEvent.click(option(container, "style:flat"));
    fireEvent.click(
      container.querySelector("button[data-url='https://b.test/']")!,
    );

    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("Discard your badge changes?"),
    ).toBeTruthy();
    expect(option(container, "style:flat").checked).toBe(true);
  });
});

describe("the embed's alt text", () => {
  it("never calls a site secured beside its Baseline grade", () => {
    expect(badgeAltText(BADGE_PRESETS.baseline, "shop.example.test")).toBe(
      "VulnRadar Baseline grade",
    );
  });
});

describe("the wave 8g QA hook", () => {
  const hook = JSON.parse(
    readFileSync(
      path.resolve(__dirname, "../../e2e/routes/ui-refresh-tools.json"),
      "utf8",
    ),
  ) as {
    routes: { path: string; states: { name: string; open: string | null }[] }[];
  };
  const badge = hook.routes.find((r) => r.path === "/badge")!;
  const opens = badge.states.map((s) => s.open ?? "");

  it("lists each preset, style, Large, theme, the save bar, the saved note, the old scale and no public scan", () => {
    for (const name of Object.keys(BADGE_PRESETS)) {
      expect(opens).toContain(`button[data-badge-preset='${name}']`);
    }
    for (const style of BADGE_STYLES.filter((s) => s !== "classic")) {
      expect(opens).toContain(`label[data-badge-option='style:${style}']`);
    }
    expect(opens).toContain("label[data-badge-option='size:large']");
    for (const theme of BADGE_THEMES.filter((t) => t !== "dark")) {
      expect(opens).toContain(`label[data-badge-option='theme:${theme}']`);
    }
    const names = badge.states.map((s) => s.name);
    for (const name of [
      "save bar dirty",
      "saved",
      "graded on the old scale",
      "no publishable scan",
    ]) {
      expect(names).toContain(name);
    }
  });
});
