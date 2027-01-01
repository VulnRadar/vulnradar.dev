/**
 * Per-detector tests for the code category.
 *
 * Covers every detector in lib/scanner/checks/code.ts. Every detector
 * is exercised by the smoke harness (callable, no-throw, deterministic);
 * a small number of detectors with simple enough patterns also get
 * explicit positive fixtures.
 *
 * Most code detectors look for specific JS patterns in `<script>`
 * blocks; the fixtures below use straightforward patterns that the
 * detector regexes match directly. Detectors with very narrow patterns
 * (e.g. requiring ≥2 occurrences of a sink) are smoke-only.
 */

import { describe, it, expect } from "vitest";
import { detectors } from "@/lib/scanner/checks/code";
import { runDetectorTests, type DetectorFixtures } from "./_test-harness";

const fixtures: DetectorFixtures = {
  "code-csp-no-trustedtypes": [
    {
      description:
        "innerHTML with no Trusted Types policy and no enforcement fires",
      body: "<script>el.innerHTML = html;</script>",
      expect: "fire",
    },
    {
      description:
        "regression: a CSP that enforces Trusted Types covers the sink without a policy in the page",
      headers: {
        "content-security-policy": "require-trusted-types-for 'script'",
      },
      body: "<script>el.innerHTML = DOMPurify.sanitize(html, { RETURN_TRUSTED_TYPE: true });</script>",
      expect: "skip",
    },
  ],
  "code-cookie-without-httponly": [
    {
      description: "a script writing a session cookie fires",
      body: "<script>document.cookie = 'session=' + id + '; path=/';</script>",
      expect: "fire",
      evidenceIncludes: '"session"',
    },
    {
      // The old pattern matched a word anywhere in the right-hand side, so the
      // variable `token` in Shopify's conversion script counted.
      description: "regression: `token` as a variable value is not the cookie",
      body: "<script>document.cookie = 'loggedConversion=' + token + '; expires=' + d;</script>",
      expect: "skip",
    },
    {
      description:
        "regression: a response whose only cookie is a locale has no finding here",
      cookies: ["locale=en; Path=/; SameSite=Lax"],
      body: "<html><body>hello</body></html>",
      expect: "skip",
    },
    {
      description:
        "regression: prose that says HttpOnly does not suppress a real session write",
      body: "<p>Use HttpOnly cookies.</p><script>document.cookie = 'sid=' + v;</script>",
      expect: "fire",
    },
    {
      description: "text outside a script is not a cookie write",
      body: "<p>document.cookie = 'session=' + id</p>",
      expect: "skip",
    },
    {
      description:
        "a cookie whose name only contains auth or sid is not a session",
      body: "<script>document.cookie = 'author_pref=' + v; document.cookie = 'sidebar_state=' + s;</script>",
      expect: "skip",
    },
    {
      description: "a CSRF token written for Axios is readable by design",
      body: "<script>document.cookie = 'csrftoken=' + t + '; path=/';</script>",
      expect: "skip",
    },
  ],

  "code-cookie-write-no-samesite": [
    {
      description: "a cookie whose name only contains auth is not a session",
      body: "<script>document.cookie = 'author_pref=' + v;</script>",
      expect: "skip",
    },
    {
      description: "a session cookie write with no SameSite fires",
      body: "<script>document.cookie = 'session=' + id + '; path=/';</script>",
      expect: "fire",
      evidenceIncludes: "SameSite",
    },
    {
      description: "the write sets SameSite itself",
      body: "<script>document.cookie = 'session=' + id + '; path=/; SameSite=Lax';</script>",
      expect: "skip",
    },
    {
      description: "a SameSite on another line does not cover this write",
      body: "<script>other = 'a; SameSite=Lax';\ndocument.cookie = 'session=' + id;</script>",
      expect: "fire",
    },
    {
      description: "a non-session cookie is not worth the finding",
      body: "<script>document.cookie = 'loggedConversion=' + token;</script>",
      expect: "skip",
    },
    {
      description:
        "regression: a Set-Cookie header alone is judged by the per-cookie checks, not here",
      cookies: ["locale=en; Path=/"],
      expect: "skip",
    },
  ],

  "code-cookie-missing-secure-http": [
    {
      description: "a cookie without Secure fires",
      cookies: ["session=abc; Path=/; HttpOnly"],
      expect: "fire",
    },
    {
      // headers.get("set-cookie") joined every cookie, so one Secure cookie
      // anywhere in the response hid the insecure one.
      description:
        "regression: an insecure cookie next to a Secure one still fires",
      cookies: ["session=abc; Path=/; HttpOnly", "theme=dark; Path=/; Secure"],
      expect: "fire",
      evidenceIncludes: "session",
    },
    {
      description: "every cookie Secure does not fire",
      cookies: ["session=abc; Path=/; Secure", "theme=dark; Secure"],
      expect: "skip",
    },
    {
      description:
        "regression: a locale cookie without Secure is not a session to hijack",
      cookies: ["locale=en; Path=/", "consent=1; Path=/"],
      expect: "skip",
    },
    {
      description: "a script writing a session cookie with no Secure fires",
      body: "<script>document.cookie = 'session=' + id + '; path=/';</script>",
      expect: "fire",
      evidenceIncludes: '"session"',
    },
    {
      description:
        "regression: a Secure written by some other statement does not cover this write",
      body: "<script>other = 'a; Secure';\ndocument.cookie = 'session=' + id;</script>",
      expect: "fire",
    },
    {
      description: "a session cookie write that sets Secure does not fire",
      body: "<script>document.cookie = 'session=' + id + '; Secure';</script>",
      expect: "skip",
    },
    {
      description:
        "regression: `token` as a variable in a conversion cookie is not a session cookie",
      body: "<script>document.cookie = 'loggedConversion=' + token;</script>",
      expect: "skip",
    },
  ],

  // Fixture ids IC1/IC2 are from the engine-content-code research.
  "insecure-crypto": [
    {
      description: "IC1: the canonical bad code, the name before the call",
      body: "<script>var token = Math.random().toString(36).slice(2);</script>",
      expect: "fire",
      evidenceIncludes: "Math.random",
    },
    {
      description: "the name after the call",
      body: "<script>nonce = Math.random();</script>",
      expect: "fire",
    },
    {
      description: "camelCase and snake_case names count",
      body: "<script>var authToken = Math.random(); var session_id = Math.random();</script>",
      expect: "fire",
    },
    {
      description: "MD5 of a password fires",
      body: "<script>var h = CryptoJS.MD5(password).toString();</script>",
      expect: "fire",
      evidenceIncludes: "MD5",
    },
    {
      description: "SHA1 of a secret fires",
      body: "<script>var h = SHA1(secret);</script>",
      expect: "fire",
      evidenceIncludes: "SHA-1",
    },
    {
      // Shopify's one-line script: the call, then a keydown handler 685
      // characters later. `.*` ran across all of it.
      description:
        "IC2: Math.random() with the word key hundreds of characters away on one line",
      body: `<script>var id=Array.from(Array(32),(()=>Math.random().toString(36)[2])).join('');${" ".repeat(
        685,
      )}document.addEventListener('keydown',function(e){});</script>`,
      expect: "skip",
    },
    {
      description: "jitter for an animation beside a keydown handler",
      body: "<script>el.style.left = Math.random() * 10 + 'px'; window.onkeydown = go;</script>",
      expect: "skip",
    },
    {
      description: "a bare 'key' is not a secret word",
      body: "<script>var key = Math.random();</script>",
      expect: "skip",
    },
    {
      description: "`author` and `tokenizer` are not `auth` or `token`",
      body: "<script>var author = Math.random(); var tokenizer = SHA1(x);</script>",
      expect: "skip",
    },
    {
      description:
        "a secret named 400 characters before the call is out of range",
      body: `<script>var password = 1;${" ".repeat(400)}var y = Math.random();</script>`,
      expect: "skip",
    },
  ],
  "code-csp-missing-trusted-types": [
    {
      description: "innerHTML with no Trusted Types in the CSP",
      headers: { "content-security-policy": "default-src 'self'" },
      body: "<script>el.innerHTML = data;</script>",
      expect: "fire",
    },
    {
      // The check matched /trustedTypes/, the JavaScript API name, which no
      // CSP ever contains, so correctly enforced Trusted Types was reported.
      description:
        "regression: require-trusted-types-for enforces Trusted Types",
      headers: {
        "content-security-policy":
          "default-src 'self'; require-trusted-types-for 'script'",
      },
      body: "<script>el.innerHTML = data;</script>",
      expect: "skip",
    },
    {
      description: "a trusted-types policy directive counts too",
      headers: {
        "content-security-policy": "default-src 'self'; trusted-types app",
      },
      body: "<script>el.innerHTML = data;</script>",
      expect: "skip",
    },
  ],
  "eval-in-scripts": [
    {
      // The false positive that made this product fail its own scan. Next.js
      // streams a server-rendered page back through self.__next_f.push(...),
      // which carries the page's own prose as a JavaScript string literal, so
      // any page that so much as mentions eval( in a paragraph contains
      // eval( inside a <script> tag. Every documentation page and security
      // blog on the internet does that.
      description: "regression: an RSC flight payload is not authored script",
      body: '<script>self.__next_f.push([1,"7:[\\"$\\",\\"p\\",null,{\\"children\\":\\"Never call eval() on user input.\\"}]"])</script>',
      expect: "skip",
    },
    {
      description: "regression: JSON-LD is data, not source",
      body: '<script type="application/ld+json">{"@type":"Article","description":"How eval() leads to XSS"}</script>',
      expect: "skip",
    },
    {
      // It used to be enough to mention __CF$cv$params anywhere in a script,
      // which is what this case asserted: an eval sitting next to the marker
      // was skipped. Only the bootstrap itself is Cloudflare's.
      description: "a script that names Cloudflare's marker is still read",
      body: "<script>window.__CF$cv$params={r:'abc',t:'MTc'};eval(atob(x));</script>",
      expect: "fire",
    },
    {
      description: "a real inline eval still fires",
      body: "<script>const out = eval(userInput);</script>",
      expect: "fire",
      evidenceIncludes: "eval()",
    },
    {
      description: "JSON.parse callers are excluded, as before",
      body: "<script>const data = JSON.parse(raw); eval(data.code);</script>",
      expect: "skip",
    },
  ],

  // ── Detectors whose patterns were rewritten for the DoS sweep ────────────
  // Each of these had two runs competing for the same characters. The
  // rewrite is only correct if the detector still fires on a genuine
  // instance, which is what the "fire" cases below are for.

  "code-jwt-verify-no-secret": [
    {
      description: "jwt.verify called with an empty string secret fires",
      body: "<html><body><script>jwt.verify(token, '');</script></body></html>",
      expect: "fire",
      evidenceIncludes: "signature check can be bypassed",
    },
    {
      description: "a spaced-out call with an undefined secret still fires",
      body: "<html><body><script>jwt.verify( req.token , undefined );</script></body></html>",
      expect: "fire",
    },
    {
      description: "a real secret from the environment does not fire",
      body: "<html><body><script>jwt.verify(token, process.env.JWT_SECRET);</script></body></html>",
      expect: "skip",
    },
    {
      description:
        "an unterminated jwt.verify( followed by whitespace does not fire",
      body: `<html><body><script>jwt.verify(${" ".repeat(4000)}</script></body></html>`,
      expect: "skip",
    },
  ],

  "code-clickjack-target-blank-js-href": [
    {
      description:
        "an anchor with a javascript: href and target=_blank still fires",
      body: '<html><body><a href="javascript:stealTab()" target="_blank">go</a></body></html>',
      expect: "fire",
      evidenceIncludes: "javascript:",
    },
    {
      description: "the inert javascript:void(0) idiom does not fire",
      body: '<html><body><a href="javascript:void(0)" target="_blank">go</a></body></html>',
      expect: "skip",
    },
  ],

  "hardcoded-credentials": [
    {
      description: "a real-looking hardcoded password value fires",
      body: '<script>const config = { password: "Tr0ub4dor&3xyz" };</script>',
      expect: "fire",
    },
    {
      description:
        "React/Vue form-state initializer with an empty password field does not fire",
      body: "<script>const [form, setForm] = useState({ email: '', password: '' });</script>",
      expect: "skip",
    },
    {
      description:
        'a role dropdown option ({ role: "admin" }) does not fire -- a role label is not a credential',
      body: '<script>const roles = [{ role: "admin", label: "Administrator" }];</script>',
      expect: "skip",
    },
    {
      description:
        "UI copy telling the user to enter their password does not fire",
      body: '<div data-i18n=\'{"password": "Enter your password"}\'></div>',
      expect: "skip",
    },
    {
      description: "a masked-input placeholder value does not fire",
      body: '<script>const input = { password: "********" };</script>',
      expect: "skip",
    },
    {
      description:
        "a role-label map with admin/root as KEYS (RBAC display names, not credentials) does not fire -- 3+ sibling key:value pairs signal a label map",
      body: '<script>const ROLE_LABELS = { admin: "Administrator", root: "FullAccess", editor: "Editor" };</script>',
      expect: "skip",
    },
    {
      description:
        'a two-entry route table ({ admin: "/admin/dashboard" }) does not fire -- the value of an `admin` key is a route, not a credential, and there are too few sibling pairs for the label-map guard to catch it',
      body: '<script>const ROUTES = { admin: "/admin/dashboard" };</script>',
      expect: "skip",
    },
    {
      description:
        'a CSS-in-JS class map ({ root: "MuiButton-root" }) does not fire',
      body: '<script>const classes = { root: "MuiButton-root" };</script>',
      expect: "skip",
    },
    {
      description:
        'a translated field label ({ password: "Contraseña" }) does not fire -- a capitalised alphabetic word is UI copy, not a secret',
      body: '<script>const es = { password: "Contraseña" };</script>',
      expect: "skip",
    },
    {
      description:
        'a link to the password-reset route ({ password: "/account/password" }) does not fire',
      body: '<script>const links = { password: "/account/password" };</script>',
      expect: "skip",
    },
    {
      description: "a Firebase sign-in with the password written in it fires",
      body: '<script type="module">const auth = getAuth(app); await signInWithEmailAndPassword(auth, "kiosk@example.com", "Tr0ub4dor&3xyz");</script>',
      expect: "fire",
    },
    {
      description: "the older Firebase call on the auth object fires too",
      body: "<script>firebase.auth().signInWithEmailAndPassword('kiosk@example.com', 'Tr0ub4dor&3xyz');</script>",
      expect: "fire",
    },
    {
      description:
        "a Firebase sign-in with what the visitor typed does not fire",
      body: "<script>signInWithEmailAndPassword(auth, form.email.value, form.password.value);</script>",
      expect: "skip",
    },
    {
      description: "a Firebase sign-in with a placeholder does not fire",
      body: '<script>signInWithEmailAndPassword(auth, "you@example.com", "password");</script>',
      expect: "skip",
    },
  ],

  "insecure-auth": [
    {
      description: "a Basic Authorization header set in script fires",
      body: '<html><body><script>fetch(u, { headers: { "Authorization": "Basic dXNlcjpwYXNz" } });</script></body></html>',
      expect: "fire",
    },
    {
      description: "regression: the header described in prose",
      body: "<html><body><p>Sending Authorization: Basic over plain HTTP exposes the password.</p></body></html>",
      expect: "skip",
    },

    {
      description:
        "an i18n/translation blob with label text for both fields does not fire",
      body: '<script>const t = { username: "Username", password: "Password" };</script>',
      expect: "skip",
    },
    {
      description:
        "a real hardcoded default-credential pair (ordinary username value, real-looking password value) fires",
      body: '<script>const DEFAULT_LOGIN = { username: "admin", password: "hunter2fake" };</script>',
      expect: "fire",
    },
    {
      description: "a pair that shares a prefix fires",
      body: '<script>const DB_USERNAME = "root", DB_PASSWORD = "hunter2fake";</script>',
      expect: "fire",
    },
  ],

  "code-auth-sessionstorage-passwords": [
    {
      description:
        "a password-visibility UI toggle flag (pwdVisible) does not fire",
      body: '<script>sessionStorage.setItem("pwdVisible", "false");</script>',
      expect: "skip",
    },
    {
      description:
        "a differently-prefixed key (passwordResetRequested) does not fire",
      body: '<script>sessionStorage.setItem("passwordResetRequested", "1");</script>',
      expect: "skip",
    },
    {
      description: "an exact 'password' key fires",
      body: '<script>sessionStorage.setItem("password", userPassword);</script>',
      expect: "fire",
    },
  ],

  "innerhtml-xss-sink": [
    {
      description:
        "two innerHTML assignments from plain variables (no sanitizer) fire",
      body: "<script>el1.innerHTML = userInput; el2.innerHTML = otherInput;</script>",
      expect: "fire",
      evidenceIncludes: "innerHTML assignments",
    },
    {
      description:
        "el.innerHTML = DOMPurify.sanitize(x) is the documented-correct fix for this sink, not the vulnerability -- rendering a list of sanitized comments does not fire",
      body: "<script>el1.innerHTML = DOMPurify.sanitize(c.html); el2.innerHTML = DOMPurify.sanitize(c.html2);</script>",
      expect: "skip",
    },
    {
      description: "IH1: one assignment from location.hash fires on its own",
      body: "<script>d.innerHTML = location.hash.slice(1);</script>",
      expect: "fire",
      evidenceIncludes: "URL, storage or a message",
    },
    {
      description: "a value assigned from the URL one hop earlier is tainted",
      body: "<script>var q = new URLSearchParams(location.search).get('q');\nbox.innerHTML = q;</script>",
      expect: "fire",
      evidenceIncludes: "URL, storage or a message",
    },
    {
      description:
        "IH2: one value the page sets to its own constant markup does not fire",
      body: "<script>var tpl = '<b>hi</b>'; a.innerHTML = tpl; b.innerHTML = tpl;</script>",
      expect: "skip",
    },
    {
      description: "a literal start does not hide a tainted value after it",
      body: "<script>d.innerHTML = '<p>' + location.hash;</script>",
      expect: "fire",
      evidenceIncludes: "URL, storage or a message",
    },
    {
      description: "a tainted value on the line after the = is still read",
      body: "<script>d.innerHTML =\n  location.hash;</script>",
      expect: "fire",
      evidenceIncludes: "URL, storage or a message",
    },
    {
      description: "a literal-only markup string is not an input",
      body: "<script>a.innerHTML = '<b>x</b>'; b.innerHTML = '<i>y</i>';</script>",
      expect: "skip",
    },
    {
      description: "a comparison is not an assignment",
      body: "<script>if (a.innerHTML == x && b.innerHTML == y) go();</script>",
      expect: "skip",
    },
    {
      // Judge.me / Shopify vendor inline code on nullkommawein.de: a bundled
      // blob (one long line) writing a style tag's own css.
      description:
        "untainted writes inside a vendor-shaped blob do not fire, a tainted one does",
      body: `<script>/*! lib v1.2.3 */${"var a=1;".repeat(700)}s.innerHTML=theme.css;t.innerHTML=other.css;</script>`,
      expect: "skip",
    },
    {
      description: "a tainted write inside a vendor-shaped blob still fires",
      body: `<script>/*! lib v1.2.3 */${"var a=1;".repeat(700)}s.innerHTML=location.hash;</script>`,
      expect: "fire",
    },
  ],

  "outerhtml-xss-sink": [
    {
      description: "outerHTML assignment",
      body: "<html><body><script>document.body.outerHTML = name + '<div>' + '</div>';</script></body></html>",
      expect: "fire",
    },
  ],

  "document-write-sink": [
    {
      description: "document.write call",
      body: "<html><body><script>document.write('<h1>' + title + '</h1>');</script></body></html>",
      expect: "fire",
    },
  ],

  "insertadjacenthtml-sink": [
    {
      description: "insertAdjacentHTML call",
      body: "<html><body><script>el.insertAdjacentHTML('beforeend', html);</script></body></html>",
      expect: "fire",
    },
  ],

  "unsafe-setattribute": [
    {
      description: "setAttribute with on-handler",
      body: "<html><body><script>el.setAttribute('onclick', 'do(' + x + ')');</script></body></html>",
      expect: "fire",
    },
    {
      description: "an on-handler set to a literal does not fire",
      body: "<script>el.setAttribute('onclick', 'go()');</script>",
      expect: "skip",
    },
    {
      // comsky.ai/chat: the link is rebuilt from its own href plus a code.
      description:
        "SA1: href set from a value the page built itself does not fire",
      body: "<script>a.addEventListener('click',function(){var next = withReferral(href, code);\nanchor.setAttribute('href', next);});</script>",
      expect: "skip",
    },
    {
      description: "SA2: href set from a query parameter fires",
      body: "<script>var next = new URLSearchParams(location.search).get('next');\nlink.setAttribute('href', next);</script>",
      expect: "fire",
      evidenceIncludes: "URL, storage or a message",
    },
    {
      description: "href set straight from location.hash fires",
      body: "<script>link.setAttribute('href', location.hash.slice(1));</script>",
      expect: "fire",
    },
    {
      description:
        "SA3: a lazy-loader swapping data-src into src does not fire",
      body: "<script>img.setAttribute('src', img.getAttribute('data-src'));</script>",
      expect: "skip",
    },
    {
      description: "an image receiver is skipped even when its src is tainted",
      body: "<script>thumbImg.setAttribute('src', location.hash.slice(1));</script>",
      expect: "skip",
    },
    {
      description:
        "an on-handler set from a computed value inside a vendor blob",
      body: `<script>/*! lib v1.2.3 */${"var a=1;".repeat(700)}el.setAttribute('onclick', 'do(' + x + ')');</script>`,
      expect: "skip",
    },
  ],

  "code-window-open-without-noopener": [
    {
      description: "WO1: a cross-origin window.open with no features fires",
      body: "<script>window.open('https://other.example/x');</script>",
      expect: "fire",
    },
    {
      description: "a link built at run time fires",
      body: "<script>window.open(url, '_blank');</script>",
      expect: "fire",
    },
    {
      description: "WO2: an unrelated rel=noopener link does not hide the call",
      body: '<a href="https://a.example" target="_blank" rel="noopener">a</a><script>window.open("https://other.example/x");</script>',
      expect: "fire",
    },
    {
      description:
        "a call with a parenthesis in its first argument is read whole",
      body: "<script>window.open(build(a, b) + '/x', '_blank');</script>",
      expect: "fire",
    },
    {
      description: "noopener in the features string does not fire",
      body: "<script>window.open('https://other.example/x', '_blank', 'noopener,noreferrer');</script>",
      expect: "skip",
    },
    {
      description: "noopener on a different call does not cover this one",
      body: "<script>window.open('https://a.example/', '_blank', 'noopener'); window.open('https://b.example/', '_blank');</script>",
      expect: "fire",
    },
    {
      description: "a blank window to write into does not fire",
      body: "<script>var w = window.open('', '_blank'); w.document.write(html);</script>",
      expect: "skip",
    },
    {
      description: "about:blank does not fire",
      body: "<script>window.open('about:blank');</script>",
      expect: "skip",
    },
    {
      description: "WO3: a same-origin path does not fire",
      body: "<script>window.open('/print/42', '_blank');</script>",
      expect: "skip",
    },
    {
      description: "the page's own host does not fire",
      url: "https://example.com/p",
      body: "<script>window.open('https://example.com/print');</script>",
      expect: "skip",
    },
    {
      description: "opener cleared on the next statement does not fire",
      body: "<script>var w = window.open('https://other.example/x'); w.opener = null;</script>",
      expect: "skip",
    },
    {
      description: "_self replaces this window, so nothing is handed over",
      body: "<script>window.open('https://other.example/x', '_self');</script>",
      expect: "skip",
    },
    {
      description:
        "a features string written as a template over two lines is read",
      body: "<script>window.open('https://other.example/x', '_blank', `width=600,\nheight=400`);</script>",
      expect: "fire",
    },
    {
      description: "a features string held in a variable cannot be read",
      body: "<script>window.open('https://other.example/x', '_blank', FEATURES);</script>",
      expect: "skip",
    },
    {
      description: "a call in an inline handler attribute is read",
      body: "<button onclick=\"window.open('https://other.example/x')\">go</button>",
      expect: "fire",
    },
  ],

  "function-constructor": [
    {
      description: "new Function() constructor",
      body: "<html><body><script>const fn = new Function('a', 'b', code);</script></body></html>",
      expect: "fire",
    },
  ],

  "localstorage-sensitive": [
    {
      description: "localStorage with token",
      body: "<html><body><script>localStorage.setItem('token', authToken);</script></body></html>",
      expect: "fire",
    },
  ],

  "default-credentials": [
    {
      description:
        "a bare default-credential reference with no surrounding warning language fires",
      body: "<html><body><p>Backend login: admin/admin</p></body></html>",
      expect: "fire",
      evidenceIncludes: "admin/admin",
    },
    {
      description:
        "a first-login banner telling the user to change the default credentials does not fire -- it's a security notice, not an exposed credential",
      body: "<html><body><p>Default username and password is admin/admin. Please change it after first login.</p></body></html>",
      expect: "skip",
    },
    {
      description: "an article naming the pair in its text does not fire",
      body: '<html><head><meta property="og:type" content="article"></head><body><h1>Why guest/guest won\'t work</h1><p>RabbitMQ refuses guest/guest from another machine.</p></body></html>',
      expect: "skip",
    },
    {
      description: "a pair in a script still fires on an article",
      body: '<html><head><script type="application/ld+json">{"@type":"BlogPosting"}</script></head><body><p>Hi</p><script>const login = "admin/admin";</script></body></html>',
      expect: "fire",
      evidenceIncludes: "admin/admin",
    },
  ],

  "path-traversal-indicators": [
    {
      description: "a traversal inside a parameter fires",
      body: '<a href="/download?file=../../etc/passwd">Get</a>',
      expect: "fire",
    },
    {
      // knowledge.wslatl.com: a ?path= link, and "../" in the guide's text.
      description: "regression: ../ in the text after an unrelated ?path= link",
      body: '<a href="/report?path=%2Farticle%2Fsetup">Report</a><p>Choose Move and type ../ in the box.</p>',
      expect: "skip",
    },
  ],

  "sql-injection-patterns": [
    {
      description:
        "a SQL query concatenated with a request-derived variable inside an inline script fires",
      body: '<html><body><script>const q = "SELECT * FROM users WHERE id = " + req.query.id;</script></body></html>',
      expect: "fire",
      evidenceIncludes: "SQL patterns in inline scripts",
    },
    {
      description:
        "a static hardcoded SQL string constant (e.g. sample/demo query text) with no concatenation does not fire",
      body: '<html><body><script>const sample = "SELECT * FROM users WHERE active = 1"; console.log(sample);</script></body></html>',
      expect: "skip",
    },
    {
      description:
        "regression: a doc page that prints a query in a <pre> block AND then genuinely concatenates the identical query in a script still fires -- each hit is scored at its own offset, where the old body.indexOf(text) lookup collapsed both onto the <pre> copy and dropped the real one",
      body:
        "<html><body><pre>\nSELECT * FROM users WHERE id = 1\n</pre>\n<p>" +
        "filler ".repeat(60) +
        '</p>\n<script>\nconst q = "SELECT * FROM users WHERE id = 1" + req.query.id;\n</script></body></html>',
      expect: "fire",
      evidenceIncludes: "SQL patterns in inline scripts",
    },
  ],

  // ── hardcoded-secrets severity tiers ──────────────────────────────────
  //
  // Split by whether the credential format has a legitimate reason to be
  // client-visible (see lib/scanner/checks/code.ts for the full pattern
  // lists and reasoning per tier). The AWS-key case pins the critical tier
  // still fires for genuine server-only secrets; the Google-API-key case
  // is the regression test for the bug that motivated the split — a
  // scan of walmart.com matched Google API keys via this check's old flat
  // "critical" severity, which alone was enough to mark the whole scan
  // "unsafe" even though Google API keys are designed to be client-visible
  // and are already covered by google-api-key-exposed
  // (content.json) and secret-google-maps-api-key (secrets-extended.json).
  "hardcoded-secrets": [
    {
      description:
        "regression: a connection string example repeated in the flight payload",
      body: `<html><body><pre>DATABASE_URL=postgresql://vulnradar:s3cretPassw0rd@db.internal:5432/vulnradar</pre>${'<script>self.__next_f.push([1,"DATABASE_URL=postgresql://vulnradar:s3cretPassw0rd@db.internal:5432/vulnradar\\n# next"])</script>'}</body></html>`,
      expect: "skip",
    },

    {
      description:
        "AWS access key — genuine server-only secret, stays critical",
      body: "<script>const key = 'AKIAABCDEFGHIJKLMNOP';</script>",
      expect: "fire",
      evidenceIncludes: "AWS Access Key",
    },
    {
      description:
        "Google API key ALONE must not fire here — no legitimate-secret pattern present, and the format is covered by google-api-key-exposed / secret-google-maps-api-key at their own lower severities instead of being re-flagged critical",
      body: "<script>const mapsKey = 'AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe';</script>",
      expect: "skip",
    },
    {
      description:
        "Twilio SID as a real quoted string literal near a Twilio-related identifier — genuine embedded credential shape, stays critical",
      body: "<script>const twilioAccountSid = 'AC1234567890abcdef1234567890abcdef';</script>",
      expect: "fire",
      evidenceIncludes: "Twilio Account SID",
    },
    {
      description:
        "regression: 'AC' + 32 hex chars occurring unquoted inside an unrelated hash (a cache-busting asset hash, not a credential) must NOT fire — this exact shape misfired on google.com/bing.com bulk-scan output before the quote-boundary fix",
      body: '<html><body><img src="/logo.png?v=ffffACfedcba9876543210fedcba98765432"></body></html>',
      expect: "skip",
    },
    {
      description:
        "regression: 'AC' + 32 hex chars quoted but with no Twilio-related keyword anywhere nearby must NOT fire — this exact shape misfired on google.com's minified homepage bundle after the quote-boundary fix alone",
      body: "<script>const x = 'ACAAACEAAAAAAAAAAAAAAAAAAAAAAAACEA';</script>",
      expect: "skip",
    },
    {
      description:
        "Facebook token as a real quoted string literal, stays critical",
      body: `<script>const fbToken = 'EAA${"a".repeat(100)}';</script>`,
      expect: "fire",
      evidenceIncludes: "Facebook Token",
    },
    {
      description:
        "regression: 'EAA' + 100 alphanumeric chars occurring unquoted inside an unrelated base64-ish blob must NOT fire",
      body: `<html><body><div data-tracking-blob="xxEAA${"b".repeat(100)}yy"></div></body></html>`,
      expect: "skip",
    },
    {
      description:
        "a real hardcoded database connection string assigned to dsn= still fires",
      body: '<script>const dsn = "postgres://user:pass@db.internal:5432/mydb";</script>',
      expect: "fire",
      evidenceIncludes: "Connection String",
    },
    {
      description:
        'regression: a Sentry DSN (dsn: "https://...@sentry.io/...") must NOT fire as "Connection String" -- this codebase\'s own Sentry DSN pattern (client-exposed tier) already documents it as not a secret per Sentry\'s own docs, but the old bare "dsn=" match with no scheme check flagged it critical anyway; reproduces the roblox.com bulk-scan false positive',
      body: '<script>Sentry.init({ dsn: "https://abc123def456abc123def456abc123df@o123456.ingest.sentry.io/1234304" });</script>',
      expect: "skip",
    },
  ],

  "hardcoded-secrets-high-risk": [
    {
      description:
        "HuggingFace write token — real secret, but blast radius is one vendor account, not full infra (high, not critical)",
      body: "<script>const t = 'hf_1234567890abcdefghijklmnopqrstuvwxyzAB';</script>",
      expect: "fire",
      evidenceIncludes: "HuggingFace Token",
    },
    {
      description: "clean page has nothing to flag",
      body: "<html><body><p>Nothing sensitive here.</p></body></html>",
      expect: "skip",
    },
  ],

  "hardcoded-secrets-client-exposed": [
    {
      // All four tiers, one of them critical, used to switch off for the
      // whole page when the body contained the words "documentation",
      // "example" and "api" anywhere at all. A footer with a Documentation
      // link and an API link was enough, so a genuinely leaked key on such a
      // page was never reported.
      description:
        "regression: a real key still fires on a page whose footer says documentation and api",
      body: '<footer><a href="/docs">Documentation</a> <a href="/api">API</a> <p>For example, see the guide.</p></footer><script>mapboxgl.accessToken = "pk.eyJhbGciOiJIUzI1NiJ9.aBcDeFgHiJkLmN123";</script>',
      expect: "fire",
      evidenceIncludes: "Mapbox Public Token",
    },
    {
      description:
        "a key shown only inside a code block is being demonstrated, not leaked",
      body: '<p>Set your key:</p><pre><code>mapboxgl.accessToken = "pk.eyJhbGciOiJIUzI1NiJ9.aBcDeFgHiJkLmN123";</code></pre>',
      expect: "skip",
    },
    {
      description:
        "Mapbox public token (pk. prefix is Mapbox's own client-safe convention) — medium, matches this codebase's Google-key precedent",
      body: "<script>mapboxgl.accessToken = 'pk.eyJhbGciOiJIUzI1NiJ9.aBcDeFgHiJkLmN123';</script>",
      expect: "fire",
      evidenceIncludes: "Mapbox Public Token",
    },
    {
      description: "clean page has nothing to flag",
      body: "<html><body><p>Nothing sensitive here.</p></body></html>",
      expect: "skip",
    },
  ],

  "hardcoded-secrets-low-risk": [
    {
      description:
        "Firebase Realtime Database URL is a hostname, not a credential — informational (low)",
      body: "<script>const db = 'https://my-app-prod.firebaseio.com';</script>",
      expect: "fire",
      evidenceIncludes: "Firebase Database URL",
    },
    {
      description: "clean page has nothing to flag",
      body: "<html><body><p>Nothing sensitive here.</p></body></html>",
      expect: "skip",
    },
  ],

  "code-cookie-samesite-none-http": [
    {
      description:
        "a cookie genuinely sets SameSite=None without Secure, among other Set-Cookie headers that are fine",
      cookies: [
        "isoLoc=US_CA; Domain=.example.com; Path=/",
        "widget=1; SameSite=None",
        "bm_mi=xyz; Secure; SameSite=None",
      ],
      expect: "fire",
      evidenceIncludes: "downgrade risk",
    },
    {
      description:
        "the ONLY cookie using SameSite=None also has Secure — must not fire just because another unrelated cookie in the same response lacks Secure",
      cookies: [
        "isoLoc=US_CA; Domain=.example.com; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT",
        "ak_bmsc=abc123; Path=/; HttpOnly",
        "bm_mi=xyz; Secure; SameSite=None",
      ],
      expect: "skip",
    },
    {
      description: "no cookies at all",
      body: "<html><body>Hello</body></html>",
      expect: "skip",
    },
  ],
  // Both patterns were rewritten to stay linear on a page of repeated start
  // words. These pin that they still match what they matched before.
  "code-timing-hmac-equality": [
    {
      description: "an hmac() call compared with ===",
      body: "<script>if (hmac(secret, payload) === signature) ok();</script>",
      expect: "fire",
    },
    {
      description: "an hmac() call nested in an earlier one",
      body: "<script>if (hmac(hmac(key, a) === b) ok();</script>",
      expect: "fire",
    },
    {
      description:
        "regression: HMAC in a comment above an unrelated comparison",
      body: "<script>// HMAC check, HMAC digest\nif (digest === expected) ok();</script>",
      expect: "skip",
    },
    {
      description: "regression: an empty hmac() call",
      body: "<script>if (hmac() === x) ok();</script>",
      expect: "skip",
    },
    {
      description: "regression: an = between HMAC and the comparison",
      body: "<script>const HMAC = compute(); if (a === b) ok();</script>",
      expect: "skip",
    },
  ],
};

