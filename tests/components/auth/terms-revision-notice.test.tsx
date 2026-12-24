// @vitest-environment jsdom
import "../../_helpers/dom";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TermsRevisionNotice } from "@/components/auth/terms-revision-notice";
import { termsRevisionStorageKey } from "@/lib/auth/terms-revision";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const REVISED = "2026-12-20";
let acceptedAt = "2026-10-01T00:00:00Z";
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    me: { userId: 1, tosAcceptedAt: acceptedAt, termsRevisedAt: REVISED },
  }),
}));

const notice = () => document.querySelector(".vr-terms-notice");

beforeEach(() => {
  localStorage.clear();
  acceptedAt = "2026-10-01T00:00:00Z";
});
afterEach(cleanup);

describe("the terms revision notice", () => {
  it("carries the class the cookie notice waits for, until it is closed", () => {
    render(<TermsRevisionNotice />);
    expect(notice()).not.toBeNull();
    fireEvent.click(screen.getByRole("button"));
    expect(notice()).toBeNull();
    expect(localStorage.getItem(termsRevisionStorageKey(REVISED))).toBe("1");
  });

  it("never holds the cookie notice back for someone with nothing to read", () => {
    acceptedAt = "2026-12-21T00:00:00Z";
    render(<TermsRevisionNotice />);
    expect(notice()).toBeNull();
  });

  it("is waited for on a phone only", () => {
    const css = readFileSync(
      path.resolve(__dirname, "../../../app/globals.css"),
      "utf8",
    ).replace(/\r\n/g, "\n");
    const rule = css.indexOf(":root:has(.vr-terms-notice) .vr-cookie-notice");
    expect(rule).toBeGreaterThan(-1);
    expect(css.lastIndexOf("@media (max-width: 639px) {", rule)).toBe(
      rule - "@media (max-width: 639px) {\n  ".length,
    );
    const gate = readFileSync(
      path.resolve(__dirname, "../../../components/auth/tos-gate.tsx"),
      "utf8",
    );
    expect(gate).toContain("vr-terms-checking");
  });
});
