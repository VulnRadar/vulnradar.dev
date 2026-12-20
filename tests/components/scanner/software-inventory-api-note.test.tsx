// @vitest-environment jsdom
/**
 * A scan of VulnRadar's own /api/v3/openapi.json listed only Cloudflare (from
 * the Server header) and read as missing detection. An API answer has no page
 * to fingerprint, so the panel says so on API targets.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { SoftwareInventoryPanel } from "@/components/scanner/software-inventory-panel";
import type { TargetType } from "@/lib/scanner/types";

const inventory = {
  host: "vulnradar.dev",
  analyzedAt: "2026-12-19T00:00:00.000Z",
  itemCount: 1,
  vulnerableCount: 0,
  items: [
    {
      name: "Cloudflare",
      category: "cdn" as const,
      source: "Server-Header",
      cveStatus: "clean" as const,
    },
  ],
};

function open(targetType?: TargetType) {
  render(
    <NextIntlClientProvider locale="en" messages={CATALOG.en} timeZone="UTC">
      <SoftwareInventoryPanel
        softwareInventory={inventory}
        targetType={targetType}
      />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { expanded: false }));
}

afterEach(cleanup);

describe("SoftwareInventoryPanel on an API scan", () => {
  it("says an API answer has no page and points to the home page", () => {
    open("openapi-api");
    expect(screen.getByText(/Scan the site's home page/)).toBeTruthy();
  });

  it("says nothing extra on a website scan", () => {
    open("website");
    expect(screen.queryByText(/Scan the site's home page/)).toBeNull();
  });
});
