// @vitest-environment jsdom
/**
 * /compare asked for the same comparison twice when a host had exactly two
 * scans (the picker's click ran it, and so did the URL write the click made),
 * offered failed scans as "0 findings", and could not open a scan against the
 * one before it. These render the page against a fake API.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";

// The component reads its words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

import ComparePage from "@/app/compare/page";

const fetchMock = vi.fn();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function scan(id: string, daysAgo: number, extra: object = {}) {
  return {
    id,
    url: "https://a.test/",
    findings_count: 2,
    scanned_at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
    source: "web",
    status: "completed",
    incomplete: false,
    ...extra,
  };
}

const DIFF = {
  scanA: { ...scan("1", 2), summary: {} },
  scanB: { ...scan("2", 1), summary: {} },
  diff: {
    added: [],
    removed: [],
    unchanged: [],
    changed: [],
    summary: { added: 0, removed: 0, unchanged: 0, changed: 0 },
  },
};

/** Answers the host list with `scans`, and every comparison with DIFF. */
function serve(scans: object[]) {
  fetchMock.mockImplementation(async (input: string) => {
    if (input.includes("hosts=1")) {
      return json(200, { hosts: [{ host: "a.test", scans }] });
    }
    return json(200, DIFF);
  });
}

const compareCalls = () =>
  fetchMock.mock.calls
    .map(([url]) => String(url))
    .filter((url) => !url.includes("hosts=1"));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/compare");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("/compare", () => {
  it("issues one comparison request when a two-scan host is selected", async () => {
    serve([scan("s2", 1), scan("s1", 2)]);
    render(<ComparePage />);

    fireEvent.click(await screen.findByRole("button", { name: /a\.test/ }));

    // The verdict panel is the diff arriving.
    expect(await screen.findByText(/findings compared/)).toBeTruthy();
    expect(compareCalls()).toHaveLength(1);
    expect(compareCalls()[0]).toContain("a=s1");
    expect(compareCalls()[0]).toContain("b=s2");
  });

  it("shows a failed scan as unavailable and will not pick it", async () => {
    serve([
      scan("s3", 1),
      scan("s2", 2, { status: "failed", findings_count: 0 }),
      scan("s1", 3),
      scan("s0", 4),
    ]);
    render(<ComparePage />);

    fireEvent.click(await screen.findByRole("button", { name: /a\.test/ }));

    const failed = (await screen.findByText("Scan failed")).closest("button");
    expect(failed?.disabled).toBe(true);
    // Not "0 findings": nothing was found because nothing ran.
    expect(failed?.textContent).not.toContain("0 findings");
    expect(compareCalls()).toHaveLength(0);
  });

  it("runs a lone ?b= once, without an a", async () => {
    serve([scan("s2", 1), scan("s1", 2)]);
    window.history.replaceState(null, "", "/compare?b=s2");

    render(<ComparePage />);

    expect(await screen.findByText(/findings compared/)).toBeTruthy();
    expect(compareCalls()).toEqual([expect.stringMatching(/\?b=s2$/)]);
  });

  it("does not offer the host when the server leaves it out", async () => {
    fetchMock.mockImplementation(async () => json(200, { hosts: [] }));
    render(<ComparePage />);

    expect(await screen.findByText("No hosts to compare yet")).toBeTruthy();
  });
});

describe("/compare with old numeric ids", () => {
  const HEX_A = "a".repeat(32);
  const HEX_B = "b".repeat(32);

  /** The resolver's answers by raw id; anything else is a stranger's scan. */
  function serveWithResolver(known: Record<string, string>) {
    fetchMock.mockImplementation(async (input: string) => {
      if (input.includes("hosts=1")) return json(200, { hosts: [] });
      if (input.startsWith(API.HISTORY_RESOLVE)) {
        const raw = new URL(input, "http://localhost").searchParams.get("id");
        const id = raw ? known[raw] : undefined;
        return id
          ? json(200, { id, owned: true })
          : json(404, { error: "Scan not found" });
      }
      return json(200, DIFF);
    });
  }

  const diffCalls = () =>
    fetchMock.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith(API.COMPARE) && !url.includes("hosts=1"));

  it("resolves both ids, rewrites the URL to the public ids and diffs them once", async () => {
    serveWithResolver({ "456": HEX_A, "789": HEX_B });
    window.history.replaceState(null, "", "/compare?a=456&b=789");

    render(<ComparePage />);

    expect(await screen.findByText(/findings compared/)).toBeTruthy();
    expect(diffCalls()).toEqual([
      expect.stringContaining(`a=${HEX_A}&b=${HEX_B}`),
    ]);
    expect(window.location.search).toBe(`?a=${HEX_A}&b=${HEX_B}`);
  });

  it("resolves a lone numeric ?b= and leaves a public ?a= as it is", async () => {
    serveWithResolver({ "789": HEX_B });
    window.history.replaceState(null, "", `/compare?a=${HEX_A}&b=789`);

    render(<ComparePage />);

    expect(await screen.findByText(/findings compared/)).toBeTruthy();
    const asked = fetchMock.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith(API.HISTORY_RESOLVE));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("id=789");
    expect(diffCalls()).toEqual([
      expect.stringContaining(`a=${HEX_A}&b=${HEX_B}`),
    ]);
  });

  it("stops at the not-found message for a scan that is not the caller's, and compares nothing", async () => {
    serveWithResolver({ "456": HEX_A });
    window.history.replaceState(null, "", "/compare?a=456&b=789");

    render(<ComparePage />);

    expect(await screen.findByText(/no longer exists/)).toBeTruthy();
    expect(diffCalls()).toHaveLength(0);
    expect(window.location.search).toBe("?a=456&b=789");
  });
});
