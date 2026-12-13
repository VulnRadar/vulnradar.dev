/**
 * /support is a signed-in page of its own: not public, kept out of the index,
 * built on the app shell, and the one place the ticket view lives.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTES } from "@/lib/config/client-constants";
import { PUBLIC_PATHS } from "@/lib/config/public-paths";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("the Support page", () => {
  it("has a route constant, and is not a public path, so the middleware guards it", () => {
    expect(ROUTES.SUPPORT).toBe("/support");
    expect(
      PUBLIC_PATHS.some(
        (p) => p === ROUTES.SUPPORT || ROUTES.SUPPORT.startsWith(`${p}/`),
      ),
    ).toBe(false);
  });

  it("renders the ticket view inside the app shell", () => {
    const page = read("app/support/page.tsx");
    expect(page).toContain("AppPageShell");
    expect(page).toContain("<SupportTickets />");
    expect(page).toContain('"use client"');
  });

  it("is noindex, like every page that needs a session", () => {
    expect(read("app/support/layout.tsx")).toContain(
      'privatePageMetadata("Support", "/support")',
    );
  });

  it("has a loading state that draws only the region that waits for data", () => {
    const loading = read("app/support/loading.tsx");
    expect(loading).toContain("TicketListSkeleton");
    expect(loading).toContain("SupportHeader");
  });

  it("no longer keeps the ticket view under components/contact", () => {
    expect(() => read("components/contact/support-tickets.tsx")).toThrow();
    expect(read("components/contact/index.ts")).not.toContain("SupportTickets");
  });
});
