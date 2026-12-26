/**
 * Tests for middleware.ts: the security-header layer (CSP/COEP/etc, now
 * built per-request with a real nonce) and the CSRF/auth-redirect logic
 * that sits alongside it. Neither had any test coverage before this file.
 *
 * No network/DB boundary to mock here -- middleware() is pure given a
 * NextRequest and some env vars/cookies.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ROUTES } from "@/lib/config/client-constants";
import { LOCALE_COOKIE, LOCALES } from "@/lib/i18n/config";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const { middleware, config } = await import("@/middleware");

// app/layout.tsx read as text, not imported: it pulls in the whole provider
// tree and through it @/lib/database/db, which throws "DATABASE_URL
// environment variable is not set" at import time in this node environment.
// The one value asserted from it is a string literal, so reading it is
// enough and it still fails if someone edits the canonical back.
const rootLayoutSource = readFileSync(
  fileURLToPath(new URL("../app/layout.tsx", import.meta.url)),
  "utf8",
);
const fallbackCanonical = rootLayoutSource.match(
  /alternates:\s*\{\s*canonical:\s*"([^"]+)"/,
)?.[1];

function makeRequest(
  path: string,
  opts: {
    method?: string;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
) {
  return new NextRequest(`https://vulnradar.dev${path}`, {
    method: opts.method ?? "GET",
    headers: {
      ...opts.headers,
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
    },
  });
}

// An anonymous page request asks the app whether the registry maintenance
// switch is on. Stubbed in every test so none of them reaches a server that
// happens to be listening on this machine's port 3000.
const configClient = vi.fn(async (_url?: unknown, _init?: unknown) =>
  Response.json({ maintenance: false }),
);

beforeEach(() => {
  vi.stubEnv("DISABLE_CSP", "");
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://vulnradar.dev");
  configClient.mockClear();
  vi.stubGlobal("fetch", configClient);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("middleware: security headers", () => {
  it("sets a Content-Security-Policy with a real nonce, strict-dynamic, and no unsafe-inline in script-src", () => {
    const res = middleware(makeRequest("/landing"));
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    const scriptSrc = csp
      .split(";")
      .map((d) => d.trim())
      .find((d) => d.startsWith("script-src "));

    expect(scriptSrc).toBeDefined();
    expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(scriptSrc).toContain("'strict-dynamic'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
  });

  // A prerendered page cannot carry a nonce, and its HTML holds inline
  // self.__next_f.push(...) scripts whose text differs per page and per
  // build, so the only nonce-free policy it can run under has
  // 'unsafe-inline'. These routes keep the per-request nonce instead and are
  // cached, if at all, as a body-and-CSP pair at the edge.
  it.each([
    "/checks/hsts-missing",
    "/checks/category/ssl",
    "/alternatives/detectify",
  ])("%s keeps the nonce policy and is not marked shareable here", (path) => {
    const res = middleware(makeRequest(path));
    const scriptSrc = (res.headers.get("Content-Security-Policy") ?? "")
      .split(";")
      .map((d) => d.trim())
      .find((d) => d.startsWith("script-src "));
    expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
    expect(scriptSrc).toContain("'strict-dynamic'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(res.headers.get("Cache-Control") ?? "").not.toMatch(/public/);
  });

  it("omits unsafe-eval in production, where next build never calls eval()", () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = middleware(makeRequest("/landing"));
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    const scriptSrc = csp
      .split(";")
      .map((d) => d.trim())
      .find((d) => d.startsWith("script-src "));

    expect(scriptSrc).not.toContain("'unsafe-eval'");
  });

  it("allows unsafe-eval outside production, since next dev's fast-refresh module loader calls eval()", () => {
    vi.stubEnv("NODE_ENV", "development");
    const res = middleware(makeRequest("/landing"));
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    const scriptSrc = csp
      .split(";")
      .map((d) => d.trim())
      .find((d) => d.startsWith("script-src "));

    expect(scriptSrc).toContain("'unsafe-eval'");
  });

  it("generates a different nonce on every request", () => {
    const nonceOf = (res: Response) => {
      const csp = res.headers.get("Content-Security-Policy") ?? "";
      return csp.match(/'nonce-([A-Za-z0-9+/=]+)'/)?.[1];
    };
    const a = nonceOf(middleware(makeRequest("/landing")));
    const b = nonceOf(middleware(makeRequest("/landing")));
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(a).not.toBe(b);
  });

  it("makes a nonce that cannot be read as a path", () => {
    // Base64 nonces starting with "/" showed up in Search Console as URLs.
    for (let i = 0; i < 200; i++) {
      const csp =
        middleware(makeRequest("/landing")).headers.get(
          "Content-Security-Policy",
        ) ?? "";
      expect(csp).toMatch(/'nonce-[0-9a-f]{32}'/);
    }
  });

  it("still allowlists style-src 'unsafe-inline' for styled-jsx (out of scope for the nonce rewrite)", () => {
    const res = middleware(makeRequest("/landing"));
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    const styleSrc = csp
      .split(";")
      .map((d) => d.trim())
      .find((d) => d.startsWith("style-src "));
    expect(styleSrc).toContain("'unsafe-inline'");
  });

  it("ships Trusted Types as report-only, not enforcing", () => {
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("Content-Security-Policy")).not.toContain(
      "require-trusted-types-for",
    );
    const reportOnly = res.headers.get("Content-Security-Policy-Report-Only");
    expect(reportOnly).toContain("require-trusted-types-for 'script'");
    expect(reportOnly).toContain("trusted-types default");
  });

  it("sets COEP to unsafe-none (credentialless broke the BrowserBase live-view iframe in real testing)", () => {
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("Cross-Origin-Embedder-Policy")).toBe("unsafe-none");
  });

  it("keeps CORP at same-origin for an ordinary page", () => {
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
  });

  it("relaxes CORP to cross-origin for the embeddable badge image", () => {
    // The badge exists to be an <img> on somebody else's site. CORP is
    // enforced on exactly that no-cors subresource load, so same-origin here
    // meant the browser fetched the SVG and threw it away.
    const res = middleware(makeRequest(`/api/v3/badge/${"a".repeat(64)}`));
    expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe(
      "cross-origin",
    );
  });

  it("does not relax CORP for the session-authenticated routes under the same badge prefix", () => {
    for (const path of ["/api/v3/badge/scans", "/api/v3/badge/site"]) {
      const res = middleware(makeRequest(path));
      expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe(
        "same-origin",
      );
    }
  });

  it("does not set the deprecated X-XSS-Protection header", () => {
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("X-XSS-Protection")).toBeNull();
  });

  it("strips server-disclosure headers, including X-Nextjs-Cache", () => {
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("X-Powered-By")).toBeNull();
    expect(res.headers.get("X-Nextjs-Cache")).toBeNull();
  });

  it("DISABLE_CSP=1 (non-production) ships without CSP or the other security headers", () => {
    vi.stubEnv("DISABLE_CSP", "1");
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
    expect(res.headers.get("Strict-Transport-Security")).toBeNull();
  });

  it("throws if DISABLE_CSP=1 is set in production", () => {
    vi.stubEnv("DISABLE_CSP", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => middleware(makeRequest("/landing"))).toThrow(
      /not allowed in production/,
    );
  });
});

describe("middleware: public path / auth redirects", () => {
  it("does not redirect a logged-out visitor browsing a public page", () => {
    const res = middleware(makeRequest("/landing"));
    expect(res.status).not.toBe(307);
    expect(res.status).not.toBe(308);
  });

  // The /login?redirect=<path> variants a protected page produces are the
  // login page again under another URL; the clean /login stays indexable.
  it("sends noindex on a login or signup URL carrying ?redirect, and not on the clean one", () => {
    expect(
      middleware(makeRequest("/login?redirect=%2Fhistory")).headers.get(
        "x-robots-tag",
      ),
    ).toBe("noindex");
    expect(
      middleware(makeRequest("/signup?redirect=%2Fbadge")).headers.get(
        "x-robots-tag",
      ),
    ).toBe("noindex");
    expect(middleware(makeRequest("/login")).headers.get("x-robots-tag")).toBe(
      null,
    );
  });

  // The layouts read this to drop hreflang from the noindex variants. A
  // client-sent copy is removed so it cannot hide the clean /login.
  it("tells the login and signup layouts when the URL is a ?redirect variant", () => {
    const forwarded = (path: string, headers?: Record<string, string>) =>
      middleware(makeRequest(path, { headers })).headers.get(
        "x-middleware-request-x-vr-noindex",
      );
    expect(forwarded("/login?redirect=%2Fhistory")).toBe("1");
    expect(forwarded("/signup?redirect=%2Fbadge")).toBe("1");
    expect(forwarded("/login", { "x-vr-noindex": "1" })).toBeNull();
  });

  // robots.txt stopped blocking these so their noindex can be read; the
  // header carries it to every crawler, metadata streaming or not.
  it("sends noindex, nofollow on shared reports, host pages and their images", () => {
    for (const path of [
      "/shared/abcdefgh12345678",
      "/shared/abcdefgh12345678/opengraph-image",
      "/host/example.com",
    ]) {
      expect(
        middleware(makeRequest(path)).headers.get("x-robots-tag"),
        path,
      ).toBe("noindex, nofollow");
    }
    expect(middleware(makeRequest("/checks")).headers.get("x-robots-tag")).toBe(
      null,
    );
  });

  describe("Markdown twins", () => {
    const BROWSER =
      "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
    const rewrite = (path: string, accept?: string) =>
      middleware(
        makeRequest(path, accept ? { headers: { accept } } : {}),
      ).headers.get("x-middleware-rewrite");

    it("rewrites a .md URL to its renderer, for anyone, signed in or not", () => {
      for (const [path, to] of [
        ["/docs.md", "/md/docs"],
        ["/docs/api/quickstart.md", "/md/docs/api/quickstart"],
        ["/checks/clickjack-missing.md", "/md/checks/clickjack-missing"],
        ["/checks/category/headers.md", "/md/checks/category/headers"],
        [`/shared/${"a".repeat(64)}.md`, `/md/shared/${"a".repeat(64)}`],
      ]) {
        expect(rewrite(path), path).toBe(`https://vulnradar.dev${to}`);
      }
    });

    it("serves the page URL as Markdown only when Accept prefers it", () => {
      expect(rewrite("/docs/teams", "text/markdown")).toBe(
        "https://vulnradar.dev/md/docs/teams",
      );
      expect(rewrite("/docs/teams", "text/markdown, text/html;q=0.9")).toBe(
        "https://vulnradar.dev/md/docs/teams",
      );
      expect(rewrite("/docs/teams", BROWSER)).toBeNull();
      expect(rewrite("/docs/teams")).toBeNull();
      expect(rewrite("/pricing", "text/markdown")).toBeNull();
    });

    it("says a page with a twin varies by Accept, and one without does not", () => {
      const vary = (path: string) =>
        middleware(makeRequest(path)).headers.get("vary") ?? "";
      expect(vary("/docs/teams")).toContain("Accept");
      expect(vary("/checks/clickjack-missing")).toContain("Accept");
      expect(vary("/pricing")).not.toContain("Accept");
    });

    it("keeps a negotiated twin out of shared caches; only the .md URL is public", () => {
      const cache = (path: string, accept?: string) =>
        middleware(
          makeRequest(path, accept ? { headers: { accept } } : {}),
        ).headers.get("cache-control");
      // Cloudflare ignores Vary: Accept, so the page URL's Markdown must not
      // be stored where a browser could be handed it.
      expect(cache("/docs/teams", "text/markdown")).toBe(
        "private, max-age=3600",
      );
      expect(cache(`/shared/${"a".repeat(64)}`, "text/markdown")).toBe(
        "private, no-store",
      );
      // The .md URL keeps the route's own public cache header.
      expect(cache("/docs/teams.md")).toBeNull();
    });

    it("keeps noindex and the security headers on a shared report's twin", () => {
      const res = middleware(makeRequest(`/shared/${"a".repeat(64)}.md`));
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("content-security-policy")).toBeTruthy();
    });
  });

  it("sends a retired check page to its replacement with a 301", () => {
    const res = middleware(makeRequest("/checks/csp-frame-ancestors"));
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe(
      "https://vulnradar.dev/checks/clickjack-missing",
    );
    const live = middleware(makeRequest("/checks/clickjack-missing"));
    expect(live.headers.get("location")).toBeNull();
    const twin = middleware(makeRequest("/checks/csp-frame-ancestors.md"));
    expect(twin.status).toBe(301);
    expect(twin.headers.get("location")).toBe(
      "https://vulnradar.dev/checks/clickjack-missing.md",
    );
    // An inherited property name is not a retired check.
    expect(
      middleware(makeRequest("/checks/constructor")).headers.get("location"),
    ).toBeNull();
  });

  it("sends /terms, /privacy, /dmca and /refunds to the legal pages, signed in or not", () => {
    for (const [from, to] of [
      ["/terms", "/legal/terms"],
      ["/privacy", "/legal/privacy"],
      ["/dmca", "/legal/dmca"],
      ["/refunds", "/legal/refunds"],
    ]) {
      for (const cookie of [undefined, "vulnradar_session=abc123"]) {
        const res = middleware(makeRequest(from, cookie ? { cookie } : {}));
        expect(res.status, from).toBe(301);
        expect(res.headers.get("location"), from).toBe(
          `https://vulnradar.dev${to}`,
        );
      }
    }
  });

  it("redirects a logged-in user away from /login to the dashboard", () => {
    const res = middleware(
      makeRequest("/login", { cookie: "vulnradar_session=abc123" }),
    );
    expect(res.headers.get("location")).toContain("/dashboard");
  });

  // "/" is the home page and serves it directly. It used to 308 to /landing
  // while /landing named "/" as its canonical, so Google was told two
  // opposite things about which URL is the home page.
  it("serves / to a signed-out visitor without a redirect", () => {
    const res = middleware(makeRequest("/"));
    expect(res.headers.get("location")).toBeNull();
    expect([307, 308]).not.toContain(res.status);
  });

  it("serves / to a signed-in visitor without a redirect", () => {
    const res = middleware(
      makeRequest("/", { cookie: "vulnradar_session=abc123" }),
    );
    expect(res.headers.get("location")).toBeNull();
  });

  // /landing must not redirect to "/" either: browsers cached the old
  // permanent redirect the other way, and the pair would loop for them.
  it("keeps serving /landing, so a cached old redirect still lands on a page", () => {
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("location")).toBeNull();
  });

  // The root layout's site-wide canonical was inherited only by the 404 and
  // error pages, which told Google a missing URL was a copy of the home page.
  it("sets no site-wide fallback canonical in the root layout", () => {
    expect(fallbackCanonical).toBeUndefined();
    // Not only the quoted-string form: no `alternates` key at all, whatever
    // its value is built from.
    const code = rootLayoutSource
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(code).not.toMatch(/^\s*alternates\s*:/m);
  });

  it("redirects a protected route to /login when there is no session cookie", () => {
    const res = middleware(makeRequest("/history"));
    expect(res.headers.get("location")).toContain("/login");
    // The dashboard is the default post-login destination, so it's the one
    // intended path that does NOT need a redirect= param -- verified by a
    // different path here so this test can actually assert the param exists.
    expect(res.headers.get("location")).toContain("redirect=%2Fhistory");
  });

  it("omits the redirect= param when the protected route already is the dashboard (the default post-login destination)", () => {
    const res = middleware(makeRequest("/dashboard"));
    expect(res.headers.get("location")).toContain("/login");
    expect(res.headers.get("location")).not.toContain("redirect=");
  });

  it("allows a protected route through when a session cookie is present", () => {
    const res = middleware(
      makeRequest("/dashboard", { cookie: "vulnradar_session=abc123" }),
    );
    expect(res.headers.get("location")).toBeNull();
  });

  it("does not redirect an unauthenticated request for /sitemap.xml — Googlebot carries no session cookie, and a redirect to /login makes Search Console report the sitemap as HTML", () => {
    const res = middleware(makeRequest("/sitemap.xml"));
    expect(res.headers.get("location")).toBeNull();
  });

  it("does not redirect an unauthenticated request for /robots.txt", () => {
    const res = middleware(makeRequest("/robots.txt"));
    expect(res.headers.get("location")).toBeNull();
  });

  // The brand kit page and the two kinds of its files the matcher sends
  // through middleware. Its PNGs and SVGs skip middleware by suffix, but the
  // ZIP behind "Download everything" and the README do not, and a 307 to
  // /login there hands a signed-out visitor an HTML page named .zip.
  it.each([ROUTES.BRAND, "/brand/vulnradar-brand-kit.zip", "/brand/README.md"])(
    "lets a signed-out visitor reach %s",
    (path) => {
      const res = middleware(makeRequest(path));
      expect(res.headers.get("location")).toBeNull();
      expect([307, 308]).not.toContain(res.status);
    },
  );

  // Regression: these five were missing from PUBLIC_PATHS entirely (only
  // their sub-pages or API routes were listed, not the page itself), so a
  // logged-out visitor got 307'd to /login before ever reaching a page
  // whose whole point is to be public -- caught by scanning VulnRadar's
  // own site with its own scanner and finding the real login form's
  // password field showing up on pages that should never redirect there.
  it("does not redirect an unauthenticated request for /legal (the bare index, not just its sub-pages)", () => {
    const res = middleware(makeRequest("/legal"));
    expect(res.headers.get("location")).toBeNull();
  });

  // The reverse of the fix above, and the reason the /badge case is worth
  // keeping rather than deleting: ROUTES.BADGE WAS in PUBLIC_PATHS, and it
  // should not have been. The page is a builder over the caller's own scan
  // history (GET /api/v3/badge/scans needs a session), so signed out it
  // rendered a permanently empty page instead of anything useful. /compare has
  // always been private for the same reason; it is asserted here so the pair
  // stays together. The badge IMAGE endpoints under /api/v3/badge are a
  // different prefix and stay public: they are embedded on third-party sites.
  it.each([ROUTES.BADGE, ROUTES.COMPARE])(
    "redirects an unauthenticated request for %s to /login, keeping the return path",
    (route) => {
      const res = middleware(makeRequest(route));
      const location = res.headers.get("location");
      expect(location).toContain("/login");
      expect(location).toContain(
        `redirect=${encodeURIComponent(route).replace(/\//g, "%2F")}`,
      );
    },
  );

  it("keeps the embeddable badge image endpoint public", () => {
    for (const token of ["a".repeat(64), "abc"]) {
      const res = middleware(makeRequest(`/api/v3/badge/${token}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    }
  });

  it("does not redirect an unauthenticated request for /checkout/success", () => {
    const res = middleware(makeRequest("/checkout/success"));
    expect(res.headers.get("location")).toBeNull();
  });

  it("does not redirect an unauthenticated request for /teams/join -- invite links must work for people without an account yet", () => {
    const res = middleware(makeRequest("/teams/join"));
    expect(res.headers.get("location")).toBeNull();
  });

  it("does not redirect an unauthenticated request for a referral link, and keeps /repos private", () => {
    expect(
      middleware(makeRequest("/r/ABCD2345")).headers.get("location"),
    ).toBeNull();
    expect(middleware(makeRequest("/repos")).headers.get("location")).toMatch(
      /\/login/,
    );
  });

  it("does not redirect an unauthenticated request for /host/[hostname]", () => {
    const res = middleware(makeRequest("/host/example.com"));
    expect(res.headers.get("location")).toBeNull();
  });
});

describe("middleware: CSRF enforcement on /api/v3/**", () => {
  it("blocks a mutating request with no Origin/Referer", () => {
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
      }),
    );
    expect(res.status).toBe(403);
  });

  it("allows a mutating request whose Origin matches the app", () => {
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
        headers: { origin: "https://vulnradar.dev" },
      }),
    );
    expect(res.status).not.toBe(403);
  });

  it("blocks a mutating request whose Origin does not match the app", () => {
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
        headers: { origin: "https://evil.example.com" },
      }),
    );
    expect(res.status).toBe(403);
  });

  it("exempts Stripe webhooks from the CSRF check", () => {
    const res = middleware(
      makeRequest("/api/v3/webhooks/stripe", { method: "POST" }),
    );
    expect(res.status).not.toBe(403);
  });

  it("does NOT exempt the user's own webhook list/create endpoint -- only the exact Stripe path, not the whole /api/v3/webhooks/ prefix (AUDIT-010#security-03)", () => {
    const res = middleware(
      makeRequest("/api/v3/webhooks", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
      }),
    );
    expect(res.status).toBe(403);
  });

  it("does NOT exempt the user's own webhook edit endpoint from the CSRF check (AUDIT-010#security-03)", () => {
    const res = middleware(
      makeRequest("/api/v3/webhooks/42", {
        method: "PATCH",
        cookie: "vulnradar_session=abc123",
      }),
    );
    expect(res.status).toBe(403);
  });

  it("does not enforce CSRF on a GET request", () => {
    const res = middleware(
      makeRequest("/api/v3/history", { cookie: "vulnradar_session=abc123" }),
    );
    expect(res.status).not.toBe(403);
  });

  it("exempts a true API client (Bearer token, no Origin) from CSRF", () => {
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "POST",
        headers: { authorization: "Bearer vr_some_key" },
      }),
    );
    expect(res.status).not.toBe(403);
  });

  // RFC 9110 makes the scheme case-insensitive, and the handlers read the
  // header through parseBearer(). Middleware used to test for the exact string
  // "Bearer ", so a client that wrote `bearer <key>` was handed a CSRF 403 on
  // a write and a redirect to /login on a read before its key was ever looked
  // at.
  it.each(["Bearer vr_k", "bearer vr_k", "BEARER vr_k", "Bearer   vr_k"])(
    "treats %j as a key call: no CSRF 403 without an Origin",
    (authorization) => {
      const res = middleware(
        makeRequest("/api/v3/history", {
          method: "POST",
          headers: { authorization },
        }),
      );
      expect(res.status).not.toBe(403);
    },
  );

  it.each(["Bearer vr_k", "bearer vr_k", "BEARER vr_k"])(
    "lets %j through to the handler with no session cookie instead of redirecting to /login",
    (authorization) => {
      const res = middleware(
        makeRequest("/api/v3/history", { headers: { authorization } }),
      );
      expect(res.headers.get("location")).toBeNull();
      expect(res.status).not.toBe(307);
    },
  );

  it.each(["Basic dXNlcjpwdw==", "Bearerx vr_k", "Bearer"])(
    "does not treat %j as a key call: a write without an Origin is still a CSRF 403",
    (authorization) => {
      const res = middleware(
        makeRequest("/api/v3/history", {
          method: "POST",
          cookie: "vulnradar_session=abc123",
          headers: { authorization },
        }),
      );
      expect(res.status).toBe(403);
    },
  );

  // The published ghcr.io/vulnradar/vulnradar image is built by
  // .github/workflows/docker-publish.yml with no
  // `--build-arg NEXT_PUBLIC_APP_URL`, so NEXT_PUBLIC_APP_URL -- a
  // NEXT_PUBLIC_ var Next.js inlines at `next build` time -- is "" in
  // every copy of that image, regardless of what a self-hoster sets via
  // docker-compose.yml's `environment:` at container runtime. Before the
  // Host-header fallback, this made `appOrigin` "" for every such
  // self-hoster, so `!appOrigin` was always true and every mutating
  // request to a non-public /api/v3/** route (account settings, logout,
  // 2FA management, session revocation, etc. -- everything reachable once
  // logged in) was rejected no matter the real Origin. (/api/v3/auth/login
  // itself is in PUBLIC_PATHS and so was never subject to this check, but
  // this is why so much else broke right alongside it on a self-hosted
  // deploy of the published image.)
  it("falls back to the request's own Host header when NEXT_PUBLIC_APP_URL was baked in empty (the published Docker image's default)", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
        headers: {
          origin: "https://sandbox.vulnradar.dev",
          host: "sandbox.vulnradar.dev",
        },
      }),
    );
    expect(res.status).not.toBe(403);
  });

  it("still blocks a genuinely cross-origin request even when NEXT_PUBLIC_APP_URL is unset", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
        headers: {
          origin: "https://evil.example.com",
          host: "sandbox.vulnradar.dev",
        },
      }),
    );
    expect(res.status).toBe(403);
  });

  it("prefers X-Forwarded-Host over Host when a proxy rewrites Host to an internal upstream name", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
        headers: {
          origin: "https://sandbox.vulnradar.dev",
          host: "internal-upstream:3000",
          "x-forwarded-host": "sandbox.vulnradar.dev",
          "x-forwarded-proto": "https",
        },
      }),
    );
    expect(res.status).not.toBe(403);
  });
});

/**
 * AUDIT-013#dup-04: the documented 1 MiB body cap lived only inside
 * parseBody, which 54 of the 73 body-reading routes never call, so for those
 * routes there was no cap at all and no backstop under them (the App Router
 * has no default body limit). Enforcing it here makes it a property of the
 * API rather than of one helper.
 */
