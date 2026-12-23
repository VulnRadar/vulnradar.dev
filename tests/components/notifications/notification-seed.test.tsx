// @vitest-environment jsdom
/** The Notifications page's loading picture lists what the server already read. */
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { render } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { NotificationSeed } from "@/components/notifications/notification-seed";
import { NotificationsPageSkeleton } from "@/components/notifications/notification-skeletons";
import type { NotificationShape } from "@/lib/notifications/first-paint";

const notice = {
  id: 3,
  cookie_id: "abc",
  title: "Maintenance",
  message: "Ten minutes.",
  type: "bell",
  variant: "info",
  audience: "all",
  path_pattern: null,
  is_dismissible: true,
  dismiss_duration_hours: null,
  action_label: null,
  action_url: null,
  action_external: false,
  action_label_2: null,
  action_url_2: null,
  action_external_2: false,
  priority: 0,
  read: true,
} as const;

const draw = (value: NotificationShape | null) =>
  render(
    <Intl>
      <NotificationSeed value={value}>
        <NotificationsPageSkeleton />
      </NotificationSeed>
    </Intl>,
  ).container;

describe("the notification list's loading picture", () => {
  it("has the rows that follow, a dismissed notice under Earlier", () => {
    const page = draw({ rows: [], showVersion: true, broadcasts: [notice] });
    const groups = [...page.querySelectorAll("section")];
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual([
      "Unread",
      "Earlier",
    ]);
    expect(page.querySelectorAll("[data-notif-row]")).toHaveLength(2);
    // Real rows hold real buttons: none may be reached while it loads.
    expect(groups[0].closest("[inert][aria-hidden]")).not.toBeNull();
  });

  it("draws no list for an empty inbox, and a plain one when nothing is known", () => {
    const section = '[data-skeleton-section="notifications"]';
    const empty = draw({ rows: [], showVersion: false, broadcasts: [] });
    expect(empty.querySelector(section)).toBeNull();
    const unknown = draw(null);
    expect(unknown.querySelector(section)).not.toBeNull();
    expect(unknown.querySelector("[data-notif-row]")).toBeNull();
  });
});
