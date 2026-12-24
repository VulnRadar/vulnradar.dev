import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  actionSendsEmail,
  BELL_ONLY_ACTIONS,
  SILENT_ACTIONS,
  withActionNotice,
} from "@/lib/admin/action-notice";

const route = readFileSync("app/api/internal/admin/route.ts", "utf8");
const panel = readFileSync(
  "components/admin/users/user-detail-panel.tsx",
  "utf8",
);
const MAILS =
  /sendNotificationIfEnabled\(|mailAccountNotice\(|sendEmail\(|sendEmailVerification\(/;
const cases = new Map(
  route
    .split(/\n {4}case "/)
    .slice(1)
    .map((c) => [c.slice(0, c.indexOf('"')), c]),
);
const queued = [
  ...new Set(
    panel
      .split("queueSupportAction(")
      .slice(1)
      .flatMap((c) => {
        const action = c.slice(0, c.indexOf(","));
        return [...action.matchAll(/"(\w+)"/g)].map((m) => m[1]);
      }),
  ),
];

describe("what an admin action tells the account holder", () => {
  it("finds the actions the user panel offers", () => {
    expect(queued).toContain("delete");
    expect(queued).toContain("unverify_email");
    expect(queued.length).toBeGreaterThan(20);
  });

  it.each(queued)("%s says what the route really sends", (action) => {
    const source = cases.get(action) ?? "";
    expect(source, "no such case in the route").not.toBe("");
    expect(actionSendsEmail(action)).toBe(MAILS.test(source));
    if (!MAILS.test(source)) {
      const bell = source.includes("noticeAccountChange(");
      expect(BELL_ONLY_ACTIONS.has(action)).toBe(bell);
      expect(SILENT_ACTIONS.has(action)).toBe(!bell);
    }
  });

  it("ends the description with one clear sentence", () => {
    expect(withActionNotice("Suspend A", "disable")).toBe(
      "Suspend A. They get an email about this.",
    );
    expect(withActionNotice("Reset it.", "reset_ai_usage")).toBe(
      "Reset it. No email is sent; they see a notice in the app.",
    );
    expect(withActionNotice("Sign in as A.", "impersonate")).toBe(
      "Sign in as A. Nothing is sent to them.",
    );
  });
});
