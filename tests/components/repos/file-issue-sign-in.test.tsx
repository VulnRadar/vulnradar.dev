// @vitest-environment jsdom
/**
 * A session that ends while the file-issue dialog is open said "Your session
 * expired. Sign in again." with nowhere to click: ApiError carried the sign-in
 * address and no screen read it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { FileRepoIssueDialog } from "@/components/repos/file-issue-dialog";
import { SESSION_EXPIRED_MESSAGE } from "@/lib/api/client";

function answer(status: number, body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

async function submit() {
  render(
    <FileRepoIssueDialog
      onOpenChange={() => {}}
      scanId="scan_1"
      defaultRepo="octocat/site"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /create issue/i }));
}

afterEach(() => vi.unstubAllGlobals());

describe("file-issue dialog after a 401", () => {
  it("links to sign in again, back to this page", async () => {
    answer(401, { error: "Unauthorized" });
    await submit();
    await waitFor(() => screen.getByText(SESSION_EXPIRED_MESSAGE));
    const link = screen.getByRole("link", { name: "Sign in" });
    expect(link.getAttribute("href")).toMatch(/^\/login/);
  });

  it("offers no sign-in link for another failure", async () => {
    answer(500, { error: "GitHub is down" });
    await submit();
    await waitFor(() => screen.getByText("GitHub is down"));
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
  });
});
