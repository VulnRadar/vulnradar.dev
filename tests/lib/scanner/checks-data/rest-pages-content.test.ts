/**
 * The last 35 thin check pages (the code category and a handful in api,
 * configuration, information-disclosure and tls) were a line or two each, and
 * several described a different check than the one that fires: the service
 * worker page said "registration detected" for a detector that fires only on an
 * http:// registration, and the Angular page described AngularJS 1.x for a
 * detector that matches [innerHTML] bindings. Each now has its own snippet
 * sentence and enough prose to say what fires, how to confirm it and the fix.
 */

import { describe, expect, it } from "vitest";

import { type CheckPage, loadCheckPages, pageProseWords } from "./_page-prose";

const pages = loadCheckPages() as (CheckPage & { seoDescription?: string })[];
const page = (id: string) => {
  const found = pages.find((p) => p.id === id);
  if (!found) throw new Error(`no check ${id}`);
  return found;
};

const REWRITTEN = [
  "api-cors-preflight-cache-missing",
  "api-graphql-error-stack-trace",
  "api-graphql-no-rate-limit",
  "api-graphql-suggestions-enabled",
  "api-openapi-server-url-leak",
  "api-rest-allow-methods-delete",
  "code-angular-interpolation-bypass",
  "code-axios-defaults-baseurl",
  "code-cookie-without-httponly",
  "code-cookie-write-no-samesite",
  "code-cookie-write-via-jquery",
  "code-jquery-global-event",
  "code-local-storage-pii",
  "code-object-assign-from-user",
  "code-react-refs-innerhtml",
  "code-service-worker-no-csp",
  "code-spread-into-globals",
  "code-stripe-publishable-key",
  "code-window-open-without-noopener",
  "command-injection-indicators",
  "debugger-statement",
  "eval-in-scripts",
  "indexeddb-sensitive",
  "innerhtml-xss-sink",
  "insertadjacenthtml-sink",
  "localstorage-sensitive",
  "outerhtml-xss-sink",
  "prototype-pollution",
  "service-worker-insecure",
  "sessionstorage-tokens",
  "sveltekit-detection",
  "tls-protocol-version",
  "unsafe-setattribute",
  "window-name-storage",
  "x-netlify-cache",
];

describe("rewritten thin pages in code and the other categories", () => {
  it.each(REWRITTEN)("%s has its own snippet and real prose", (id) => {
    const p = page(id);
    const length = (p.seoDescription ?? "").replace(/\s+/g, " ").trim().length;
    expect(length, id).toBeGreaterThanOrEqual(90);
    expect(length, id).toBeLessThanOrEqual(150);
    // Without the fix steps: what fires and how to confirm it carry the page.
    expect(pageProseWords({ ...p, fixSteps: [] }), id).toBeGreaterThanOrEqual(
      80,
    );
    expect(p.fixSteps.length, id).toBeGreaterThanOrEqual(2);
  });

  it("no rewritten page repeats a fix step as its risk or its explanation", () => {
    const repeated = REWRITTEN.map(page)
      .filter(
        (p) =>
          p.fixSteps.includes(p.riskImpact ?? "") ||
          p.fixSteps.includes(p.explanation ?? "") ||
          p.explanation === p.description,
      )
      .map((p) => p.id);
    expect(repeated).toEqual([]);
  });

  it("describes what the detectors match, not a neighbouring check", () => {
    expect(page("service-worker-insecure").description).toMatch(/http:\/\//);
    expect(page("code-angular-interpolation-bypass").description).toMatch(
      /\[innerHTML\]/,
    );
    expect(page("code-angular-interpolation-bypass").description).not.toMatch(
      /AngularJS/,
    );
    expect(page("code-axios-defaults-baseurl").title).not.toMatch(/dev server/);
    expect(page("tls-protocol-version").explanation).toContain(
      "tls-legacy-protocol-accepted",
    );
  });
});
