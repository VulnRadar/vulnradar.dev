// @vitest-environment jsdom
/**
 * /repos as mocked (repos.html, repos-detail.html): a Scan a repo panel above
 * a calm stat line, the filters and the list, with GitHub and what a scan
 * looks at in a right rail; no shield as a filter or timeline icon; the
 * pickers and result dialogs are sheets below 640px.
 */
import { describe, expect, it, vi } from "vitest";
import React from "react";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, render as rtlRender, screen } from "@testing-library/react";
import { Intl } from "../../_helpers/intl";
import { translatorFor } from "../teams/_translate";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: Intl });
import "../../_helpers/dom";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ScanRepoPanel } from "@/components/repos/scan-repo-panel";
import { ReposRail, SCAN_LOOKS_AT } from "@/components/repos/repos-rail";
import {
  modalPhoneSheet,
  modalPhoneSheetHandle,
} from "@/components/ui/modal-grammar";

const read = (rel: string) =>
  readFileSync(path.resolve(__dirname, "../../..", rel), "utf8");

const REPOS = [
  {
    fullName: "kettle-labs/checkout-service",
    private: true,
    defaultBranch: "main",
    updatedAt: "2026-12-06T10:00:00Z",
    description: null,
  },
  {
    fullName: "fernway/blog",
    private: false,
    defaultBranch: "main",
    updatedAt: "2026-11-18T10:00:00Z",
    description: "Static blog",
  },
];

describe("ScanRepoPanel", () => {
  it("scans the first repo on the default branch until another is picked", () => {
    const onScan = vi.fn();
    render(<ScanRepoPanel repos={REPOS} scanning={false} onScan={onScan} />);
    fireEvent.click(screen.getByRole("button", { name: "Run scan" }));
    expect(onScan).toHaveBeenCalledWith(
      "kettle-labs/checkout-service",
      undefined,
    );
  });

  it("passes the chosen repo and the trimmed ref", () => {
    const onScan = vi.fn();
    render(<ScanRepoPanel repos={REPOS} scanning={false} onScan={onScan} />);
    fireEvent.change(screen.getByLabelText("Repository"), {
      target: { value: "fernway/blog" },
    });
    fireEvent.change(screen.getByLabelText("Branch or ref"), {
      target: { value: " release/2.4 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run scan" }));
    expect(onScan).toHaveBeenCalledWith("fernway/blog", "release/2.4");
  });

  it("does not start a second scan while one is running", () => {
    const onScan = vi.fn();
    render(<ScanRepoPanel repos={REPOS} scanning onScan={onScan} />);
    expect(
      (screen.getByRole("button", { name: "Run scan" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("ReposRail", () => {
  it("names the account, the selection and what a scan looks at", async () => {
    const onChange = vi.fn();
    render(
      <ReposRail
        username="alexrivera"
        selectedCount={6}
        onChangeSelection={onChange}
      />,
    );
    expect(screen.getByText("alexrivera")).toBeTruthy();
    expect(screen.getByText("6 repos selected")).toBeTruthy();
    const t = await translatorFor("repos");
    for (const line of SCAN_LOOKS_AT)
      expect(screen.getByText(t(line))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(onChange).toHaveBeenCalled();
    expect(
      screen
        .getByRole("link", { name: "Social settings" })
        .getAttribute("href"),
    ).toContain("tab=social");
  });

  it("agrees with the count of one", () => {
    render(
      <ReposRail username="a" selectedCount={1} onChangeSelection={() => {}} />,
    );
    expect(screen.getByText("1 repo selected")).toBeTruthy();
  });
});

describe("the repos surfaces", () => {
  it("lays the connected list out as one column with the rail beside it from lg", () => {
    const page = read("app/repos/page.tsx");
    expect(page).toContain("lg:grid-cols-[minmax(0,1fr)_320px]");
    expect(page).not.toContain("gridTemplateColumns");
    const order = [
      "<ScanRepoPanel",
      "<ReposStats",
      "<ReposFilters",
      "<ReposRail",
    ].map((t) => page.indexOf(t));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("draws the stat line with the shared cards and no per-number colour", () => {
    const stats = read("components/repos/repos-stats.tsx");
    expect(stats).toContain("StatCards");
    expect(stats).not.toMatch(/text-\[hsl\(var\(--(severity|success|warning)/);
    expect(stats).not.toMatch(/textTone|iconTone/);
  });

  it("uses no shield anywhere on /repos", () => {
    for (const rel of [
      "components/repos/repos-filters.tsx",
      "components/repos/repo-detail.tsx",
      "components/repos/repos-rail.tsx",
    ]) {
      expect(read(rel), rel).not.toMatch(/Shield(Alert|Check)?\b/);
    }
  });

  it("puts the picker, the result dialog and the issue dialog in a bottom sheet on phones", () => {
    expect(modalPhoneSheet).toContain("max-sm:self-end");
    expect(modalPhoneSheet).toContain("max-sm:rounded-t-xl");
    expect(modalPhoneSheet).toContain("max-sm:max-h-[85dvh]");
    expect(modalPhoneSheet).toContain("env(safe-area-inset-bottom)");
    expect(modalPhoneSheetHandle).toContain("w-9");
    expect(
      existsSync(
        path.resolve(__dirname, "../../../components/repos/phone-sheet.ts"),
      ),
    ).toBe(false);
    for (const rel of [
      "components/repos/github-repo-picker-modal.tsx",
      "components/repos/github-scan-result-modal.tsx",
      "components/repos/file-issue-dialog.tsx",
    ]) {
      expect(read(rel), rel).toMatch(/<DialogContent[^>]*\sphoneSheet\b/);
    }
  });

  it("draws the handle and the sheet panel only for a phoneSheet dialog", () => {
    const open = (phoneSheet: boolean) =>
      render(
        <Dialog open>
          <DialogContent variant="shell" phoneSheet={phoneSheet}>
            <DialogTitle>Sheet</DialogTitle>
          </DialogContent>
        </Dialog>,
      );
    const sheet = open(true);
    const panel = screen.getByRole("dialog");
    expect(panel.className).toContain("max-sm:rounded-t-xl");
    expect(
      panel.querySelector(
        `.${modalPhoneSheetHandle.split(" ")[0]}[aria-hidden]`,
      ),
    ).not.toBeNull();
    sheet.unmount();
    open(false);
    expect(screen.getByRole("dialog").className).not.toContain("max-sm:");
  });

  it("marks the primary phone actions", () => {
    expect(read("components/repos/scan-repo-panel.tsx")).toContain(
      "data-primary-action",
    );
    expect(read("components/repos/repo-detail.tsx")).toContain(
      "data-primary-action",
    );
  });
});
