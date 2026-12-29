/**
 * Wrong results the engine feedback export of 2026-12-23 pointed at. Each one
 * is held from both sides: the harmless page stays quiet, the real problem
 * next to it still reports.
 */
import { describe, expect, it } from "vitest";
import { detectors as clientSide } from "@/lib/scanner/checks/client-side";
import { detectors as code } from "@/lib/scanner/checks/code";
import { detectors as configuration } from "@/lib/scanner/checks/configuration";
import { detectors as content } from "@/lib/scanner/checks/content";
import { detectors as headers } from "@/lib/scanner/checks/headers";
import { detectors as vibe } from "@/lib/scanner/checks/vibe-code";

const URL_ = "https://shop.example.org/";
const all = {
  ...vibe,
  ...content,
  ...headers,
  ...configuration,
  ...code,
  ...clientSide,
};
const run = (id: string, body: string, h: HeadersInit = {}, url = URL_) =>
  all[id](url, new Headers(h), body);
const js = (source: string) => `<!DOCTYPE html><script>${source}</script>`;

const CASES: [id: string, quiet: string[], reports: string[]][] = [
  [
    "postmessage-no-origin-check",
    [
      js(
        `function onMsg(e){if(e.origin!=="https://pay.example.com")return;run(e.data)}${";pad()".repeat(400)};window.addEventListener("message",onMsg)`,
      ),
      js(
        `window.addEventListener("message",({origin,data})=>{if(origin!==OK)return;run(data)})`,
      ),
      js(
        `window.addEventListener("message",e=>{if(e.source!==frame.contentWindow)return;run(e.data)})`,
      ),
      js(`ws.addEventListener("message",e=>run(e.data))`),
      js(`navigator.serviceWorker.addEventListener("message",e=>run(e.data))`),
    ],
    [
      js(`window.addEventListener("message",e=>{run(e.data)})`),
      js(`addEventListener("message",e=>{run(e.data)})`),
      js(
        `function onMsg(e){run(e.data)}window.addEventListener("message",onMsg)`,
      ),
      js(`window.addEventListener("message",missing)`),
    ],
  ],
  [
    "vibe-http-not-https",
    [
      js(
        `ga.src=('https:'==document.location.protocol?'https://ssl':'http://www')+'.google-analytics.com/ga.js'`,
      ),
      js(`location.href="http://old.example.net/page"`),
    ],
    [
      js(`fetch("http://api.example.net/v1/items")`),
      js(`s.src="http://cdn.example.net/a.js"`),
    ],
  ],
  [
    "vibe-xss-via-innerhtml",
    [js(`el.innerHTML = DOMPurify.sanitize(userInput)`)],
    [js(`el.innerHTML = userInput`), js(`el.innerHTML=userInput`)],
  ],
  [
    "html-injection-patterns",
    [`<img src="" onerror="this.style.display='none'">`],
    [`<img src="x" onerror="this.a=1">`, `<img src="" onerror="alert(1)">`],
  ],
  [
    "insecure-crypto",
    [
      `<script nonce="r4nd0m">var ord = Math.random()</script>`,
      js(`if (Math.random() < 0.1) startSessionReplay()`),
    ],
    [
      js(`var token = Math.random()`),
      js(`const sessionId = Math.random().toString(36)`),
    ],
  ],
  [
    "unsafe-setattribute",
    [
      js(
        `a.setAttribute('href','https://twitter.com/intent/tweet?url='+encodeURIComponent(location.href))`,
      ),
    ],
    [
      js(`a.setAttribute('href',location.hash.slice(1))`),
      js(`f.setAttribute('src','https://cdn.example.net/'+location.hash)`),
    ],
  ],
  [
    "code-cookie-without-httponly",
    [
      js(
        `document.cookie="session=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/"`,
      ),
    ],
    [js(`document.cookie="session="+id+"; path=/"`)],
  ],
  [
    "sensitive-meta-tags",
    [`<meta name="shopify-checkout-api-token" content="abc123">`],
    [`<meta name="api-token" content="abc123">`],
  ],
  [
    "doctype-missing",
    [
      `<!-- a --><!-- b -->\n<!DOCTYPE html><html></html>`,
      `<?xml version="1.0"?>\n<!DOCTYPE html PUBLIC "x"><html></html>`,
      `{"error":"not found"}`,
      `Not found`,
    ],
    [
      `<!-- a --><html></html>`,
      `<!-- never closed <!DOCTYPE html>`,
      `<title>Home</title><p>No html tag at all`,
    ],
  ],
];

describe.each(CASES)("%s", (id, quiet, reports) => {
  it.each(quiet)("stays quiet on %s", (body) => {
    expect(run(id, body)).toBeNull();
  });
  it.each(reports)("still reports %s", (body) => {
    expect(run(id, body)).not.toBeNull();
  });
});

it("reads RateLimit-Policy as a rate limit header", () => {
  const api = "https://api.example.org/";
  const id = "ratelimit-policy-missing";
  expect(run(id, "{}", { "RateLimit-Policy": "100;w=900" }, api)).toBeNull();
  expect(run(id, "{}", {}, api)).not.toBeNull();
});
