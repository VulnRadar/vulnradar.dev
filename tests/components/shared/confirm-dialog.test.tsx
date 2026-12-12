// @vitest-environment jsdom
/**
 * The confirmation dialog's two buttons, and the rule that keeps them apart.
 *
 * "Cancel scan" beside a dismiss button that also said "Cancel" is two buttons
 * with the same verb and opposite meanings: the one the person means to press
 * is a coin flip. A destructive dialog names what is being kept on the
 * dismiss side ("Keep scanning") so the two cannot be mistaken.
 */
import { describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("./_intl")).englishIntl(await importOriginal()),
);

import fs from "node:fs";
import path from "node:path";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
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

describe("ConfirmDialog failure line", () => {
  const base = {
    open: true,
    title: "Delete this scan?",
    description: "Gone.",
    confirmLabel: "Delete scan",
    onConfirm: () => {},
    onCancel: () => {},
  };

  it("words a failure with no reason of its own, and turns the button into Try again", () => {
    render(<ConfirmDialog {...base} error />);
    expect(
      screen.getByText("That did not go through. Try again."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("shows a reason as it came", () => {
    render(<ConfirmDialog {...base} error="The scan is already gone." />);
    expect(screen.getByText("The scan is already gone.")).toBeTruthy();
  });
});

describe("ConfirmDialog variants and states", () => {
  const base = {
    open: true,
    title: "Delete this scan?",
    description: "The report and its 17 findings are deleted.",
    confirmLabel: "Delete scan",
    onConfirm: () => {},
    onCancel: () => {},
  };

  it("draws the danger variant as the solid destructive button, the normal one as primary", () => {
    const { unmount } = render(<ConfirmDialog {...base} danger />);
    expect(
      screen.getByRole("button", { name: "Delete scan" }).className,
    ).toMatch(/bg-destructive/);
    unmount();
    render(<ConfirmDialog {...base} />);
    expect(
      screen.getByRole("button", { name: "Delete scan" }).className,
    ).not.toMatch(/bg-destructive/);
  });

  it("marks the confirm button as the phone primary action and has no icon tile", () => {
    render(<ConfirmDialog {...base} danger />);
    const confirm = screen.getByRole("button", { name: "Delete scan" });
    expect(confirm.hasAttribute("data-primary-action")).toBe(true);
    expect(
      screen.getByRole("alertdialog").querySelector(".bg-destructive\\/10"),
    ).toBeNull();
  });

  it("keeps Cancel enabled while busy and lets it close the dialog", () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog {...base} busy onCancel={onCancel} />);
    const cancel = screen.getByRole("button", {
      name: "Cancel",
    }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(false);
    expect(
      (screen.getByRole("button", { name: "Delete scan" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("does not offer the close icon while busy", () => {
    const { rerender } = render(<ConfirmDialog {...base} />);
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    rerender(<ConfirmDialog {...base} busy />);
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("shows the failure above the footer and turns the button into Try again", () => {
    render(<ConfirmDialog {...base} error="The server did not answer." />);
    expect(screen.getByRole("alert").textContent).toContain(
      "The server did not answer.",
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("keeps the confirm label when the caller holds the button shut", () => {
    render(
      <ConfirmDialog
        {...base}
        error="Send a new code first."
        confirmDisabled
      />,
    );
    expect(screen.getByRole("button", { name: "Delete scan" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

const verb = (label: string) => label.trim().split(/\s+/)[0].toLowerCase();

/**
 * Dialogs that are known to clash and belong to a surface this guard was not
 * written with. Listed so the rule holds for everything else from today, and
 * each can be removed the moment its owner renames the button. A subset check,
 * so removing an entry early is never a failure.
 */
const KNOWN_CLASHES = new Set<string>([]);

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
