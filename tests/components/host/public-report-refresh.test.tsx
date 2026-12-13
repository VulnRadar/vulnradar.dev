// @vitest-environment jsdom
/**
 * The public shared scan and the host report (shared-scan.html,
 * host-report.html): one head, ScanResultDetail unforked, and a public page
 * that shows nothing it did not show before.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { ReportHead } from "@/components/host/report-head";
import { DomainTakedownLine } from "@/components/host/domain-takedown-line";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const SHARED = read("app/shared/[token]/page.tsx");
const HOST = read("app/host/[hostname]/page.tsx");

describe("ReportHead", () => {
  function head(onBack?: () => void) {
    return render(
      <Intl>
        <ReportHead
          heading={<h1>docs.example.test</h1>}
          sub={<p>Shared by Priya</p>}
          siteUrl="https://docs.example.test"
          ctaHref="/signup"
          ctaLabel="Scan a URL"
          onBack={onBack}
          menu={<button type="button">menu</button>}
        />
      </Intl>,
    );
  }

  it("has the heading, the sub line, Visit site, the CTA and the menu", () => {
    head();
    expect(
      screen.getByRole("heading", { name: "docs.example.test" }),
    ).toBeTruthy();
    expect(screen.getByText("Shared by Priya")).toBeTruthy();
    const visit = screen.getByRole("link", { name: "Visit site" });
    expect(visit.getAttribute("href")).toBe("https://docs.example.test");
    expect(visit.getAttribute("rel")).toContain("noopener");
    expect(
      screen.getByRole("link", { name: "Scan a URL" }).getAttribute("href"),
    ).toBe("/signup");
    expect(screen.getByRole("button", { name: "menu" })).toBeTruthy();
  });

  it("shows Back only when there is somewhere to go back to", () => {
    const { unmount } = head();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    unmount();
    const onBack = vi.fn();
    head(onBack);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("marks the sign-up button as the phone's primary action, a 44px target", () => {
    head();
    const cta = screen.getByRole("link", { name: "Scan a URL" });
    expect(cta.hasAttribute("data-primary-action")).toBe(true);
    expect(cta.className).toContain("max-sm:h-11");
    expect(cta.className).toContain("rounded-full");
  });

  it("does not hide Visit site on a phone", () => {
    head();
    expect(
      screen.getByRole("link", { name: "Visit site" }).className,
    ).not.toContain("max-sm:hidden");
  });
});

describe("DomainTakedownLine", () => {
  it("is a panel section: a heading, one sentence and the docs link", () => {
    render(
      <Intl>
        <DomainTakedownLine />
      </Intl>,
    );
    expect(
      screen.getByRole("heading", { name: "Own this domain?" }),
    ).toBeTruthy();
    expect(
      screen.getByText("Verify it to take this report down."),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "How domain verification works" })
        .getAttribute("href"),
    ).toBe("/docs/sharing#domain-owner-controls");
  });
});

describe.each([
  ["the shared scan page", SHARED],
  ["the host report page", HOST],
])("%s", (_name, src) => {
  it("renders the shared ScanResultDetail, not a copy of it", () => {
    expect(src).toContain(
      'import { ScanResultDetail } from "@/components/scanner/scan-result-detail"',
    );
    expect(src).toContain("<ScanResultDetail");
    expect(src).not.toMatch(/<Tabs\b|<ScanSummary\b|<ResultsList\b/);
  });

  it("uses the one head and keeps Visit site, the sign-up CTA and the actions menu", () => {
    expect(src).toContain("<ReportHead");
    expect(src).toContain("<ScanActionsMenu");
    expect(src).toContain("<CopyableHeading");
    expect(src).toContain("<DomainTakedownLine />");
  });

  it("ends with the sign-up band, a 44px phone target", () => {
    expect(src).toContain('data-skeleton-section="cta"');
    expect(src).toMatch(/h-11 w-full shrink-0 gap-2 px-6 sm:w-auto/);
  });

  it("uses the shared skeleton for its loading state", () => {
    expect(src).toContain("<SharedScanSkeleton />");
  });
});

describe("the shared scan page", () => {
  it("keeps the owner's note, the tags and the takedown line in the Notes tab", () => {
    const footer = SHARED.slice(SHARED.indexOf("panelFooter="));
    expect(footer).toContain('t("sharedNoteHeading")');
    expect(CATALOG.en.shares.sharedNoteHeading).toBe(
      "Note from the person who shared this",
    );
    expect(footer).toContain("<ScanTags");
    expect(footer).toContain("<DomainTakedownLine />");
  });

  it("keeps who shared it: avatar, name, role tag and badges", () => {
    for (const piece of [
      "scannedByAvatar",
      't.rich("sharedBy"',
      "ROLE_BADGE_STYLES",
      "scannedByBadges",
    ]) {
      expect(SHARED).toContain(piece);
    }
  });

  it("keeps the read-only line a visitor sees", () => {
    expect(SHARED).toContain('t("sharedNote"');
    expect(CATALOG.en.shares.sharedNote).toContain("shared as a read-only");
  });
});

describe("the host report page", () => {
  it("keeps the risk score card and its trend, unforked, under the verdict", () => {
    expect(HOST).toContain("afterSummary={");
    expect(HOST).toContain("<DangerScoreTrend");
  });

  it("keeps the auto tags and the Back button gated on in-app arrival", () => {
    expect(HOST).toContain("autoTags");
    expect(HOST).toContain("onBack={canGoBack ?");
  });
});

describe("the public pages do not touch the OG routes or metadata helpers", () => {
  it.each([
    "app/shared/[token]/opengraph-image.tsx",
    "app/shared/[token]/share-summary.ts",
    "app/host/[hostname]/opengraph-image.tsx",
    "app/host/[hostname]/host-summary.ts",
    "app/host/[hostname]/og-headline.ts",
  ])("%s exists as before", (file) => {
    expect(fs.existsSync(path.join(ROOT, file))).toBe(true);
  });
});
