// @vitest-environment jsdom
import "../../_helpers/dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("./_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Trash2, UserPlus } from "lucide-react";
import {
  ActionMenu,
  visibleEntries,
  type ActionMenuEntry,
} from "@/components/shared/action-menu";

/**
 * The overflow menu (ledger 6k9): a dropdown opening 8px below the trigger,
 * right-aligned, from 640px up; the same items in a bottom sheet with 48px
 * rows below it.
 *
 * Radix's dropdown needs pointer-event plumbing jsdom does not have, so the
 * dropdown primitives are replaced by stand-ins that record the props the menu
 * hands them. The sheet is the real thing.
 */
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => (
    <div data-testid="dropdown">{children}</div>
  ),
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuContent: ({
    children,
    sideOffset,
    align,
    collisionPadding,
  }: {
    children: ReactNode;
    sideOffset?: number;
    align?: string;
    collisionPadding?: number;
  }) => (
    <div
      data-testid="content"
      data-side-offset={sideOffset}
      data-align={align}
      data-collision-padding={collisionPadding}
    >
      {children}
    </div>
  ),
  DropdownMenuItem: ({
    children,
    onSelect,
    disabled,
    className,
    asChild,
  }: {
    children: ReactNode;
    onSelect?: () => void;
    disabled?: boolean;
    className?: string;
    asChild?: boolean;
  }) =>
    asChild ? (
      <div data-item>{children}</div>
    ) : (
      <button
        type="button"
        data-item
        disabled={disabled}
        className={className}
        onClick={() => onSelect?.()}
      >
        {children}
      </button>
    ),
  DropdownMenuSeparator: () => <hr />,
}));

function setPhone(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === "(max-width: 639px)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

const onInvite = vi.fn();
const onDelete = vi.fn();

function items(): ActionMenuEntry[] {
  return [
    {
      key: "invite",
      label: "Invite member",
      icon: UserPlus,
      onSelect: onInvite,
    },
    { key: "docs", label: "Read the guide", href: "/docs/teams" },
    { separator: true },
    {
      key: "delete",
      label: "Delete team",
      icon: Trash2,
      danger: true,
      onSelect: onDelete,
    },
    { key: "secret", label: "Admin only", hidden: true, onSelect: () => {} },
  ];
}

function menu() {
  return (
    <ActionMenu
      label="Team actions"
      trigger={<button type="button">Open menu</button>}
      items={items()}
    />
  );
}

beforeEach(() => {
  onInvite.mockReset();
  onDelete.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("visibleEntries", () => {
  it("drops hidden items and the separators they strand", () => {
    const out = visibleEntries([
      { separator: true },
      { key: "a", label: "A", hidden: true },
      { separator: true },
      { key: "b", label: "B" },
      { separator: true },
      { separator: true },
      { key: "c", label: "C" },
      { separator: true },
    ]);
    expect(out.map((e) => ("separator" in e ? "-" : e.key))).toEqual([
      "b",
      "-",
      "c",
    ]);
  });
});

describe("ActionMenu from 640px up", () => {
  beforeEach(() => setPhone(false));

  it("opens 8px below the trigger, right-aligned, with collision padding", () => {
    render(menu());
    const content = screen.getByTestId("content");
    expect(content.getAttribute("data-side-offset")).toBe("8");
    expect(content.getAttribute("data-align")).toBe("end");
    expect(content.getAttribute("data-collision-padding")).toBe("8");
  });

  it("lists the visible items and calls onSelect", () => {
    render(menu());
    expect(screen.queryByText("Admin only")).toBeNull();
    fireEvent.click(screen.getByText("Invite member"));
    expect(onInvite).toHaveBeenCalledOnce();
  });

  it("styles a danger item without doing the damage itself", () => {
    render(menu());
    const del = screen.getByText("Delete team").closest("button");
    expect(del?.className).toContain("text-destructive");
  });

  it("renders nothing when every item is hidden", () => {
    const { container } = render(
      <ActionMenu
        label="x"
        trigger={<button type="button">t</button>}
        items={[{ key: "a", label: "A", hidden: true }]}
      />,
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("ActionMenu below 640px", () => {
  beforeEach(() => setPhone(true));

  async function open() {
    render(menu());
    expect(screen.queryByTestId("content")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    return screen.findByRole("dialog");
  }

  it("opens the same items in a bottom sheet titled with the menu's name", async () => {
    const sheet = await open();
    expect(sheet.getAttribute("data-state")).toBe("open");
    expect(sheet.className).toContain("bottom-0");
    expect(screen.getByText("Team actions")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Invite member/ })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Read the guide" }).getAttribute("href"),
    ).toBe("/docs/teams");
    expect(screen.queryByText("Admin only")).toBeNull();
  });

  it("gives every row 48px and marks it a primary phone action", async () => {
    await open();
    for (const name of [/Invite member/, /Delete team/, "Cancel"]) {
      const row = screen.getByRole("button", { name });
      expect(row.className).toContain("min-h-12");
      expect(row.hasAttribute("data-primary-action")).toBe(true);
    }
    expect(
      screen.getByRole("link", { name: "Read the guide" }).className,
    ).toContain("min-h-12");
  });

  it("ends in a Cancel row that closes the sheet", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onInvite).not.toHaveBeenCalled();
  });

  it("closes the sheet and then runs the item", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /Delete team/ }));
    expect(onDelete).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("reports opening and closing", async () => {
    const onOpenChange = vi.fn();
    render(
      <ActionMenu
        label="Team actions"
        trigger={<button type="button">Open menu</button>}
        items={items()}
        onOpenChange={onOpenChange}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    await screen.findByRole("dialog");
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("closes on Escape", async () => {
    await open();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
