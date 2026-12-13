import { describe, it, expect } from "vitest";
import { RETIRED_CHECK_REDIRECTS } from "@/lib/seo/retired-checks";
import { PUBLIC_ROUTES } from "@/lib/seo/routes";
import { getAllChecks } from "@/lib/seo/checks-content";
import { allCheckDefs } from "@/lib/scanner/registry";

/**
 * Check pages the previous release published and this one removed. Each must
 * land somewhere real: a 301 to a 404 is worse than the 404, because it also
 * throws away the old URL's standing.
 */
describe("retired check redirects", () => {
  const live = new Set(PUBLIC_ROUTES.map((r) => r.path));
  const liveIds = new Set(getAllChecks().map((c) => c.id));

  it("points every retired check at a page in the sitemap", () => {
    const dead = Object.entries(RETIRED_CHECK_REDIRECTS).filter(
      ([, target]) => !live.has(target),
    );
    expect(dead).toEqual([]);
  });

  it("never shadows a check that is live again", () => {
    const shadowed = Object.keys(RETIRED_CHECK_REDIRECTS).filter((id) =>
      liveIds.has(id),
    );
    expect(shadowed).toEqual([]);
  });
});

/**
 * Owner decision D1: each duplicate check is retired to the check that now
 * covers its finding, and that check has a page of its own. Where the cover is
 * a PageCheck the page is a documentation object under the PageCheck's id.
 */
describe("duplicate checks retired into the check that covers them", () => {
  const RETIRED_INTO: Record<string, string> = {
    "code-clickjack-x-frame-options": "clickjack-missing",
    "mixed-content": "page-mixed-content-active",
    "cors-reflected-origin-no-vary": "vary-origin-missing-cors",
    "image-protocol-relative": "page-mixed-content-passive",
    "target-blank-no-noopener": "page-anchor-target-blank-no-noopener",
    "open-redirect": "page-open-redirect-param-shape",
    "sri-missing": "page-script-missing-sri",
    "third-party-script-no-sri": "page-script-missing-sri",
    "supply-chain-sri-external-script": "page-script-missing-sri",
    "sri-stylesheet-missing": "page-stylesheet-missing-sri",
  };
  const pageIds = new Set(getAllChecks().map((c) => c.id));
  const registered = new Set(allCheckDefs.map((d) => d.id));
  const routes = new Set(PUBLIC_ROUTES.map((r) => r.path));

  it.each(Object.entries(RETIRED_INTO))(
    "%s answers a 301 to the page of %s",
    (retired, covering) => {
      expect(RETIRED_CHECK_REDIRECTS[retired]).toBe(`/checks/${covering}`);
      expect(routes.has(`/checks/${covering}`)).toBe(true);
    },
  );

  it.each(Object.entries(RETIRED_INTO))(
    "%s is no longer a check, while %s still is",
    (retired, covering) => {
      expect(registered.has(retired)).toBe(false);
      expect(pageIds.has(retired)).toBe(false);
      expect(registered.has(covering)).toBe(true);
      expect(pageIds.has(covering)).toBe(true);
    },
  );
});
