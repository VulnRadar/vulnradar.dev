import type { CheckHit } from "../check-types";
import { excerpt, lineAt } from "../check-types";
import { indexOfText, redactSecret, shannonEntropy } from "../_helpers";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import type { PageContext } from "../page-context";
import type { CheckPack, PackPageCheck } from "./types";

/**
 * Check pack: JavaScript runtime and client code.
 *
 * Page checks over the code the scan received: the page's inline scripts and
 * styles, its parsed markup, and the body itself when the response is a
 * script or a stylesheet. Linked scripts are never fetched here, so a check
 * fires only on what is in front of it and never on the absence of a sign.
 *
 * What it adds to the older checks: page-dev-build-bundle-in-production and
 * page-angularjs-legacy-detected read a script's file name, and
 * page-outdated-vulnerable-library and the OSV lookup read a version from a
 * URL and name advisories. This pack reads the library's own banner or the
 * framework's own markers, so it finds code served under any file name, and it
 * reports end of life and development builds, never a CVE.
 *
 * What each list holds: lib/scanner/packs/types.ts.
 */

// ── What the checks read ───────────────────────────────────────────────────

const CODE_RESPONSE = /javascript|ecmascript|text\/css/;
const DOC_TAGS = new Set(["pre", "code", "textarea", "template", "xmp"]);

const codeCache = globalSingleton(
  "vulnradar.scanner.packs.js-runtime.code",
  () => new WeakMap<PageContext, string>(),
);

/**
 * The page's code: authored inline scripts and the text of inline styles, or
 * the whole body of a script or stylesheet. A tutorial that shows a banner in a
 * <pre> block is not in it, because that text is not inside a script or style.
 */
function codeOf(ctx: PageContext): string {
  let text = codeCache.get(ctx);
  if (text === undefined) {
    if (ctx.isHtml) {
      const styles = ctx.elements
        .filter(
          (e) => e.tag === "style" && !e.ancestors.some((a) => DOC_TAGS.has(a)),
        )
        .map((e) => e.text);
      text = [ctx.inlineScript, ...styles].join("\n");
    } else {
      text = CODE_RESPONSE.test(ctx.contentType) ? ctx.body : "";
    }
    codeCache.set(ctx, text);
  }
  return text;
}

const where = (ctx: PageContext) =>
  ctx.isHtml ? "the page's inline code" : "the response body";

/** Line of a snippet in the body, when it is there verbatim. */
function lineOf(ctx: PageContext, snippet: string): number | undefined {
  const at = indexOfText(ctx.body, snippet);
  return at < 0 ? undefined : lineAt(ctx.body, at);
}

/**
 * A development-only message in a branch the build already switched off
 * ("production" !== "production" && ...) is dead text, not a development build.
 */
const SWITCHED_OFF =
  /["']production["']\s{0,3}!==?\s{0,3}["']production["']|process\.env\.NODE_ENV\s{0,3}!==?\s{0,3}["']production["']|\bfalse\s{0,3}&&/;

function behindSwitchedOffBranch(text: string, at: number): boolean {
  return SWITCHED_OFF.test(text.slice(Math.max(0, at - 240), at));
}

/**
 * An assignment that only runs on some hosts or in some modes: a flag set
 * inside a test on the hostname or the environment is not on for everyone.
 */
