import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ALL_COLUMNS,
  ALWAYS_ON_COLUMNS,
  BROADCAST_FALLBACK_COLUMN,
  DEFAULT_PREFERENCES,
  NOTIFICATION_COLUMNS,
  PREFERENCE_COPY,
  UNSUBSCRIBABLE_COLUMNS,
  isNotificationColumn,
  isSecurityColumn,
  isSecurityNotification,
  optedInCondition,
  type NotificationType,
} from "@/lib/notifications/columns";

/**
 * lib/notifications/columns.ts is the one declaration of the email preference
 * columns, with no database import so a browser can read it. Before it, eight
 * files carried a copy, and the copies of the defaults said every column was
 * on while the schema starts Tips & Guides off.
 */

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), "utf8");
}

/** `column BOOLEAN NOT NULL DEFAULT true|false` for each column in a DDL. */
function ddlDefaults(sql: string): Record<string, boolean> {
  const defaults: Record<string, boolean> = {};
  const pattern =
    /(email_[a-z0-9_]+)\s+BOOLEAN\s+NOT\s+NULL\s+DEFAULT\s+(true|false)/gi;
  for (const match of sql.matchAll(pattern)) {
    defaults[match[1]] = match[2].toLowerCase() === "true";
  }
  return defaults;
}

describe("DEFAULT_PREFERENCES", () => {
  it("matches the DEFAULT of every column in the schema", () => {
    const fromSchema = {
      ...ddlDefaults(read("lib/database/schema/01-core.mjs")),
      // email_posture_digest is added to existing tables by the digest schema,
      // and the reminder and certificate expiry columns by an ALTER in part 2,
      // not by the CREATE TABLE.
      ...ddlDefaults(read("lib/notifications/digest-schema.ts")),
      ...ddlDefaults(read("lib/database/schema/02-features.mjs")),
      ...ddlDefaults(read("lib/database/schema/06-referrals.mjs")),
    };
    for (const column of ALL_COLUMNS) {
      expect(
        fromSchema[column],
        `${column} has no DEFAULT in the schema`,
      ).not.toBe(undefined);
      expect(DEFAULT_PREFERENCES[column], column).toBe(fromSchema[column]);
    }
  });

  it("starts Tips & Guides off, because it is the one opt-in category", () => {
    expect(DEFAULT_PREFERENCES.email_tips_guides).toBe(false);
    const on = ALL_COLUMNS.filter((c) => DEFAULT_PREFERENCES[c]);
    expect(on).toHaveLength(ALL_COLUMNS.length - 1);
  });

  it("is frozen, so no caller can change what a new account gets", () => {
    expect(Object.isFrozen(DEFAULT_PREFERENCES)).toBe(true);
  });
});

describe("the column list", () => {
  it("gives every notification type exactly one distinct column", () => {
    const columns = Object.values(NOTIFICATION_COLUMNS);
    expect(new Set(columns).size).toBe(columns.length);
    expect(ALL_COLUMNS).toEqual(columns);
  });

  it("names a real column of notification_preferences for each one", () => {
    const ddl = [
      read("lib/database/schema/01-core.mjs"),
      read("lib/notifications/digest-schema.ts"),
      read("lib/database/schema/02-features.mjs"),
      read("lib/database/schema/06-referrals.mjs"),
    ].join("\n");
    const defaults = ddlDefaults(ddl);
    for (const column of ALL_COLUMNS) {
      expect(defaults[column], column).not.toBe(undefined);
    }
  });

  it("recognises its own columns and nothing else", () => {
    expect(isNotificationColumn("email_tips_guides")).toBe(true);
    expect(isNotificationColumn("email_tips_guides; DROP TABLE users")).toBe(
      false,
    );
    expect(isNotificationColumn("id")).toBe(false);
    expect(isNotificationColumn(undefined)).toBe(false);
  });

  it("refuses to switch off security alerts", () => {
    expect(ALWAYS_ON_COLUMNS.has("email_security")).toBe(true);
    expect(ALWAYS_ON_COLUMNS.size).toBe(1);
  });
});

describe("isSecurityNotification", () => {
  const SECURITY: NotificationType[] = [
    "security",
    "login_alerts",
    "password_changes",
    "two_factor_changes",
    "session_alerts",
    "account_changes",
  ];

  it("covers the warnings that exist to catch an account takeover", () => {
    for (const type of SECURITY) {
      expect(isSecurityNotification(type), type).toBe(true);
    }
  });

  it("does not cover the mail a person reasonably wants to unsubscribe from", () => {
    const rest = (
      Object.keys(NOTIFICATION_COLUMNS) as NotificationType[]
    ).filter((type) => !SECURITY.includes(type));
    expect(rest.length).toBeGreaterThan(0);
    for (const type of rest) {
      expect(isSecurityNotification(type), type).toBe(false);
    }
  });
});

describe("isSecurityColumn", () => {
  it("is the column of every security notification type, and no other", () => {
    const types = Object.keys(NOTIFICATION_COLUMNS) as NotificationType[];
    for (const type of types) {
      expect(isSecurityColumn(NOTIFICATION_COLUMNS[type]), type).toBe(
        isSecurityNotification(type),
      );
    }
    expect(isSecurityColumn("email_new_login")).toBe(true);
    expect(isSecurityColumn("email_security")).toBe(true);
    expect(isSecurityColumn("email_scan_complete")).toBe(false);
    expect(isSecurityColumn("email_product_updates")).toBe(false);
  });
});

