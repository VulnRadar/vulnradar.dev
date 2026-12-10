/**
 * The feed's pure decisions: what each source becomes, how a feed is grouped
 * into Unread and Earlier, and how "Load more" windows it.
 */
import { describe, expect, it } from "vitest";
import {
  LOAD_MORE_STEP,
  broadcastItem,
  groupFeed,
  userItem,
  versionItem,
  windowRows,
  type BroadcastNotification,
  type FeedItem,
  type UserNotification,
} from "@/components/notifications/notification-model";

const user = (over: Partial<UserNotification> = {}): UserNotification => ({
  id: 1,
  type: "support_reply",
  title: "Reply on your ticket",
  message: "Mara: it is fixed.",
  action_label: "Open ticket",
  action_url: "/support?ticket=4",
  related_type: "support_ticket",
  related_id: 4,
  created_at: "2026-12-08T10:00:00.000Z",
  ...over,
});

const broadcast = (
  over: Partial<BroadcastNotification> = {},
): BroadcastNotification => ({
  id: 3,
  cookie_id: "maint-1",
  title: "Maintenance Sunday",
  message: "About 30 minutes.",
  type: "bell",
  variant: "warning",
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
  ...over,
});

describe("what each source becomes", () => {
  it("turns a team invite into inline accept and decline, not a link", () => {
    const item = userItem(
      user({
        type: "team_invite",
        related_type: "team_invite",
        related_id: 9,
        action_url: null,
        action_label: null,
      }),
    );
    expect(item.invite).toEqual({ notificationId: 1, inviteId: 9 });
    expect(item.actions).toEqual([]);
    expect(item.kind).toBe("Team");
  });

  it("keeps a ticket reply's link and names its group", () => {
    const item = userItem(user());
    expect(item.invite).toBeNull();
    expect(item.actions).toEqual([
      { label: "Open ticket", href: "/support?ticket=4", external: false },
    ]);
    expect(item.kind).toBe("Support");
    expect(item.key).toBe("user-1");
  });

  it("refuses an unsafe link rather than rendering it", () => {
    const item = userItem(user({ action_url: "javascript:alert(1)" }));
    expect(item.actions[0].href).not.toMatch(/^javascript:/i);
  });

  it("carries both of a broadcast's actions and its tone, and keeps it undismissable when staff said so", () => {
    const item = broadcastItem(
      broadcast({
        action_url: "https://example.test/a",
        action_external: true,
        action_label: "Details",
        action_url_2: "/changelog",
        is_dismissible: false,
      }),
    );
    expect(item.actions.map((a) => a.label)).toEqual(["Details", "View"]);
    expect(item.actions[0].external).toBe(true);
    expect(item.tone).toBe("warning");
    expect(item.dismissible).toBe(false);
    expect(item.kind).toBe("Staff notice");
  });

  it("points the version notice at the changelog", () => {
    expect(versionItem().actions[0].href).toBe("/changelog");
  });
});

describe("grouping and windowing", () => {
  const item = (key: string, read: boolean): FeedItem => ({
    ...userItem(user({ id: Number(key) })),
    read,
  });

  it("splits unread from earlier and keeps each group's order", () => {
    const { unread, earlier } = groupFeed([
      item("1", true),
      item("2", false),
      item("3", false),
      item("4", true),
    ]);
    expect(unread.map((i) => i.key)).toEqual(["user-2", "user-3"]);
    expect(earlier.map((i) => i.key)).toEqual(["user-1", "user-4"]);
  });

  it("shows the first rows and says how many are held back", () => {
    const rows = Array.from({ length: LOAD_MORE_STEP + 4 }, (_, i) => i);
    const { shown, hidden } = windowRows(rows, LOAD_MORE_STEP);
    expect(shown).toHaveLength(LOAD_MORE_STEP);
    expect(hidden).toBe(4);
    expect(windowRows(rows, rows.length + 10).hidden).toBe(0);
  });
});
