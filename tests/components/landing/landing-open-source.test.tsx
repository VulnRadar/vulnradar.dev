/**
 * The open-source band's two links are <Button asChild>, not hand-rolled
 * class strings. They were a tinted primary and a bordered card chip written
 * out by hand on rounded-lg, so they differed from every other button in
 * disabled and focus styling and would not have followed a change to Button.
 * The band also sits on the prominent padding pair, not py-20 sm:py-28.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LandingOpenSource } from "@/components/landing/landing-open-source";
import { APP_REPO } from "@/lib/config/constants";

describe("LandingOpenSource", () => {
  const html = renderToStaticMarkup(<LandingOpenSource />);

  function anchor(needle: string): string {
    const tag = [...html.matchAll(/<a\b[^>]*>/g)].find((m) =>
      m[0].includes(needle),
    );
    expect(tag, `no <a> containing ${needle}`).toBeDefined();
    return tag![0];
  }

  it("renders the repo link as the filled Button", () => {
    const tag = anchor(`github.com/${APP_REPO}"`);
    expect(tag).toContain("bg-primary text-primary-foreground");
    expect(tag).toContain("rounded-md");
    expect(tag).toContain('target="_blank"');
  });

  it("renders the self-host guide as the outline Button", () => {
    const tag = anchor("/self-hosting");
    expect(tag).toContain("border border-input");
    expect(tag).toContain("rounded-md");
    expect(tag).not.toContain("rounded-lg");
  });

  it("keeps the prominent section padding and the marketing H2 tier", () => {
    expect(html).toContain("tile-contrast py-16 sm:py-24");
    expect(html).toContain(
      "text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance",
    );
  });
});
