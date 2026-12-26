/**
 * nav.ts, config.ts and the second-factor table keep their English for the
 * docs and the server; the panel looks each up by id. An id with no message
 * would print as a dotted key.
 */
import { describe, it, expect } from "vitest";
import en from "@/lib/i18n/messages/en/adminShell.json";
import { ADMIN_NAV_GROUPS, VALID_TABS } from "@/components/admin/nav";
import { ACTION_LABELS, actionSuccessMessage } from "@/components/admin/config";
import { SECOND_FACTOR_MESSAGES } from "@/lib/auth/staff-second-factor-kind";

describe("adminShell messages", () => {
  it("cover every destination and group, with the English nav.ts has", () => {
    expect(Object.keys(en.nav).sort()).toEqual([...VALID_TABS].sort());
    for (const group of ADMIN_NAV_GROUPS) {
      const key = group.label.replace(/\W/g, "");
      expect(en.navGroup[key as keyof typeof en.navGroup]).toBe(group.label);
      for (const item of group.items) {
        expect(en.nav[item.key]).toBe(item.label);
      }
    }
  });

  it("cover every action toast, with the English config.ts has", () => {
    for (const [action, text] of Object.entries(ACTION_LABELS)) {
      expect(en.toast[action as keyof typeof en.toast], action).toBe(text);
    }
    const toast = (body: { apiKeysRevoked?: boolean }, action: string) =>
      actionSuccessMessage(
        action,
        body,
        (key) => en.toast[key as keyof typeof en.toast],
      );
    expect(toast({}, "not_an_action")).toBe(actionSuccessMessage("x", null));
    expect(toast({ apiKeysRevoked: false }, "force_logout_all")).toBe(
      actionSuccessMessage("force_logout_all", { apiKeysRevoked: false }),
    );
  });

  it("cover the second-factor refusals, with the English the server sends", () => {
    const { none, authenticator, noMail } = SECOND_FACTOR_MESSAGES;
    expect(en.secondFactor).toMatchObject({ none, authenticator, noMail });
  });
});
