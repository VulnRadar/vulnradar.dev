/**
 * Per-detector tests for the client-side category.
 *
 * Covers every detector in lib/scanner/checks/client-side.ts. Every
 * detector is exercised by the smoke harness (callable, no-throw,
 * deterministic); the detectors below also get explicit fixtures
 * covering known false-positive classes (vendor-documented example
 * credentials, SSR hydration state carrying domain-restricted client
 * keys) alongside their true-positive counterparts.
 */

import { detectors } from "@/lib/scanner/checks/client-side";
import { runDetectorTests, type DetectorFixtures } from "./_test-harness";

const fixtures: DetectorFixtures = {
  "cs-csp-unsafe-inline-script": [
    {
      description: "'unsafe-inline' with nothing beside it fires",
      headers: {
        "content-security-policy": "script-src 'self' 'unsafe-inline'",
      },
      expect: "fire",
    },
    {
      description:
        "regression: with a nonce present browsers ignore 'unsafe-inline'; it is the fallback for those without nonce support",
      headers: {
        "content-security-policy":
          "script-src 'nonce-k2Jx9vQ4mT7pW1sZ8bN3cA==' 'unsafe-inline'",
      },
      expect: "skip",
    },
  ],
  "eval-in-client-script": [
    {
      description: "eval of a variable",
      body: "<script>eval(x)</script>",
      expect: "fire",
    },
    {
      description: "new Function over concatenated data",
      body: '<script>new Function("return " + data)()</script>',
      expect: "fire",
    },
    {
      description: "regression: a literal argument cannot carry anyone's input",
      body: `<script>var h = eval("require('crypto')");</script>`,
      expect: "skip",
    },
    {
      description: "a literal call does not hide a later real one",
      body: `<script>eval("1");eval(location.hash.slice(1))</script>`,
      expect: "fire",
    },
    {
      description: "new Function over constant strings",
      body: '<script>var g = new Function("return this")();</script>',
      expect: "skip",
    },
  ],
  "jsonp-callback-endpoint": [
    {
      description: "a JSONP response wrapping data in a callback",
      body: 'jQuery3510123_1700000000({"user":"alice","email":"a@example.com"})',
      expect: "fire",
    },
    {
      description: "regression: a RequireJS module is not JSONP",
      body: 'define({ "greeting": "hello" });',
      expect: "skip",
    },
    {
      description: "regression: a script that posts a message is not JSONP",
      body: 'window.parent.postMessage({ type: "height", height: 300 }, "*");',
      expect: "skip",
    },
  ],
  // The port run and the trailing URL run both matched digits, so a value
  // that never closed its quote traded characters between them at every
  // split: 18.9 seconds on a 128 KB body. Both are bounded now, so the
  // detector needs cases proving it still reads a real localhost URL.
  "cs-hardcoded-localhost-api-url": [
    {
      description: "a dev API base URL left pointing at localhost fires",
      body: '<html><body><script>const apiUrl = "http://localhost:3000/api/v1";</script></body></html>',
      expect: "fire",
      evidenceIncludes: "localhost",
    },
    {
      description: "the loopback IP with no port fires too",
      body: "<html><body><script>const baseURL = 'https://127.0.0.1/api';</script></body></html>",
      expect: "fire",
      evidenceIncludes: "localhost",
    },
    {
      description: "a real production API base URL does not fire",
      body: '<html><body><script>const apiUrl = "https://api.example.com/v1";</script></body></html>',
      expect: "skip",
    },
    {
      description:
        "a localhost URL whose quote never closes, followed by a digit run, does not fire",
      body: `<html><body><script>endpoint="https://localhost:${"9".repeat(4000)}</script></body></html>`,
      expect: "skip",
    },
  ],

  "api-key-hardcoded-in-js": [
    {
      description:
        "Stripe's own published docs example secret key (sk_test_4eC39HqLyjWDarjtT1zdp7dc), copied verbatim into a tutorial, does not fire",
      body: 'const stripeApiKey = "sk_test_4eC39HqLyjWDarjtT1zdp7dc"; // copied verbatim from Stripe\'s own docs example',
      expect: "skip",
    },
    {
      description:
        "a real-shaped (non-denylisted) Stripe live secret key assigned to a camelCase identifier fires",
      body: 'const stripeSecret = "sk_live_51H8x9zLkjasdlkjalksdjalksjdlkj";',
      expect: "fire",
      evidenceIncludes: "compromised",
    },
    {
      description: "an OpenAI-shaped sk- key assigned to apiKey fires",
      body: 'apiKey: "sk-proj-abcdefghijklmnopqrstuvwxyz1234567890"',
      expect: "fire",
      evidenceIncludes: "hardcoded in client-side",
    },
    {
      description:
        "regression: a denylisted docs example key appearing before a real key must not suppress the real one",
      body: 'const stripeApiKey = "sk_test_4eC39HqLyjWDarjtT1zdp7dc";\nconst stripeSecret = "sk_live_51H8x9zLkjasdlkjalksdjalksjdlkj";',
      expect: "fire",
      evidenceIncludes: "compromised",
    },
  ],

  "debug-info-in-page-js": [
    {
      description:
        "Firebase Web SDK config (apiKey included) serialized into window.__INITIAL_STATE__ SSR hydration state does not fire -- apiKey is vendor-documented as safe to expose client-side",
      body: 'window.__INITIAL_STATE__ = {"firebase":{"apiKey":"AIzaSyXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX","authDomain":"myapp.firebaseapp.com","projectId":"myapp"}};',
      expect: "skip",
    },
    {
      description:
        "window.__APP_CONFIG__ carrying only a reCAPTCHA siteKey and a Stripe publishable key does not fire",
      body: 'window.__APP_CONFIG__ = {"siteKey":"6LdXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX","publicKey":"pk_live_abc123"};',
      expect: "skip",
    },
    {
      description: "window.__CONFIG__ carrying an actual password field fires",
      body: 'window.__CONFIG__ = {"dbPassword":"hunter2","apiUrl":"https://x.com"};',
      expect: "fire",
      evidenceIncludes: "sensitive configuration data",
    },
    {
      description: "window.__ENV__ carrying an actual auth token fires",
      body: 'window.__ENV__ = {"authToken":"eyJhbGciOiJIUzI1NiJ9.secretpayload"};',
      expect: "fire",
      evidenceIncludes: "sensitive configuration data",
    },
    {
      description:
        "a raw DATABASE_URL key in serialized page JSON still fires (unrelated pattern, unaffected by the hydration-state fix)",
      body: '"DATABASE_URL": "postgres://user:pass@host/db"',
      expect: "fire",
      evidenceIncludes: "sensitive configuration data",
    },
  ],

  "prototype-pollution-client": [
    {
      description:
        "explicitly nulling __proto__ is a defensive hardening idiom, not a pollution sink -- does not fire",
      body: 'function safeMerge(target, key, value) { if (key === "__proto__") return; target["__proto__"] = null; }',
      expect: "skip",
    },
    {
      description:
        "guarding with Object.create(null) right after the assignment does not fire",
      body: 'obj["__proto__"] = Object.create(null);',
      expect: "skip",
    },
    {
      description:
        "assigning an actual (non-null) value into __proto__ is a real pollution sink and fires",
      body: 'target["__proto__"] = source;',
      expect: "fire",
      evidenceIncludes: "prototype pollution",
    },
  ],
};

runDetectorTests(detectors, fixtures);
