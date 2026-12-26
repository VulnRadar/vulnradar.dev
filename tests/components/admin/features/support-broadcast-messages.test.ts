/**
 * The support inbox, contact view and broadcast composer keep their English
 * tables and translate by id where they are shown, so every id needs a message
 * and the English message has to say what the table says.
 */
import { describe, expect, it, vi } from "vitest";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { CATEGORIES } from "@/components/contact/contact-types";
import { CATEGORY_VALUES } from "@/components/admin/features/mass-email-manager";
import { CAMPAIGN_TEMPLATES } from "@/lib/email/campaigns";
import { PREFERENCE_COPY } from "@/lib/notifications/columns";
import {
  STAFF_TICKET_STATUS_LABELS,
  TICKET_CATEGORY_LABELS,
} from "@/lib/support/ticket-constants";

vi.mock("@/components/admin/features/campaign-template-picker", () => ({
  CampaignTemplatePicker: () => null,
}));

const { support, contact, broadcast } = CATALOG.en.adminContent;

describe("English messages match the tables they translate", () => {
  it("ticket statuses and categories", () => {
    expect(support.status).toEqual(STAFF_TICKET_STATUS_LABELS);
    expect(support.category).toEqual(TICKET_CATEGORY_LABELS);
  });

  it("contact categories", () => {
    for (const c of CATEGORIES) {
      expect(
        (contact.category as Record<string, string>)[c.id],
        c.id,
      ).toBeTruthy();
    }
  });

  it("broadcast preference categories", () => {
    const names = broadcast.categories as Record<string, string>;
    for (const value of CATEGORY_VALUES) {
      expect(names[value], value).toBeTruthy();
    }
    for (const key of [
      "email_critical_findings",
      "email_regression_alert",
    ] as const) {
      expect(names[key]).toBe(PREFERENCE_COPY[key].label);
    }
  });

  it("campaign template names, descriptions, field labels and hints", () => {
    const words = broadcast.templates as unknown as Record<
      string,
      {
        name: string;
        description: string;
        fields: Record<string, { label: string; hint?: string }>;
      }
    >;
    for (const template of CAMPAIGN_TEMPLATES) {
      const entry = words[template.id];
      expect(entry.name).toBe(template.name);
      expect(entry.description).toBe(template.description);
      for (const field of template.fields) {
        expect(entry.fields[field.key].label).toBe(field.label);
        expect(entry.fields[field.key].hint).toBe(field.hint);
      }
    }
  });
});
