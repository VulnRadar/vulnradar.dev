import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Trash2, Share2 } from "lucide-react";
import {
  SCAN_ACTION_GROUPS,
  groupScanActions,
} from "@/components/scanner/scan-actions-groups";
import type { PageActionEntry } from "@/components/shared/page-actions-menu";
import { withEnglish } from "./_english";

const ROOT = path.resolve(__dirname, "../../..");
const menu = withEnglish(
  fs.readFileSync(
    path.join(ROOT, "components/scanner/scan-actions-menu.tsx"),
    "utf8",
  ),
);

const item = (key: string, extra: object = {}): PageActionEntry => ({
  key,
  label: key,
  icon: Share2,
  onSelect: vi.fn(),
  ...extra,
});

describe("groupScanActions", () => {
  it("orders the report formats, then next steps, then helpers, then visibility, then delete", () => {
    const out = groupScanActions([
      item("delete", { destructive: true, icon: Trash2 }),
      item("view"),
      item("share"),
      item("json"),
      item("github-issue"),
    ]);
    expect(out.map((e) => ("separator" in e ? "|" : e.key))).toEqual([
      "json",
      "|",
      "share",
      "|",
      "github-issue",
      "|",
      "view",
      "|",
      "delete",
    ]);
  });

  it("draws no divider for a group that has nothing in it, and none at an edge", () => {
    const out = groupScanActions([item("share"), item("delete")]);
    expect(out.map((e) => ("separator" in e ? "|" : e.key))).toEqual([
      "share",
      "|",
      "delete",
    ]);
    expect(groupScanActions([item("share")])).toHaveLength(1);
    expect(groupScanActions([])).toEqual([]);
  });

  it("hands the menu `danger`, not `destructive`", () => {
    const [entry] = groupScanActions([item("delete", { destructive: true })]);
    expect(entry).toMatchObject({ key: "delete", danger: true });
    expect(entry).not.toHaveProperty("destructive");
  });

  it("keeps an action it has no group for, after the last group", () => {
    const out = groupScanActions([item("brand-new"), item("delete")]);
    expect(out.map((e) => ("separator" in e ? "|" : e.key))).toEqual([
      "delete",
      "|",
      "brand-new",
    ]);
  });

  it("lists the export formats in the mocked order", () => {
    expect(SCAN_ACTION_GROUPS[0]).toEqual([
      "pdf",
      "markdown",
      "json",
      "csv",
      "sarif",
      "compliance",
    ]);
  });
});

describe("the scan actions menu", () => {
  it("is the shared ActionMenu: a bottom sheet on phones, 8px under the trigger on desktop", () => {
    expect(menu).toContain("<ActionMenu");
    expect(menu).not.toContain("<PageActionsMenu");
  });

  it("offers every action it offered before: each key is in a group", () => {
    const keys = new Set([
      ...[...menu.matchAll(/key: "([\w-]+)"/g)].map((m) => m[1]),
      ...[...menu.matchAll(/exportItem\(\s*"([\w-]+)"/g)].map((m) => m[1]),
    ]);
    const grouped = new Set(SCAN_ACTION_GROUPS.flat());
    for (const key of [
      "json",
      "csv",
      "pdf",
      "sarif",
      "markdown",
      "compliance",
      "share",
      "compare",
      "scan-again",
      "schedule",
      "privacy",
      "team-share",
      "github-issue",
      "ai-review",
      "ai-summary",
      "view",
      "delete",
    ]) {
      expect(keys.has(key), `${key} is built by the menu`).toBe(true);
      expect(grouped.has(key), `${key} is in a group`).toBe(true);
    }
  });

  it("keeps the trigger on the action row's height and centre line", () => {
    expect(menu).toContain("h-11 w-11");
    expect(menu).toContain("sm:h-9 sm:w-9");
    expect(menu).toContain("self-center");
  });

  it("still confirms the destructive and exposing actions", () => {
    expect(menu).toContain('title: "Scan this site again?"');
    expect(menu).toMatch(/Make this scan (?:private|public)\?/);
    expect(menu).toContain("<ConfirmDialog");
  });

  it("draws its loading dialog from the skeleton primitives", () => {
    expect(menu).toContain("SkeletonRegion");
  });
});