describe("UNSUBSCRIBABLE_COLUMNS", () => {
  it("is every column except the security ones", () => {
    expect([...UNSUBSCRIBABLE_COLUMNS]).toEqual(
      ALL_COLUMNS.filter((column) => !isSecurityColumn(column)),
    );
    for (const column of [
      "email_security",
      "email_new_login",
      "email_password_change",
      "email_2fa_change",
      "email_session_revoked",
      "email_account_deletion",
    ] as const) {
      expect(UNSUBSCRIBABLE_COLUMNS, column).not.toContain(column);
    }
  });

  it("never holds an always-on column", () => {
    for (const column of ALWAYS_ON_COLUMNS) {
      expect(UNSUBSCRIBABLE_COLUMNS).not.toContain(column);
    }
  });
});

describe("PREFERENCE_COPY", () => {
  it("names and describes every column, and no others", () => {
    expect(Object.keys(PREFERENCE_COPY).sort()).toEqual(
      [...ALL_COLUMNS].sort(),
    );
    for (const column of ALL_COLUMNS) {
      expect(PREFERENCE_COPY[column].label, column).not.toBe("");
      expect(PREFERENCE_COPY[column].description, column).not.toBe("");
    }
  });

  it("says the v3 retirement notice goes out under API key activity", () => {
    expect(PREFERENCE_COPY.email_api_keys.description).toMatch(/v3/);
  });

  it("describes the regression alert as what it is", () => {
    const { label, description } = PREFERENCE_COPY.email_regression_alert;
    expect(label).toBe("New critical or high findings");
    // "A previously clean scan" was the old claim, and it is not the rule: the
    // alert compares findings, whatever else the last scan held.
    expect(description).not.toMatch(/clean/i);
    expect(description).toMatch(/critical or high/i);
  });

  it("keeps the Critical findings switch", () => {
    expect(PREFERENCE_COPY.email_critical_findings.label).toBe(
      "Critical findings",
    );
    expect(NOTIFICATION_COLUMNS.critical_findings).toBe(
      "email_critical_findings",
    );
  });

  it("keeps long dashes and middle dots out of the copy", () => {
    const forbidden = new RegExp(
      `[${[0x2014, 0x2013, 0xb7].map((c) => String.fromCharCode(c)).join("")}]`,
    );
    for (const column of ALL_COLUMNS) {
      const { label, description } = PREFERENCE_COPY[column];
      expect(label + description, column).not.toMatch(forbidden);
    }
  });
});

describe("optedInCondition", () => {
  it("falls back to the schema default for a user with no preferences row", () => {
    expect(optedInCondition("email_tips_guides")).toBe(
      "COALESCE(np.email_tips_guides, false) = true",
    );
    expect(optedInCondition("email_product_updates")).toBe(
      "COALESCE(np.email_product_updates, true) = true",
    );
  });

  it("takes the table alias of the query it is placed in", () => {
    expect(optedInCondition("email_webhooks", "prefs")).toBe(
      "COALESCE(prefs.email_webhooks, true) = true",
    );
  });
});

describe("the reminder and certificate expiry columns", () => {
  it("are ordinary categories: on by default, one-click unsubscribable, not security mail", () => {
    for (const type of ["reminders", "cert_expiry"] as const) {
      const column = NOTIFICATION_COLUMNS[type];
      expect(DEFAULT_PREFERENCES[column], column).toBe(true);
      expect(ALWAYS_ON_COLUMNS.has(column), column).toBe(false);
      expect(isSecurityNotification(type), type).toBe(false);
      expect(UNSUBSCRIBABLE_COLUMNS, column).toContain(column);
    }
  });

  it("are added to a booted database by a migration-mirrored ALTER", () => {
    const migration = read("scripts/migrate/versions/2.0.0-to-3.0.0.mjs");
    for (const column of ["email_reminders", "email_cert_expiry"]) {
      expect(read("lib/database/schema/02-features.mjs"), column).toMatch(
        new RegExp(`ADD COLUMN IF NOT EXISTS ${column} BOOLEAN`),
      );
      expect(
        migration.match(new RegExp(`column: "${column}"`, "g")),
        column,
      ).toHaveLength(2);
    }
  });
});

describe("the referral sign-ups column", () => {
  it("is an ordinary category: on by default, one-click unsubscribable, not security mail", () => {
    expect(NOTIFICATION_COLUMNS.referrals).toBe("email_referrals");
    expect(DEFAULT_PREFERENCES.email_referrals).toBe(true);
    expect(ALWAYS_ON_COLUMNS.has("email_referrals")).toBe(false);
    expect(isSecurityNotification("referrals")).toBe(false);
    expect(UNSUBSCRIBABLE_COLUMNS).toContain("email_referrals");
  });

  it("promises at most one email a day", () => {
    expect(PREFERENCE_COPY.email_referrals).toEqual({
      label: "Referral sign-ups",
      description:
        "At most one email a day when people sign up with your referral link.",
    });
  });

  it("is added to a booted database by a migration-mirrored ALTER", () => {
    expect(read("lib/database/schema/06-referrals.mjs")).toMatch(
      /ADD COLUMN IF NOT EXISTS email_referrals BOOLEAN NOT NULL DEFAULT true/,
    );
    const migration = read("scripts/migrate/versions/2.0.0-to-3.0.0.mjs");
    expect(migration.match(/column: "email_referrals"/g)).toHaveLength(2);
  });
});

describe("BROADCAST_FALLBACK_COLUMN", () => {
  it("is a real, switch-off-able column", () => {
    expect(isNotificationColumn(BROADCAST_FALLBACK_COLUMN)).toBe(true);
    expect(ALWAYS_ON_COLUMNS.has(BROADCAST_FALLBACK_COLUMN)).toBe(false);
  });
});
