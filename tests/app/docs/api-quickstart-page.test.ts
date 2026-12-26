import { describe, it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/api/quickstart",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) =>
    createElement("a", { href }, children as never),
}));

import { plainCode } from "@/tests/components/docs/_plain-code";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { ERROR_CODES } from "@/lib/api/error-codes";
import { SCANNING } from "@/lib/config/constants";
import ApiQuickstartPage from "@/app/docs/api/quickstart/page";

const source = readFileSync("app/docs/api/quickstart/page.tsx", "utf8");
const html = renderToStaticMarkup(createElement(ApiQuickstartPage));
const text = plainCode(html)
  .replace(/<[^>]+>/g, " ")
  .replace(/&quot;/g, '"')
  .replace(/&#x27;/g, "'")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");

/** One language's script, as the page renders it, up to its closing backtick. */
function script(name: "CURL_SCRIPT" | "JS_SCRIPT" | "PYTHON_SCRIPT"): string {
  const start = source.indexOf(`const ${name}`);
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf("`;", start);
  return source.slice(start, end);
}

describe("/docs/api/quickstart", () => {
  const entry = DOCS_PAGES.find((page) => page.href === "/docs/api/quickstart");

  it("is a registered quickstart with the six sections of the template", () => {
    expect(entry?.template).toBe("quickstart");
    expect(entry?.label).toBe("API quickstart");
    expect(entry?.toc.map((item) => item.id)).toEqual([
      "before",
      "steps",
      "check",
      "problems",
      "before-you-ship",
      "next",
    ]);
    for (const item of entry!.toc) {
      expect(html, item.id).toContain(`id="${item.id}"`);
    }
    expect(source).toContain('title="API quickstart"');
  });

  it("offers curl, JavaScript and Python in the shared language tab group", () => {
    expect(source).toContain('group="lang"');
    for (const label of ["curl", "JavaScript", "Python"]) {
      expect(html).toContain(`>${label}</button>`);
    }
  });

  it("creates the key through the UI path, never a typed one", () => {
    expect(source).toContain('<DocsUiPath to="profile.developer.apiKeys" />');
    expect(source).not.toMatch(/Profile\s*(&gt;|>)\s*[A-Z]/);
    expect(text).toContain("Create a key");
    expect(text).toContain("Create key");
  });

  it("shows the v4 create answer: a 32 character id, pending, no numeric scanId", () => {
    const id = source.match(/const SCAN_ID = "([0-9a-f]+)"/)?.[1];
    expect(id).toHaveLength(32);
    expect(text).toContain('"status": "pending"');
    expect(text).toContain("Response, 202 Accepted");
    expect(source).not.toMatch(/scanId/);
    expect(script("CURL_SCRIPT")).toContain("jq -r .id <<<");
  });

  it("polls every 2 to 5 seconds, at no quota cost", () => {
    expect(text).toContain("every 2 to 5 seconds");
    expect(text).toContain(
      "Polling costs nothing from your daily scans or the key's request budget",
    );
  });

  it("stops at the scan timeout in every language", () => {
    const seconds = String(SCANNING.TIMEOUT_SECONDS);
    expect(script("CURL_SCRIPT")).toContain("deadline=$((SECONDS + ${SCANNING");
    expect(script("JS_SCRIPT")).toContain("SCANNING.TIMEOUT_SECONDS * 1000");
    expect(script("PYTHON_SCRIPT")).toContain("${SCANNING.TIMEOUT_SECONDS}");
    expect(text).toContain(`give up at the ${seconds} second scan timeout`);
  });

  it("checks every response and honours Retry-After", () => {
    const js = script("JS_SCRIPT");
    expect(js).toContain("if (!started.ok) throw");
    expect(js).toContain("if (!res.ok) throw");
    expect(js).toContain("Retry-After");
    expect(js).not.toContain("for (;;)");

    const py = script("PYTHON_SCRIPT");
    expect(py).toContain("import requests");
    expect(py).toContain("Retry-After");
    expect(py.match(/timeout=30/g)).toHaveLength(2);
    expect(py).not.toContain("from vulnradar");

    const curl = script("CURL_SCRIPT");
    expect(curl).toContain("--fail-with-body");
    expect(curl).toContain('--retry 5 --max-time 30 "$BASE/scan/status/');
    expect(curl).toContain('[ "$status" = completed ] || {');
  });

  it("reads a failed scan from errorMessage, as the status answers it", () => {
    for (const name of ["CURL_SCRIPT", "JS_SCRIPT", "PYTHON_SCRIPT"] as const) {
      expect(script(name), name).toContain("errorMessage");
    }
    expect(text).toContain("a 200 whose status is failed");
  });

  it("names three real errors with the codes the API sends", () => {
    for (const [code, status] of [
      ["INVALID_API_KEY", 401],
      ["SCAN_NOT_FOUND", 404],
      ["INVALID_ID", 400],
      ["UNAUTHENTICATED", 401],
    ] as const) {
      expect(ERROR_CODES[code].statuses).toContain(status);
      expect(text).toContain(code);
    }
    expect(text).toContain("429, with a Retry-After header");
    expect(html).toContain('href="/docs/api/errors"');
  });

  it("carries the best practices, with the webhook tip corrected", () => {
    expect(text).toContain("Join on the part before --");
    expect(text).toContain(
      "Webhooks do not fire for failed, cancelled or timed-out scans",
    );
    expect(text).not.toContain("Polling /history burns quota");
  });

  it("sends the reader to the CI guide first", () => {
    const next = source.slice(source.indexOf('id="next"'));
    expect(next.indexOf('"/docs/ci"')).toBeGreaterThan(-1);
    expect(next.indexOf('"/docs/ci"')).toBeLessThan(
      next.indexOf('"/docs/api"'),
    );
    expect(DOCS_PAGES.some((page) => page.href === "/docs/ci")).toBe(true);
  });
});

/** The script as a reader copies it: the template literal, evaluated. */
function rendered(name: "CURL_SCRIPT" | "JS_SCRIPT" | "PYTHON_SCRIPT"): string {
  const body = script(name).slice(script(name).indexOf("= `") + 3);
  return new Function("SCANNING", "BASE", `return \`${body}\`;`)(
    SCANNING,
    "https://scanner.example/api/v4",
  ) as string;
}

describe("the three scripts parse", () => {
  const run = (cmd: string, args: string[], input: string) =>
    spawnSync(cmd, args, { input, encoding: "utf8" });

  it("curl: bash accepts the script", () => {
    const probe = spawnSync("bash", ["--version"]);
    if (probe.error) return;
    const result = run("bash", ["-n"], rendered("CURL_SCRIPT"));
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("JavaScript: compiles as a module body", () => {
    const AsyncFunction = Object.getPrototypeOf(async () => {})
      .constructor as new (...args: string[]) => unknown;
    expect(() => new AsyncFunction(rendered("JS_SCRIPT"))).not.toThrow();
  });

  it("Python: py_compile accepts the script", () => {
    const py = ["python3", "python"].find(
      (cmd) => !spawnSync(cmd, ["--version"]).error,
    );
    if (!py) return;
    const result = run(
      py,
      ["-c", "import sys; compile(sys.stdin.read(), 'quickstart', 'exec')"],
      rendered("PYTHON_SCRIPT"),
    );
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });
});
