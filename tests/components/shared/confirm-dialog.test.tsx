// @vitest-environment jsdom
/**
 * The confirmation dialog's two buttons, and the rule that keeps them apart.
 *
 * "Cancel scan" beside a dismiss button that also said "Cancel" is two buttons
 * with the same verb and opposite meanings: the one the person means to press
 * is a coin flip. A destructive dialog names what is being kept on the
 * dismiss side ("Keep scanning") so the two cannot be mistaken.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";

const ROOT = path.resolve(__dirname, "../../..");

describe("ConfirmDialog", () => {
  it("shows the dismiss label it is given beside the confirm label", () => {
    render(
      <ConfirmDialog
        open
        danger
        title="Cancel this scan?"
        description="Everything it has checked so far is thrown away."
        confirmLabel="Cancel scan"
        cancelLabel="Keep scanning"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "Cancel scan" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep scanning" })).toBeTruthy();
  });

  it("falls back to Cancel when no dismiss label is given", () => {
    render(
      <ConfirmDialog
        open
        title="Remove it?"
        description="Gone."
        confirmLabel="Remove"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });
});

const verb = (label: string) => label.trim().split(/\s+/)[0].toLowerCase();

/**
 * Dialogs that are known to clash and belong to a surface this guard was not
 * written with. Listed so the rule holds for everything else from today, and
 * each can be removed the moment its owner renames the button. A subset check,
 * so removing an entry early is never a failure.
 */
const KNOWN_CLASHES = new Set([
  "components/admin/features/queue-status-manager.tsx",
]);

describe("danger confirmations", () => {
  it("never share a verb between the confirm and the dismiss button", () => {
    const clashes: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(ROOT, dir), {
        withFileTypes: true,
      })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          if (entry.name !== "node_modules") walk(rel);
          continue;
        }
        if (!entry.name.endsWith(".tsx")) continue;
        const source = fs.readFileSync(path.join(ROOT, rel), "utf8");
        const confirmLabel = /confirmLabel(?:=|:\s*)\{?\s*"([^"]+)"/g;
        let match: RegExpExecArray | null;
        while ((match = confirmLabel.exec(source))) {
          // The request object or JSX element this label belongs to: close
          // enough to read its danger flag and its dismiss label.
          const around = source.slice(
            Math.max(0, match.index - 500),
            match.index + 700,
          );
          if (!/\bdanger\b/.test(around)) continue;
          const cancel =
            /cancelLabel(?:=|:\s*)\{?\s*"([^"]+)"/.exec(around)?.[1] ??
            "Cancel";
          if (verb(match[1]) === verb(cancel)) clashes.push(rel);
        }
      }
    };
    for (const dir of ["app", "components"]) walk(dir);

    const unexpected = [...new Set(clashes)].filter(
      (file) => !KNOWN_CLASHES.has(file),
    );
    expect(unexpected).toEqual([]);
  });
});
