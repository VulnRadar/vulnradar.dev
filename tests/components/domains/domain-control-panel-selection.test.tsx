// @vitest-environment jsdom
/**
 * The owner picks which scans stop being public: the checkboxes, Select all
 * and the per-row buttons all send an explicit publicIds list, and nothing is
 * sent until the confirm dialog is accepted.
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

const scan = (id: string, over: Record<string, unknown> = {}) => ({
  publicId: id,
  url: `https://${id}.example.com/`,
  scannedAt: "2026-01-02T00:00:00.000Z",
  findingsCount: 1,
  summary: { high: 1 },
  isPublic: true,
  hasShareLink: true,
  listed: false,
  isOwnScan: false,
  ...over,
});

const SCANS = [
  scan("a", { listed: true }),
  scan("b"),
  scan("c", { isOwnScan: true }),
];

function patches() {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return json(200, { affected: 2 });
    if (String(url).includes("block")) return json(200, { block: null });
    return json(200, { scans: SCANS });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function open() {
  render(<DomainControlPanel domainId={1} domain="example.com" />);
  await screen.findByLabelText(/select a\.example\.com/i);
}

/** The confirm button inside the open dialog, not the toolbar button of the same name. */
async function confirmButton(label: string) {
  const dialog = await screen.findByRole("alertdialog");
  return Array.from(dialog.querySelectorAll("button")).find(
    (b) => b.textContent === label,
  )!;
}

describe("DomainControlPanel scan selection", () => {
  it("sends exactly the two ticked rows, and only after confirming", async () => {
    await open();
    fireEvent.click(screen.getByLabelText(/select a\.example\.com/i));
    fireEvent.click(screen.getByLabelText(/select c\.example\.com/i));
    expect(screen.getByText("2 scans selected")).toBeTruthy();

    fireEvent.click(
      screen.getAllByRole("button", { name: "Take off public pages" })[0],
    );
    expect(patches()).toHaveLength(0);

    fireEvent.click(await confirmButton("Take off public pages"));
    await waitFor(() => expect(patches()).toHaveLength(1));
    const body = JSON.parse(patches()[0][1].body);
    expect(body).toEqual({ action: "unpublish", publicIds: ["a", "c"] });
  });

  it("Select all sends every scan", async () => {
    await open();
    fireEvent.click(screen.getByLabelText("Select all"));
    expect(screen.getByText("3 scans selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Revoke share links" }));
    fireEvent.click(await confirmButton("Revoke share links"));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(JSON.parse(patches()[0][1].body)).toEqual({
      action: "revoke-shares",
      publicIds: ["a", "b", "c"],
    });
  });

  it("marks only the scan the directory lists, not every public shared one", async () => {
    await open();
    expect(screen.getAllByText("Listed on public scans")).toHaveLength(1);
  });

  it("a row action sends one id", async () => {
    await open();
    fireEvent.click(screen.getAllByRole("button", { name: "Take off" })[1]);
    expect(patches()).toHaveLength(0);
    fireEvent.click(await confirmButton("Take off public pages"));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(JSON.parse(patches()[0][1].body)).toEqual({
      action: "unpublish",
      publicIds: ["b"],
    });
  });
});
