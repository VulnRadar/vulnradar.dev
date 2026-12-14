/**
 * Per-detector tests for the vibe-code category.
 *
 * This category's whole premise is scanning page content for source-code
 * patterns (eval(), SQL string concatenation, hardcoded credential
 * comparisons, etc.) that indicate a real security gap was shipped. None
 * of these detectors restricted their search to genuine <script> content,
 * so a page that merely *documents* one of these patterns as a code
 * example -- a tutorial, a security blog post, or this product's own
 * /docs pages, which render every check's "Bad (AI-generated)" sample as
 * literal <pre>/<code> text -- self-triggered the same detector as a real
 * finding. Fixtures below pin down the fix (stripDocBlocks) and the
 * separate XML-namespace false positive in vibe-http-not-https.
 */

import { detectors } from "@/lib/scanner/checks/vibe-code";
import { runDetectorTests, type DetectorFixtures } from "./_test-harness";

const fixtures: DetectorFixtures = {
  "vibe-predictable-userid": [
    {
      description:
        "regression: a URL that drew a problem+json refusal shows nothing about the id in it",
      url: "https://api.example.com/v1/users/7",
      body: '{"type":"about:blank","title":"Forbidden","status":403}',
      expect: "skip",
    },
    {
      description: "a numeric id in a URL that answered still fires",
      url: "https://api.example.com/v1/users/7",
      body: '{"id":7,"name":"Ada"}',
      expect: "fire",
    },
  ],
  "vibe-insecure-deserialize": [
    {
      description: "node-serialize loaded in script fires",
      body: "<html><body><script>const serialize = require('node-serialize');</script></body></html>",
      expect: "fire",
    },
    {
      description: "regression: a link whose slug names the module",
      body: '<html><body><script src="/app.js"></script><a href="/checks/code-deser-node-serialize">node-serialize</a></body></html>',
      expect: "skip",
    },
  ],
  "vibe-debug-endpoint": [
    {
      description: "a debug route in script fires",
      body: "<html><body><script>app.get('/debug', handler);</script></body></html>",
      expect: "fire",
    },
    {
      description: "regression: a debug endpoint described in prose",
      body: "<html><body><p>Remove the /debug endpoint before launch.</p></body></html>",
      expect: "skip",
    },
  ],

  "vibe-no-rate-limit": [
    {
      description:
        "a login handler in the page's own script with no limiter in it fires",
      body: "<html><body><script>async function loginHandler(req) { return check(req.body.password); }</script></body></html>",
      expect: "fire",
      evidenceIncludes: "page's own script",
    },
    {
      description: "a limiter named in the same script clears it",
      body: "<html><body><script>const limiter = rateLimit({ max: 5 }); function loginHandler(req) { return check(req.body.password); }</script></body></html>",
      expect: "skip",
    },
    {
      description: "prose that says 'login handler' is not code",
      body: "<html><body><p>Our login handler is documented below.</p><script>var a = 1;</script></body></html>",
      expect: "skip",
    },
    {
      description:
        "a vendor bundle is skipped: minified, over 4 KB, and not the site's code",
      body: `<html><body><script>${"function loginHandler(a){return a}var t=1;".repeat(150)}</script></body></html>`,
      expect: "skip",
    },
    {
      description:
        "a vendor bundle that mentions throttle does not clear the site's own login handler",
      body: `<html><body><script>function loginHandler(req) { return 1; }</script><script>${"var throttle=function(){};".repeat(300)}</script></body></html>`,
      expect: "fire",
    },
  ],

  "vibe-no-input-validation": [
    {
      // The check has never fired. Its "is there validation" test was a
      // substring match for zod|joi|yup|ajv|validate|schema|safeParse|parse
      // against the whole page: "joi" is inside .join(, "parse" is inside
      // JSON.parse, and "schema" is inside the schema.org URL that every
      // page with JSON-LD carries. Something always matched.
      description:
        "regression: an unvalidated spread beside .join() and schema.org still fires",
      body: '<script>const tags = list.join(","); const link = "https://schema.org/Thing"; const user = { ...req.body }; await db.users.update(user);</script>',
      expect: "fire",
      evidenceIncludes: "no schema validation",
    },
    {
      description: "a spread validated by zod nearby does not fire",
      body: "<script>const data = schema.safeParse(req.body); const user = { ...req.body };</script>",
      expect: "skip",
    },
    {
      description: "a spread validated by Joi nearby does not fire",
      body: "<script>const { value } = Joi.object(shape).validate(req.body); const user = { ...req.body };</script>",
      expect: "skip",
    },
    {
      description: "Object.assign from the request body fires too",
      body: "<script>Object.assign(account, req.body);</script>",
      expect: "fire",
      evidenceIncludes: "no schema validation",
    },
    {
      description: "no spread of the request body at all does not fire",
      body: "<script>const user = { name: req.body.name };</script>",
      expect: "skip",
    },
  ],
  "vibe-base64-sensitive": [
    {
      description:
        "a Base64 blob that decodes to user:password assigned to a credential variable fires -- this is the pattern the check is named for",
      body: '<script>const secret = "dXNlcjpwYXNzd29yZDEyMw==";</script>',
      expect: "fire",
      evidenceIncludes: "Base64",
    },
    {
      description:
        "a 32-character hex CSRF token does not fire -- hex satisfies the Base64 character class but decodes to unprintable bytes, so it was never an encoded credential",
      body: '<script>const csrfToken = "9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c";</script>',
      expect: "skip",
    },
  ],

  "vibe-eval-usage": [
    {
      description:
        "a documentation page showing eval() as a 'Bad' code example inside a <pre> block does not fire",
      body: "<script>var x=1;</script><pre>// Bad (AI-generated)\nconst result = eval('(' + serverResponse + ')');</pre>",
      expect: "skip",
    },
    {
      description: "eval() actually present in a live inline script fires",
      body: "<script>const result = eval(userInput);</script>",
      expect: "fire",
      evidenceIncludes: "eval",
    },
    {
      description:
        "prose that merely mentions eval() in a paragraph, on a page that also has an unrelated script, does not fire (scoped to script content, not the whole body)",
      body: "<p>Security tip: never use eval() with untrusted input.</p><script>console.log('hi');</script>",
      expect: "skip",
    },
  ],
  "vibe-jwt-none-alg": [
    {
      description:
        "jwt.verify() that specifies an algorithms allowlist alongside a getKey() callback does not fire (nested paren no longer truncates the capture before the option is seen)",
      body: "<script>jwt.verify(token, getKey(), { algorithms: ['HS256'] });</script>",
      expect: "skip",
    },
    {
      // Used to fire at critical. jsonwebtoken 9 rejects unsigned tokens unless
      // "none" is listed, so an omitted option is not a forgeable login.
      description:
        "jwt.verify() with no algorithms option is not an alg-none flaw",
      body: "<script>jwt.verify(token, secret);</script>",
      expect: "skip",
    },
    {
      description: "an algorithms list that explicitly allows none fires",
      body: "<script>jwt.verify(token, secret, { algorithms: ['HS256', 'none'] });</script>",
      expect: "fire",
      evidenceIncludes: "none",
    },
  ],
  "vibe-weak-random": [
    {
      description:
        "Math.random() genuinely used to build a security token fires",
      body: "<script>const value = Math.random().toString(36); const kind = 'token';</script>",
      expect: "fire",
      evidenceIncludes: "Math.random()",
    },
    {
      description:
        "Math.random() used for an unrelated DOM element id, with 'productId' appearing much later on the same long minified line, does not fire (bounded proximity window)",
      body:
        "<script>const domId=Math.random().toString(36);" +
        "x".repeat(200) +
        "const productId=42;</script>",
      expect: "skip",
    },
    {
      description:
        "trigger word matches only as a substring of an unrelated identifier ('gridSize') right after Math.random(), not a standalone term -- does not fire",
      body: "<script>const gridSize = Math.random() * 10;</script>",
      expect: "skip",
    },
  ],
  "vibe-sql-string-concat": [
    {
      description:
        "a tutorial's <code> block demonstrating SQL injection as a teaching example does not fire",
      body: "<script>var x=1;</script><code>const query = `SELECT * FROM users WHERE id = ${req.params.id}`;</code>",
      expect: "skip",
    },
    // The first pattern's `\s+.*` pair was the quadratic one (19.5 seconds on
    // a 128 KB body of `'SELECT` followed by whitespace), so the shipped
    // concatenation it exists to catch needs its own case.
    {
      description:
        "a quoted SELECT concatenated with a variable at the WHERE clause fires",
      body: "<script>const q = 'SELECT * FROM users WHERE id = ' + userId;</script>",
      expect: "fire",
      evidenceIncludes: "SQL string concatenation",
    },
    {
      description:
        "a parameterised query with the same shape of literal does not fire",
      body: "<script>const q = db.query('SELECT * FROM users WHERE id = $1', [userId]);</script>",
      expect: "skip",
    },
    {
      description:
        "a quoted SELECT followed by a long whitespace run does not fire",
      body: `<script>const q = 'SELECT${" ".repeat(4000)}</script>`,
      expect: "skip",
    },
  ],
  "vibe-http-not-https": [
    {
      description:
        "inline SVG using the standard http://www.w3.org/2000/svg namespace does not fire",
      body: '<script>var x=1;</script><svg xmlns="http://www.w3.org/2000/svg"></svg>',
      expect: "skip",
    },
    {
      description:
        "JSON-LD structured data using the schema.org context does not fire",
      body: '<script type="application/ld+json">{"@context":"http://schema.org","@type":"Product"}</script>',
      expect: "skip",
    },
    {
      description: "a genuine hardcoded http:// API endpoint still fires",
      body: "<script>const apiUrl = 'http://api.internal-service.com/v1';</script>",
      expect: "fire",
      evidenceIncludes: "http://",
    },
    {
      description:
        "a fetch to an http:// API on an https page fires and names the host and path only",
      body: '<script>fetch("http://api.vendor.io/v1/items?key=SECRET")</script>',
      expect: "fire",
      evidenceIncludes: "http://api.vendor.io/v1/items as a request target",
      evidenceExcludes: "SECRET",
    },
    {
      description:
        "the same script on an http:// page does not fire: tls-http-no-https-upgrade is the finding there",
      url: "http://example.com/",
      body: '<script>fetch("http://api.vendor.io/v1/items")</script>',
      expect: "skip",
    },
    {
      description:
        "regression: Blogger's XML namespaces in the <html> tag are not a connection the app makes",
      body: "<html xmlns:b='http://www.google.com/2005/gml/b'><script>var x = 1;</script></html>",
      expect: "skip",
    },
    {
      description:
        "regression: the WordPress profile link and a theme credit anchor are markup, not script",
      body: '<link rel="profile" href="http://gmpg.org/xfn/11"><a href="http://www.xinthemes.com/">Theme</a><script>var x = 1;</script>',
      expect: "skip",
    },
    {
      description:
        "regression: a Tor onion mirror link cannot be https and is not a script request",
      body: '<a href="http://abc.onion">mirror</a><script>var x = 1;</script>',
      expect: "skip",
    },
    {
      description:
        "regression: Shopify's og:image content attribute is not script",
      body: '<meta property="og:image" content="http://cdn.example.net/a.png"><script>var x = 1;</script>',
      expect: "skip",
    },
    {
      description:
        "an http:// string in a script that is not a request target (a plain label) does not fire",
      body: "<script>var note = 'see http://docs.vendor.io/guide';</script>",
      expect: "skip",
    },
    {
      description:
        "a script assigning an onion address to a request does not fire",
      body: '<script>fetch("http://abc.onion/api")</script>',
      expect: "skip",
    },
  ],
  "vibe-generic-error-message": [
    {
      description:
        "an SSR-framework i18n/state JSON blob containing a generic error string as data does not fire",
      body: '<script>window.__i18n = {"errors":{"generic":"Something went wrong"}};</script>',
      expect: "skip",
    },
    {
      description:
        "a generic error string used as an alert() inside a real .catch() handler fires",
      body: '<script>fetch(url).catch(function(e){ alert("Something went wrong"); });</script>',
      expect: "fire",
      evidenceIncludes: "exception-handling",
    },
    {
      description:
        "regression: the same string appearing first as i18n data and again inside a real .catch() further down still fires -- scoring only the first occurrence let the data copy mask the genuine one",
      body:
        '<script>window.__i18n = {"errors":{"generic":"Something went wrong"}};\nconst pad = "' +
        "x".repeat(200) +
        '";\nfetch(url).catch(function(e){ alert("Something went wrong"); });</script>',
      expect: "fire",
      evidenceIncludes: "exception-handling",
    },
  ],
  "vibe-weak-password-policy": [
    {
      description:
        "regression: a login form's password field (autocomplete=current-password) does not fire -- 'strength' has no meaning for verifying an existing password, fired on VulnRadar's own /login",
      body: '<script></script><input type="password" autocomplete="current-password">',
      expect: "skip",
    },
    {
      description:
        "a signup field (autocomplete=new-password) with no visible validation fires",
      body: '<script></script><input type="password" autocomplete="new-password">',
      expect: "fire",
      evidenceIncludes: "minlength or pattern",
    },
    {
      description:
        "a signup field with a visible minLength check does not fire",
      body: '<script>if (password.length < 12) return;</script><input type="password" autocomplete="new-password">',
      expect: "skip",
    },
    {
      description:
        "regression: a password-shaped field for entering an EXISTING credential (autocomplete=off, e.g. our own API-key-paste field on /docs/api) does not fire the same as current-password",
      body: '<script></script><input type="password" autocomplete="off">',
      expect: "skip",
    },
    {
      description: "a registration form with a confirmation field fires",
      body: '<form action="/register"><input type="password" name="password"><input type="password" name="password_confirmation"></form>',
      expect: "fire",
      evidenceIncludes: "minlength or pattern",
    },
    {
      description:
        "regression: a Laravel login form (one password field, no autocomplete) does not fire, with or without a script",
      body: '<form action="/login"><input type="email" name="email"><input type="password" name="password"></form>',
      expect: "skip",
    },
    {
      description: "a sign-up field with minlength set does not fire",
      body: '<form action="/signup"><input type="password" name="password" minlength="12" autocomplete="new-password"></form>',
      expect: "skip",
    },
    {
      description:
        "a reset form is judged by its own field, not by a login form beside it",
      body: '<form action="/login"><input type="password" name="pw" minlength="8" autocomplete="new-password"></form><form action="/reset-password"><input type="password" name="password"></form>',
      expect: "fire",
      evidenceIncludes: "minlength or pattern",
    },
    {
      description:
        "regression: the word 'strength' in marketing copy no longer clears a sign-up form",
      body: '<p>Password strength matters.</p><form action="/signup"><input type="password" name="p" autocomplete="new-password"></form>',
      expect: "fire",
      evidenceIncludes: "minlength or pattern",
    },
  ],
  "vibe-password-in-comment": [
    {
      description: "an ordinary password-validation-rule comment does not fire",
      body: "<script>// password: minimum 8 characters, 1 uppercase, 1 number\nfunction validate(){}</script>",
      expect: "skip",
    },
    {
      description: "a commented-out literal credential still fires",
      body: "<script>// password: hunter2\nconst legacyLogin = true;</script>",
      expect: "fire",
      evidenceIncludes: "credential",
    },
    {
      description:
        "regression: a benign validation-rule comment ABOVE a real commented-out credential still fires -- scoring only the first match let the rule comment mask the credential below it",
      body: "<script>// password: minimum 8 characters, 1 uppercase, 1 number\n// password: hunter2\nconst legacyLogin = true;</script>",
      expect: "fire",
      evidenceIncludes: "credential",
    },
  ],
};

runDetectorTests(detectors, fixtures);