const CONDITIONAL_BEFORE =
  /\bif\s{0,3}\(|\belse\b|\?|&&|\|\||\bswitch\b|\bcase\b|\bcatch\b|location|hostname|localhost|NODE_ENV/;

function conditionalAt(text: string, at: number): boolean {
  return CONDITIONAL_BEFORE.test(text.slice(Math.max(0, at - 160), at));
}

/** The patterns the checks read, exported so the test can hold each to linear time. */
export const PATTERNS = {
  reactBanner:
    /@license React v(\d{1,2}\.\d{1,3}\.\d{1,3}[\w.-]{0,24})[\s*]{1,24}([a-z][a-z-]{2,30})\.development\.js/g,
  reactHint: /Download the React DevTools for a better development experience/g,
  vue3Dev: /You are running a development build of Vue\./g,
  vue2Dev: /You are running Vue in development mode\./g,
  vueDevtoolsOn:
    /\b(?:Vue\.config\.devtools|(?:window|globalThis|self)\.__VUE_PROD_DEVTOOLS__)\s{0,3}=(?!=)\s{0,3}(?:true|!0)(?![\w.$])/g,
  angularDevMessage: /Angular is running in development mode\b/g,
  angularJsBanner: /@license AngularJS v(1\.\d{1,2}\.\d{1,2}[\w.+-]{0,20})/,
  angularJsFile: /(?:^|\/)angular(?:\.min)?\.js(?:$|[?#])/i,
  jqueryBanner:
    /\/\*[!*]?\s{0,4}jQuery(?: JavaScript Library)? v([12]\.\d{1,2}\.\d{1,2}[\w.-]{0,16})/,
  bootstrap3Banner:
    /\/\*[!*][\s*]{0,20}Bootstrap(?::\s{0,3}[a-z-]{1,30}\.js)?\s{1,3}v(3\.\d{1,2}\.\d{1,2})\b/,
  momentBanner:
    /\/\/!\s{0,4}moment\.js\s{1,6}\/\/!\s{0,4}version\s{0,3}:\s{0,3}(\d{1,2}\.\d{1,3}\.\d{1,3})/,
  localSourceUrl:
    /\/\/[#@]\s{0,3}source(?:Mapping)?URL\s{0,3}=\s{0,3}((?:file:\/{2,3})?(?:\/(?:Users|home)\/[^\s"'`]{1,150}|[A-Za-z]:[\\/][^\s"'`]{1,150}))/g,
  localPublicPath:
    /__webpack_require__\.p\s{0,3}=\s{0,3}["']((?:\/(?:Users|home)\/|[A-Za-z]:[\\/]{1,2})[^"']{1,150})["']/g,
  publicCorsProxy:
    /https?:\/\/(cors-anywhere\.herokuapp\.com|(?:www\.)?corsproxy\.io|api\.allorigins\.win|thingproxy\.freeboard\.io|proxy\.cors\.sh|api\.codetabs\.com\/v1\/proxy)(?![\w.-])/i,
  // id_token_hint at sign-out and an OAuth address that asks for a token are fine.
  tokenInAddress:
    /(?:\blocation(?:\.href)?\s{0,3}=(?!=)|\blocation\.(?:assign|replace)\(|\bwindow\.open\(|\brouter\.(?:push|replace)\()[^;\n]{0,200}?[?&]((?:access|auth|session|id)[_-]?token|jwt)=(?:["'`]\s{0,3}\+|\$\{)/i,
  nuxtState: /\bwindow\.__NUXT__\s{0,3}=/,
  nuxtSecretKey:
    /["']?\b([A-Za-z_$][\w$]{0,40})["']?\s{0,3}:\s{0,3}"([^"\\\s]{12,200})"/g,
  debugFlag:
    /\b(?:window|globalThis|self)\s{0,3}(?:\.\s{0,3}(DEBUG|__DEBUG__|DEBUG_MODE|debugMode|isDebug|IS_DEBUG)|\[\s{0,3}["'](DEBUG|__DEBUG__|DEBUG_MODE|debugMode|isDebug|IS_DEBUG)["']\s{0,3}\])\s{0,3}=(?!=)\s{0,3}(?:true|!0|1)(?![\w.$=])/g,
  webpackEval: /\/\/# sourceURL=webpack-internal:\/{3}(\.\/[^\s"'\\]{1,150})/g,
};

const CWE_489 = "https://cwe.mitre.org/data/definitions/489.html";
const CWE_1104 = "https://cwe.mitre.org/data/definitions/1104.html";

/** Banner text kept short and flat for an excerpt. */
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

// ── The checks ─────────────────────────────────────────────────────────────

const pageChecks: PackPageCheck[] = [
  {
    id: "js-runtime-public-cors-proxy",
    title: "Requests go through a public CORS proxy",
    category: "client-side",
    severity: "medium",
    method: "script-analysis",
    description:
      "A script on the page sends requests through a free public proxy such as corsproxy.io, whose owner can read and change everything in them.",
    riskImpact:
      "The proxy sees the full request and the full answer, a login token in the header included, and it can put its own text or script in the answer. When the free service stops or changes hands, the page breaks or serves what the new owner wants.",
    explanation:
      "These proxies exist to get around the rule that one site may not read another site's answers, and they do it by fetching the address themselves. That is handy while building and wrong on a live site. The check looks for the address of a known public proxy in the page's own scripts. A proxy on the site's own domain is not reported, and neither is a guide that shows such an address as text.",
    fixSteps: [
      "Add a route on your own server that calls the other service, and let the page call that route.",
      "If the other service is yours too, let it allow this site by name in Access-Control-Allow-Origin.",
      "Replace every token that went through the proxy.",
    ],
    codeExamples: [
      {
        label: "Call the other service from your own server",
        language: "typescript",
        code: `// app/api/rates/route.ts
export async function GET() {
  const res = await fetch("https://api.example.com/rates", {
    headers: { authorization: \`Bearer \${process.env.RATES_TOKEN}\` },
  });
  return Response.json(await res.json());
}`,
      },
    ],
    references: [
      "https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS",
      "https://owasp.org/Top10/A08_2021-Software_and_Data_Integrity_Failures/",
    ],
    cwe: "CWE-441",
    owasp: "A08:2021",
    seoDescription:
      "Finds a page whose script sends requests through a public CORS proxy such as corsproxy.io, and how to replace it with your own route.",
    evidenceClass: "observed",
    evidenceNote: "The proxy's address is in the page's own script.",
    tier: "exploitable",
    run(ctx) {
      const m = PATTERNS.publicCorsProxy.exec(codeOf(ctx));
      return m
        ? {
            evidence: `The code in ${where(ctx)} sends requests through ${m[1]}, a proxy anyone can use and somebody else runs.`,
            excerpts: [excerpt("Proxy address", m[0], lineOf(ctx, m[0]))],
          }
        : null;
    },
  },
  {
    id: "js-runtime-login-token-in-address",
    title: "A login token is put in a page address",
    category: "client-side",
    severity: "medium",
    method: "script-analysis",
    description:
      "A script opens an address with a login token in it, such as /app?access_token=, where logs, history and other sites can pick it up.",
    riskImpact:
      "Addresses are written down in many places: the browser's history, server and proxy logs, analytics, and the Referer header sent to other sites. Whoever reads one of them can use the token until it ends.",
    explanation:
      "The check looks for a script that opens a new address (location, window.open or the router) and adds a value after a name such as access_token, auth_token or jwt. A token for a single link, such as a password reset, has another name and is not reported, and neither is id_token_hint at sign-out.",
    fixSteps: [
      "Keep the login in a cookie with HttpOnly, Secure and SameSite, and open the plain address.",
      "If another app has to take over the login, hand it a code that works once and ends within a minute, and swap it on the server.",
      "End the tokens that were already sent this way.",
    ],
    codeExamples: [
      {
        label: "Let the server set a cookie and open the plain address",
        language: "typescript",
        code: `// the login route answers with Set-Cookie: session=...; HttpOnly; Secure; SameSite=Lax
await fetch("/api/login", { method: "POST", body: form });
location.href = "/app";`,
      },
    ],
    references: [
      "https://owasp.org/www-community/vulnerabilities/Information_exposure_through_query_strings_in_url",
      "https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html",
    ],
    cwe: "CWE-598",
    owasp: "A04:2021",
    seoDescription:
      "Finds a script that puts a login token such as access_token in a page address, where logs, browser history and other sites can read it.",
    evidenceClass: "observed",
    evidenceNote: "The line that builds the address is in the page's script.",
    tier: "exploitable",
    run(ctx) {
      const m = PATTERNS.tokenInAddress.exec(codeOf(ctx));
      return m
        ? {
            evidence: `The code in ${where(ctx)} opens an address and adds a value to it as ${m[1]}.`,
            excerpts: [
              excerpt(
                "Address with a token",
                m[0].slice(0, 160),
                lineOf(ctx, m[0]),
              ),
            ],
          }
        : null;
    },
  },
  {
    id: "js-runtime-react-dev-build",
    title: "React development build in the page's code",
    shortTitle: "React development build",
    category: "configuration",
    severity: "low",
    method: "script-analysis",
    description:
      "The code the page serves carries the header of React's development build, or the hint that only that build prints to the console.",
    riskImpact:
      "The development build keeps the DevTools bridge wired, so anyone can inspect component state and props from the browser, and it prints warnings that name component and prop shapes. It also runs several times slower and ships a much larger file. None of that is a break-in on its own; it is internals the production build removes.",
    explanation:
      'Every React release ships two builds of each file, and the bundler is expected to pick the production one. React stamps the development file\'s own name into its license header, and only that build prints the DevTools hint. This check reads that header or hint in inline code or in a script the scan received. It skips a hint that sits behind a branch the build already switched off ("production" !== "production"), which is how a production bundle that kept its dead code looks. page-dev-build-bundle-in-production reads the script\'s file name, so a development build served under another name is found here and not there.',
    fixSteps: [
      "Build with NODE_ENV=production so the bundler swaps in react.production.min.js.",
      "If the file is loaded from a CDN, use the .production.min.js build of the same version.",
      "Open the deployed page in a browser: the console must not print the React DevTools hint.",
    ],
    codeExamples: [
      {
        label: "webpack: production mode",
        language: "javascript",
        code: 'module.exports = {\n  mode: "production", // sets process.env.NODE_ENV for you\n};',
      },
    ],
    references: [
      "https://legacy.reactjs.org/docs/optimizing-performance.html#use-the-production-build",
      CWE_489,
    ],
    cwe: "CWE-489",
    owasp: "A05:2021",
    seoDescription:
      "Finds a React development build served on a live page, spotted from the library's own header or console hint rather than a file name.",
    evidenceClass: "inferred",
    evidenceNote:
      "React's development-only header or console hint is in the served code; which build actually runs was not tested.",
    run(ctx) {
      const text = codeOf(ctx);
      if (!text) return null;
      const banner = [...text.matchAll(PATTERNS.reactBanner)][0];
      if (banner) {
        return {
          evidence: `${where(ctx)} carries the header of ${banner[2]}.development.js (React ${banner[1]}), the development build.`,
          excerpts: [
            excerpt("Header", banner[0], lineOf(ctx, banner[0].slice(0, 40))),
          ],
        };
      }
      for (const m of text.matchAll(PATTERNS.reactHint)) {
        if (behindSwitchedOffBranch(text, m.index)) continue;
        return {
          evidence: `${where(ctx)} contains the console hint only React's development build prints, and nothing disables it.`,
          excerpts: [excerpt("Console hint", m[0], lineOf(ctx, m[0]))],
        };
      }
      return null;
    },
  },
  {
    id: "js-runtime-vue-dev-build",
    title: "Vue development build in the page's code",
    shortTitle: "Vue development build",
    category: "configuration",
    severity: "low",
    method: "script-analysis",
    description:
      "The code the page serves contains the message Vue's development build prints to the console on start.",
    riskImpact:
      "The development build exposes component internals to the Vue DevTools extension and prints warnings that name components, props and templates. It is also much slower and larger than the production build. The risk is information about the application's structure, not a way in.",
    explanation:
      'Vue prints one fixed sentence when a development build starts ("You are running a development build of Vue." in Vue 3, "You are running Vue in development mode." in Vue 2). The production build leaves it out. The check reads that sentence in inline code or in a script the scan received, and skips it when a branch the build already switched off guards it. page-dev-build-bundle-in-production reads a script\'s file name; this reads what the code says about itself.',
    fixSteps: [
      "Load the .prod.js (Vue 3) or .min.js (Vue 2) build, or build with NODE_ENV=production.",
      "In a Vite or webpack project, deploy the output of the production build command, never the dev server's.",
      "Open the deployed page and check the console is free of the development message.",
    ],
    codeExamples: [
      {
        label: "CDN: the production build",
        language: "html",
        code: '<script src="https://unpkg.com/vue@3.5.13/dist/vue.global.prod.js"></script>',
      },
    ],
    references: [
      "https://vuejs.org/guide/best-practices/production-deployment.html",
      CWE_489,
    ],
    cwe: "CWE-489",
    owasp: "A05:2021",
    seoDescription:
      "Finds a Vue development build served on a live page, spotted from the console message that only the development build prints.",
    evidenceClass: "inferred",
    evidenceNote:
      "Vue's development-only startup message is in the served code; which build actually runs was not tested.",
    run(ctx) {
      const text = codeOf(ctx);
      if (!text) return null;
      for (const re of [PATTERNS.vue3Dev, PATTERNS.vue2Dev]) {
        for (const m of text.matchAll(re)) {
          if (behindSwitchedOffBranch(text, m.index)) continue;
          return {
            evidence: `${where(ctx)} contains Vue's development-build message: "${m[0]}"`,
            excerpts: [excerpt("Console message", m[0], lineOf(ctx, m[0]))],
          };
        }
      }
      return null;
    },
  },
  {
    id: "js-runtime-vue-devtools-enabled",
    title: "Vue DevTools switched on in the page's own script",
    shortTitle: "Vue DevTools enabled",
    category: "configuration",
    severity: "info",
    method: "script-analysis",
    description:
      "An inline script sets Vue.config.devtools or __VUE_PROD_DEVTOOLS__ to true, which turns the DevTools bridge on for a production build.",
    riskImpact:
      "With the bridge on, anyone who opens the Vue DevTools extension on the page can read and edit component state, including state the interface never shows. Everything it exposes is already in the browser, so this is a disclosure of structure, not of server data.",
    explanation:
      "Vue's production builds leave the DevTools hook off. Setting the flag to true is a deliberate choice by the page's author, read here as written. A flag assigned inside a test on the hostname or the environment is skipped, because it is then on only for a developer. Info because it adds no access that the page's own markup does not already give.",
    fixSteps: [
      "Remove the line, or gate it behind a build-time flag that is false in production.",
      "In a bundler setup leave __VUE_PROD_DEVTOOLS__ false (its default) in the production configuration.",
    ],
    codeExamples: [
      {
        label: "Vite: devtools off in production",
        language: "javascript",
        code: "export default defineConfig({\n  define: { __VUE_PROD_DEVTOOLS__: false },\n});",
      },
    ],
    references: [
      "https://vuejs.org/api/compile-time-flags.html",
      "https://v2.vuejs.org/v2/api/#devtools",
    ],
    cwe: "CWE-489",
    owasp: "A05:2021",
    seoDescription:
      "Finds a page whose own script switches Vue DevTools on in production, which lets anyone read and edit component state in the browser.",
    evidenceClass: "observed",
    evidenceNote:
      "The page's script assigns true to Vue's DevTools flag; this is the assignment as written, not a test of the running app.",
    run(ctx) {
      const text = codeOf(ctx);
      if (!text) return null;
      for (const m of text.matchAll(PATTERNS.vueDevtoolsOn)) {
        if (conditionalAt(text, m.index)) continue;
        return {
          evidence: `${where(ctx)} sets ${m[0].split("=")[0]!.trim()} to true.`,
          excerpts: [excerpt("Assignment", m[0], lineOf(ctx, m[0]))],
        };
      }
      return null;
    },
  },
  {
    id: "js-runtime-angular-dev-mode",
    title: "Angular development mode markers in the page",
    shortTitle: "Angular development mode",
    category: "configuration",
    severity: "low",
    method: "dom-structure",
    description:
      "The page's markup carries ng-reflect-* attributes, or its code carries Angular's development-mode message. Angular writes both only in development mode.",
    riskImpact:
      "Development mode adds a second change-detection pass and an attribute per binding that mirrors the bound value into the DOM, so values the interface never shows can sit in the markup. It is also slower. The exposure is the application's internal state and structure, not a way into the server.",
    explanation:
      'In development mode Angular copies each input binding into an ng-reflect-<name> attribute on the element and prints "Angular is running in development mode" when it starts. A production build does neither. The check reads real elements in the parsed page (an attribute written inside a <pre> or <code> block does not count) and the message in code. Only attribute names are shown in the finding, never their values.',
    fixSteps: [
      "Build with ng build (the production configuration is the default) and deploy dist/, not the output of ng serve.",
      "For server-side rendering, run the server with NODE_ENV=production and do not call enableProdMode only in the browser.",
      "Check the deployed markup: no ng-reflect-* attributes should be there.",
    ],
    codeExamples: [
      {
        label: "Build for production",
        language: "bash",
        code: "ng build --configuration production",
      },
    ],
    references: [
      "https://angular.dev/tools/cli/deployment",
      "https://angular.dev/api/core/isDevMode",
      CWE_489,
    ],
    cwe: "CWE-489",
    owasp: "A05:2021",
    seoDescription:
      "Finds an Angular app running in development mode on a live page, from the ng-reflect attributes or message that only that mode produces.",
    evidenceClass: "inferred",
    evidenceNote:
      "ng-reflect attributes or Angular's development message are in the page; Angular writes them only in development mode, but a hand-written copy would match.",
    run(ctx) {
      const reflected = ctx.elements.filter(
        // The attribute test first: ancestors is as long as the nesting, so
        // walking it for every element is quadratic on a deeply nested page.
        (e) =>
          Object.keys(e.attrs).some((k) => k.startsWith("ng-reflect-")) &&
          !e.ancestors.some((a) => DOC_TAGS.has(a)),
      );
      if (reflected.length > 0) {
        const first = reflected[0]!;
        const names = Object.keys(first.attrs)
          .filter((k) => k.startsWith("ng-reflect-"))
          .slice(0, 4);
        return {
          evidence: `${reflected.length === 1 ? "An element carries" : `${reflected.length} elements carry`} Angular's development-mode ng-reflect attributes, for example <${first.tag}> with ${names.join(", ")}.`,
          excerpts: [
            excerpt(
              "Element",
              `<${first.tag} ${names.join(" ")}>`,
              lineAt(ctx.body, first.start),
            ),
          ],
        };
      }
      const text = codeOf(ctx);
      for (const m of text.matchAll(PATTERNS.angularDevMessage)) {
        if (behindSwitchedOffBranch(text, m.index)) continue;
        return {
          evidence: `${where(ctx)} contains Angular's development-mode message: "${m[0]}".`,
          excerpts: [excerpt("Console message", m[0], lineOf(ctx, m[0]))],
        };
      }
      return null;
    },
  },
  {
    id: "js-runtime-angularjs-eol",
    title: "AngularJS 1.x in use, end of life since January 2022",
    shortTitle: "AngularJS end of life",
    category: "supply-chain",
    severity: "medium",
    method: "dom-structure",
    description:
      "The page uses AngularJS 1.x: an ng-app directive on an element, or the library's own license banner with its 1.x version, in a script served under a name other than angular.js.",
    riskImpact:
      "AngularJS stopped receiving security fixes in January 2022. A new sandbox escape or template-injection bug in it will stay unpatched, and AngularJS expressions in user-controlled text have a long history of turning into cross-site scripting.",
    explanation:
      'The file-name check (page-angularjs-legacy-detected) needs a script called angular.js or angular.min.js. This one reads the markup and code instead: the ng-app directive, which modern Angular does not use, or the banner "@license AngularJS v1.x.y" that the library prints at the top of its file. It stays silent when a script named angular.js is present, because that check already reports it, and ignores ng-app written inside a <pre> or <code> block, so a guide about AngularJS is not flagged. Medium because the framework is unpatched and the finding sits on the page that runs it.',
    fixSteps: [
      "Plan a migration to a maintained framework; the Angular team documents the path from AngularJS.",
      "Until then keep user-controlled text out of AngularJS templates and serve a strict Content-Security-Policy without unsafe-eval.",
      "If you cannot migrate yet, evaluate a commercially supported AngularJS long-term-support build.",
    ],
    codeExamples: [],
    references: [
      "https://docs.angularjs.org/misc/version-support-status",
      "https://angular.dev/upgrade-guide",
      CWE_1104,
    ],
    cwe: "CWE-1104",
    owasp: "A06:2021",
    seoDescription:
      "Finds AngularJS 1.x running on a page from its ng-app directive or its own banner, even when the script is not called angular.js.",
    evidenceClass: "inferred",
    evidenceNote:
      "An ng-app directive or an AngularJS 1.x banner is in the page; the version is read from the banner when there is one.",
    run(ctx) {
      if (ctx.scripts.some((s) => s.src && PATTERNS.angularJsFile.test(s.src)))
        return null;
      const banner = PATTERNS.angularJsBanner.exec(codeOf(ctx));
      if (banner) {
        return {
          evidence: `${where(ctx)} carries the AngularJS banner for version ${banner[1]}, an end-of-life 1.x release.`,
          excerpts: [excerpt("Banner", banner[0], lineOf(ctx, banner[0]))],
        };
      }
      const app = ctx.elements.find(
        (e) =>
          ("ng-app" in e.attrs || "data-ng-app" in e.attrs) &&
          !e.ancestors.some((a) => DOC_TAGS.has(a)),
      );
      if (!app) return null;
      return {
        evidence: `A <${app.tag}> element carries the AngularJS ng-app directive, so the page runs AngularJS 1.x.`,
        excerpts: [
          excerpt(
            "Directive",
            `<${app.tag} ${"ng-app" in app.attrs ? "ng-app" : "data-ng-app"}>`,
            lineAt(ctx.body, app.start),
          ),
        ],
      };
    },
  },
  {
    id: "js-runtime-jquery-eol-banner",
    title: "jQuery 1.x or 2.x banner in the page's code, end of life",
    shortTitle: "jQuery 1.x or 2.x",
    category: "supply-chain",
    severity: "low",
    method: "script-analysis",
    description:
      "The code the page serves starts with the license banner of jQuery 1.x or 2.x, branches the jQuery team no longer maintains.",
    riskImpact:
      "jQuery 1.x and 2.x no longer receive fixes, and the advisories fixed only in 3.5 and later (cross-site scripting through HTML passed to .html() and similar methods) stay open in them. A page that passes user-controlled text to those methods can be turned against its own visitors.",
    explanation:
      "jQuery prints its name and exact version in the first comment of its file. This check reads that banner in inline code or in a script the scan received, so it finds a library bundled under any file name, which the file-name checks cannot. It reports the end of support, not a list of advisories: outdated-jquery and the OSV lookup own the CVE view, and read script URLs, so a page they see through its src is not repeated here. jQuery UI and jQuery Migrate banners are not matched.",
    fixSteps: [
      "Upgrade to jQuery 3.7 or later and run the jQuery Migrate plugin once to list what the old code relied on.",
      "If the library is bundled, update the dependency and rebuild rather than patching the bundle.",
    ],
    codeExamples: [
      {
        label: "package.json",
        language: "json",
        code: '{\n  "dependencies": { "jquery": "^3.7.1" }\n}',
      },
    ],
    references: [
      "https://jquery.com/download/",
      "https://blog.jquery.com/2020/04/10/jquery-3-5-0-released/",
      CWE_1104,
    ],
    cwe: "CWE-1104",
    owasp: "A06:2021",
    seoDescription:
      "Finds jQuery 1.x or 2.x in a page's own code from the library's license banner, even when the file is renamed or bundled.",
    evidenceClass: "observed",
    evidenceNote:
      "The library's own banner names its version; no advisory was looked up, only the end of support is reported.",
    run(ctx) {
      const m = PATTERNS.jqueryBanner.exec(codeOf(ctx));
      if (!m) return null;
      return {
        evidence: `${where(ctx)} carries the banner of jQuery ${m[1]}, a branch that no longer gets fixes.`,
        excerpts: [excerpt("Banner", m[0], lineOf(ctx, m[0]))],
      };
    },
  },
  {
    id: "js-runtime-bootstrap3-eol-banner",
    title: "Bootstrap 3 banner in the page's code, end of life",
    shortTitle: "Bootstrap 3",
    category: "supply-chain",
    severity: "low",
    method: "script-analysis",
    description:
      "The code or stylesheet the page serves starts with the banner of Bootstrap 3.x, which reached end of life in July 2019.",
    riskImpact:
      "Bootstrap 3 gets no fixes from the Bootstrap team. Its tooltip, popover and carousel scripts have had cross-site scripting advisories, and a page that feeds user-controlled text to their data attributes inherits them for good.",
    explanation:
      "Bootstrap prints its name and version in the first comment of its CSS and of each plugin's script. The check reads that comment in an inline script, an inline style, or a script or stylesheet served as the response, so it finds a copy served under any name. It names the end of support and not a CVE list; page-outdated-vulnerable-library reads script URLs for the advisories. A banner shown inside a <pre> or <code> block is not read.",
    fixSteps: [
      "Move to Bootstrap 5, which drops the jQuery dependency; the migration guide lists each renamed class.",
      "If you cannot migrate yet, switch to the community-maintained Bootstrap 3 long-term-support fork and keep user-controlled text out of data-template, data-content and data-title.",
    ],
    codeExamples: [
      {
        label: "package.json",
        language: "json",
        code: '{\n  "dependencies": { "bootstrap": "^5.3.3" }\n}',
      },
    ],
    references: [
      "https://getbootstrap.com/docs/versions/",
      "https://getbootstrap.com/docs/5.3/migration/",
      CWE_1104,
    ],
    cwe: "CWE-1104",
    owasp: "A06:2021",
    seoDescription:
      "Finds Bootstrap 3 in a page's own code or stylesheet from its version banner, even when the file is renamed or bundled.",
    evidenceClass: "observed",
    evidenceNote:
      "Bootstrap's own banner names version 3; no advisory was looked up, only the end of support is reported.",
    run(ctx) {
      const m = PATTERNS.bootstrap3Banner.exec(codeOf(ctx));
      if (!m) return null;
      return {
        evidence: `${where(ctx)} carries the banner of Bootstrap ${m[1]}, a branch that reached end of life in July 2019.`,
        excerpts: [excerpt("Banner", flat(m[0]), lineOf(ctx, m[0]))],
      };
    },
  },
  {
    id: "js-runtime-moment-deprecated",
    title: "Moment.js in the page's code, a project in maintenance mode",
    shortTitle: "Moment.js",
    category: "supply-chain",
    severity: "info",
    method: "script-analysis",
    description:
      "The code the page serves starts with Moment.js's banner. Its maintainers say it is a legacy project and recommend other libraries for new work.",
    riskImpact:
      "Moment.js still gets security fixes, but no new features, and its mutable objects and large bundle are why its maintainers point new projects elsewhere. There is no direct attack here; the cost is a dependency that will not improve.",
    explanation:
      'Moment prints "//! moment.js" and "//! version : x.y.z" at the top of its file, and the check needs both lines together, so a locale file, moment-timezone and a page that only mentions the library do not match. It is info because the project\'s own status page calls it done, not unsafe. Known advisories are the job of the vulnerable-library checks.',
    fixSteps: [
      "For new code use Temporal, Luxon, date-fns or Day.js.",
      "Keep Moment patched until the move is done: the advisories fixed in 2.29.4 matter if you parse user-supplied dates.",
    ],
    codeExamples: [
      {
        label: "Luxon",
        language: "javascript",
        code: 'import { DateTime } from "luxon";\nDateTime.now().plus({ days: 7 }).toISODate();',
      },
    ],
    references: ["https://momentjs.com/docs/#/-project-status/"],
    cwe: "CWE-1104",
    owasp: "A06:2021",
    seoDescription:
      "Finds Moment.js in a page's own code from its banner. The project is in maintenance mode, so it only gets fixes and never improves.",
    evidenceClass: "observed",
    evidenceNote:
      "Moment.js's own banner names its version; only its maintenance status is reported.",
    run(ctx) {
      const m = PATTERNS.momentBanner.exec(codeOf(ctx));
      if (!m) return null;
      return {
        evidence: `${where(ctx)} carries the banner of Moment.js ${m[1]}, which its maintainers class as a legacy project.`,
        excerpts: [
          excerpt("Banner", flat(m[0]), lineOf(ctx, m[0].slice(0, 20))),
        ],
      };
    },
  },
  {
    id: "js-runtime-local-path-in-source-url",
    title: "Developer machine path in a sourceURL or public path",
    shortTitle: "Local path in script",
    category: "information-disclosure",
    severity: "low",
    method: "script-analysis",
    description:
      "An inline script has a sourceURL, a sourceMappingURL or a webpack public path that points into a developer's own disk (/Users/, /home/ or a drive letter).",
    riskImpact:
      "The path names the developer's operating system, account name and project folder, and the build was made on that machine rather than in CI. That helps a phishing or password-guessing attempt against the person, and shows the release is not reproducible.",
    explanation:
      "Bundlers write these directives into the output, and they only hold a local path when the build ran on a laptop with an absolute root. The check reads the directive in the page's own inline scripts, so a relative path, a webpack:// name and a https:// map address do not match. Scripts and stylesheets served as the response are read by page-internal-path-disclosed, which is why this one looks at pages only.",
    fixSteps: [
      "Build in CI from a clean checkout instead of on a laptop.",
      "Set the bundler's public path to a URL path (/assets/) and turn off absolute source paths in production, or strip source maps from the deploy.",
      "Check the page source after the next build for any /Users/ or C:\\ left behind.",
    ],
    codeExamples: [
      {
        label: "webpack: a URL public path",
        language: "javascript",
        code: 'module.exports = {\n  output: { publicPath: "/assets/" },\n  devtool: false,\n};',
      },
    ],
    references: [
      "https://webpack.js.org/configuration/output/#outputpublicpath",
      "https://cwe.mitre.org/data/definitions/200.html",
    ],
    cwe: "CWE-200",
    owasp: "A05:2021",
    seoDescription:
      "Finds a page whose inline script names a path on a developer's own disk in a sourceURL or public path, which leaks the account name.",
    evidenceClass: "observed",
    evidenceNote:
      "The path is written in a script directive of the page as served; nothing was inferred.",
    run(ctx) {
      if (!ctx.isHtml) return null;
      const text = ctx.inlineScript;
      const found = [
        ...[...text.matchAll(PATTERNS.localSourceUrl)].map((m) => ({
          what: "sourceURL directive",
          value: m[1]!,
        })),
        ...[...text.matchAll(PATTERNS.localPublicPath)].map((m) => ({
          what: "webpack public path",
          value: m[1]!,
        })),
      ];
      const first = found[0];
      if (!first) return null;
      return {
        evidence: `An inline script's ${first.what} points at ${first.value.slice(0, 80)}, a path on a developer's machine.`,
        excerpts: found
          .slice(0, 3)
          .map((f) => excerpt(f.what, f.value, lineOf(ctx, f.value))),
      };
    },
  },
  {
    id: "js-runtime-nuxt-state-secret-key",
    title: "Secret-named value in the page's Nuxt state",
    shortTitle: "Secret in Nuxt state",
    category: "secrets-extended",
    severity: "high",
    dedupeGroup: "nuxt-state-secret",
    method: "script-analysis",
    description:
      "The window.__NUXT__ state in the page holds a key named like a secret (secret, password, private key) with a long value that is not a placeholder.",
    riskImpact:
      "Everything in __NUXT__ is delivered to every visitor. A value there that is a real secret (a payment key, a database password, a signing key) is public, and whoever reads the page source can use it as the application would.",
    explanation:
      "Nuxt serialises the runtime config marked public, and the page's data, into window.__NUXT__ for hydration. A key that is meant to stay private belongs in the server-only part of the runtime config. A common mistake is putting a secret under the public part, or returning it from a data function. The check needs the state assignment, a key whose name contains secret, password, passwd, private key or signing key (not public or publishable), and a value of 12 or more characters that looks random (it has a digit, and is not a path, a URL or hyphenated words), so a placeholder or a route is skipped. The value is shown cut to its first and last four characters. It does not verify the value is live; page-inline-script-high-entropy-secret may name the same value from the assignment alone, and this check is the one that says it came from Nuxt's state.",
    fixSteps: [
      "Rotate the value now: assume it is known.",
      "Move it to the private part of runtimeConfig (outside the public key) and read it only in server routes or server utilities.",
      "Stop returning it from useAsyncData, useFetch or a page's data function; return only what the page shows.",
    ],
    codeExamples: [
      {
        label: "nuxt.config.ts",
        language: "typescript",
        code: "export default defineNuxtConfig({\n  runtimeConfig: {\n    stripeSecretKey: '', // server only: set by NUXT_STRIPE_SECRET_KEY\n    public: { apiBase: '/api' },\n  },\n});",
      },
    ],
    references: [
      "https://nuxt.com/docs/guide/going-further/runtime-config",
      "https://cwe.mitre.org/data/definitions/540.html",
    ],
    cwe: "CWE-540",
    owasp: "A05:2021",
    seoDescription:
      "Finds a secret-named, random-looking value in a page's window.__NUXT__ state, which every visitor receives with the page.",
    evidenceClass: "inferred",
    evidenceNote:
      "A key named like a secret holds a random-looking value in Nuxt's page state; whether it is live was not tested.",
    run(ctx) {
      const hits: CheckHit[] = [];
      for (const script of ctx.scripts) {
        if (script.src || !PATTERNS.nuxtState.test(script.code)) continue;
        for (const m of script.code.matchAll(PATTERNS.nuxtSecretKey)) {
          const [, name, value] = m;
          if (
            !/secret|password|passwd|private[_-]?key|signing[_-]?key/i.test(
              name!,
            )
          )
            continue;
          if (/public|publishable|site[_-]?key/i.test(name!)) continue;
          if (
            /x{4}|example|sample|dummy|placeholder|your|fake|redacted|(.)\1{5}/i.test(
              value!,
            )
          )
            continue;
          if (/^[/.~]|:\/\/|^[a-z]+(?:[-_.][a-z]+)+$/i.test(value!)) continue;
          if (!/\d/.test(value!) || shannonEntropy(value!) < 3.2) continue;
          hits.push({
            evidence: `Nuxt's window.__NUXT__ state holds "${name}" with the value ${redactSecret(value!)}.`,
            excerpts: [
              excerpt(
                "Nuxt state",
                `${name}: ${redactSecret(value!)}`,
                lineOf(ctx, name!),
              ),
            ],
          });
          if (hits.length >= 3) return hits;
        }
      }
      return hits.length > 0 ? hits : null;
    },
  },
  {
    id: "js-runtime-global-debug-flag",
    title: "Global debug flag switched on in the page's script",
    shortTitle: "Debug flag on",
    category: "client-side",
    severity: "low",
    method: "script-analysis",
    description:
      "A script assigns true to a global debug flag on window (DEBUG, __DEBUG__, DEBUG_MODE, debugMode, isDebug), not inside a test on the host or the environment.",
    riskImpact:
      "Code that reads these flags usually logs request and response bodies, shows extra panels or skips a validation. If the flag is on for every visitor, that output reaches them. How much it shows depends on the code that reads it, which was not run.",
    explanation:
      "Debug switches are common in front-end code, and a few are left set to true in a template that went to production. The check reads an assignment of true on window, globalThis or self in the page's inline code or in a script the scan received. A flag set after a test on the hostname, the environment or a condition is skipped, because then it is on for a developer only; so is an assignment of false. Low: it is a switch the author turned on, and the scan did not see what it does.",
    fixSteps: [
      "Remove the assignment, or set it from a build-time constant that is false in production.",
      "Search the code for readers of the flag and confirm what it enables.",
    ],
    codeExamples: [
      {
        label: "Build-time flag",
        language: "javascript",
        code: "// vite.config.js\ndefine: { __DEBUG__: JSON.stringify(process.env.NODE_ENV !== 'production') }",
      },
    ],
    references: [
      "https://owasp.org/Top10/A05_2021-Security_Misconfiguration/",
      CWE_489,
    ],
    cwe: "CWE-489",
    owasp: "A05:2021",
    seoDescription:
      "Finds a page whose own script sets a global debug flag such as window.DEBUG to true for every visitor, outside any test on the host.",
    evidenceClass: "observed",
    evidenceNote:
      "The flag is assigned true in the page's code, read as written; what the flag changes was not run.",
    run(ctx) {
      const text = codeOf(ctx);
      if (!text) return null;
      for (const m of text.matchAll(PATTERNS.debugFlag)) {
        if (conditionalAt(text, m.index)) continue;
        const name = m[1] ?? m[2]!;
        return {
          evidence: `${where(ctx)} sets the global debug flag ${name} to true.`,
          excerpts: [excerpt("Assignment", m[0], lineOf(ctx, m[0]))],
        };
      }
      return null;
    },
  },
  {
    id: "js-runtime-webpack-eval-dev-bundle",
    title: "webpack development bundle in the page's code",
    shortTitle: "webpack development bundle",
    category: "configuration",
    severity: "low",
    method: "script-analysis",
    description:
      "The code the page serves wraps each module in eval with a webpack-internal sourceURL, the output of a webpack development build.",
    riskImpact:
      "A development bundle exposes the project's module layout and file names, including packages under node_modules, in the browser's debugger. It is also larger and slower than a production build. It is not a way in; it is a map of how the app is built.",
    explanation:
      'webpack\'s development default (devtool eval) writes every module as eval("...") ending in //# sourceURL=webpack-internal:///./path/to/module. A production build never does. The check needs that directive inside the code the scan received, and counts the distinct module paths it names. A plain sourceMappingURL, a webpack:// name in a map and the same text in a <pre> block do not match.',
    fixSteps: [
      "Run the production build (webpack --mode production, or the framework's build command) and deploy its output.",
      "Never deploy the output of the dev server or of a watch build.",
    ],
    codeExamples: [
      {
        label: "webpack.config.js",
        language: "javascript",
        code: 'module.exports = {\n  mode: "production",\n  devtool: false,\n};',
      },
    ],
    references: [
      "https://webpack.js.org/configuration/devtool/",
      "https://webpack.js.org/guides/production/",
      CWE_489,
    ],
    cwe: "CWE-489",
    owasp: "A05:2021",
    seoDescription:
      "Finds a webpack development bundle served on a live page, from the eval and webpack-internal sourceURL it wraps around every module.",
    evidenceClass: "inferred",
    evidenceNote:
      "webpack's development-only sourceURL form is in the served code; a hand-written copy would match too.",
    run(ctx) {
      const text = codeOf(ctx);
      if (!text) return null;
      const modules = new Set<string>();
      for (const m of text.matchAll(PATTERNS.webpackEval)) {
        modules.add(m[1]!);
        if (modules.size >= 50) break;
      }
      if (modules.size === 0) return null;
      const [first] = modules;
      return {
        evidence: `${where(ctx)} wraps ${modules.size === 1 ? "a module" : `${modules.size}${modules.size === 50 ? " or more" : ""} modules`} in eval with a webpack-internal sourceURL, for example ${first}.`,
        excerpts: [
          excerpt(
            "sourceURL",
            `//# sourceURL=webpack-internal:///${first}`,
            lineOf(ctx, `webpack-internal:///${first}`),
          ),
        ],
      };
    },
  },
];

export const pack: CheckPack = {
  pageChecks,
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
