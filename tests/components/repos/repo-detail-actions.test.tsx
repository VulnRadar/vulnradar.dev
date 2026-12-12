// @vitest-environment jsdom
/**
 * The two actions owner decisions D26 and D27 added to a repo's page: an
 * optional branch, tag or commit beside the scan button, and "File as GitHub
 * issue" on a saved repo scan, through the same endpoint and with the same
 * outcome handling a URL scan gets from its actions menu.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import {
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
} from "@testing-library/react";
import { Intl } from "../../_helpers/intl";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: Intl });
import { submitForm } from "../../_helpers/dom";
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
const PUBLIC_ID = "b".repeat(32);
const SUMMARY = { critical: 0, high: 1, medium: 0, low: 0, info: 0, total: 1 };

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let issueResponse: Response;
const fetchMock = vi.fn(async (url: string) => {
  if (url.startsWith(API.SCAN_GITHUB_HISTORY)) {
    return respond(200, {
      scans: [
        {
          id: 11,
          public_id: PUBLIC_ID,
          summary: SUMMARY,
          findingsCount: 1,
          duration: 900,
          scannedAt: "2026-11-30T10:00:00Z",
        },
      ],
    });
  }
  if (url === API.HISTORY_ITEM(PUBLIC_ID)) {
    return respond(200, {
      url: REPO.fullName,
      scannedAt: "2026-11-30T10:00:00Z",
      duration: 900,
      summary: SUMMARY,
      findings: [],
    });
  }
  if (url === API.SCAN_GITHUB_ISSUE) return issueResponse;
  throw new Error(`unexpected fetch ${url}`);
});

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

function renderDetail(onScan = vi.fn(async () => null)) {
  render(
    <RepoDetail
      repo={REPO}
      onBack={() => {}}
      onScan={onScan}
      scanning={false}
    />,
  );
  return onScan;
}

describe("repo page: the Ref field (D26)", () => {
  it("scans the typed branch, tag or commit", async () => {
    const onScan = renderDetail();
    fireEvent.change(screen.getByLabelText("Ref"), {
      target: { value: "  v1.2.0 " },
    });
    submitForm(screen.getByLabelText("Ref").closest("form")!);
    await waitFor(() =>
      expect(onScan).toHaveBeenCalledWith(REPO.fullName, "v1.2.0"),
    );
  });

  it("leaves the ref out when the field is empty, so the default branch is read", async () => {
    const onScan = renderDetail();
    submitForm(screen.getByLabelText("Ref").closest("form")!);
    await waitFor(() =>
      expect(onScan).toHaveBeenCalledWith(REPO.fullName, undefined),
    );
  });
});

describe("repo page: File as GitHub issue (D27)", () => {
  async function openIssueDialog() {
    renderDetail();
    fireEvent.click(await screen.findByText("1 finding"));
    fireEvent.click(
      await screen.findByRole("button", { name: /File as GitHub issue/ }),
    );
    return screen.findByLabelText("Repository");
  }

  it("files nothing until Create issue, then posts the scan and the scanned repo", async () => {
    issueResponse = respond(200, {
      url: "https://github.com/octocat/hello-world/issues/7",
      number: 7,
    });
    const field = (await openIssueDialog()) as HTMLInputElement;
    expect(field.value).toBe(REPO.fullName);
    expect(
      fetchMock.mock.calls.some(([url]) => url === API.SCAN_GITHUB_ISSUE),
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Create issue" }));

    await screen.findByText("Issue created.");
    const call = fetchMock.mock.calls.find(
      ([url]) => url === API.SCAN_GITHUB_ISSUE,
    ) as unknown as [string, RequestInit];
    expect(call[1].method).toBe("POST");
    expect(JSON.parse(String(call[1].body))).toEqual({
      scanId: PUBLIC_ID,
      repo: REPO.fullName,
    });
    expect(
      screen.getByRole("link", { name: /issues\/7/ }).getAttribute("href"),
    ).toBe("https://github.com/octocat/hello-world/issues/7");
  });

  it("keeps the dialog open with the server's message when filing fails", async () => {
    issueResponse = respond(502, {
      error: "Could not create the issue. Check that Issues are enabled.",
    });
    await openIssueDialog();

    fireEvent.click(screen.getByRole("button", { name: "Create issue" }));

    await screen.findByText(/Issues are enabled/);
    expect(screen.getByLabelText("Repository")).toBeTruthy();
    expect(screen.queryByText("Issue created.")).toBeNull();
  });
});
