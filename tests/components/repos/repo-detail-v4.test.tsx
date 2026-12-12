// @vitest-environment jsdom
/**
 * A repo's timeline opens its scans on v4 by public id. v4's Scan is closed and
 * does not carry the AI review coverage a repo scan stored, so the notice that
 * keeps a partly reviewed scan from reading as a complete one comes from the
 * timeline row. A scan saved a moment ago on this page has only its numeric id
 * until the list reloads, and goes through the resolver.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { fireEvent, render as rtlRender, screen } from "@testing-library/react";
import { Intl } from "../../_helpers/intl";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: Intl });
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";

vi.mock("@/components/scanner/scan-summary", () => ({
  ScanSummary: () => <div>summary</div>,
}));
vi.mock("@/components/scanner/results-list", () => ({
  ResultsList: () => <div>results</div>,
}));
vi.mock("@/components/scanner/issue-detail", () => ({
  IssueDetail: () => <div>issue</div>,
}));

const { RepoDetail } = await import("@/components/repos/repo-detail");

const REPO = {
  fullName: "octocat/hello-world",
  private: true,
  defaultBranch: "main",
  updatedAt: "2026-11-01T00:00:00Z",
  description: null,
};
const PUBLIC_ID = "c".repeat(32);
const SUMMARY = { critical: 0, high: 1, medium: 0, low: 0, info: 0, total: 1 };

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const V4_SCAN = {
  id: PUBLIC_ID,
  url: REPO.fullName,
  scannedAt: "2026-11-30T10:00:00Z",
  duration: 900,
  summary: SUMMARY,
  findings: [],
};

interface Row {
  id: number;
  public_id: string | null;
  aiReview?: Record<string, unknown>;
}

let rows: Row[] = [];
let resolveAnswer: Response;
const fetchMock = vi.fn(async (url: string) => {
  if (url.startsWith(API.SCAN_GITHUB_HISTORY)) {
    return respond(200, {
      scans: rows.map((row) => ({
        ...row,
        summary: SUMMARY,
        findingsCount: 1,
        duration: 900,
        scannedAt: "2026-11-30T10:00:00Z",
      })),
    });
  }
  if (url.startsWith(API.HISTORY_RESOLVE)) return resolveAnswer;
  if (url === API.HISTORY_ITEM(PUBLIC_ID)) return respond(200, V4_SCAN);
  throw new Error(`unexpected fetch ${url}`);
});

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  resolveAnswer = respond(404, { error: "Scan not found" });
});

function renderDetail() {
  render(
    <RepoDetail
      repo={REPO}
      onBack={() => {}}
      onScan={vi.fn(async () => null)}
      scanning={false}
    />,
  );
}

const asked = (prefix: string) =>
  fetchMock.mock.calls
    .map(([u]) => String(u))
    .filter((u) => u.startsWith(prefix));

describe("a repo scan reopened from the timeline", () => {
  it("opens by its public id with no resolver call", async () => {
    rows = [{ id: 11, public_id: PUBLIC_ID }];
    renderDetail();

    fireEvent.click(await screen.findByText("1 finding"));

    expect(await screen.findByText("summary")).toBeTruthy();
    expect(asked(API.HISTORY_RESOLVE)).toHaveLength(0);
    expect(asked(API.HISTORY_ITEM(PUBLIC_ID))).toHaveLength(1);
  });

  it("says the AI review was partial, from the row, which v4 cannot carry", async () => {
    rows = [
      {
        id: 11,
        public_id: PUBLIC_ID,
        aiReview: {
          filesScanned: 4,
          aiReviewStoppedAtBudget: true,
          aiReviewCoverage: {
            filesReviewed: 1,
            filesTotal: 4,
            batchesReviewed: 1,
            batchesFailed: 0,
            batchesTotal: 4,
            filesSkippedOverRunCap: [],
          },
        },
      },
    ];
    renderDetail();

    fireEvent.click(await screen.findByText("1 finding"));

    expect(
      await screen.findByText("AI review covered 1 of 4 files"),
    ).toBeTruthy();
  });

  it("shows no notice for a scan that stored no coverage", async () => {
    rows = [{ id: 11, public_id: PUBLIC_ID, aiReview: {} }];
    renderDetail();

    fireEvent.click(await screen.findByText("1 finding"));

    await screen.findByText("summary");
    expect(screen.queryByText(/AI review/)).toBeNull();
  });

  it("resolves a row that has only its numeric id, then opens it on v4", async () => {
    rows = [{ id: 11, public_id: null }];
    resolveAnswer = respond(200, { id: PUBLIC_ID, owned: true });
    renderDetail();

    fireEvent.click(await screen.findByText("1 finding"));

    expect(await screen.findByText("summary")).toBeTruthy();
    expect(asked(API.HISTORY_RESOLVE)).toEqual([
      `${API.HISTORY_RESOLVE}?id=11`,
    ]);
    expect(asked(API.HISTORY_ITEM(PUBLIC_ID))).toHaveLength(1);
  });

  it("shows the load failure, with a way to retry, when the resolver refuses", async () => {
    rows = [{ id: 11, public_id: null }];
    renderDetail();

    fireEvent.click(await screen.findByText("1 finding"));

    expect(
      await screen.findByText("That scan's findings could not be loaded."),
    ).toBeTruthy();
    expect(asked(API.HISTORY_ITEM(PUBLIC_ID))).toHaveLength(0);
  });
});
