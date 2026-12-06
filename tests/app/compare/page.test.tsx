// @vitest-environment jsdom
/**
 * /compare asked for the same comparison twice when a host had exactly two
 * scans (the picker's click ran it, and so did the URL write the click made),
 * offered failed scans as "0 findings", and could not open a scan against the
 * one before it. These render the page against a fake API.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";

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

    // The summary strip is the diff arriving.
    expect(await screen.findByText("Unchanged")).toBeTruthy();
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

    expect(await screen.findByText("Unchanged")).toBeTruthy();
    expect(compareCalls()).toEqual([expect.stringMatching(/\?b=s2$/)]);
  });

  it("does not offer the host when the server leaves it out", async () => {
    fetchMock.mockImplementation(async () => json(200, { hosts: [] }));
    render(<ComparePage />);

    expect(await screen.findByText("Nothing to compare yet")).toBeTruthy();
  });
});
