/**
 * Each skeleton is a picture of what arrives, so the loaded component and its
 * skeleton mark the same top-level sections, in the same order (wave 8f7's
 * structure test compares them box by box).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");
const read = (...rels: string[]) =>
  rels.map((r) => readFileSync(path.join(ROOT, r), "utf8")).join("\n");

/** The section names in source order, each once. */
function sections(src: string): string[] {
  const names = [...src.matchAll(/data-skeleton-section="([^"]+)"/g)].map(
    (m) => m[1],
  );
  return names.filter((n, i) => names.indexOf(n) === i);
}

/** The skeleton's block between two exported function names. */
function slice(src: string, from: string, to?: string): string {
  const start = src.indexOf(`export function ${from}`);
  const end = to ? src.indexOf(`export function ${to}`) : src.length;
  return src.slice(start, end);
}

describe("skeleton sections match the loaded view", () => {
  const skeleton = read("components/support/support-skeletons.tsx");

  it("the ticket list: tabs, tickets, rail", () => {
    const loaded = sections(
      read(
        "components/support/support-tickets.tsx",
        "components/support/support-rail.tsx",
      ),
    ).filter((n) => ["tabs", "tickets", "rail"].includes(n));
    // The rail needs no data, so the skeleton draws the real one.
    const picture = slice(
      skeleton,
      "TicketListSkeleton",
      "TicketThreadSkeleton",
    );
    expect(sections(picture)).toEqual(["tabs", "tickets"]);
    expect(picture).toContain("<SupportRail");
    expect(loaded).toEqual(["tabs", "tickets", "rail"]);
  });

  it("a thread: header, messages, composer", () => {
    const loaded = sections(
      read("components/support/support-tickets.tsx"),
    ).filter((n) => ["thread-header", "messages", "composer"].includes(n));
    expect(sections(slice(skeleton, "TicketThreadSkeleton"))).toEqual([
      "thread-header",
      "messages",
      "composer",
    ]);
    expect(loaded).toEqual(["thread-header", "messages", "composer"]);
  });

  it("the notification list and the bell's rows", () => {
    const skeletons = read(
      "components/notifications/notification-skeletons.tsx",
    );
    expect(
      sections(
        slice(skeletons, "NotificationsPageSkeleton", "BellPanelSkeleton"),
      ),
    ).toEqual(["notifications"]);
    expect(
      sections(read("components/notifications/notifications-page.tsx")),
    ).toEqual(["notifications"]);
    expect(sections(slice(skeletons, "BellPanelSkeleton"))).toEqual(["rows"]);
    expect(sections(read("components/shared/notification-center.tsx"))).toEqual(
      ["rows"],
    );
  });

  it("builds every skeleton from the shared primitives and a status region", () => {
    for (const rel of [
      "components/support/support-skeletons.tsx",
      "components/notifications/notification-skeletons.tsx",
    ]) {
      const src = read(rel);
      expect(src).toContain('from "@/components/shared/skeleton"');
      expect(src).toContain("<SkeletonRegion");
      expect(src).not.toMatch(/animate-pulse|<Skeleton\b/);
    }
  });
});
