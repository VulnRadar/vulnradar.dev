/**
 * Client-side detectors.
 *
 * Checks for JavaScript-level security issues in the response body:
 * unsafe DOM sinks, dangerous APIs, third-party script risks, and
 * client-side sensitive data exposure.
 */

import {
  escapeRegExp,
  extractScriptContents,
  getEffectiveCsp,
  getHeader,
  isPlausibleCredentialValue,
  readsAsWords,
  withDocBlocksStripped,
  withProseStripped,
  type EvidenceFn as DetectFn,
} from "../_helpers";
import { directivesFor, hasNonceOrHash } from "./_csp-shape";
import {
  SIZE_ONLY,
  assignmentsOf,
  callsTo,
  GLOBAL_EVAL,
  isComputed,
  isPage,
  isLiteralArgument,
  isServerCode,
  rawVueBinding,
  withoutStrings,
} from "./_sinks";
import { opensAnyAddress, opensPickedAddress } from "./code";
import { openTags } from "./_tag-scan";

// Example/test credentials a vendor publishes in its own docs and that get
// copied verbatim into countless tutorials and demo pages -- permanently
// inert, never wired to a real account. Same principle as
// KNOWN_TEST_CARD_NUMBERS in secrets-extended.ts.
const KNOWN_TEST_API_KEYS = new Set([
  "sk_test_4eC39HqLyjWDarjtT1zdp7dc", // Stripe's own docs example secret key
]);

function isPlausibleApiKeyValue(value: string): boolean {
  if (KNOWN_TEST_API_KEYS.has(value)) return false;
  if (/^(?:x+|0+)$/i.test(value)) return false;
  if (
    /^(?:test|example|sample|dummy|placeholder|your[_-]?api[_-]?key)/i.test(
      value,
    )
  )
    return false;
  return true;
}