runDetectorTests(detectors, fixtures);

/**
 * A page ABOUT a vulnerable pattern is not that vulnerability.
 *
 * Every code-* detector except the secret matchers (which judge doc blocks per
 * match themselves) used to run on the raw body, so a security tutorial that
 * shows string-built SQL or exec() with a shell in a <pre><code> block was
 * reported as critical SQL injection and command injection in the site itself.
 * This product's own docs render examples exactly that way. One body carrying
 * a representative anti-pattern from each family, all inside code examples,
 * must produce nothing.
 */
describe("code detectors ignore documentation examples", () => {
  const examples = [
    `const result = await pool.query("SELECT * FROM users WHERE email = " + req.body.email);`,
    `exec("convert " + req.query.file, { shell: true });`,
    `child_process.exec(\`ls \${req.params.dir}\`);`,
    `const obj = pickle.loads(request.data)`,
    `ObjectInputStream in = new ObjectInputStream(request.getInputStream());`,
    `fetch(req.query.url).then(r => r.text())`,
    `element.innerHTML = location.hash.slice(1);`,
    `jwt.verify(token, secret, { algorithms: ["none"] })`,
  ];
  const body = `<!doctype html><html><body><article><h1>Common mistakes</h1>${examples
    .map(
      (e) =>
        `<p>Do not write this:</p><pre><code class="language-js">${e
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")}</code></pre>`,
    )
    .join("")}</article></body></html>`;

  it("reports none of the patterns shown as examples", () => {
    const headers = new Headers({ "content-type": "text/html" });
    const firing = (b: string) =>
      new Set(
        Object.entries(detectors)
          .filter(([id]) => !id.startsWith("hardcoded-secrets"))
          .filter(([, fn]) => fn("https://example.com/docs", headers, b))
          .map(([id]) => id),
      );
    // Compared against the same page with the examples removed, so a check
    // that fires on the response headers alone (a missing X-Frame-Options,
    // say) is not mistaken for one that read the examples.
    const baseline = firing(
      "<!doctype html><html><body><article><h1>Common mistakes</h1></article></body></html>",
    );
    const fromExamples = [...firing(body)].filter((id) => !baseline.has(id));
    expect(fromExamples).toEqual([]);
  });

  it("still reports the same pattern shipped in a live script", () => {
    const headers = new Headers({ "content-type": "text/html" });
    const live = `<!doctype html><html><body><script>${examples[0]}</script></body></html>`;
    const fired = Object.entries(detectors)
      .filter(([, fn]) => fn("https://example.com/", headers, live))
      .map(([id]) => id);
    expect(fired.length).toBeGreaterThan(0);
  });
});

describe("sink detectors stay linear on a page of repeated sinks", () => {
  const headers = new Headers({ "content-type": "text/html" });
  const page = (unit: string) =>
    `<html><body><script>${unit.repeat(20000)}</script></body></html>`;

  it.each([
    ["innerhtml-xss-sink", "a.innerHTML = b;\n"],
    ["unsafe-setattribute", "a.setAttribute('href', b);\n"],
    ["code-window-open-without-noopener", "window.open(u, '_blank');"],
    ["insecure-crypto", "x = Math.random(); "],
    ["insecure-crypto", "MD5(x); "],
  ])("%s reads %j without a pass per occurrence", (id, unit) => {
    const started = performance.now();
    detectors[id]("https://example.com/", headers, page(unit));
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
