import { describe, it, expect, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DOCS_NAV, DOCS_PAGES } from "@/components/docs/docs-nav";
import { MOVED_ANCHORS, resolveMovedAnchor } from "@/lib/docs/moved-anchors";
import {
  TICKET_CATEGORIES,
  TICKET_STATUSES,
} from "@/lib/support/ticket-constants";
import {
  LIMIT_ROWS,
  MAX_OPEN_TICKETS_PER_USER,
  statusRows,
} from "@/app/docs/support/support-data";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/support",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

const read = (file: string) => readFileSync(file, "utf8");
const support = read("app/docs/support/page.tsx");
const triage = read("app/docs/triage/page.tsx");

describe("the support page stays free of the database", () => {
  // lib/database/db throws at import when DATABASE_URL is unset, which is how
  // a prerendered docs page would fail a build that has no database.
  it("reads its limits from ticket-constants, not ticket-limits", () => {
    expect(read("app/docs/support/support-data.ts")).not.toContain(
      "ticket-limits",
    );
    expect(support).not.toContain("ticket-limits");
  });
});

const MOVED_IDS = [
  "tickets",
  "open-ticket",
  "categories-statuses",
  "sharing",
  "notifications",
  "tickets-api",
];

describe("the tickets left triage", () => {
  it("triage no longer holds any ticket section", () => {
    expect(triage).not.toContain("support-tickets");
    expect(triage).not.toContain("ticket-constants");
    for (const id of MOVED_IDS) {
      expect(triage, id).not.toContain(`id="${id}"`);
    }
    const toc = read("components/docs/toc/triage.ts");
    for (const id of MOVED_IDS) expect(toc, id).not.toContain(`"${id}"`);
  });

  it("its nav summary is the one the spec gives", () => {
    const page = DOCS_PAGES.find((p) => p.href === "/docs/triage");
    expect(page?.summary).toBe("Move each finding from open to fixed");
  });

  it("forwards each old anchor to a section the support page has", () => {
    for (const id of MOVED_IDS) {
      const target = resolveMovedAnchor("/docs/triage", id);
      expect(target, id).toMatch(/^\/docs\/support#/);
      const hash = target!.split("#")[1];
      expect(support, `${id} -> ${target}`).toContain(`id="${hash}"`);
    }
    expect(Object.keys(MOVED_ANCHORS["/docs/triage"]).sort()).toEqual(
      [...MOVED_IDS].sort(),
    );
  });
});

describe("the Reference for everyone group", () => {
  const section = DOCS_NAV.find((s) => s.id === "shared");

  it("lists the six pages for every audience", () => {
    expect(section?.audience).toBe("shared");
    expect(section?.items.map((i) => i.href)).toEqual([
      "/docs/checks",
      "/docs/rate-limits",
      "/docs/billing",
      "/docs/troubleshooting",
      "/docs/glossary",
      "/docs/support",
    ]);
    for (const item of section!.items) {
      expect(existsSync(item.source), item.href).toBe(true);
      expect(item.toc.length, item.href).toBeGreaterThan(0);
      expect(item.summary.length, item.href).toBeGreaterThan(0);
    }
  });

  it("gives each page the template its job has", () => {
    expect(section?.items.map((i) => i.template)).toEqual([
      "reference",
      "reference",
      "reference",
      "reference",
      "reference",
      "guide",
    ]);
  });
});

describe("/docs/support", () => {
  it("takes the cap and the category list from the ticket code", () => {
    expect(support).not.toMatch(/\b20\b/);
    expect(support).toContain("MAX_OPEN_TICKETS_PER_USER");
    expect(LIMIT_ROWS[0].value).toBe(String(MAX_OPEN_TICKETS_PER_USER));
    expect(statusRows()).toHaveLength(TICKET_STATUSES.length);
    expect(TICKET_CATEGORIES.length).toBeGreaterThan(0);
  });

  it("says the teammate sees it under Shared with me, not the old pill", () => {
    const flat = support.replace(/\s+/g, " ");
    expect(flat).toContain("under Shared with me on their Support page");
    expect(support).not.toContain("Shared with you");
  });

  it("sends people to /support for their tickets, not under the Contact page", () => {
    const flat = support.replace(/\s+/g, " ");
    expect(support).toContain("ROUTES.SUPPORT");
    expect(flat).toContain("Open, Resolved and closed, and Shared with me");
    expect(flat).not.toContain("Your tickets are listed under it");
  });

  it("points bugs at GitHub issues and the page footer link", () => {
    expect(support).toContain("/issues");
    expect(support.replace(/\s+/g, " ")).toContain(
      "Report a problem with this page",
    );
  });

  it("says there is no public API for it", () => {
    expect(support).toContain(
      "Manage this in the app. There is no public API for it yet.",
    );
    expect(support).not.toContain("EndpointCard");
  });

  it("is linked from troubleshooting, billing and the docs home", () => {
    expect(read("app/docs/troubleshooting/page.tsx")).toContain(
      "/docs/support#open-ticket",
    );
    expect(read("app/docs/billing/page.tsx")).toContain(
      "/docs/support#open-ticket",
    );
    expect(read("app/docs/page.tsx")).toContain('href="/docs/support"');
  });

  it("renders without dashes or middle dots", async () => {
    const mod = await import("@/app/docs/support/page");
    const html = renderToStaticMarkup(createElement(mod.default));
    expect(html).toContain("Getting help");
    expect(html).toContain(`${MAX_OPEN_TICKETS_PER_USER}`);
    expect(html).not.toMatch(/[–—·]/);
  });
});
