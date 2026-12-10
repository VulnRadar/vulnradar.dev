/**
 * The Suspense fallbacks of /login, /signup and /reset-password are pictures
 * of the forms that replace them. They stand in for the region waiting on the
 * query string, never for the page chrome, and they mark the same
 * data-skeleton-section names, in the same order, as the loaded component.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  LoginFormSkeleton,
  ResetFormSkeleton,
  SignupFormSkeleton,
} from "@/components/auth/auth-form-skeleton";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

function sections(markup: string): string[] {
  return [...markup.matchAll(/data-skeleton-section="([^"]+)"/g)].map(
    (m) => m[1],
  );
}

describe("auth form skeletons", () => {
  it.each([
    ["login", <LoginFormSkeleton key="l" />, ["heading", "form"]],
    ["signup", <SignupFormSkeleton key="s" />, ["steps", "heading", "form"]],
    ["reset", <ResetFormSkeleton key="r" />, ["steps", "heading", "form"]],
  ])("%s marks its sections in loaded order", (_name, node, expected) => {
    expect(sections(renderToStaticMarkup(node))).toEqual(expected);
  });

  it("the loaded pieces carry the same names", () => {
    const shell = read("components/auth/auth-shell.tsx");
    expect(shell.match(/data-skeleton-section="steps"/g)).toHaveLength(1);
    expect(shell.match(/data-skeleton-section="heading"/g)).toHaveLength(1);
    for (const form of ["login-form", "signup-form", "reset-password-form"]) {
      expect(read(`components/auth/${form}.tsx`)).toContain(
        'data-skeleton-section="form"',
      );
    }
  });

  it("announces itself once, by what is loading", () => {
    const html = renderToStaticMarkup(<LoginFormSkeleton />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Loading the sign-in form"');
  });

  it("is a region, not a page: no header, footer or full-height column", () => {
    for (const el of [
      <LoginFormSkeleton key="l" />,
      <SignupFormSkeleton key="s" />,
      <ResetFormSkeleton key="r" />,
    ]) {
      const html = renderToStaticMarkup(el);
      expect(html).not.toMatch(/<(header|footer|main)\b|min-h-screen/);
    }
  });

  it("the pages hand the skeletons to the real shell", () => {
    for (const page of ["login", "signup", "reset-password"]) {
      const src = read(`app/${page}/page.tsx`);
      expect(src).toContain("FormSkeleton");
      expect(src).not.toMatch(/ui\/skeleton/);
    }
  });
});
