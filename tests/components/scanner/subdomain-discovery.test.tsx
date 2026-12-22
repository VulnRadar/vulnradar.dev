/**
 * The first-run card of subdomain discovery, in each of its states.
 *
 * It used to swap for a loading card and back, so the Discover button a
 * keyboard user had just pressed left the page and focus went to <body>, and
 * neither the progress nor the error was announced. Node environment, markup
 * only: what matters is which nodes exist and what they say.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup as baseRenderToStaticMarkup } from "react-dom/server";
import { DiscoverCard } from "@/components/scanner/subdomain-discovery";
import { Intl } from "../../_helpers/intl";
import { createElement, type ReactElement } from "react";
const renderToStaticMarkup = (node: ReactElement) =>
  baseRenderToStaticMarkup(createElement(Intl, null, node));

function card(over: Partial<Parameters<typeof DiscoverCard>[0]> = {}) {
  return renderToStaticMarkup(
    <DiscoverCard
      loading={false}
      showProgressUi={false}
      progress={0}
      progressMessage=""
      error={null}
      onDiscover={() => {}}
      {...over}
    />,
  );
}

const TRIGGER = />\s*Discover subdomains\s*</;

describe("DiscoverCard", () => {
  it("is a live region that is mounted before it has anything to say", () => {
    const out = card();
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain('aria-busy="false"');
    expect(out).not.toContain('role="status"');
    expect(out).not.toContain('role="alert"');
  });

  it("keeps the Discover button while it loads, so focus has somewhere to be", () => {
    const out = card({ loading: true });
    expect(out).toMatch(TRIGGER);
    // aria-disabled, not disabled: a disabled button drops the focus it has.
    expect(out).toContain('aria-disabled="true"');
    expect(out).not.toMatch(/<button[^>]*\sdisabled(=|\s|>)/);
  });

  it("holds the loading text in a status node inside the busy live region", () => {
    const out = card({ loading: true });
    expect(out).toMatch(
      /<div aria-live="polite" aria-busy="true"[^>]*><div role="status"[^>]*>.*Discovering subdomains/,
    );
  });

  it("tells a screen reader it is loading before the bar is shown, without drawing the bar", () => {
    const out = card({ loading: true, showProgressUi: false });
    expect(out).toContain("Discovering subdomains");
    expect(out).toContain("sr-only");
    expect(out).not.toContain('role="progressbar"');
  });

  it("draws the stage and a labelled progress bar once it has run a moment", () => {
    const out = card({
      loading: true,
      showProgressUi: true,
      progress: 40,
      progressMessage: "Resolving DNS records...",
    });
    expect(out).toContain("Resolving DNS records...");
    expect(out).toContain('role="progressbar"');
    expect(out).toContain('aria-label="Subdomain discovery progress"');
    expect(out).toContain("40% complete");
  });

  it("gives an error role=alert, and still offers the button to try again", () => {
    const out = card({ error: "Discovery failed" });
    expect(out).toMatch(/<p role="alert"[^>]*>Discovery failed<\/p>/);
    expect(out).toMatch(TRIGGER);
    expect(out).toContain('aria-disabled="false"');
  });
});
