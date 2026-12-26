// @vitest-environment jsdom
/**
 * The read-only row of a build-tier setting says where its value comes from.
 * A NEXT_PUBLIC_* override is read when the app is built; the two search
 * engine verification tokens are server-only names read on each request, so
 * telling an operator to change a constant and redeploy would be wrong.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { SettingField } from "@/components/admin/features/settings-field";
import type { SettingKey } from "@/lib/config/registry";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

const state = {
  value: "",
  isOverridden: false,
  isCustomized: false,
  isPending: false,
  isResetting: false,
  secretIsSet: false,
};

function noteFor(key: SettingKey): string {
  const { container } = render(
    <SettingField
      fieldKey={key}
      state={state}
      onChange={() => {}}
      onResetRequest={() => {}}
    />,
  );
  const note = [...container.querySelectorAll("p")].find((p) =>
    p.textContent?.startsWith("Compiled from"),
  );
  return note?.textContent ?? "";
}

afterEach(cleanup);

describe("compiled source note", () => {
  it("keeps the build-time wording for a NEXT_PUBLIC override", () => {
    const text = noteFor("SOCIAL_X_URL");
    expect(text).toContain("NEXT_PUBLIC_SOCIAL_X_URL if set at build time");
    expect(text).toContain("redeploy");
  });

  it.each([
    ["SEO_GOOGLE_VERIFICATION", "GOOGLE_SITE_VERIFICATION"],
    ["SEO_BING_VERIFICATION", "BING_SITE_VERIFICATION"],
  ] as const)("says %s is read per request, with no rebuild", (key, env) => {
    const text = noteFor(key);
    expect(text).toContain(`${env} on the running server`);
    expect(text).toContain("read on each request (no rebuild)");
    expect(text).not.toContain("set at build time");
    expect(text).not.toContain("redeploy");
  });
});

describe("/docs/config build-tier prose", () => {
  it("names the two server-only verification variables as the exception", () => {
    const page = readFileSync("app/docs/config/page.tsx", "utf8");
    for (const name of ["GOOGLE_SITE_VERIFICATION", "BING_SITE_VERIFICATION"]) {
      expect(page.split(name).length - 1).toBeGreaterThanOrEqual(1);
    }
  });
});
