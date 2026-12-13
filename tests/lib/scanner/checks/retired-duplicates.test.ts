/**
 * The duplicate checks retired in favour of the check that covers them
 * (owner decision D1). Each scenario here is a page or response the retired
 * check used to report on: the retired id must stay silent and the covering
 * check must say the true part of it.
 */
import { describe, expect, it } from "vitest";
import { runSyncChecks } from "@/lib/scanner/engine";
import { checkIdOf } from "@/lib/scanner/dedupe";
import { allCheckDefs } from "@/lib/scanner/registry";

const RETIRED = [
  "code-clickjack-x-frame-options",
  "mixed-content",
  "cors-reflected-origin-no-vary",
  "image-protocol-relative",
  "target-blank-no-noopener",
  "open-redirect",
  "sri-missing",
  "third-party-script-no-sri",
  "supply-chain-sri-external-script",
  "sri-stylesheet-missing",
];

const HTML = { "content-type": "text/html" };

function scan(
  url: string,
  body: string,
  headers: Record<string, string> = HTML,
) {
  const { findings } = runSyncChecks(url, new Headers(headers), body);
  const ids = new Map<string, (typeof findings)[number]>();
  for (const f of findings) {
    ids.set(checkIdOf(f), f);
    for (const also of f.alsoReportedBy ?? []) {
      if (!ids.has(also)) ids.set(also, f);
    }
  }
  return ids;
}

function expectNoRetired(ids: Map<string, unknown>) {
  expect(RETIRED.filter((id) => ids.has(id))).toEqual([]);
}

describe("retired duplicate checks never report", () => {
  it("on a page that used to trip every one of them", () => {
    const ids = scan(
      "https://example.com/",
      `<html><head>
        <link rel="stylesheet" href="https://cdn.other.com/a.css">
        <script src="https://cdn.jsdelivr.net/npm/lodash@4.17.21/lodash.min.js"></script>
        <script src="http://cdn.other.com/b.js"></script>
      </head><body>
        <img src="//cdn.other.com/logo.png">
        <a href="https://partner.example.net/" target="_blank">x</a>
        <a href="/go?next=https://evil.example/x">go</a>
      </body></html>`,
    );
    expectNoRetired(ids);
  });
});

describe("clickjacking", () => {
  it("is reported once, by clickjack-missing, when no header frames it", () => {
    const ids = scan("https://example.com/", "<html><body>x</body></html>");
    expect(ids.has("clickjack-missing")).toBe(true);
    expect(ids.has("code-clickjack-x-frame-options")).toBe(false);
  });

  it("still reports X-Frame-Options: ALLOWALL, through its own check", () => {
    const ids = scan("https://example.com/", "<html><body>x</body></html>", {
      ...HTML,
      "x-frame-options": "ALLOWALL",
    });
    expect(ids.has("x-frame-options-allowall")).toBe(true);
    expect(ids.has("code-clickjack-x-frame-options")).toBe(false);
  });
});

describe("mixed content", () => {
  it("reports an http script as active mixed content", () => {
    const ids = scan(
      "https://example.com/",
      `<html><body><script src="http://cdn.other.com/a.js"></script></body></html>`,
    );
    expect(ids.get("page-mixed-content-active")?.severity).toBe("high");
    expect(ids.has("mixed-content")).toBe(false);
  });

  it("reports an http image as passive, no longer as the high legacy finding", () => {
    const ids = scan(
      "https://example.com/",
      `<html><body><img src="http://img.other.com/a.png"></body></html>`,
    );
    expect(ids.has("page-mixed-content-passive")).toBe(true);
    expect(ids.get("page-mixed-content-passive")?.severity).not.toBe("high");
    expect(ids.has("page-mixed-content-active")).toBe(false);
    expect(ids.has("mixed-content")).toBe(false);
  });

  it("ignores a URL that only appears inside a script string", () => {
    const ids = scan(
      "https://example.com/",
      `<html><body><script>var s = '<img src="http://img.other.com/a.png">';</script></body></html>`,
    );
    expect(ids.has("page-mixed-content-passive")).toBe(false);
    expect(ids.has("mixed-content")).toBe(false);
  });

  it("does not call a protocol-relative image on an https page a finding", () => {
    const ids = scan(
      "https://example.com/",
      `<html><body><img src="//cdn.other.com/logo.png"></body></html>`,
    );
    expect(ids.has("page-mixed-content-passive")).toBe(false);
    expect(ids.has("image-protocol-relative")).toBe(false);
  });
});

