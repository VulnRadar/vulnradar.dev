/**
 * The home refresh changes the order and the weight of the page, not what it
 * says (the UI refresh keep-list, "Home"). Every item is checked here against
 * the server HTML of the section that carries it. Collapsed-on-phone blocks
 * render open on the server, so they are in the markup for everyone and
 * everything that does not run script.
 */
import { describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { readFileSync } from "node:fs";
import path from "node:path";
import { LandingReadout } from "@/components/landing/landing-readout";
import { LandingSampleFinding } from "@/components/landing/landing-sample-finding";
import { LandingHowItWorks } from "@/components/landing/landing-how-it-works";
import { LandingFeatures } from "@/components/landing/landing-features";
import { LandingCategories } from "@/components/landing/landing-categories";
import { LandingUseCases } from "@/components/landing/landing-use-cases";
import { LandingApiExample } from "@/components/landing/landing-api-example";
import { LandingOpenSource } from "@/components/landing/landing-open-source";
import { LandingFaq } from "@/components/landing/landing-faq";
import { LandingHeroCard } from "@/components/landing/landing-hero-card";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import { getCategoryCounts } from "@/lib/scanner/registry";
import { landingText, renderLanding } from "./_render";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

/** Entities decoded and tags dropped, so a copy check reads like the page. */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

function expectAll(html: string, needles: string[]) {
  const body = text(html);
  for (const needle of needles) {
    expect(body, `missing: ${needle}`).toContain(needle);
  }
}

describe("hero", () => {
  const src = read("components/landing/landing-hero.tsx");

  it("is the scan field: headline, lede, field, button, and the three facts", () => {
    expect(landingText("en", "hero.title")).toBe(
      "Scan any website for security issues.",
    );
    expect(src).toContain('t("hero.title")');
    expect(src).toContain("<form");
    expect(src).toContain('role="search"');
    expect(src).toContain("heroScanHref(");
    expect(landingText("en", "hero.fieldLabel")).toBe("Website to scan");
    expect(src).toContain('t("hero.fieldLabel")');
    // The facts: checks, categories, licence.
    expect(src).toContain("checkCount");
    expect(src).toContain("categoryCount");
    expect(src).toContain("GPL-3.0");
  });

  it("gives a signed-in visitor Go to dashboard, and signed-out one the demo or signup", () => {
    expect(landingText("en", "hero.submitSignedIn")).toBe("Go to dashboard");
    expect(src).toContain('t("hero.submitSignedIn")');
    expect(src).toContain("isLoggedIn");
    expect(src).toContain("featureDemoMode");
    expect(src).toContain("ROUTES.DEMO");
    expect(src).toContain("ROUTES.SIGNUP");
  });

  it("shows a real result card built from the shared sample finding", () => {
    expect(src).toContain("<LandingHeroCard");
    const html = renderLanding(<LandingHeroCard />);
    expectAll(html, [
      "example.com",
      "Missing HTTP Strict Transport Security",
      "Headers",
      "The fix, for nginx",
      "add_header Strict-Transport-Security",
    ]);
    // Counts read as dot, number and label: never a coloured big number.
    expect(html).not.toMatch(/text-(2xl|3xl|4xl)/);
  });

  it("scans nothing itself: no fetch, no scan endpoint", () => {
    expect(src).not.toMatch(/fetch\(|API\.|DEMO_SCAN/);
  });
});

describe("the sample terminal", () => {
  it("keeps the request, the headers present and missing, and the fix", () => {
    const html = renderLanding(<LandingReadout checkCount="855+" />);
    expectAll(html, [
      "strict-transport-security",
      "content-security-policy",
      "x-frame-options",
      "set-cookie",
      "referrer-policy",
      "missing Secure flag",
      "Six lines out of 855+ checks",
      "The free header checkers give you a letter grade and stop",
    ]);
  });
});

describe('"This is a finding, in full"', () => {
  it("keeps the finding with category, check id, severity, evidence and fix", () => {
    const html = renderLanding(<LandingSampleFinding />);
    expectAll(html, [
      "This is a finding, in full",
      "Category",
      "headers",
      "Check ID",
      "hsts-missing",
      "Severity",
      "medium",
      "Evidence",
      "(no Strict-Transport-Security header)",
      "Fix",
      "# Nginx",
      "# Express",
      "Finding IDs are stable",
      "See a full report",
    ]);
  });
});

describe("what happens when you hit scan", () => {
  it("keeps the prose and the pull-out, and the detail is in the HTML", () => {
    const html = renderLanding(<LandingHowItWorks categoryCount={18} />);
    expectAll(html, [
      "What actually happens when you hit scan",
      "The request leaves our servers, not your browser",
      "18 independent modules",
      "No model decides your severity",
      "Every finding carries the raw evidence",
      "How long a scan takes depends on the target",
    ]);
    expect(html).toContain("<details");
    expect(html).toContain("open");
  });
});

describe("why it is different", () => {
  const html = renderLanding(<LandingFeatures />);

  it('keeps "Run it twice, get the same answer twice"', () => {
    expectAll(html, [
      "Run it twice, get the same answer twice",
      "Every check is deterministic",
      "fail a build on a specific ID",
    ]);
  });

  it("keeps all four supporting claims, open in the server HTML", () => {
    expectAll(html, [
      "Nothing to install",
      "Fixes, not lectures",
      "The report an auditor asks for",
      "The UI has no special API",
      "SARIF",
      "crosswalk",
    ]);
    expect(html.match(/<details[^>]* open=""/g)).toHaveLength(4);
  });

  it("drops the uppercase eyebrow the section used to carry", () => {
    expect(html).not.toContain("The part that matters");
    expect(html).not.toContain("uppercase");
  });
});

describe("the whole check list", () => {
  const html = renderLanding(<LandingCategories />);

  it("lists every category with its count, in the phone list and the table", () => {
    const counts = getCategoryCounts();
    for (const key of Object.keys(
      CATEGORY_META,
    ) as (keyof typeof CATEGORY_META)[]) {
      const label = CATEGORY_META[key].label;
      // Once in the phone list, once in the table.
      expect(
        html.split(`>${label}<`).length - 1,
        `${label} should appear in both layouts`,
      ).toBeGreaterThanOrEqual(2);
      expect(html).toContain(`/checks/category/${key}`);
      expect(html).toContain(`>${counts[key] ?? 0}<`);
    }
  });

  it('links "Browse every check"', () => {
    expect(html).toContain('href="/checks"');
    expect(text(html)).toContain("Browse every check");
  });

  it("is a two-column list of names and counts on a phone, not a tall stack", () => {
    expect(html).toContain("sm:hidden grid grid-cols-2");
    // The blurbs live in the table, which is sm and up.
    expect(html).toContain("hidden sm:block");
  });
});

describe("who actually runs this", () => {
  it("keeps developers, security teams, and platform and DevOps", () => {
    const html = renderLanding(<LandingUseCases />);
    expectAll(html, [
      "Developers",
      "Security teams",
      "Platform and DevOps",
      "the four nobody remembers",
      "quote the finding ID in the PR",
      "One REST endpoint, bearer token, plain JSON out",
    ]);
    expect(html.match(/<details[^>]* open=""/g)).toHaveLength(3);
  });
});

describe("the API", () => {
  it("keeps the samples, the five facts and both links", () => {
    const html = renderLanding(<LandingApiExample checkCount="855+" />);
    expectAll(html, [
      "request.sh",
      "response.json",
      "Two calls. Bearer token. JSON out.",
      "Auth",
      "Bulk",
      "Webhooks",
      "Reference",
      "Playground",
      "Try it in the playground",
      "Read the API docs",
    ]);
    // The 30-line response is in the HTML even though a phone folds it.
    expect(html).toContain("hsts-missing");
  });
});

describe("all in the open", () => {
  it("keeps the licence, stack, engine, tracker, audits, checklist, repo, guide and what we never keep", () => {
    const html = renderLanding(<LandingOpenSource />);
    expectAll(html, [
      "It is all in the open",
      "License",
      "GPL-3.0",
      "Stack",
      "Detection engine",
      "Issue tracker",
      "Self-audits",
      "Our own hardening checklist",
      "SECURITY-POSTURE.md",
      "Self-host guide",
      "What we never keep",
      "The login you scan with.",
      "Analytics about you.",
    ]);
  });
});

describe("questions people ask first", () => {
  const page = read("app/landing/page.tsx");

  it("renders each question as a collapsed <details> with its answer in the HTML", () => {
    const html = renderLanding(
      <LandingFaq
        items={[
          { question: "Is it free?", answer: "Yes, for 25 scans a day." },
          { question: "Can I self-host?", answer: "Yes, GPL-3.0." },
        ]}
      />,
    );
    expect(html.match(/<details/g)).toHaveLength(2);
    expect(html).not.toMatch(/<details[^>]* open/);
    expectAll(html, ["Is it free?", "Yes, for 25 scans a day.", "2 of them"]);
  });

  it("still asks every one of the ten questions", () => {
    const asked = [
      "What is VulnRadar?",
      "Is VulnRadar open source?",
      "Is it free to use?",
      "Do I need to install anything?",
      "How long does a scan take?",
      "Can I self-host it?",
      "What does the scanner actually check?",
      "Does VulnRadar test for SQL injection and XSS?",
      "Is there an API?",
      "Does VulnRadar do AI pentesting?",
    ];
    const keys = [
      "faq.what.q",
      "faq.openSource.q",
      "faq.free.q",
      "faq.install.q",
      "faq.duration.q",
      "faq.selfHost.q",
      "faq.checks.q",
      "faq.injection.q",
      "faq.api.q",
      "faq.agentic.q",
    ];
    keys.forEach((key, i) => {
      expect(page, key).toContain(`"${key}"`);
      expect(landingText("en", key).replace("{app}", "VulnRadar")).toBe(
        asked[i],
      );
    });
  });
});

describe("the page", () => {
  const page = read("app/landing/page.tsx");

  it("composes every section in order, ending in the CTA and the full footer", () => {
    const order = [
      "<LandingNav />",
      "<LandingHero",
      "<LandingReadout",
      "<LandingSampleFinding />",
      "<LandingHowItWorks",
      "<LandingFeatures />",
      "<LandingCategories />",
      "<LandingUseCases />",
      "<LandingApiExample",
      "<LandingOpenSource />",
      "<LandingFaq",
      "<LandingCta",
      "<Footer />",
    ];
    let at = -1;
    for (const tag of order) {
      const next = page.indexOf(tag);
      expect(next, `${tag} missing`).toBeGreaterThan(at);
      at = next;
    }
  });

  it("keeps the final call to action and its two paths", () => {
    const cta = read("components/landing/landing-cta.tsx");
    const words = {
      "cta.heading": "Paste a URL and see what comes back",
      "cta.createAccount": "Create a free account",
      "cta.tryDemo": "Try the demo first",
      "cta.signedInHeading": "Back to the scanner",
    };
    for (const [key, english] of Object.entries(words)) {
      expect(landingText("en", key)).toBe(english);
      expect(cta).toContain(`"${key}"`);
    }
  });

  it("does not repeat one section template: no icon-card grids, no arrow on a button", () => {
    for (const rel of [
      "components/landing/landing-hero.tsx",
      "components/landing/landing-cta.tsx",
      "components/landing/landing-api-example.tsx",
      "components/landing/landing-nav.tsx",
    ]) {
      expect(read(rel), rel).not.toContain("ArrowRight");
    }
  });
});

describe("the phone collapse is progressive", () => {
  const src = read("components/landing/phone-disclosure.tsx");

  it("starts open, so the server HTML and a desktop visitor have the text", () => {
    expect(src).toContain("useState(true)");
    expect(src).toContain("matchMedia(PHONE_QUERY)");
  });

  it("opens again when the viewport grows past a phone, so a rotated phone is not left with a closed block it cannot open", () => {
    expect(src).toContain('addEventListener("change", sync)');
    expect(src).toContain('removeEventListener("change", sync)');
  });

  it("swallows the summary click from sm up, where the block is plain text", () => {
    expect(src).toContain("event.preventDefault()");
  });
});
