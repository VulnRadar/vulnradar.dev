// @vitest-environment jsdom
/**
 * The attack surface page in German (wave 8f3).
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const config = { loaded: true, featureDomainVerification: false };

vi.mock("@/components/scanner/header", () => ({ Header: () => null }));
vi.mock("@/components/scanner/footer", () => ({ AppFooter: () => null }));
vi.mock("@/components/history/history-view-tabs", () => ({
  HistoryViewTabs: () => null,
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => config,
}));
vi.mock("@/components/shared/route-error", () => ({
  RouteError: ({
    title,
    description,
  }: {
    title: string;
    description: string;
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{description}</p>
    </div>
  ),
}));

const { default: AttackSurfacePage } =
  await import("@/app/attack-surface/page");
const { default: AttackSurfaceError } =
  await import("@/app/attack-surface/error");

const de = CATALOG.de.attackSurface as Record<string, string>;

function inGerman(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
}

describe("the attack surface in German", () => {
  it("reads its title, subtitle and off state from the catalog", () => {
    inGerman(<AttackSurfacePage />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      de.title,
    );
    expect(screen.getByText(de.subtitle)).toBeTruthy();
    expect(screen.getByText(de.offTitle)).toBeTruthy();
    expect(screen.getByText(de.offDescription)).toBeTruthy();
    expect(document.body.textContent).not.toContain(
      "Domain verification is turned off",
    );
  });

  it("names the hint in German", () => {
    inGerman(<AttackSurfacePage />);
    expect(screen.getByRole("button", { name: de.aboutLabel })).toBeTruthy();
  });

  it("passes the boundary a translated title and description", () => {
    inGerman(<AttackSurfaceError error={new Error("x")} reset={() => {}} />);
    expect(screen.getByRole("heading").textContent).toBe(de.errorTitle);
    expect(screen.getByText(de.errorDescription)).toBeTruthy();
  });
});
