/** Keys in the site's own script files, which the page checks never see. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockSafeFetch } = vi.hoisted(() => ({ mockSafeFetch: vi.fn() }));
vi.mock("@/lib/scanner/safe-fetch", () => ({ safeFetch: mockSafeFetch }));

import {
  MAX_SCRIPT_FILES,
  findScriptSecrets,
  ownScriptUrls,
  readsScriptFiles,
  withoutKnownIds,
} from "@/lib/scanner/script-secrets";

const PAGE = "https://shop.example/app/";
// Joined here so no scanner takes the test file for a leak.
const GITHUB = ["ghp", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_");
const FIREBASE = ["AI", "zaSyB1c2D3e4F5g6H7i8J9k0L1m2N3o4P5q6R"].join("");

const js = (code: string, init: ResponseInit = {}) =>
  new Response(code, {
    status: 200,
    headers: { "content-type": "application/javascript" },
    ...init,
  });

beforeEach(() => mockSafeFetch.mockReset());

describe("ownScriptUrls", () => {
  it("lists the page's own scripts once, resolved, and nobody else's", () => {
    expect(
      ownScriptUrls(
        PAGE,
        `<script src="main.js"></script><script type=module src='/v.js?a=1&amp;b=2'></script>
         <script src="/v.js?a=1&b=2#x"></script><link rel="modulepreload" href="/chunk.js">
         <link rel="stylesheet" href="/a.css"><script>inline()</script>
         <script src="https://cdn.other.example/x.js"></script>
         <script src="https://shop.example:8443/y.js"></script>
         <script src="data:text/javascript,1"></script><script src="http://["></script>`,
      ),
    ).toEqual([
      "https://shop.example/app/main.js",
      "https://shop.example/v.js?a=1&b=2",
      "https://shop.example/chunk.js",
    ]);
  });

  it("stays fast on a page built to slow it down", () => {
    const start = performance.now();
    ownScriptUrls(PAGE, `<script a="`.repeat(90_000));
    ownScriptUrls(PAGE, "<script ".repeat(120_000));
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

describe("findScriptSecrets", () => {
  it("reports a key, names the file, and keeps the id when the file is renamed", async () => {
    mockSafeFetch.mockImplementation(async () => js(`const t="${GITHUB}";`));
    const [one, ...rest] = await findScriptSecrets(
      PAGE,
      PAGE,
      `<script src="/a.1f.js"></script>`,
    );
    expect(rest).toEqual([]);
    expect(one!.id).toMatch(/^secret-github-pat-/);
    expect(one!.evidence).toContain("https://shop.example/a.1f.js");
    expect(one!.evidence).not.toContain(GITHUB);
    const [again] = await findScriptSecrets(
      PAGE,
      PAGE,
      `<script src="/a.2e.js"></script>`,
    );
    expect(again!.id).toBe(one!.id);
    expect(mockSafeFetch.mock.calls[0]![2]).toEqual(["shop.example"]);
  });

  it("says nothing about keys made for the browser, or an app shell served for a missing file", async () => {
    mockSafeFetch.mockResolvedValueOnce(js(`init({apiKey:"${FIREBASE}"})`));
    mockSafeFetch.mockResolvedValueOnce(
      js(`<html>${GITHUB}</html>`, {
        headers: { "content-type": "text/html" },
      }),
    );
    expect(
      await findScriptSecrets(
        PAGE,
        PAGE,
        `<script src="/a.js"></script><script src="/gone.js"></script>`,
      ),
    ).toEqual([]);
  });

  it("reads a limited number of files, each once in a crawl, and stops when the site limits it", async () => {
    mockSafeFetch.mockImplementation(async () => js("1"));
    const many = Array.from(
      { length: MAX_SCRIPT_FILES + 15 },
      (_, i) => `<script src="/${i}.js"></script>`,
    ).join("");
    const alreadyRead = new Set<string>();
    await findScriptSecrets(PAGE, PAGE, many, { alreadyRead });
    expect(mockSafeFetch).toHaveBeenCalledTimes(MAX_SCRIPT_FILES);
    await findScriptSecrets(PAGE, PAGE, many, { alreadyRead });
    expect(mockSafeFetch).toHaveBeenCalledTimes(MAX_SCRIPT_FILES + 15);

    mockSafeFetch.mockReset();
    mockSafeFetch.mockImplementation(async () => js("", { status: 429 }));
    await findScriptSecrets(PAGE, PAGE, many);
    expect(mockSafeFetch.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("carries on when one file cannot be fetched", async () => {
    mockSafeFetch.mockRejectedValueOnce(new Error("timeout"));
    mockSafeFetch.mockResolvedValueOnce(js(`k="${GITHUB}"`));
    expect(
      await findScriptSecrets(
        PAGE,
        PAGE,
        `<script src="/a.js"></script><script src="/b.js"></script>`,
      ),
    ).toHaveLength(1);
  });
});

it("runs only on a page that was served, and only when secrets were asked for", () => {
  const page = {
    status: 200,
    contentType: "text/html",
    verdict: { kind: "page" },
  } as Parameters<typeof readsScriptFiles>[1];
  expect(readsScriptFiles(null, page)).toBe(true);
  expect(readsScriptFiles(["secrets-extended"], page)).toBe(true);
  expect(readsScriptFiles(["headers"], page)).toBe(false);
  expect(readsScriptFiles(null, undefined)).toBe(false);
  expect(
    readsScriptFiles(null, { ...page!, contentType: "application/json" }),
  ).toBe(false);
});

it("lets the page's own copy of a finding win", () => {
  const f = (id: string) =>
    ({ id }) as Parameters<typeof withoutKnownIds>[0][0];
  expect(withoutKnownIds([f("a"), f("b")], [f("a")])).toEqual([f("b")]);
});
