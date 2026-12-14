// @vitest-environment jsdom
import "../../_helpers/dom";
import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Bell, Lock, Terminal, User } from "lucide-react";
import {
  SectionPicker,
  type SectionPickerGroup,
} from "@/components/shared/section-picker";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const GROUPS: SectionPickerGroup[] = [
  {
    label: "Account",
    items: [
      {
        id: "general",
        label: "General",
        description: "Name, email and avatar",
        icon: User,
        href: "/profile/general",
      },
      {
        id: "security",
        label: "Security",
        description: "Password, two-factor, sessions",
        icon: Lock,
        href: "/profile/security",
      },
    ],
  },
  {
    label: "Build with it",
    items: [
      {
        id: "developer",
        label: "Developer",
        description: "API keys and CI use",
        icon: Terminal,
        href: "/profile/developer",
      },
    ],
  },
  {
    label: "Preferences",
    items: [
      {
        id: "notifications",
        label: "Notifications",
        description: "Email and in-app alerts",
        icon: Bell,
        onSelect: () => {},
      },
    ],
  },
];

function picker(current = "developer") {
  return (
    <SectionPicker groups={GROUPS} current={current} title="Account settings" />
  );
}

describe("SectionPicker desktop nav", () => {
  it("lists every section under its group label in a named nav", () => {
    render(picker());
    const nav = screen.getByRole("navigation", { name: "Account settings" });
    for (const g of GROUPS) {
      expect(within(nav).getByText(g.label)).toBeTruthy();
      for (const item of g.items) {
        expect(within(nav).getByText(item.label)).toBeTruthy();
      }
    }
  });

  it("marks only the current item with aria-current", () => {
    render(picker());
    const nav = screen.getByRole("navigation", { name: "Account settings" });
    const current = nav.querySelectorAll("[aria-current]");
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toBe("Developer");
    expect(current[0].getAttribute("aria-current")).toBe("page");
  });

  it("is a sticky sub-nav from 640px up only", () => {
    render(picker());
    const cls = screen.getByRole("navigation").className;
    expect(cls).toContain("sticky");
    expect(cls).toContain("hidden");
    expect(cls).toContain("sm:block");
  });

  it("makes links of href items and buttons of onSelect items", () => {
    render(picker());
    const nav = screen.getByRole("navigation");
    expect(
      within(nav).getByRole("link", { name: "Security" }).getAttribute("href"),
    ).toBe("/profile/security");
    expect(
      within(nav).getByRole("button", { name: "Notifications" }),
    ).toBeTruthy();
  });
});

describe("SectionPicker phone button and sheet", () => {
  function phoneButton() {
    return screen.getByRole("button", { name: /Developer/ });
  }

  it("is one full-width 44px button with the current icon, name and description", () => {
    render(picker());
    const button = phoneButton();
    expect(button.className).toContain("min-h-11");
    expect(button.className).toContain("w-full");
    expect(button.hasAttribute("data-primary-action")).toBe(true);
    expect(button.textContent).toContain("API keys and CI use");
    expect(button.querySelector("svg")).not.toBeNull();
  });

  it("opens a sheet with every section, its group and its description", async () => {
    render(picker());
    fireEvent.click(phoneButton());
    const sheet = await screen.findByRole("dialog", {
      name: "Account settings",
    });
    for (const g of GROUPS) {
      expect(within(sheet).getByText(g.label)).toBeTruthy();
      for (const item of g.items) {
        expect(within(sheet).getByText(item.description)).toBeTruthy();
      }
    }
  });

  it("marks the current row with aria-current and gives rows a 56px floor", async () => {
    render(picker("security"));
    fireEvent.click(screen.getByRole("button", { name: /Security/ }));
    const sheet = await screen.findByRole("dialog");
    const current = sheet.querySelectorAll("[aria-current]");
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain("Security");
    for (const row of sheet.querySelectorAll("[data-primary-action]")) {
      expect(row.className).toContain("min-h-14");
    }
  });

  it("selects through onSelect and closes", async () => {
    const onSelect = vi.fn();
    const groups = GROUPS.map((g) => ({
      ...g,
      items: g.items.map((i) =>
        i.id === "notifications" ? { ...i, onSelect } : i,
      ),
    }));
    render(
      <SectionPicker
        groups={groups}
        current="general"
        title="Account settings"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /General/ }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(
      within(sheet).getByRole("button", { name: /Notifications/ }),
    );
    expect(onSelect).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("falls back to the first section for an unknown id", () => {
    render(picker("nope"));
    expect(screen.getByRole("button", { name: /General/ })).toBeTruthy();
  });

  it("renders nothing without sections", () => {
    const { container } = render(
      <SectionPicker groups={[]} current="x" title="Empty" />,
    );
    expect(container.innerHTML).toBe("");
  });
});
