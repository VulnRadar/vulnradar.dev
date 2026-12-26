/**
 * The users folder keeps some words in tables the server or the panel shapes
 * also read, and looks its own up by a key built from their id. A new id with
 * no message would print as a dotted key.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import en from "@/lib/i18n/messages/en/adminPeople.json";
import { STAFF_ROLE_LABELS } from "@/lib/config/client-constants";
import { REFUSAL_KEYS } from "@/components/admin/users/panel-text";
import { STATUS_TONES } from "@/components/admin/users/billing-card";
import { STAT_KEYS } from "@/components/admin/users/users-tab";
import { ADMIN_PANEL_SHAPES } from "@/components/admin/shared/panel-skeleton";

const { users } = en;

describe("adminPeople users messages", () => {
  it("cover every staff role, with the English the shared table has", () => {
    expect(users.roles).toEqual(STAFF_ROLE_LABELS);
  });

  it("cover every refusal, with the English the server sends", () => {
    for (const [text, key] of REFUSAL_KEYS) {
      expect(users.refusal[key as keyof typeof users.refusal]).toBe(text);
    }
  });

  it("cover every billing status", () => {
    expect(Object.keys(users.billing.status).sort()).toEqual(
      Object.keys(STATUS_TONES).sort(),
    );
  });

  it("cover every tile the directory's placeholder names", () => {
    const shape = ADMIN_PANEL_SHAPES.users;
    for (const label of [
      ...shape.statLabels!.flat(),
      ...shape.statTrailing!,
      ...shape.statHeadingText!,
    ]) {
      const key = STAT_KEYS[label] as keyof typeof users.stats;
      expect(users.stats[key], label).toBe(label);
    }
  });

  it("cover the status chips, billing options and badge colours", () => {
    const read = (file: string) =>
      readFileSync(`components/admin/users/${file}`, "utf8");
    for (const [, key] of read("users-tab.tsx").matchAll(/key: "(\w+)" \}/g)) {
      expect(users.tab, key).toHaveProperty(key);
    }
    const colors = [
      ...read("user-detail-panel.tsx").matchAll(
        /color: "#\w{6}", id: "(\w+)"/g,
      ),
    ].map((m) => m[1]);
    expect(Object.keys(users.colors)).toEqual(colors);
  });
});
