/**
 * The feed's pure decisions: what each source becomes, how a feed is grouped
 * into Unread and Earlier, and how "Load more" windows it.
 */
import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";
import {
  LOAD_MORE_STEP,
  broadcastItem,
  groupFeed,
  userItem,
  versionItem,
  windowRows,
  type BroadcastNotification,
  type FeedItem,
  type Translate,
  type UserNotification,
} from "@/components/notifications/notification-model";

const messages = await getMessages("en");
const t = createTranslator({
  locale: "en",
  messages,
  namespace: "notifications",
}) as unknown as Translate;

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
      t,
    );
    expect(item.invite).toEqual({ notificationId: 1, inviteId: 9 });
    expect(item.actions).toEqual([]);
    expect(item.kind).toBe("Team");
  });

  it("keeps a ticket reply's link and names its group", () => {
    const item = userItem(user(), t);
    expect(item.invite).toBeNull();
    expect(item.actions).toEqual([
      { label: "Open ticket", href: "/support?ticket=4", external: false },
    ]);
    expect(item.kind).toBe("Support");
    expect(item.key).toBe("user-1");
  });

  it("refuses an unsafe link rather than rendering it", () => {
    const item = userItem(user({ action_url: "javascript:alert(1)" }), t);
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
      t,
    );
    expect(item.actions.map((a) => a.label)).toEqual(["Details", "View"]);
    expect(item.actions[0].external).toBe(true);
    expect(item.tone).toBe("warning");
    expect(item.dismissible).toBe(false);
    expect(item.kind).toBe("Staff notice");
  });

  it("points the version notice at the changelog", () => {
    expect(versionItem(t).actions[0].href).toBe("/changelog");
  });
});

describe("grouping and windowing", () => {
  const item = (key: string, read: boolean): FeedItem => ({
    ...userItem(user({ id: Number(key) }), t),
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

describe("a notification written with a key", () => {
  const translatorFor = async (locale: "en" | "de" | "ja") =>
    createTranslator({
      locale,
      messages: await getMessages(locale),
      namespace: "notifications",
    }) as unknown as Translate;

  const keyed = (over: Partial<UserNotification> = {}) =>
    user({
      title: "Support replied to your ticket",
      message: "Ticket #482: Scan skipped",
      message_key: "supportReply",
      message_params: { ticketId: 482, subject: "Scan skipped" },
      ...over,
    });

  it("renders in the reader's language, with the values the creator passed", async () => {
    const de = userItem(keyed(), await translatorFor("de"));
    expect(de.title).toBe("Der Support hat auf dein Ticket geantwortet");
    expect(de.message).toBe("Ticket #482: Scan skipped");
    expect(de.actions[0].label).toBe("Ticket ansehen");
    expect(de.kind).toBe("Support");
    expect(userItem(keyed(), await translatorFor("ja")).title).toBe(
      "サポートがチケットに返信しました",
    );
  });

  it("fills a team invite from the team name alone", async () => {
    const item = userItem(
      keyed({
        type: "team_invite",
        message_key: "teamInvite",
        message_params: { team: "Kettle Labs" },
        related_id: 9,
      }),
      await translatorFor("de"),
    );
    expect(item.title).toBe("Team-Einladung: Kettle Labs");
    expect(item.message).toContain("Kettle Labs");
  });

  it("names the product itself for a domain that lost its record", async () => {
    const item = userItem(
      keyed({
        type: "domain_reverify_failed",
        message_key: "domainReverifyFailed",
        message_params: { domain: "example.com" },
      }),
      t,
    );
    expect(item.message).toMatch(/^example\.com no longer has its VulnRadar /);
    expect(item.actions[0].label).toBe("Re-verify");
  });

  it("shows the stored English for a row with no key or a key the catalog lacks", async () => {
    const de = await translatorFor("de");
    expect(userItem(user(), de).title).toBe("Reply on your ticket");
    const unknown = userItem(keyed({ message_key: "gone" }), de);
    expect(unknown.title).toBe("Support replied to your ticket");
    expect(unknown.actions[0].label).toBe("Open ticket");
  });

  it("never renders a stored key that names some other part of the catalog", async () => {
    const de = await translatorFor("de");
    // "version" has a title and a message too, but it belongs to the release row.
    const stray = userItem(keyed({ message_key: "version" }), de);
    expect(stray.title).toBe("Support replied to your ticket");
  });
});