describe("middleware: request body size cap", () => {
  const overLimit = String(1 * 1024 * 1024 + 1);

  it("rejects an oversized POST body with 413 before the CSRF check runs", () => {
    // No Origin header, so this request would otherwise be a 403: proving it
    // is a 413 proves the cap runs first and applies to every API route
    // regardless of how it authenticates.
    const res = middleware(
      makeRequest("/api/v3/scan", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
        headers: { "content-length": overLimit },
      }),
    );
    expect(res.status).toBe(413);
  });

  it("rejects an oversized body on a route that never calls parseBody", () => {
    const res = middleware(
      makeRequest("/api/v3/account/unsubscribe", {
        method: "POST",
        headers: {
          "content-length": overLimit,
          origin: "https://vulnradar.dev",
        },
      }),
    );
    expect(res.status).toBe(413);
  });

  it("applies to PUT, PATCH and DELETE as well as POST", () => {
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const res = middleware(
        makeRequest("/api/v3/history", {
          method,
          cookie: "vulnradar_session=abc123",
          headers: {
            "content-length": overLimit,
            origin: "https://vulnradar.dev",
          },
        }),
      );
      expect(res.status).toBe(413);
    }
  });

  it("still carries the security headers on the 413", () => {
    const res = middleware(
      makeRequest("/api/v3/scan", {
        method: "POST",
        headers: { "content-length": overLimit },
      }),
    );
    expect(res.headers.get("Content-Security-Policy")).toContain(
      "default-src 'self'",
    );
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("lets a body at exactly the limit through", () => {
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
        headers: {
          "content-length": String(1 * 1024 * 1024),
          origin: "https://vulnradar.dev",
        },
      }),
    );
    expect(res.status).not.toBe(413);
  });

  it("does not apply to GET, which carries no body", () => {
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "GET",
        cookie: "vulnradar_session=abc123",
        headers: { "content-length": overLimit },
      }),
    );
    expect(res.status).not.toBe(413);
  });

  it("does not apply outside /api/", () => {
    const res = middleware(
      makeRequest("/dashboard", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
        headers: { "content-length": overLimit },
      }),
    );
    expect(res.status).not.toBe(413);
  });
});

