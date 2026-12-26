/**
 * The port sweep panel's states for a screen reader.
 *
 * usePanelRefresh (shared with the DNS and screenshot panels) is replaced so
 * the panel can be rendered mid-sweep and after a failed one; everything else
 * is the real panel. Node environment, markup only.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup as baseRenderToStaticMarkup } from "react-dom/server";
import type { PanelRefresh } from "@/components/scanner/panel-refresh";
import { Intl } from "../../_helpers/intl";
import { createElement, type ReactElement } from "react";
const renderToStaticMarkup = (node: ReactElement) =>
  baseRenderToStaticMarkup(createElement(Intl, null, node));

const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("@/components/scanner/panel-refresh", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/scanner/panel-refresh")>();
  return { ...actual, usePanelRefresh: () => state.current };
});

const { PortScanPanel, PortScanStatus } =
  await import("@/components/scanner/port-scan-panel");

function refresh(over: Partial<PanelRefresh> = {}): PanelRefresh {
  return {
    offered: true,
    canRefresh: true,
    refreshing: false,
    error: null,
    press: () => {},
    modal: null,
    ...over,
  };
}

function render(over: Partial<PanelRefresh>, withScan = false) {
  state.current = refresh(over);
  return renderToStaticMarkup(
    <PortScanPanel
      scanId={"a".repeat(32)}
      portScan={
        withScan
          ? {
              host: "example.com",
              scannedAt: "2026-10-01T00:00:00.000Z",
              portsScanned: 10,
              open: [{ port: 22, service: "ssh", state: "open" as const }],
              closed: [],
            }
          : null
      }
    />,
  );
}

describe("a sweep the scan had to leave out", () => {
  it('says it did not run and what it needs, not just "not scanned"', () => {
    state.current = refresh();
    const out = renderToStaticMarkup(
      <PortScanPanel scanId={"a".repeat(32)} portScan={null} skipped />,
    );
    expect(out).toContain("Did not run");
    expect(out).toContain("token file");
    expect(out).not.toContain("Not scanned");
  });
});

describe("PortScanStatus", () => {
  it("is a polite live region, empty until a sweep has run", () => {
    const out = renderToStaticMarkup(
      <PortScanStatus busy={false} message="" />,
    );
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain('aria-busy="false"');
    expect(out).toContain('<p role="status"></p>');
  });

  it("reports a sweep in flight as busy, with the loading text in a status node", () => {
    const out = renderToStaticMarkup(<PortScanStatus busy message="" />);
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('<p role="status">Running the port sweep</p>');
  });

  it("announces the result once it has landed", () => {
    const out = renderToStaticMarkup(
      <PortScanStatus
        busy={false}
        message="Port sweep finished: 1 open of 10 checked."
      />,
    );
    expect(out).toContain("Port sweep finished: 1 open of 10 checked.");
  });
});

describe("PortScanPanel", () => {
  it("keeps the Run button on screen while the sweep runs, beside the busy region", () => {
    const out = render({ refreshing: true });
    expect(out).toMatch(/aria-live="polite" aria-busy="true"/);
    expect(out).toContain('<p role="status">Running the port sweep</p>');
    expect(out).toContain("Run port sweep");
  });

  it("gives a failed sweep role=alert beside the button that can retry it", () => {
    const out = render({ error: "Could not refresh the port sweep." });
    expect(out).toMatch(
      /<p role="alert"[^>]*>Could not refresh the port sweep\.<\/p>/,
    );
    expect(out).toContain("Run port sweep");
  });

  it("keeps the status region once the panel has a result, so the change is announced", () => {
    const out = render({}, true);
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain("Open ports");
  });

  it("renders nothing for a viewer with no scan and no control", () => {
    expect(render({ offered: false })).toBe("");
  });
});