describe("window.opener", () => {
  const page = (anchor: string) => `<html><body>${anchor}</body></html>`;

  it("is silent for a plain target=_blank, which every current browser isolates", () => {
    const ids = scan(
      "https://example.com/",
      page(`<a href="https://partner.example.net/" target="_blank">x</a>`),
    );
    expect(ids.has("page-anchor-target-blank-no-noopener")).toBe(false);
    expect(ids.has("target-blank-no-noopener")).toBe(false);
  });

  it("reports rel=opener and a named target through the one anchor check", () => {
    for (const anchor of [
      `<a href="https://partner.example.net/" target="_blank" rel="opener">x</a>`,
      `<a href="https://partner.example.net/" target="help">x</a>`,
    ]) {
      const ids = scan("https://example.com/", page(anchor));
      expect(ids.has("page-anchor-target-blank-no-noopener")).toBe(true);
      expect(ids.has("target-blank-no-noopener")).toBe(false);
    }
  });
});

describe("open redirect", () => {
  it("reports a redirect-shaped parameter through the page check only", () => {
    const ids = scan(
      "https://example.com/",
      `<html><body><a href="/go?redirect=https://evil.example/x">go</a></body></html>`,
    );
    expect(ids.has("page-open-redirect-param-shape")).toBe(true);
    expect(ids.has("open-redirect")).toBe(false);
  });

  it("does not report an oEmbed or image-proxy url parameter that names the same site", () => {
    const ids = scan(
      "https://example.com/",
      `<html><body><a href="/_next/image?url=https%3A%2F%2Fexample.com%2Fa.webp">x</a></body></html>`,
    );
    expect(ids.has("page-open-redirect-param-shape")).toBe(false);
    expect(ids.has("open-redirect")).toBe(false);
  });
});

describe("Subresource Integrity", () => {
  const scripts = (...srcs: string[]) =>
    `<html><body>${srcs.map((s) => `<script src="${s}"></script>`).join("")}</body></html>`;

  it("reports a pinned library CDN script at medium and names its URL", () => {
    const ids = scan(
      "https://example.com/",
      scripts("https://cdn.jsdelivr.net/npm/lodash@4.17.21/lodash.min.js"),
    );
    const f = ids.get("page-script-missing-sri");
    expect(f?.severity).toBe("medium");
    expect(f?.evidence).toContain(
      "https://cdn.jsdelivr.net/npm/lodash@4.17.21/lodash.min.js",
    );
    for (const id of [
      "sri-missing",
      "third-party-script-no-sri",
      "supply-chain-sri-external-script",
    ]) {
      expect(ids.has(id)).toBe(false);
    }
  });

  it("reports an unknown vendor script at low", () => {
    const ids = scan(
      "https://example.com/",
      scripts("https://widgets.some-vendor.io/embed.js"),
    );
    expect(ids.get("page-script-missing-sri")?.severity).toBe("low");
  });

  it("names three script URLs and counts the rest", () => {
    const ids = scan(
      "https://example.com/",
      scripts(
        ...[1, 2, 3, 4, 5].map((n) => `https://v${n}.some-vendor.io/a.js`),
      ),
    );
    const evidence = ids.get("page-script-missing-sri")?.evidence ?? "";
    expect(evidence).toContain("https://v3.some-vendor.io/a.js");
    expect(evidence).not.toContain("https://v4.some-vendor.io/a.js");
    expect(evidence).toContain("and 2 more");
  });

  it("reports a stylesheet through its own check, once", () => {
    const ids = scan(
      "https://example.com/",
      `<html><head><link rel="stylesheet" href="https://cdn.other.com/a.css"></head><body>x</body></html>`,
    );
    expect(ids.has("page-stylesheet-missing-sri")).toBe(true);
    expect(ids.has("sri-stylesheet-missing")).toBe(false);
  });
});

describe("vibe-no-rate-limit keeps its id, demoted", () => {
  it("is rated low and fires only on the page's own script", () => {
    const def = allCheckDefs.find((d) => d.id === "vibe-no-rate-limit");
    expect(def?.severity).toBe("low");

    const own = scan(
      "https://example.com/",
      `<html><body><script>function loginHandler(req) { return ok(req); }</script></body></html>`,
    );
    expect(own.get("vibe-no-rate-limit")?.severity).toBe("low");

    const prose = scan(
      "https://example.com/",
      `<html><body><p>Our login handler is documented below.</p><script>var a = 1;</script></body></html>`,
    );
    expect(prose.has("vibe-no-rate-limit")).toBe(false);
  });
});
