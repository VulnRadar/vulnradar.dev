/**
 * The 404 and 500 pages end in two actions of the same height and width,
 * stacked on a phone and never wider than the row. 404: "Go to VulnRadar"
 * (with the radar mark) and an outline "Go back" with an arrow-left. 500:
 * "Try again" and "Go to VulnRadar". The 500's digest is called an Error ID,
 * with the line that says support can look it up.
 */
import { describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/shared/auth-cache-client", () => ({
  hasCachedSignIn: () => false,
}));
vi.mock("@/components/shared/themed-logo", () => ({
  ThemedLogo: () => <svg data-mark="radar" />,
}));
vi.mock("@/lib/ui/stale-chunk", () => ({
  reloadOnceForStaleChunk: () => false,
}));

import ErrorPage from "@/app/error";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("the 500 page", () => {
  const error = Object.assign(new Error("boom"), { digest: "abc123" });
  const html = renderToStaticMarkup(
    <ErrorPage error={error} reset={() => {}} />,
  );

  it("calls the digest an Error ID and says support can look it up", () => {
    expect(html).toContain("Error ID");
    expect(html).not.toContain("error.digest");
    expect(html).toContain("Support can look this ID up in the error log");
  });

  it("makes no support claim when there is no ID to look up", () => {
    const bare = renderToStaticMarkup(
      <ErrorPage error={new Error("boom")} reset={() => {}} />,
    );
    expect(bare).not.toContain("look this ID up");
  });

  it("has two equal actions, stacked on a phone", () => {
    expect(html).toContain("Try again");
    expect(html).toContain("Go to VulnRadar");
    expect(html).toContain(
      '<div class="flex w-full flex-col gap-3 sm:flex-row">',
    );
    const equal = html.match(
      /<(?:button|a)[^>]*class="[^"]*h-11 w-full min-w-0 flex-1/g,
    );
    expect(equal).toHaveLength(2);
  });

  it("leads the home button with the radar mark", () => {
    expect(html).toMatch(
      /<a [^>]*><svg data-mark="radar"[^>]*\/?>(<\/svg>)?Go to/,
    );
  });
});

describe("the 404 view", () => {
  const view = read("components/shared/not-found-view.tsx");
  const actions = read("components/shared/failure-actions.tsx");

  it("leads with Go to VulnRadar and keeps Go back as an outline arrow-left", () => {
    expect(view).toContain("<GoToVulnRadar />");
    expect(view).toMatch(
      /variant="outline"[\s\S]*?className=\{failureActionClass\}/,
    );
    expect(view).toContain("<ArrowLeft");
    expect(view).toContain('t("goBack")');
    expect(view).not.toContain("<Home");
  });

  it("sizes both buttons through one class", () => {
    expect(actions).toContain(
      'failureActionClass = "h-11 w-full min-w-0 flex-1 gap-2"',
    );
  });

  it("sends a signed-out visitor home and a signed-in one to the dashboard", () => {
    expect(actions).toContain("isLoggedIn ? ROUTES.DASHBOARD : ROUTES.HOME");
  });
});

describe("the 500 boundary that replaces the document", () => {
  const ge = read("app/global-error.tsx");

  it("matches the Error ID wording and stacks its actions on a phone", () => {
    expect(ge).toContain("Error ID</span>");
    expect(ge).not.toContain("error.digest</span>");
    expect(ge).toContain("Go to {APP_NAME}");
    expect(ge).toContain(
      "@media (max-width:640px){.vr-ge-actions{flex-direction:column}}",
    );
    expect(ge).toMatch(/\.vr-ge-btn\{[^}]*min-width:0;min-height:2\.75rem/);
  });

  it("stays self-contained: no component imports", () => {
    expect(ge).not.toMatch(/from "@\/components\//);
  });
});