/**
 * AUDIT-012#obs-07: the per-request correlation id. Middleware is the only
 * place that sees every request, so it is where the id is minted; it then
 * has to cross into the Node runtime as a request header, because a
 * middleware AsyncLocalStorage is invisible to a route handler (different
 * runtime, different module instance). See lib/database/request-context.ts.
 */
describe("middleware: request correlation id", () => {
  /**
   * NextResponse.next({ request: { headers } }) does not mutate the incoming
   * Request. Next encodes the overridden request headers onto the response
   * as `x-middleware-request-<name>`, which the server then replays for the
   * route handler, so that is what proves the id was actually forwarded
   * rather than only echoed.
   */
  const forwarded = (res: Response) =>
    res.headers.get("x-middleware-request-x-request-id");

  it("echoes an x-request-id on the response", () => {
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("x-request-id")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it("forwards the same id to the route handler as a request header", () => {
    // A path that falls through to NextResponse.next rather than a redirect,
    // since only that carries forwarded request headers at all.
    const res = middleware(makeRequest("/landing"));
    expect(forwarded(res)).toBe(res.headers.get("x-request-id"));
  });

  it("generates a different id on every request", () => {
    const a = middleware(makeRequest("/landing")).headers.get("x-request-id");
    const b = middleware(makeRequest("/landing")).headers.get("x-request-id");
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
  });

  it("overwrites a client-supplied x-request-id instead of trusting it", () => {
    // The value is written verbatim into system_error_logs, an admin-facing
    // table. A caller that could choose it could plant arbitrary text there
    // or deliberately collide its request with somebody else's.
    const res = middleware(
      makeRequest("/landing", {
        headers: { "x-request-id": "attacker-chosen-value" },
      }),
    );
    expect(res.headers.get("x-request-id")).not.toBe("attacker-chosen-value");
    // The forwarded copy is the one a route handler reads, so it is the one
    // that has to be overwritten, not just the echoed response header.
    expect(forwarded(res)).toBe(res.headers.get("x-request-id"));
    expect(forwarded(res)).not.toBe("attacker-chosen-value");
  });

  it("carries the id on a redirect, which never reaches a route handler", () => {
    const res = middleware(makeRequest("/dashboard"));
    expect(res.status).toBe(307);
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("carries the id on the 413 an oversized body is rejected with", () => {
    const res = middleware(
      makeRequest("/api/v3/scan", {
        method: "POST",
        headers: { "content-length": String(64 * 1024 * 1024) },
      }),
    );
    expect(res.status).toBe(413);
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("carries the id on a CSRF rejection", () => {
    const res = middleware(
      makeRequest("/api/v3/history", {
        method: "POST",
        cookie: "vulnradar_session=abc123",
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(res.status).toBe(403);
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("still carries the id when DISABLE_CSP strips the security headers", () => {
    // A correlation id is not a security header. Turning CSP off to debug a
    // third-party embed must not also take away the thing that makes the
    // resulting errors findable.
    vi.stubEnv("DISABLE_CSP", "1");
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });
});

/**
 * MAINTENANCE_MODE, the environment break-glass half.
 *
 * The database-backed switch is enforced in app/layout.tsx via
 * lib/admin/service-state.ts, because middleware compiles to the Edge bundle
 * and cannot reach Postgres. This half is the one that still works when the
 * database is what went down: the situation that motivated the switch, where
 * the app cannot boot far enough to know it should be serving a maintenance
 * page at all.
 *
 * Two of these are lockout tests and one is a restart-loop test. They are the
 * reason the exempt list exists.
 */
describe("middleware: maintenance break-glass", () => {
  it("serves a 503 HTML page instead of the app", () => {
    vi.stubEnv("MAINTENANCE_MODE", "true");
    const res = middleware(makeRequest("/dashboard"));
    expect(res.status).toBe(503);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(res.headers.get("Retry-After")).toBe("300");
  });

  // The page an anonymous visitor gets, from the environment switch and from
  // the admin panel's, and the only one that can answer with the database
  // down. It had no way to /login, so a signed-out owner was stuck on it.
  it.each(LOCALES)("links to the staff sign-in page in %s", async (locale) => {
    vi.stubEnv("MAINTENANCE_MODE", "true");
    const res = middleware(
      makeRequest("/dashboard", { cookie: `${LOCALE_COOKIE}=${locale}` }),
    );
    const html = await res.text();
    const words = CATALOG[locale].errors;
    expect(html).toContain(`<html lang="${locale}">`);
    expect(html).toContain(`<h1`);
    expect(html).toContain(words.maintenanceTitle);
    expect(html).toMatch(
      new RegExp(`<a href="/login"[^>]*>${words.staffSignIn}</a>`),
    );
  });

  it("follows the browser's language when there is no cookie", async () => {
    vi.stubEnv("MAINTENANCE_MODE", "true");
    const res = middleware(
      makeRequest("/dashboard", {
        headers: { "accept-language": "ja,en;q=0.5" },
      }),
    );
    expect(await res.text()).toContain(CATALOG.ja.errors.staffSignIn);
  });

  it("answers API paths with JSON rather than an HTML page", () => {
    vi.stubEnv("MAINTENANCE_MODE", "true");
    const res = middleware(
      makeRequest("/api/v3/history", { cookie: "vulnradar_session=abc123" }),
    );
    expect(res.status).toBe(503);
    expect(res.headers.get("Content-Type")).toContain("application/json");
  });

  // An orchestrator that gets a 503 from its readiness probe restarts the
  // container, so a maintenance page covering this endpoint would put the
  // deployment into a restart loop for as long as maintenance lasted.
  it("leaves /api/v3/health reachable", () => {
    vi.stubEnv("MAINTENANCE_MODE", "true");
    expect(middleware(makeRequest("/api/v3/health")).status).not.toBe(503);
  });

  // Both of these are the route back in for the operator.
  it.each([
    ROUTES.LOGIN,
    "/api/v3/auth/login",
    "/admin",
    "/api/v3/admin",
    "/api/version",
    "/_next/static/chunks/main.js",
  ])("leaves %s reachable", (path) => {
    vi.stubEnv("MAINTENANCE_MODE", "true");
    expect(middleware(makeRequest(path)).status).not.toBe(503);
  });

  it("still applies the security headers to the maintenance response", () => {
    vi.stubEnv("MAINTENANCE_MODE", "true");
    const res = middleware(makeRequest("/dashboard"));
    expect(res.headers.get("Content-Security-Policy")).toBeTruthy();
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  // "1" is what an operator's fingers type; the registry's bool schema
  // accepts only "true"/"false", so getSetting("MAINTENANCE_MODE") would
  // ignore "1". A switch that half works is worse than one that does not, so
  // this file matches the registry exactly.
  it("ignores MAINTENANCE_MODE=1, matching the registry's bool parsing", () => {
    vi.stubEnv("MAINTENANCE_MODE", "1");
    expect(middleware(makeRequest("/dashboard")).status).not.toBe(503);
  });

  it("does nothing when the variable is unset", () => {
    vi.stubEnv("MAINTENANCE_MODE", "");
    expect(middleware(makeRequest("/landing")).status).not.toBe(503);
  });
});

describe("middleware: x-pathname forwarding", () => {
  // app/layout.tsx has no other way to read the path it is rendering, and the
  // database-backed maintenance gate needs it to keep /login exempt.
  it("forwards the request path to Server Components", () => {
    // With a session, so the request is passed through rather than redirected
    // to /login: a redirect carries no forwarded request headers.
    const res = middleware(
      makeRequest("/dashboard/settings", {
        cookie: "vulnradar_session=abc123",
      }),
    );
    expect(res.headers.get("x-middleware-request-x-pathname")).toBe(
      "/dashboard/settings",
    );
  });

  it("forwards the trailing-slash-normalized form", () => {
    const res = middleware(makeRequest("/landing"));
    expect(res.headers.get("x-middleware-request-x-pathname")).toBe("/landing");
  });

  it("forwards the page's query, never one the client sent as a header", () => {
    const res = middleware(
      makeRequest("/history?scan=12", {
        cookie: "vulnradar_session=abc123",
        headers: { "x-search": "?scan=99" },
      }),
    );
    expect(res.headers.get("x-middleware-request-x-search")).toBe("?scan=12");
  });
});

/**
 * Next.js's server sets x-forwarded-proto to "http" on every direct plain-HTTP
 * request before middleware runs, so the fallback redirect applied to them all,
 * including the Docker HEALTHCHECK and compose's, which call
 * http://localhost:3000/api/v3/health from inside the container and followed
 * the 301 to an https port nothing listens on.
 */
describe("middleware: plain-HTTP redirect", () => {
  it("redirects a request that arrived over plain HTTP", () => {
    const res = middleware(
      makeRequest("/pricing", { headers: { "x-forwarded-proto": "http" } }),
    );
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toMatch(/^https:\/\//);
  });

  it("never redirects the health endpoint a container probe calls directly", () => {
    const res = middleware(
      makeRequest("/api/v3/health", {
        headers: { "x-forwarded-proto": "http" },
      }),
    );
    expect(res.status).not.toBe(301);
  });
});

/**
 * The matcher decides whether middleware runs at all, and the tests above call
 * middleware() directly, so none of them could notice it being skipped. It
 * used to exclude every path ending in an image suffix, API paths included:
 * PATCH /api/v3/support-tickets/12.png skipped the CSRF check, the body cap,
 * the auth gate and maintenance mode, and the handler still served it because
 * Number.parseInt("12.png") is 12. These cases evaluate the real exported
 * matcher with Next's own matcher implementation, then check what middleware
 * does with the paths it now receives.
 */
describe("middleware: matcher", () => {
  const imageSuffixes = ["svg", "png", "jpg", "jpeg", "gif", "webp"];
  const runsFor = (path: string) =>
    unstable_doesMiddlewareMatch({
      config,
      url: `https://vulnradar.dev${path}`,
    });

  it.each(imageSuffixes)("runs for an API path ending in .%s", (suffix) => {
    expect(runsFor(`/api/v3/support-tickets/12.${suffix}`)).toBe(true);
    expect(runsFor(`/api/v3/history/abc.${suffix}`)).toBe(true);
  });

  it("runs for the API prefixes the next layout will add", () => {
    expect(runsFor("/api/v4/scan/12.png")).toBe(true);
    expect(runsFor("/api/internal/support-tickets/12.png")).toBe(true);
  });

  it("still runs for pages and plain API paths", () => {
    expect(runsFor("/")).toBe(true);
    expect(runsFor("/pricing")).toBe(true);
    expect(runsFor("/api/v3/support-tickets/12")).toBe(true);
    expect(runsFor("/api/v3/health")).toBe(true);
  });

  it("still skips static assets and framework files", () => {
    expect(runsFor("/_next/static/chunks/main.js")).toBe(false);
    expect(runsFor("/_next/image")).toBe(false);
    expect(runsFor("/favicon.ico")).toBe(false);
    expect(runsFor("/logo.png")).toBe(false);
    expect(runsFor("/images/hero.webp")).toBe(false);
    expect(runsFor("/icons/shield.svg")).toBe(false);
    expect(runsFor("/brand/logo/vulnradar-logo-512x512.png")).toBe(false);
  });

  it("runs for the brand kit's ZIP, which is why /brand is a public path", () => {
    expect(runsFor("/brand/vulnradar-brand-kit.zip")).toBe(true);
  });

  it.each(imageSuffixes)(
    "enforces CSRF on a PATCH to an API path ending in .%s",
    (suffix) => {
      const res = middleware(
        makeRequest(`/api/v3/support-tickets/12.${suffix}`, {
          method: "PATCH",
          cookie: "vulnradar_session=abc123",
        }),
      );
      expect(res.status).toBe(403);
    },
  );

  it("lets the same image-suffix PATCH through once the Origin matches the app", () => {
    const res = middleware(
      makeRequest("/api/v3/support-tickets/12.png", {
        method: "PATCH",
        cookie: "vulnradar_session=abc123",
        headers: { origin: "https://vulnradar.dev" },
      }),
    );
    expect(res.status).not.toBe(403);
  });

  it.each(["png", "svg", "webp"])(
    "rejects an oversized body on an API path ending in .%s with 413",
    (suffix) => {
      const res = middleware(
        makeRequest(`/api/v3/support-tickets/12.${suffix}`, {
          method: "PATCH",
          cookie: "vulnradar_session=abc123",
          headers: {
            origin: "https://vulnradar.dev",
            "content-length": String(1 * 1024 * 1024 + 1),
          },
        }),
      );
      expect(res.status).toBe(413);
    },
  );

  it.each(["png", "svg", "webp"])(
    "gates a cookie-less request to an API path ending in .%s exactly as it gates the suffix-less path",
    async (suffix) => {
      const plain = middleware(makeRequest("/api/v3/support-tickets/12"));
      const suffixed = middleware(
        makeRequest(`/api/v3/support-tickets/12.${suffix}`),
      );
      expect(plain.status).toBe(401);
      expect(suffixed.status).toBe(plain.status);
      expect((await suffixed.json()).code).toBe((await plain.json()).code);
    },
  );

  it("answers an image-suffix API path with the maintenance JSON in break-glass mode", () => {
    vi.stubEnv("MAINTENANCE_MODE", "true");
    const res = middleware(
      makeRequest("/api/v3/support-tickets/12.png", {
        cookie: "vulnradar_session=abc123",
      }),
    );
    expect(res.status).toBe(503);
    expect(res.headers.get("Content-Type")).toContain("application/json");
  });
});

/**
 * Document-Policy: force-load-at-top stops Chromium from scrolling to the
 * fragment on load, so every #anchor deep link in the docs, the changelog and
 * the check pages opened at the top of the page. Neither copy of it may come
 * back.
 */
describe("middleware: no Document-Policy", () => {
  const nextConfigSource = readFileSync(
    fileURLToPath(new URL("../next.config.mjs", import.meta.url)),
    "utf8",
  );

  it("is not sent on a page or an API response", () => {
    for (const path of ["/landing", "/docs/api#errors", "/api/v3/health"]) {
      expect(middleware(makeRequest(path)).headers.get("Document-Policy")).toBe(
        null,
      );
    }
  });

  it("is not declared in next.config.mjs either", () => {
    const code = nextConfigSource.replace(/^\s*\/\/.*$/gm, "");
    expect(code).not.toMatch(/Document-Policy/i);
    expect(code).not.toMatch(/force-load-at-top/);
  });
});

/**
 * The two screenshot routes answer with image bytes and set their own
 * `default-src 'none'; sandbox`. Headers middleware sets on its response win
 * over a handler's (measured by the routing spike), so middleware sends that
 * same policy on exactly those paths: the page CSP, which allows scripts, has
 * no business on a response that is never meant to run as a document.
 */
describe("middleware: the screenshot routes keep their own CSP", () => {
  const SANDBOX = "default-src 'none'; sandbox";
  const read = (rel: string) =>
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

  it("is the policy both handlers declare", () => {
    for (const file of [
      "../lib/history/scan-screenshot.ts",
      "../app/api/internal/shared/[token]/screenshot/route.ts",
    ]) {
      expect(read(file)).toContain(`"Content-Security-Policy": "${SANDBOX}"`);
    }
  });

  it.each([
    "/api/v3/scan/screenshot/abc",
    "/api/v3/shared/tok/screenshot",
    "/api/internal/scan/screenshot/abc",
    "/api/internal/shared/tok/screenshot",
    "/api/v4/history/abc/screenshot",
  ])("sends it on %s", (path) => {
    const res = middleware(
      makeRequest(path, { cookie: "vulnradar_session=abc123" }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Security-Policy")).toBe(SANDBOX);
  });

  it("keeps the page policy on the neighbouring routes", () => {
    for (const path of [
      "/api/v3/history/abc/screenshot",
      "/api/v3/scan/screenshot",
      "/api/v3/shared/tok",
    ]) {
      const res = middleware(
        makeRequest(path, { cookie: "vulnradar_session=abc123" }),
      );
      expect(res.headers.get("Content-Security-Policy"), path).toContain(
        "script-src",
      );
    }
  });
});

/**
 * The admin panel's MAINTENANCE_MODE switch is enforced by app/layout.tsx,
 * which can only swap the page body: the response stayed 200 with each page's
 * own title, canonical and robots, so a crawl during maintenance indexed the
 * maintenance text as the real page. Middleware cannot read the registry (it
 * compiles to the edge), so it asks the app over loopback and keeps the answer
 * for a few seconds. A visitor with a session cookie still falls through to
 * the layout, which lets staff in.
 */
describe("middleware: registry maintenance for anonymous pages", () => {
  const HOUR = 60 * 60 * 1000;
  // A clock that only moves forward, well past anything the earlier tests
  // cached, so every step below is unambiguously stale or fresh.
  let clock = Date.now() + 24 * HOUR;
  let nowSpy: { mockRestore: () => void };

  function capture() {
    const pending: Promise<unknown>[] = [];
    const event = {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
    } as never;
    return { event, settle: () => Promise.all(pending) };
  }

  async function primeFlag(on: boolean) {
    configClient.mockImplementation(async () =>
      Response.json({ maintenance: on }),
    );
    clock += HOUR;
    const { event, settle } = capture();
    middleware(makeRequest("/pricing"), event);
    await settle();
    clock += 1;
  }

  beforeEach(() => {
    nowSpy = vi.spyOn(Date, "now").mockImplementation(() => clock);
  });

  afterEach(async () => {
    await primeFlag(false);
    nowSpy.mockRestore();
    configClient.mockImplementation(async () =>
      Response.json({ maintenance: false }),
    );
  });

  it("answers an anonymous page with 503 and Retry-After while the switch is on", async () => {
    await primeFlag(true);
    const res = middleware(makeRequest("/pricing"));
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("300");
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("lets a request with a session cookie through to the layout's staff check", async () => {
    await primeFlag(true);
    const res = middleware(
      makeRequest("/pricing", { cookie: "vulnradar_session=abc123" }),
    );
    expect(res.status).toBe(200);
  });

  it.each([ROUTES.LOGIN, "/robots.txt", "/security.txt", "/admin"])(
    "keeps %s reachable",
    async (path) => {
      await primeFlag(true);
      expect(middleware(makeRequest(path)).status).not.toBe(503);
    },
  );

  it("leaves API paths to their handlers", async () => {
    await primeFlag(true);
    expect(middleware(makeRequest("/api/v3/config/client")).status).toBe(200);
  });

  it("serves pages normally while the switch is off", async () => {
    await primeFlag(false);
    expect(middleware(makeRequest("/pricing")).status).toBe(200);
  });

  it("asks loopback with a fixed origin, never the request's Host", async () => {
    vi.stubEnv("PORT", "");
    clock += HOUR;
    configClient.mockClear();
    const { event, settle } = capture();
    middleware(
      makeRequest("/pricing", {
        headers: { host: "evil.example", "x-forwarded-host": "evil.example" },
      }),
      event,
    );
    await settle();
    expect(configClient).toHaveBeenCalledTimes(1);
    const url = new URL(String(configClient.mock.calls[0][0]));
    expect(url.origin).toBe("http://127.0.0.1:3000");
    expect(url.pathname).toBe("/api/internal/config/client");
  });

  it("asks at most once per window and treats a failed answer as off", async () => {
    await primeFlag(true);
    configClient.mockImplementation(async () => {
      throw new Error("connection refused");
    });
    configClient.mockClear();
    clock += HOUR;
    const { event, settle } = capture();
    middleware(makeRequest("/pricing"), event);
    middleware(makeRequest("/docs"), event);
    await settle();
    expect(configClient).toHaveBeenCalledTimes(1);
    clock += 1;
    expect(middleware(makeRequest("/pricing")).status).toBe(200);
    expect(configClient).toHaveBeenCalledTimes(1);
  });
});

/**
 * Over HTTPS the session cookie is __Host-vulnradar_session. Without the
 * prefix a taken-over or hostile sibling subdomain could set vulnradar_session
 * for the parent domain and sign a visitor into the attacker's session. 4.0.0
 * signs everyone out once rather than reading the old name for a release,
 * because a reader that falls back to it keeps that hole open.
 */
describe("middleware: the session cookie over HTTPS", () => {
  const secure = () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "");
  };
  const setCookieFor = (res: Response, name: string) =>
    res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));

  it("treats a request carrying only the plain cookie as signed out", () => {
    secure();
    const page = middleware(
      makeRequest("/history", { cookie: "vulnradar_session=planted" }),
    );
    expect(page.headers.get("location")).toContain("/login");

    const api = middleware(
      makeRequest("/api/v3/history", { cookie: "vulnradar_session=planted" }),
    );
    expect(api.status).toBe(401);
  });

  it("expires the plain cookie on the response that saw it", () => {
    secure();
    const res = middleware(
      makeRequest("/history", { cookie: "vulnradar_session=planted" }),
    );
    const cleared = setCookieFor(res, "vulnradar_session");
    expect(cleared).toMatch(/^vulnradar_session=;/);
    expect(cleared).toContain("Path=/");
    expect(cleared).toContain("Max-Age=0");
    expect(cleared).toContain("Secure");
  });

  it("expires a plain parked admin cookie too", () => {
    secure();
    const res = middleware(
      makeRequest("/landing", { cookie: "imp_return_session=planted" }),
    );
    expect(setCookieFor(res, "imp_return_session")).toMatch(
      /^imp_return_session=;.*Max-Age=0/,
    );
  });

  it("passes a request carrying the prefixed cookie", () => {
    secure();
    const page = middleware(
      makeRequest("/history", { cookie: "__Host-vulnradar_session=abc123" }),
    );
    expect(page.headers.get("location")).toBeNull();
    const api = middleware(
      makeRequest("/api/v3/history", {
        cookie: "__Host-vulnradar_session=abc123",
      }),
    );
    expect(api.status).not.toBe(401);
    expect(api.headers.getSetCookie()).toEqual([]);
  });

  it("expires only the plain cookie when both are present", () => {
    secure();
    const res = middleware(
      makeRequest("/history", {
        cookie: "vulnradar_session=planted; __Host-vulnradar_session=abc123",
      }),
    );
    expect(res.headers.get("location")).toBeNull();
    const setCookies = res.headers.getSetCookie();
    expect(setCookies).toHaveLength(1);
    expect(setCookies[0]).toMatch(/^vulnradar_session=;/);
  });

  // ALLOW_INSECURE_HTTP=1 and development run without TLS, where a browser
  // would drop a Secure cookie, so the plain name is the session cookie there.
  it("keeps the plain name as the session cookie without HTTPS", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "1");
    const res = middleware(
      makeRequest("/history", { cookie: "vulnradar_session=abc123" }),
    );
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

/**
 * SECURITY_ALLOW_NON_BROWSER_API=1 turns the CSRF check off for curl-based
 * testing, and only outside production. The only guard on the production
 * half used to be a source regex that `&&` changed to `||` would still
 * satisfy, which would have turned CSRF off in production for anyone who had
 * copied the variable into their environment.
 */
describe("middleware: the non-browser CSRF bypass is development only", () => {
  const originlessWrite = () =>
    makeRequest("/api/v3/history", {
      method: "POST",
      cookie: "vulnradar_session=abc123; __Host-vulnradar_session=abc123",
    });

  it("still refuses a write with no Origin in production", async () => {
    vi.stubEnv("SECURITY_ALLOW_NON_BROWSER_API", "1");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "");
    const res = middleware(originlessWrite());
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("CSRF_REJECTED");
  });

  it("lets the same write past the CSRF step outside production", () => {
    vi.stubEnv("SECURITY_ALLOW_NON_BROWSER_API", "1");
    vi.stubEnv("NODE_ENV", "test");
    expect(middleware(originlessWrite()).status).not.toBe(403);
  });

  it("refuses it outside production when the variable is unset", async () => {
    vi.stubEnv("SECURITY_ALLOW_NON_BROWSER_API", "");
    vi.stubEnv("NODE_ENV", "test");
    const res = middleware(originlessWrite());
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("CSRF_REJECTED");
  });
});

// Nothing here toggles the version list: these run against the configuration
// the release ships, in which /api/v4 is served.
describe("middleware: API v4 is live", () => {
  const BEARER = { authorization: "Bearer vr_live_probe" };
  const marker = (res: Response) =>
    res.headers.get("x-middleware-request-x-vr-api-version");

  it("lets a keyed v4 request through to its route, marked v4", () => {
    const res = middleware(makeRequest("/api/v4/history", { headers: BEARER }));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(marker(res)).toBe("v4");
  });

  it("no longer answers /api/v4 with UNSUPPORTED_API_VERSION", async () => {
    const res = middleware(
      makeRequest("/api/v4/finding-types", { headers: BEARER }),
    );
    expect(res.status).toBe(200);
  });

  it("asks a credential-less v4 call for a key, in JSON", async () => {
    const res = middleware(makeRequest("/api/v4/history"));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(
      'Bearer realm="VulnRadar"',
    );
    expect((await res.json()).code).toBe("UNAUTHENTICATED");
  });

  it("still marks the v3 alias of a v4 operation as v3", () => {
    const res = middleware(makeRequest("/api/v3/history", { headers: BEARER }));
    expect(res.headers.get("x-middleware-rewrite")).toContain(
      "/api/v4/history",
    );
    expect(marker(res)).toBe("v3");
  });

  it("still answers a version nobody serves with UNSUPPORTED_API_VERSION", async () => {
    const res = middleware(makeRequest("/api/v5/history", { headers: BEARER }));
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe("UNSUPPORTED_API_VERSION");
  });
});
