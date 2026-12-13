import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { readPostVerifyRedirect } from "@/components/auth/redirect-target";

/**
 * Open redirects (SECURITY.md threat model, T22). A `?redirect=` someone else
 * wrote is followed after sign-in, so a link to /login could hand a freshly
 * signed-in user to a page on another origin that asks for the password
 * again. safeRedirect is the one gate; tests/lib/auth/safe-redirect.test.ts
 * covers its parsing rules. This adds the lookalike hosts an attacker would
 * actually register, and holds every place a destination is read from a
 * request to passing through the gate.
 */

const ROOT = path.resolve(__dirname, "../../..");
const ORIGIN = "https://vulnradar.dev";
const FALLBACK = "/dashboard";

const lands = (target: string) => new URL(target, `${ORIGIN}/login`);

describe("safeRedirect against the redirect corpus", () => {
  it.each([
    ["a protocol-relative URL", "//evil.example"],
    ["three slashes", "///evil.example"],
    ["a protocol-relative lookalike", "//vulnradar.dev.evil.example"],
    ["userinfo that reads as our host", "//vulnradar.dev@evil.example"],
    ["an absolute lookalike", "https://vulnradar.dev.evil.example/dashboard"],
    ["our host as a subdomain label", "https://vulnradar.dev%2F@evil.example"],
    ["a backslash", "/\\evil.example"],
    ["two backslashes", "\\\\evil.example"],
    ["a backslash lookalike", "/\\vulnradar.dev.evil.example"],
    ["javascript:", "javascript:alert(document.domain)"],
    ["javascript: in mixed case", "JaVaScRiPt:alert(1)"],
    ["a scheme with no slashes", "https:evil.example"],
    ["a dot segment that collapses to //", "/..//evil.example"],
    ["an ideographic space", "/　/evil.example"],
  ])("refuses %s", (_label, target) => {
    expect(safeRedirect(target, FALLBACK)).toBe(FALLBACK);
  });

  it.each([
    ["encoded slashes", "/%2F%2Fevil.example"],
    ["an encoded backslash", "/%5Cevil.example"],
    ["an encoded tab", "/%09/evil.example"],
    ["a fullwidth solidus", "/／／evil.example"],
  ])("keeps %s as a path on this origin", (_label, target) => {
    const out = safeRedirect(target, FALLBACK);
    expect(out.startsWith("/")).toBe(true);
    expect(out.startsWith("//")).toBe(false);
    expect(lands(out).origin).toBe(ORIGIN);
  });
});

describe("the post-verification cookie goes back through the gate", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["//evil.example", "https://evil.example/", "/\\evil.example"])(
    "falls back when the cookie holds %s",
    (target) => {
      vi.stubGlobal("document", {
        cookie: `other=1; post_verify_redirect=${encodeURIComponent(target)}`,
      });
      expect(readPostVerifyRedirect(FALLBACK)).toBe(FALLBACK);
    },
  );

  it("returns a same-origin path it was given", () => {
    vi.stubGlobal("document", {
      cookie: `post_verify_redirect=${encodeURIComponent("/history?page=2")}`,
    });
    expect(readPostVerifyRedirect(FALLBACK)).toBe("/history?page=2");
  });
});

/** Query parameters that carry a post-action destination. */
const DESTINATION_PARAMS = new Set([
  "redirect",
  "redirectTo",
  "redirect_to",
  "next",
  "returnTo",
  "return_to",
  "returnUrl",
  "callbackUrl",
  "continue",
]);

const MAY_READ_DESTINATION = new RegExp(
  `redirect|["'\`](${[...DESTINATION_PARAMS].join("|")})["'\`]`,
);

function isSafeRedirectArgument(node: ts.Node): boolean {
  let child: ts.Node = node;
  let parent = node.parent;
  while (
    parent &&
    (ts.isParenthesizedExpression(parent) || ts.isNonNullExpression(parent))
  ) {
    child = parent;
    parent = parent.parent;
  }
  return (
    !!parent &&
    ts.isCallExpression(parent) &&
    ts.isIdentifier(parent.expression) &&
    parent.expression.text === "safeRedirect" &&
    parent.arguments[0] === child
  );
}

/**
 * Lines in `source` that read a destination from a request without handing it
 * straight to safeRedirect: a `.get("redirect")` (and the other names a
 * destination goes by), or the `redirect` carried in a signed OAuth state.
 */
export function ungatedDestinations(
  fileName: string,
  source: string,
): number[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    const readsParam =
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "get" &&
      node.arguments.length === 1 &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      DESTINATION_PARAMS.has(node.arguments[0].text);
    const readsState =
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "redirect" &&
      /payload$/i.test(node.expression.getText(sf)) &&
      !(
        ts.isBinaryExpression(node.parent) || ts.isTypeOfExpression(node.parent)
      );
    if ((readsParam || readsState) && !isSafeRedirectArgument(node)) {
      lines.push(sf.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

function sourceFiles(rel: string): string[] {
  if (/\.tsx?$/.test(rel)) return [rel];
  const out: string[] = [];
  for (const entry of readdirSync(path.join(ROOT, rel), {
    withFileTypes: true,
  })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...sourceFiles(child));
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts"))
      out.push(child);
  }
  return out;
}

describe("every redirect source goes through safeRedirect", () => {
  it("in app/, components/, lib/ and middleware.ts", () => {
    const ungated = ["app", "components", "lib", "middleware.ts"]
      .flatMap(sourceFiles)
      .flatMap((file) => {
        const source = readFileSync(path.join(ROOT, file), "utf8");
        // Parsing all of app/ and lib/ ran past the timeout on a loaded
        // machine. A file can only be flagged if it names a destination
        // parameter or a .redirect property, so the rest are skipped unparsed.
        if (!MAY_READ_DESTINATION.test(source)) return [];
        return ungatedDestinations(file, source).map(
          (line) => `${file}:${line}`,
        );
      });
    expect(ungated).toEqual([]);
  }, 60_000);

  it("flags a destination read that skips the gate", () => {
    expect(
      ungatedDestinations(
        "fixture.ts",
        [
          'const to = searchParams.get("redirect");',
          "router.push(to ?? '/');",
          'const next = url.searchParams.get("next") || "/";',
          "return NextResponse.redirect(verified.payload.redirect);",
        ].join("\n"),
      ),
    ).toEqual([1, 3, 4]);
  });

  it("passes a destination read handed straight to the gate", () => {
    expect(
      ungatedDestinations(
        "fixture.ts",
        [
          'const to = safeRedirect(searchParams.get("redirect"), "/");',
          'const after = safeRedirect(verified.payload.redirect, "/");',
          'if (typeof payload.redirect !== "string") return null;',
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});
