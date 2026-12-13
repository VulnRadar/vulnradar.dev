// @vitest-environment jsdom
/**
 * bug-ui-user-11: the panel loads the block state and the scan list in two
 * requests, and a failure of either used to read as a positive claim. A 500
 * on the block request left `block` null, which drew "Scanning is allowed"
 * with a live Block button, and a failed scan list was swapped for [] and
 * drew "Nothing published". An owner could stop looking at a real exposure
 * because of a dropped request.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { DomainControlPanel } from "@/components/domains/domain-control-panel";

const fetchMock = vi.fn();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Handler = () => Response | Promise<Response>;

/** Each queue answers its calls in order and repeats its last handler. */
function route(handlers: { scans: Handler[]; block: Handler[] }) {
  fetchMock.mockImplementation(async (url: string) => {
    const queue = String(url).includes("block")
      ? handlers.block
      : handlers.scans;
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    return next();
  });
}

const SCAN = {
  publicId: "abc",
  url: "https://example.com/",
  scannedAt: new Date().toISOString(),
  findingsCount: 2,
  summary: { high: 2 },
  isPublic: true,
  hasShareLink: false,
  listed: false,
  isOwnScan: false,
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const UNKNOWN = "Could not check whether scanning is switched off";

describe("DomainControlPanel when a load fails", () => {
  it("never says scanning is allowed when the block request 500s", async () => {
    route({
      scans: [() => json(200, { scans: [SCAN] })],
      block: [() => json(500, { error: "boom" })],
    });
    render(<DomainControlPanel domainId={1} domain="example.com" />);

    expect(await screen.findByText(UNKNOWN)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Scanning is allowed");
    const blockButton = screen.getByRole("button", { name: /block scanning/i });
    expect((blockButton as HTMLButtonElement).disabled).toBe(true);
    // The scan list that did load stays.
    expect(document.body.textContent).toContain("example.com/");
  });

  it("shows Retry instead of Nothing published when the scan list 500s", async () => {
    route({
      scans: [() => json(500, { error: "boom" })],
      block: [() => json(200, { block: null })],
    });
    render(<DomainControlPanel domainId={1} domain="example.com" />);

    expect(
      await screen.findByText(/Could not load scans of this domain/),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("Nothing published");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    // The block request answered, so that half is a real answer.
    expect(document.body.textContent).toContain("Scanning is allowed");
  });

  it("treats a request that never reached the server the same way", async () => {
    route({
      scans: [() => Promise.reject(new TypeError("Failed to fetch"))],
      block: [() => Promise.reject(new TypeError("Failed to fetch"))],
    });
    render(<DomainControlPanel domainId={1} domain="example.com" />);

    await screen.findByText(/Could not load scans of this domain/);
    expect(document.body.textContent).not.toContain("Nothing published");
    expect(document.body.textContent).not.toContain("Scanning is allowed");
  });

  it("Retry loads both again and unlocks the block button once the state is known", async () => {
    route({
      scans: [() => json(500, {}), () => json(200, { scans: [] })],
      block: [() => json(500, {}), () => json(200, { block: null })],
    });
    render(<DomainControlPanel domainId={1} domain="example.com" />);

    await screen.findByText(UNKNOWN);
    fireEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]);

    await waitFor(() =>
      expect(document.body.textContent).toContain("Scanning is allowed"),
    );
    expect(document.body.textContent).toContain("Nothing published");
    const blockButton = screen.getByRole("button", { name: /block scanning/i });
    expect((blockButton as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the previous list and says it may be stale when a reload after an action fails", async () => {
    route({
      // The load, then the PATCH for Unpublish all, then the reload that fails.
      scans: [
        () => json(200, { scans: [SCAN] }),
        () => json(200, { affected: 1 }),
        () => json(500, {}),
      ],
      block: [() => json(200, { block: null })],
    });
    render(<DomainControlPanel domainId={1} domain="example.com" />);
    await screen.findByText("example.com/");

    fireEvent.click(screen.getByRole("button", { name: "Take off" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Take off public pages" }),
    );

    expect(
      await screen.findByText(/Could not refresh this panel/),
    ).toBeTruthy();
    expect(document.body.textContent).toContain("example.com/");
    expect(document.body.textContent).not.toContain("Nothing published");
  });
});
