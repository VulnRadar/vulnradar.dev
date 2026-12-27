// @vitest-environment jsdom
/**
 * Taking a repository off the list deletes its scans, and scans left by a repo
 * that is already off it can be deleted. Before this, nothing in the product
 * could: "Clear history" leaves repo scans alone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";

vi.mock("@/components/shared/app-page-shell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));
vi.mock("@/lib/ui/url-state", () => ({ useQueryParam: () => ["", vi.fn()] }));

import ReposPage from "@/app/repos/page";

const HISTORY = "/scan/github/history";
const repo = (fullName: string) => ({
  fullName,
  private: false,
  defaultBranch: "main",
  updatedAt: "2026-12-20T10:00:00Z",
  description: null,
});
const summary = (name: string, scanCount: number) => ({
  repo: name,
  scanCount,
  lastScan: {
    id: 1,
    public_id: null,
    summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 },
    findingsCount: 0,
    duration: 1,
    scannedAt: "2026-12-25T10:00:00Z",
  },
});

let connected = true;
let summaries = [summary("me/app", 3), summary("me/old", 1)];
let deleteOk = true;
const calls: { method: string; url: string; body: unknown }[] = [];

beforeEach(() => {
  connected = true;
  deleteOk = true;
  summaries = [summary("me/app", 3), summary("me/old", 1)];
  calls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (method !== "GET") calls.push({ method, url, body });
      if (url.includes(HISTORY)) {
        if (method === "DELETE") {
          if (!deleteOk) return Response.json({}, { status: 500 });
          summaries = summaries.filter((s) => !body.repos.includes(s.repo));
          return Response.json({ success: true });
        }
        return Response.json({ summaries });
      }
      if (url.includes("/account/github/repos"))
        return Response.json({ repos: [repo("me/app"), repo("me/site")] });
      return Response.json(
        connected
          ? {
              connected,
              githubUsername: "me",
              selectedRepos: ["me/app", "me/site"],
              repos: [repo("me/app"), repo("me/site")],
            }
          : { connected },
      );
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const open = () => render(<ReposPage />, { wrapper: Intl });
const deletes = () => calls.filter((c) => c.method === "DELETE");

describe("scans of a repo that is off the list", () => {
  it("lists only those, and deletes them after asking", async () => {
    open();
    const button = await screen.findByRole("button", {
      name: /Delete scans\s*me\/old/,
    });
    expect(
      screen.queryByRole("button", { name: /Delete scans\s*me\/app/ }),
    ).toBeNull();
    fireEvent.click(button);
    expect(
      await screen.findByText(/1 past scan is deleted for good/),
    ).toBeTruthy();
    expect(deletes()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete scans" }));
    await waitFor(() => expect(screen.queryByText("me/old")).toBeNull());
    expect(deletes().map((c) => c.body)).toEqual([{ repos: ["me/old"] }]);
  });

  it("says so when they could not be deleted, and keeps them listed", async () => {
    deleteOk = false;
    open();
    fireEvent.click(
      await screen.findByRole("button", { name: /Delete scans\s*me\/old/ }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete scans" }),
    );
    expect(
      await screen.findByText(/The scans could not be deleted/),
    ).toBeTruthy();
    expect(screen.getAllByText("me/old").length).toBeGreaterThan(0);
  });

  it("lists every one of them once GitHub is disconnected", async () => {
    connected = false;
    open();
    for (const name of ["me/app", "me/old"])
      expect(
        await screen.findByRole("button", {
          name: new RegExp(`Delete scans\\s*${name}`),
        }),
      ).toBeTruthy();
  });
});

describe("taking a repo off the list", () => {
  const untick = async (name: string) => {
    open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Select repositories" }),
    );
    fireEvent.click(
      await screen.findByRole("checkbox", { name: `Select ${name}` }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Load 1 repo" }));
  };

  it("asks, then saves the list and deletes its scans", async () => {
    await untick("me/app");
    expect(
      await screen.findByText("Remove 1 repo and delete its scans?"),
    ).toBeTruthy();
    expect(screen.getByText(/3 past scans are deleted/)).toBeTruthy();
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Remove and delete" }));
    await waitFor(() => expect(deletes()).toHaveLength(1));
    expect(calls.map((c) => [c.method, c.body])).toEqual([
      ["PUT", { selected: ["me/site"] }],
      ["DELETE", { repos: ["me/app"] }],
    ]);
  });

  it("does not ask about a repo that was never scanned", async () => {
    await untick("me/site");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ selected: ["me/app"] });
  });
});