/** Sends the page to an address, by assignment or by a call. */
const NAVIGATES =
  /(?<![\w$.])(?:(?:window|document|self|top|parent|globalThis)\.location(?:\.href)?\s*=(?!=)|location\.href\s*=(?!=)|(?:(?:window|document|self|top|parent|globalThis)\.)?location\.(?:assign|replace)\s*\(|(?:window\.)?navigation\.navigate\s*\()/g;

/** An `if` about what the signed-in person may do. */
const ASKS_FOR_A_ROLE =
  /\bif\s{0,5}\((?=[^;{}]{0,200}\b(?:user|currentUser|session)\??\.(?:roles?|isAdmin|permissions?)\b)/gi;
const SHOWS_OR_HIDES =
  /\.style\.(?:display|visibility)|\.hidden\s{0,5}=(?!=)|\.classList\.(?:add|remove|toggle)\s{0,5}\(\s{0,5}["'](?:is-)?(?:hidden|hide|d-none|invisible)["']/i;

/** Text ending in `ws.`, `serviceWorker.` and the like, before a listener. */
const NON_WINDOW_MESSAGE_TARGET =
  /(?:^|[^\w$])(?:ws|(?:web)?socket|sse|es|eventSource|(?:service|shared)?worker|port\d?|channel|bc|broadcastChannel)\s*\??\.\s*$/i;

/**
 * core-js's setImmediate, in most polyfill bundles: the page posts a number to
 * itself and the listener runs its own queue entry, so a message from outside
 * can only name a task the page had queued anyway.
 */
const SET_IMMEDIATE_POLYFILL =
  /\.importScripts\s{0,3}\)?\s{0,40}&&[^;]{0,120}(?:["']file:["']\s{0,3}!==|!==\s{0,3}["']file:["'])/;

/** `event.origin`, a destructured `{ origin }`, or a compared `event.source`. */
const CHECKS_MESSAGE_SENDER =
  /\w\.origin\b|\{[^{}]{0,200}\borigin\b[^{}]{0,200}\}\s*\)|\w\.source\s*[!=]==?/;

/**
 * The start of the function a listener names, `addEventListener("message", fn)`,
 * or null when the handler is inline or is not defined on this page.
 */
function namedHandler(body: string, afterComma: string): string | null {
  const name = /^\s*([\w$]{1,60})\s*[,)]/.exec(afterComma)?.[1];
  if (!name) return null;
  const id = escapeRegExp(name);
  const at = body.search(
    new RegExp(
      `(?:function\\s+${id}\\s*\\(|(?:^|[^\\w$.])${id}\\s*=\\s*(?:async\\s*)?(?:function\\b|\\(|[\\w$]+\\s*=>))`,
    ),
  );
  return at === -1 ? null : body.slice(at, at + 2000);
}

/** Whether a message is the same for every visitor, so no reader learns anything. */
function isFixedMessage(message: string): boolean {
  return !/[A-Za-z_$]/.test(
    withoutStrings(message)
      .replace(/[\w$]+\s*:/g, "")
      .replace(/\b(?:JSON\.stringify|true|false|null|undefined)\b/g, ""),
  );
}

const rawDetectors: Record<string, DetectFn> = {
  "cs-csp-unsafe-inline-script": (_url, headers) => {
    const csp = getHeader(headers, "content-security-policy");
    if (!csp) return null;
    // script-src falls back to default-src per CSP fallback rules when absent —
    // but NOT to unrelated directives like style-src or img-src, which have no
    // bearing on whether inline scripts execute.
    const scriptSrc =
      csp.match(/script-src[^;]*/i)?.[0] ?? csp.match(/default-src[^;]*/i)?.[0];
    // With a nonce or hash present the browser ignores 'unsafe-inline'; it is
    // the fallback for browsers without nonce support. csp-unsafe-inline-script
    // makes the same call.
    if (
      scriptSrc &&
      /'unsafe-inline'/.test(scriptSrc) &&
      !hasNonceOrHash(scriptSrc)
    ) {
      return "CSP script-src includes 'unsafe-inline'. Inline script injection will execute despite the CSP.";
    }
    return null;
  },

  "csp-unsafe-eval-script": (_url, headers, body) => {
    const csp = getEffectiveCsp(headers, body);
    if (!csp) return null;
    if (
      directivesFor(csp, "script-src").some((d) => /'unsafe-eval'/i.test(d))
    ) {
      return "CSP includes 'unsafe-eval': eval(), Function(), and setTimeout(string) are permitted.";
    }
    return null;
  },

  "postmessage-no-origin-check": (_url, _headers, body) => {
    // Scope the .origin check to each message-listener handler body, not the
    // whole document: an unrelated `location.origin` elsewhere on the page must
    // not suppress a genuinely unchecked handler. Capture a bounded window of
    // text following each addEventListener("message", ...) call as the handler.
    const listenerPattern =
      /addEventListener\s*\(\s*["']message["']\s*,([\s\S]{0,2000})/gi;
    let m: RegExpExecArray | null;
    // shortcut: a listener past the 100th is not read, raise it if a page needs it.
    for (let n = 0; n < 100; n++) {
      if ((m = listenerPattern.exec(body)) === null) break;
      // Sockets, workers and channels raise "message" too, from no other page.
      const receiver = body.slice(Math.max(0, m.index - 40), m.index);
      if (NON_WINDOW_MESSAGE_TARGET.test(receiver)) continue;
      const name = /([\w$]{1,60})\s*\??\.\s*$/.exec(receiver)?.[1];
      // `node ? w.on("message", f) : w.addEventListener("message", f)` is a
      // worker: a window has no .on().
      if (
        name &&
        /([\w$]{1,60})\.on\(\s*["']message["'][^()]{0,30}\)\s*:\s*[\w$]{1,60}\.$/.exec(
          body.slice(Math.max(0, m.index - 160), m.index),
        )?.[1] === name
      )
        continue;
      // A minified name says nothing, but what it was made as does.
      if (
        name &&
        new RegExp(
          // A window has no binaryType, and never opens or closes.
          `(?<![\\w$.])${escapeRegExp(name)}(?:\\s*=\\s*new\\s+(?:WebSocket|EventSource|BroadcastChannel|(?:Shared)?Worker)\\b|\\.binaryType\\b|\\.addEventListener\\(\\s*["'](?:open|close)["'])`,
        ).test(body)
      )
        continue;
      const guard = body.slice(Math.max(0, m.index - 400), m.index);
      if (SET_IMMEDIATE_POLYFILL.test(guard)) continue;
      const handlerRegion = namedHandler(body, m[1]) ?? m[1];
      // Match any identifier's .origin access, not just the literal names
      // "event"/"message" — handlers commonly name the param e, evt, ev, msg, etc.
      if (!CHECKS_MESSAGE_SENDER.test(handlerRegion)) {
        return "postMessage listener found without event.origin validation. Any page can send messages.";
      }
    }
    return null;
  },

  "localstorage-sensitive-data": (_url, _headers, body) => {
    const callPattern = /localStorage\.setItem\s*\(\s*["']([^"']+)["']/gi;
    const sensitiveKeyword =
      /\b(?:token|jwt|auth|session|secret|credential|apikey)\b/i;
    let m: RegExpExecArray | null;
    while ((m = callPattern.exec(body)) !== null) {
      // Normalize snake_case/kebab-case/camelCase to a common delimiter so \b
      // sees real word boundaries (underscore is itself a \w character, so
      // "auth_token" has no native \b between "auth" and "token"), then fold
      // "api|key" back into a single "apikey" token — bare "key" alone stays
      // unmatched since it's too generic (cacheKey, themeKey, queryKey, etc.).
      const key = m[1]
        .replace(/[_-]/g, "|")
        .replace(/([a-z0-9])([A-Z])/g, "$1|$2")
        .replace(/api\|key/gi, "apikey");
      if (sensitiveKeyword.test(key)) {
        return "Authentication token or secret stored in localStorage: readable by any JavaScript on the page.";
      }
    }
    return null;
  },

  "dom-xss-location-hash": (_url, _headers, body) => {
    const pattern =
      /(?:innerHTML|outerHTML|document\.write)\s*[=(][^;]{0,100}location\.(?:hash|search|href)/i;
    const m = pattern.exec(body);
    if (m) {
      if (/DOMPurify|sanitize|xss\s*\(/i.test(m[0])) return null;
      return "DOM XSS sink (innerHTML/document.write) assigned location.hash or location.search without sanitization.";
    }
    return null;
  },

  "cs-document-write-usage": (_url, _headers, body) => {
    const combined = extractScriptContents(body).join("\n");
    if (/document\.write\s*\(/.test(combined)) {
      return "document.write() detected: deprecated API that is a DOM XSS sink and breaks modern frameworks.";
    }
    return null;
  },

  "eval-in-client-script": (_url, _headers, body) => {
    // Check for eval() in <script> blocks only
    const combined = extractScriptContents(body).join("\n");
    // A constant string argument was fixed when the file was written, so only
    // a call that takes something else can run anyone's input.
    for (const call of combined.matchAll(
      new RegExp(`${GLOBAL_EVAL.source}|\\bnew\\s+Function\\s*\\(`, "g"),
    )) {
      if (!isLiteralArgument(combined, call.index + call[0].length - 1)) {
        return "eval() or new Function() called on a value that is not a constant string in an inline script: whatever that value holds runs as code.";
      }
    }
    return null;
  },

  "source-map-exposed-production": (_url, _headers, body) => {
    // Check for external sourceMappingURL (not data: URIs). The comment ends
    // its line, which a bundler's code that writes one does not.
    const pattern =
      /\/\/[#@]\s*sourceMappingURL\s*=\s*(?!data:)([^\s\x22\x27\x60]{1,500}\.map)(?:\?[^\s\x22\x27\x60]{0,200})?[ \t]*(?=\r?$|<\/script)/im;
    const m = pattern.exec(body);
    if (m) {
      return `JavaScript source map reference detected: ${m[1]}. Exposes original un-minified source code.`;
    }
    return null;
  },

  "jsonp-callback-endpoint": (_url, _headers, body) => {
    // Require the actual JSONP response shape (a function call wrapping a
    // JSON object/array at the start of the body) rather than a bare
    // "callback=" substring, which also appears in OAuth redirect URLs and
    // third-party widget script tags that have nothing to do with JSONP.
    const jsonpResponseShape = /^\s*([\w$.]{1,80})\(\s*[{[]/;
    const call = jsonpResponseShape.exec(body);
    // An AMD module (RequireJS define/require) opens with the same shape and
    // is a script, not a data response wrapped for another origin. A
    // PowerShell script opens with param([string]$name).
    if (
      call &&
      !/^(?:define|require|requirejs|param)$/.test(call[1]) &&
      // Nothing else follows the data: postMessage({ ... }, "*") is a script.
      /[}\]]\s*\)[\s;]*$/.test(body.slice(-200)) &&
      // Bun.serve({ fetch(req) { is the server's own code.
      !isServerCode(body)
    ) {
      return "JSONP callback pattern detected. Any website can load this endpoint and read the response data.";
    }
    return null;
  },

  "open-redirect-client-js": (_url, _headers, body) => {
    for (const { args, index } of callsTo(body, NAVIGATES, { lines: true })) {
      // Two arguments is a string's replace, on a field called location.
      if (
        args.length === 1 &&
        (opensAnyAddress(body, args[0]) ||
          opensPickedAddress(body, args[0], index))
      ) {
        return "Client-side location assignment from URL parameters without validation: open redirect risk.";
      }
    }
    return null;
  },

  "angular-bypass-security": (_url, _headers, body) => {
    const scripts = extractScriptContents(body).join("\n");
    // Angular's own DomSanitizer field is conventionally named "this.sanitizer",
    // which contains "sanitize" as a substring — a bare /sanitize/i test would
    // match (and suppress) virtually every real Angular call site. Require an
    // actual sanitizer call/package name instead, same as cs-unsanitized-markdown-render.
    if (/DOMPurify|sanitize-html|xss\s*\(/i.test(scripts)) return null;
    for (const { args, end } of callsTo(
      scripts,
      /bypassSecurityTrust(?:Html|Script|Style|Url|ResourceUrl)\s*\(/g,
    )) {
      // A brace after it is Angular's own class defining the method, and an
      // icon registered from a fixed path is not content from anyone.
      if (/^\)\s*\{/.test(scripts.slice(end, end + 20))) continue;
      if (!isComputed(args[0])) continue;
      return "Angular bypassSecurityTrust* usage detected. Verify content is fully sanitized before this call.";
    }
    return null;
  },

  "vue-v-html-directive": (_url, _headers, body) => {
    return rawVueBinding(body) === null
      ? null
      : "Vue v-html directive detected without visible DOMPurify sanitization: XSS risk with user content.";
  },

  "api-key-hardcoded-in-js": (_url, _headers, body) => {
    // Match patterns like apiKey: 'sk-...' in scripts. 'AIza' (Firebase/Google
    // client config key) and 'pk_live_' (Stripe's own publishable-key prefix)
    // are excluded: both are vendor-documented as safe to expose client-side,
    // restricted via origin/domain allowlisting rather than secrecy.
    const patterns = [
      /(?:apiKey|api_key|APIKey)\s*[:=]\s*["']((?:sk-|SG\.|rk_live_|AKID|eyJ)[A-Za-z0-9+/\-_]{20,})["']/g,
      /(?:openai|anthropic|stripe|sendgrid|twilio)\s*(?:api.?key|secret)\s*[:=]\s*["'](?!pk_)([A-Za-z0-9\-_]{20,})["']/gi,
    ];
    // Walk every match, not just the first. The placeholder guard rejects a
    // value, not the page: with a single exec, a page whose first hit is a
    // documented example key (Stripe's sk_test_... appears near the top of
    // countless tutorial pages) was reported clean even when a real key sat
    // further down the same bundle.
    for (const p of patterns) {
      let m: RegExpExecArray | null;
      while ((m = p.exec(body)) !== null) {
        if (isPlausibleApiKeyValue(m[1])) {
          return "API key or service credential hardcoded in client-side JavaScript: treat as compromised.";
        }
      }
    }
    return null;
  },

  "debug-info-in-page-js": (_url, _headers, body) => {
    if (/"DATABASE_URL"\s*:/i.test(body) || stateHoldsSecret(body))
      return "Sensitive configuration data serialized into page JavaScript. Review server-side props for secret exposure.";
    return null;
  },

  "prototype-pollution-client": (_url, _headers, body) => {
    // Only a write into __proto__ (not a `delete`/`===`/`!==` guard reading or
    // filtering it) is an actual pollution sink. A write of null/undefined/
    // Object.create(null) right after the `=` is the opposite of pollution:
    // it's the defensive pattern that GUARDS against it (a common hardening
    // idiom in merge/clone utilities), and matched identically before this
    // exclusion existed -- e.g. flagged as a critical finding on google.com.
    const protoAssign = /\[["']__proto__["']\]\s*=(?!=)/g;
    let m: RegExpExecArray | null;
    while ((m = protoAssign.exec(body)) !== null) {
      const before = body.slice(Math.max(0, m.index - 20), m.index);
      if (/\bdelete\s*$/.test(before)) continue;
      const after = body.slice(
        m.index + m[0].length,
        m.index + m[0].length + 30,
      );
      if (
        /^\s*(?:(?:null|undefined|void 0)\b|Object\.create\(\s*null\s*\))/.test(
          after,
        )
      )
        continue;
      return "Client-side prototype pollution pattern detected. Audit Object merge operations for __proto__ filtering.";
    }
    const patterns = [
      /(?<![\w$.])Object\.prototype\.\w+\s*=(?!=)/,
      // Object.assign into a freshly created {} literal can't pollute a shared
      // prototype — only flag merges into an existing/shared prototype target.
      /Object\.assign\s*\(\s*\w+\.prototype\s*,\s*(?:user|input|data|params|query)/i,
    ];
    for (const p of patterns) {
      if (p.test(body)) {
        return "Client-side prototype pollution pattern detected. Audit Object merge operations for __proto__ filtering.";
      }
    }
    return null;
  },

  // ── AI/vibe-coded client-side smells ─────────────────────────────────────

  "cs-hardcoded-localhost-api-url": (_url, _headers, body) => {
    const scripts = extractScriptContents(body).join("\n");
    // The port's `\d+` and the trailing `[^"']*` both match digits, so a
    // value that never closes its quote made the two runs trade characters
    // at every split: `endpoint="https://localhost:` followed by a digit run
    // measured 362 ms at 16 KB and 18,935 ms at 128 KB. A port is at most
    // five digits and a URL tail this check cares about is well under 300
    // characters, and bounding both is what caps the failed match.
    const pattern =
      /(?:baseURL|apiUrl|API_URL|API_BASE_URL|endpoint)["']?\s*[:=]\s*["']https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?[^"']{0,300}["']/i;
    if (pattern.test(scripts)) {
      return "Client-side script hardcodes an API base URL pointing at localhost: looks like a dev config that was never swapped for production before shipping.";
    }
    return null;
  },

  "cs-unsanitized-markdown-render": (_url, _headers, body) => {
    const scripts = extractScriptContents(body).join("\n");
    if (/DOMPurify|sanitize-html|xss\s*\(/i.test(scripts)) return null;
    // markdown-it escapes HTML in its input unless html is turned on. Where it
    // is set up out of sight, as with a bare md.render(), that is not known.
    const setups = [
      ...callsTo(scripts, /\b(?:markdownit|MarkdownIt|md\.set)\s*\(/g),
    ].map(({ args }) => args.join(","));
    const escapes =
      setups.length > 0 &&
      !setups.some((s) =>
        /\bhtml["']?\s*:\s*(?:true|!0)|commonmark|^[A-Za-z_$][\w$.]*$/.test(s),
      );
    const rendered = (value: string): boolean => {
      const call =
        /^(?:window\.)?(marked|markdownit|md)\s*(?:\([^()]*\)\s*)?(?:\.\w+)?\s*\(/i.exec(
          value,
        );
      if (!call || !isComputed(value.slice(call[0].length))) return false;
      return /^marked$/i.test(call[1]) || !escapes;
    };
    const names = new Set<string>();
    for (const { args } of callsTo(
      scripts,
      /innerHTML\s*=(?!=)|dangerouslySetInnerHTML\s*=\s*\{\s*\{\s*__html\s*:/gi,
      { lines: true },
    )) {
      if (/^[A-Za-z_$][\w$]*$/.test(args[0])) names.add(args[0]);
      else if (rendered(args[0])) names.add("");
    }
    // const html = marked.parse(text) a line or two before it is the usual form.
    const unsafe =
      names.has("") ||
      [...names]
        .slice(0, 20)
        .some((name) =>
          [
            ...callsTo(
              scripts,
              new RegExp(`(?<![\\w$.])${escapeRegExp(name)}\\s*=(?!=)`, "g"),
              { lines: true },
            ),
          ].some(({ args }) => rendered(args[0])),
        );
    return unsafe
      ? "Markdown renderer output (marked()/markdown-it) assigned directly to innerHTML/dangerouslySetInnerHTML without visible sanitization: stored/reflected XSS risk if the markdown source is user-controlled."
      : null;
  },

  "cs-websocket-token-in-query": (_url, _headers, body) => {
    const scripts = extractScriptContents(body).join("\n");
    const inQuery =
      /[?&](?:(?:access|auth|id|session|user|bearer)[_-]?)?(?:token|auth|api[_-]?key|jwt)=/i;
    const carriesToken = [...callsTo(scripts, /\bnew\s+WebSocket\s*\(/g)].some(
      ({ args: [address] }) =>
        inQuery.test(address) ||
        (/^[\w$]+$/.test(address) &&
          assignmentsOf(scripts, address).some((url) => inQuery.test(url))),
    );
    if (carriesToken) {
      return "WebSocket connection URL includes an auth token/key as a query parameter. Tokens in URLs are logged by proxies, load balancers, and browser history.";
    }
    return null;
  },

  "cs-client-only-role-gate": (_url, _headers, body) => {
    const scripts = extractScriptContents(body).join("\n");
    for (const { args, end } of callsTo(scripts, ASKS_FOR_A_ROLE)) {
      const asked = args.join(",");
      if (
        !/\.isAdmin\b/.test(asked) &&
        !/\.(?:roles?|permissions?)\b[^;]{0,60}(?:[!=]=|\.(?:includes|indexOf|has)\b)/.test(
          asked,
        )
      )
        continue;
      // What a visitor without an account sees is kept from nobody.
      if (
        /(?<![!=])={2,3}\s{0,5}["'](?:guest|anonymous|visitor)["']/.test(asked)
      )
        continue;
      if (SHOWS_OR_HIDES.test(scripts.slice(end + 1, end + 201).split("}")[0]))
        return "UI element visibility gated by a client-side role/permission check (e.g. user.role === 'admin'). Verify the underlying action is also enforced server-side, since this alone is trivially bypassed.";
    }
    return null;
  },

  "cs-dev-tunnel-script-reference": (_url, _headers, body) => {
    const tunnel =
      /\.(?:ngrok(?:-free)?\.(?:app|dev|io)|loca\.lt|localtunnel\.me|trycloudflare\.com|serveo\.net|serveousercontent\.com)$/i;
    for (const tag of openTags(body, "script")) {
      const src = /\ssrc\s*=\s*["']?\s*([^"'\s>]+)/i.exec(tag)?.[1] ?? "";
      const host = /^(?:https?:)?\/\/([^/?#:]+)/i.exec(src)?.[1] ?? "";
      if (tunnel.test(host)) {
        return `Script loaded from a development tunneling domain (${src}): looks like a temporary dev/debug endpoint left wired into production markup.`;
      }
    }
    return null;
  },

  "cs-clipboard-writetext-hardcoded-secret": (_url, _headers, body) => {
    const scripts = extractScriptContents(body).join("\n");
    const key =
      /(?<![\w-])(?:sk-|AIza|gh[opsur]_|github_pat_|xox[bpras]-)([A-Za-z0-9_-]{16,})/;
    for (const { args } of callsTo(scripts, /clipboard\.writeText\s*\(/g)) {
      const value = isComputed(args[0]) ? null : key.exec(args[0])?.[1];
      // sk-your-api-key-goes-here is what a docs page tells people to paste.
      if (value && !readsAsWords(value) && !/(.)\1{7}/.test(value)) {
        return "navigator.clipboard.writeText() call contains a hardcoded credential-shaped string: likely a leftover debug 'copy my API key' button shipped with a real key.";
      }
    }
    return null;
  },

  // Only flag postMessage to an actual *other* window (contentWindow,
  // opener, parent, top, a captured event.source, or an explicit frames[]
  // reference): bare window.postMessage(msg, "*") / self.postMessage(...)
  // is the well-known setImmediate-polyfill "self message to schedule a
  // tick" trick (shipped in next/dist/compiled/setimmediate and the
  // standalone setimmediate/object-hash packages), the message never
  // leaves the page, so "*" there carries none of the cross-origin leak
  // risk this check exists to catch.
  "cs-postmessage-wildcard-origin": (_url, _headers, body) => {
    const scripts = extractScriptContents(body).join("\n");
    const sends =
      /\b(?:contentWindow|opener|parent|top|source|frames\[[^\]]{0,80}\])\s*\??\.\s*postMessage\s*\(/g;
    const leaks = [...callsTo(scripts, sends)].some(
      ({ args: [message, target = ""] }) =>
        /^(["'`])\*\1$/.test(target) &&
        !isFixedMessage(message) &&
        !SIZE_ONLY.test(message),
    );
    if (leaks) {
      return 'postMessage() call targets another window (contentWindow/opener/parent/top/event.source) with a literal "*" targetOrigin: the message is delivered to whatever origin that window currently holds, not a specific expected origin.';
    }
    return null;
  },

  "cs-dynamic-import-untrusted-specifier": (_url, _headers, body) => {
    let scripts = isPage(body) ? extractScriptContents(body).join("\n") : body;
    const imports = /(?<![\w$.])import\s*\(/g;
    if (!imports.test(scripts)) return null;
    imports.lastIndex = 0;
    // `const p = new URLSearchParams(...)`: p.get() reads the address too.
    const readers = /(?<![\w$.])([\w$]{1,40})\s*=\s*new\s+URLSearchParams\b/g;
    for (const name of new Set(
      [...scripts.matchAll(readers)].slice(0, 20).map((found) => found[1]),
    ))
      scripts = scripts.replace(
        new RegExp(`(?<![\\w$.])${escapeRegExp(name)}\\.get\\b`, "g"),
        "params.get",
      );
    // What decides the module: not the base a fixed path is resolved against,
    // nor a key looked up in the page's own list.
    const specifier = (arg: string): string =>
      withoutStrings(arg)
        .replace(/\bnew\s+URL\s*\(\s*""\s*,[^()]*\)/g, '""')
        .replace(/[\w$]\s*\[(?:[^[\]]|\[[^[\]]*\])*\]/g, "");
    // Case A: the URL-derived source expression is written directly inside
    // the import() call's argument list.
    for (const { args } of callsTo(scripts, imports)) {
      if (
        /location\.(?:hash|search|href)|[pP]arams\.get\s*\(|new\s+URLSearchParams/.test(
          specifier(args[0]),
        )
      ) {
        return "Dynamic import() call built directly from a URL-derived value (location.hash/search/href): an attacker-controlled module specifier can load and execute arbitrary JavaScript from any origin.";
      }
    }
    // Case B: a variable is assigned in one hop from a URL-derived source,
    // then used in an import() shortly after, with no visible allowlist/lookup
    // guard in between. `get("lang") === "fr" ? "fr" : "en"` is not the value.
    const assignPattern =
      /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:new\s+URLSearchParams\s*\([^)]*\)\s*\.get\s*\([^)]*\)|[\w.]+\.searchParams\.get\s*\([^)]*\)|[\w$]{0,40}[pP]arams\.get\s*\([^)]*\)|location\.(?:hash|search|href)(?:\.\w+\([^)]*\))?)(?!\s*(?:[=!]==?|\?(?!\?)))\s*;?/g;
    let m: RegExpExecArray | null;
    while ((m = assignPattern.exec(scripts)) !== null) {
      const varName = m[1];
      const after = scripts.slice(
        m.index + m[0].length,
        m.index + m[0].length + 400,
      );
      const used = new RegExp(`(?<![\\w$.])${escapeRegExp(varName)}(?![\\w$])`);
      const im = [...callsTo(after, imports)].find(({ args }) =>
        used.test(specifier(args[0])),
      );
      if (!im) continue;
      const between = after.slice(0, im.index);
      if (
        /ALLOWED|SUPPORTED|WHITELIST|ALLOWLIST|\.(?:includes|indexOf|has|test|match)\s*\(|\bin\s+[A-Za-z_$]|hasOwn|\bswitch\s*\(/i.test(
          between,
        )
      ) {
        continue;
      }
      return `Dynamic import() call interpolates "${varName}", a variable assigned directly from a URL-derived value, with no visible allowlist check in between: an attacker-controlled module specifier can load and execute arbitrary JavaScript from any origin.`;
    }
    return null;
  },

  "cs-document-domain-relaxation": (_url, _headers, body) => {
    const scripts = extractScriptContents(body).join("\n");
    const sets = /\bdocument\.domain\s*=(?!=)/g;
    for (const { args } of callsTo(scripts, sets, { lines: true })) {
      const domain = /^(["'])([^"']+)\1/.exec(args[0])?.[2];
      if (domain) {
        return `document.domain is reassigned to "${domain}": this relaxes the Same-Origin Policy so every subdomain that also sets this value can script this page directly.`;
      }
    }
    return null;
  },

  "cs-websocket-eval-message-data": (_url, _headers, body) => {
    const scripts = extractScriptContents(body).join("\n");
    if (!/new\s+WebSocket\s*\(/.test(scripts)) return null;
    // const msg = JSON.parse(event.data), and then eval(msg.code).
    const parsed = new Set(
      Array.from(
        scripts.matchAll(
          /\b(?:const|let|var)\s+([\w$]{1,60})\s*=\s*JSON\.parse\s*\(\s*[\w$]{1,60}\.data\b/g,
        ),
        (m) => m[1],
      ),
    );
    const compiles =
      /(?<![\w$.])(?:(?:window|globalThis|self)\.)?eval\s*\(|\bnew\s+Function\s*\(/g;
    for (const { args } of callsTo(scripts, compiles)) {
      for (const [, name, field] of withoutStrings(args.join(",")).matchAll(
        /(?<![\w$.])([\w$]{1,60})\.([\w$]{1,60})/g,
      )) {
        // A variable the page declared is its own object, not the message.
        const isMessage =
          field === "data" &&
          !new RegExp(
            `\\b(?:const|let|var)\\s+${escapeRegExp(name)}\\s*=`,
          ).test(scripts);
        if (isMessage || parsed.has(name)) {
          return "WebSocket message .data is passed directly to eval()/new Function(): every message received over the socket executes as JavaScript with full page privileges.";
        }
      }
    }
    return null;
  },
};

/**
 * debug-info-in-page-js reads serialized configuration in a JSON data block
 * (__NEXT_DATA__), which the prose view removes with every other data script.
 * It still skips pre/code/kbd/samp: a tutorial's highlighted window.__ENV__
 * sample is not the page's state, and a highlighter's class and variable names
 * ("token string") read as a secret key inside it.
 */
const READS_PAGE_DATA = new Set([
  "debug-info-in-page-js",
  // The policy can be a meta tag, whose content attribute is prose to the other.
  "csp-unsafe-eval-script",
  // Its value may hold markup, and the other view ends a tag at the first ">".
  "vue-v-html-directive",
]);
const withoutDocBlocks = withDocBlocksStripped(rawDetectors);

/**
 * Every other detector here looks for a client-side code pattern, and several
 * searched the whole response, so a page naming postMessage, location.hash or
 * localStorage.setItem in its text reported the site as calling it. They read
 * stripProse's view: tags, behavioural attributes and authored script.
 */
const withoutProse = withProseStripped(rawDetectors);

/**
 * Whether the data a page hands to its own scripts has a secret in it: a name
 * that ends in password, secret, token or private key, with a value somebody
 * could use. The words alone are in labels ("Forgot password?"), in settings
 * ("passwordResetUrl") and in the text of any page about them.
 */
function stateHoldsSecret(body: string): boolean {
  for (const state of body.matchAll(
    /__NEXT_DATA__["'][^>]{0,200}>|window\.__(?:ENV|CONFIG|APP_CONFIG|INITIAL_STATE)__\s*=\s*\{/gi,
  )) {
    const start = state.index + state[0].length;
    for (const [, name, value] of body
      .slice(start, start + 5000)
      .split("</script", 1)[0]
      .matchAll(
        /\b([\w$-]{0,60}(?:password|passwd|secret|token|private[_-]?key))["']?\s{0,5}:\s{0,5}["']([^"'\s\\]{6,2000})["']/gi,
      )) {
      // A CSRF token belongs in the page, and pk. is Mapbox's public token.
      if (/[cx]srf|public|captcha/i.test(name) || /^pk[._]/.test(value))
        continue;
      if (/\d|^.{20}/.test(value) && isPlausibleCredentialValue(value))
        return true;
    }
  }
  return false;
}

export const detectors: Record<string, DetectFn> = Object.fromEntries(
  Object.entries(rawDetectors).map(([id]) => [
    id,
    READS_PAGE_DATA.has(id) ? withoutDocBlocks[id] : withoutProse[id],
  ]),
);
