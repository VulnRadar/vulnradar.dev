// @vitest-environment jsdom
/**
 * What the scan actions menu asks for and when.
 *
 * It sits on every result view. It used to fetch the caller's teams, their
 * GitHub connection and the AI info as soon as a result mounted, so browsing
 * ten scans cost thirty requests for rows most views never open. Now nothing is
 * requested until the menu is opened, the answers are shared across scans, and
 * the three modals' chunks are fetched in the same moment.
 *
 * ActionMenu is replaced by a stand-in that records what the menu handed
 * it, so opening the menu is a call to the recorded onOpenChange.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import React from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Intl } from "../../_helpers/intl";
import { act, render } from "@testing-library/react";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";
import type { ScanResult } from "@/lib/scanner/types";
import type { ActionMenuEntry } from "@/components/shared/action-menu";

const seen = vi.hoisted(() => ({
  onOpenChange: undefined as ((open: boolean) => void) | undefined,
  items: [] as ActionMenuEntry[],
}));
const push = vi.hoisted(() => vi.fn());
const armScanAgain = vi.hoisted(() => vi.fn());
const loaders = vi.hoisted(() => ({
  share: vi.fn(() => Promise.resolve({ default: () => null })),
  verify: vi.fn(() => Promise.resolve({ default: () => null })),
  summary: vi.fn(() => Promise.resolve({ default: () => null })),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 7 }, isLoading: false }),
}));
vi.mock("@/lib/hooks/use-client-config", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/hooks/use-client-config")>();
  return {
    ...actual,
    useClientConfig: () => ({
      ...actual.DEFAULT_CLIENT_CONFIG,
      featureTeams: true,
      loaded: true,
    }),
  };
});
vi.mock("@/components/shared/action-menu", () => ({
  ActionMenu: (props: {
    items: ActionMenuEntry[];
    onOpenChange?: (open: boolean) => void;
  }) => {
    seen.onOpenChange = props.onOpenChange;
    seen.items = props.items;
    return null;
  },
}));
vi.mock("@/components/shared/ai-info", () => ({
  fetchAiInfo: vi.fn(async () => ({ configured: true })),
  isAiAvailable: () => true,
}));
vi.mock("@/components/shared/use-confirm", () => ({
  useConfirm: () => ({
    // The confirmation is its own component's test; here the click is a yes.
    confirm: (options: { onConfirm: () => void }) => options.onConfirm(),
    confirmDialog: null,
  }),
}));
vi.mock("@/lib/ui/scan-again", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ui/scan-again")>()),
  armScanAgain,
}));
vi.mock("@/components/scanner/scan-menu-chunks", () => ({
  loadShareModal: loaders.share,
  loadAiVerifyModal: loaders.verify,
  loadAiSummaryModal: loaders.summary,
  preloadMenuModals: () => {
    loaders.share();
    loaders.verify();
    loaders.summary();
  },
}));
vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: Pass,
    DialogBody: Pass,
    DialogClose: Pass,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

const { ScanActionsMenu, ModalLoading } =
  await import("@/components/scanner/scan-actions-menu");

const SCAN_A = "a".repeat(32);
const SCAN_B = "b".repeat(32);

const RESULT: ScanResult = {
  url: "https://example.com/",
  scannedAt: "2026-10-01T00:00:00.000Z",
  duration: 1000,
  findings: [],
  summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
};

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
const requested = (path: string) =>
  fetchMock.mock.calls.filter(([url]) => url === path).length;

beforeEach(async () => {
  const { resetAssignableTeamsCache } =
    await import("@/lib/hooks/use-assignable-teams");
  const { resetGithubConnectedCache } =
    await import("@/lib/hooks/use-github-connected");
  resetAssignableTeamsCache();
  resetGithubConnectedCache();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url) => {
    if (url === API.TEAMS) {
      return new Response(
        JSON.stringify({
          teams: [{ id: 1, name: "Platform", role: "admin", member_count: 4 }],
        }),
      );
    }
    if (url === API.ACCOUNT_GITHUB) {
      return new Response(JSON.stringify({ connected: true }));
    }
    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  for (const load of Object.values(loaders)) load.mockClear();
  push.mockClear();
  armScanAgain.mockClear();
  seen.onOpenChange = undefined;
  seen.items = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function mount(scanId: string, extra: Record<string, unknown> = {}) {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <ScanActionsMenu
        result={RESULT}
        scanId={scanId}
        isOwner
        onDeleted={() => {}}
        {...extra}
      />,
      { wrapper: Intl },
    );
  });
  return view;
}

async function open() {
  await act(async () => {
    seen.onOpenChange?.(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const item = (key: string) =>
  seen.items.find((entry) => "key" in entry && entry.key === key) as
    Extract<ActionMenuEntry, { key: string }> | undefined;

describe("the scan actions menu's requests", () => {
  it("asks for the teams and the GitHub connection only once the menu is opened", async () => {
    await mount(SCAN_A);
    expect(requested(API.TEAMS)).toBe(0);
    expect(requested(API.ACCOUNT_GITHUB)).toBe(0);
    expect(item("team-share")).toBeUndefined();

    await open();
    expect(requested(API.TEAMS)).toBe(1);
    expect(requested(API.ACCOUNT_GITHUB)).toBe(1);
    expect(item("team-share")).toBeDefined();
    expect(item("github-issue")).toBeDefined();
    expect(item("ai-review")).toBeUndefined();
  });

  it("does not ask again when the menu is opened a second time", async () => {
    await mount(SCAN_A);
    await open();
    await open();
    expect(requested(API.TEAMS)).toBe(1);
    expect(requested(API.ACCOUNT_GITHUB)).toBe(1);
  });

  it("asks once across two scans in the same session", async () => {
    const first = await mount(SCAN_A);
    await open();
    first.unmount();

    await mount(SCAN_B);
    await open();
    expect(requested(API.TEAMS)).toBe(1);
    expect(requested(API.ACCOUNT_GITHUB)).toBe(1);
    expect(item("team-share")).toBeDefined();
  });

  it("asks for nothing on a scan the viewer does not own", async () => {
    await mount(SCAN_A, { isOwner: false, onDeleted: undefined });
    await open();
    expect(requested(API.TEAMS)).toBe(0);
    expect(requested(API.ACCOUNT_GITHUB)).toBe(0);
  });
});

describe("the three modals' chunks", () => {
  it("are not loaded until the menu opens, and loaded once when it does", async () => {
    await mount(SCAN_A);
    expect(loaders.share).not.toHaveBeenCalled();
    expect(loaders.verify).not.toHaveBeenCalled();
    expect(loaders.summary).not.toHaveBeenCalled();

    await open();
    await open();
    expect(loaders.share).toHaveBeenCalledTimes(1);
    expect(loaders.verify).toHaveBeenCalledTimes(1);
    expect(loaders.summary).toHaveBeenCalledTimes(1);
  });

  it("show the dialog, titled, with a labelled skeleton of its body while one is still arriving", () => {
    const out = renderToStaticMarkup(
      <Intl>
        <ModalLoading titleKey="amShare" />
      </Intl>,
    );
    expect(out).toContain("Share this scan");
    expect(out).toMatch(/<div[^>]*role="status"[^>]*aria-busy="true"/);
    expect(out).toContain("Loading the dialog");
    expect(out).toContain('data-skeleton-section="body"');
    expect(out).not.toContain("animate-spin");
  });
});

describe("scan again and compare", () => {
  it("scan again carries the scan's visibility and what it captured", async () => {
    await mount(SCAN_A, { isPublic: false });
    item("scan-again")?.onSelect?.();
    expect(armScanAgain).toHaveBeenCalledWith("https://example.com/", {
      isPublic: false,
      portScan: false,
      captureScreenshot: false,
      authenticated: false,
    });
  });

  it("scan again leaves the visibility out when it is not known, and says so", async () => {
    await mount(SCAN_A);
    item("scan-again")?.onSelect?.();
    expect(armScanAgain.mock.calls[0][1].isPublic).toBeUndefined();
  });

  it("scan again repeats a port sweep and a screenshot the scan had", async () => {
    await mount(SCAN_A, {
      result: {
        ...RESULT,
        portScan: { host: "example.com", open: [], portsScanned: 10 },
        screenshot: { width: 1, height: 1, capturedAt: "2026-10-01" },
      },
    });
    item("scan-again")?.onSelect?.();
    expect(armScanAgain).toHaveBeenCalledWith(
      "https://example.com/",
      expect.objectContaining({
        isPublic: undefined,
        portScan: true,
        captureScreenshot: true,
      }),
    );
  });

  it("compare opens this scan against its predecessor, by this scan's public id", async () => {
    await mount(SCAN_A, { publicId: SCAN_B });
    item("compare")?.onSelect?.();
    expect(push).toHaveBeenCalledWith(`/compare?b=${SCAN_B}`);
  });

  it("compare falls back to the scan id when no public id was passed", async () => {
    await mount(SCAN_A);
    item("compare")?.onSelect?.();
    expect(push).toHaveBeenCalledWith(`/compare?b=${SCAN_A}`);
  });

  it("compare falls back to the host for a result that is not saved", async () => {
    await mount("", { isOwner: false });
    item("compare")?.onSelect?.();
    expect(push).toHaveBeenCalledWith("/compare?host=example.com");
  });
});

void React;
