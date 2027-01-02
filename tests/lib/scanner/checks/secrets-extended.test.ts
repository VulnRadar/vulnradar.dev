/**
 * Per-detector tests for the secrets-extended category.
 *
 * Covers every detector in lib/scanner/checks/secrets-extended.ts. Every
 * detector is exercised by the smoke harness (callable, no-throw,
 * deterministic). Most secret detectors look for vendor-specific key
 * patterns (Stripe, AWS, Google Maps, etc.) in source code; we rely on
 * the smoke harness for broad coverage and add positive fixtures only
 * for the most common patterns.
 */

import { detectors } from "@/lib/scanner/checks/secrets-extended";
import { runDetectorTests, type DetectorFixtures } from "./_test-harness";

const fixtures: DetectorFixtures = {
  "secret-supabase-anon-key": [
    {
      description: "an anon JWT assigned to the key fires",
      body: `<script>const supabaseAnonKey = "${["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", "eyJpc3MiOiJzdXBhYmFzZSIsInJvbGUiOiJhbm9uIn0", "c2lnbmF0dXJlX3ZhbHVlX2hlcmVfMTIzNDU2"].join(".")}";</script>`,
      expect: "fire",
    },
    {
      description: "regression: a link to this check's own page",
      body: '<a href="/checks/secret-supabase-anon-key">Supabase anon key in source</a>',
      expect: "skip",
    },
  ],
  "secret-private-key-pem": [
    {
      description:
        "regression (false negative): an armored PGP key, whose header ends in BLOCK, fires",
      body: `-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n${"lQOYBGJ0".repeat(8)}\n-----END PGP PRIVATE KEY BLOCK-----`,
      expect: "fire",
    },
    {
      description: "the header line in a sentence, with no key after it",
      body: "A key file begins with -----BEGIN RSA PRIVATE KEY----- and stays on the server.",
      expect: "skip",
    },
    {
      description: "a PGP public key block does not fire",
      body: "-----BEGIN PGP PUBLIC KEY BLOCK-----",
      expect: "skip",
    },
  ],
  "secret-vonage-nexmo-key": [
    {
      description: "a Vonage API key assignment fires",
      body: '<script>const VONAGE_API_KEY = "a1b2c3d4";</script>',
      expect: "fire",
    },
    {
      description: "regression: the check id followed by another attribute",
      body: '<li data-check="vonage nexmo key secret-vonage-nexmo-key" data-severity="critical"></li>',
      expect: "skip",
    },
  ],
  "internal-ip-exposed": [
    {
      description:
        "regression: the address a router ships with, in a help page's own prose",
      body: "<p>Open 192.168.1.1 in your browser. Some models use 10.0.0.1 instead.</p>",
      expect: "skip",
    },
    {
      description: "a private address fires",
      body: "<p>upstream connect error to 10.0.3.14:5432</p>",
      expect: "fire",
    },
    {
      description: "regression: loopback and bind-all name no private network",
      body: "<p>Bind to 127.0.0.1 rather than 0.0.0.0.</p>",
      expect: "skip",
    },
    {
      description:
        "regression: the metadata endpoint is aws-metadata-reference's",
      body: "<p>Never let a fetch reach http://169.254.169.254/.</p>",
      expect: "skip",
    },
    {
      description:
        "regression: an example address in a sentence on a page about TLS SANs",
      body: '<p>A name like db01.corp or 10.0.4.12 also says there is a private network.</p><script>self.__next_f.push([1,"3:[\\"$\\",\\"p\\",null,{\\"children\\":\\"A name like 10.0.4.12 also says there is a private network.\\"}]"])</script>',
      expect: "skip",
    },
    {
      description: "a private address as a whole table cell fires",
      body: "<table><tr><td>SERVER_ADDR</td><td>10.0.3.14 </td></tr></table>",
      expect: "fire",
    },
    {
      description: "a private address after a label fires",
      body: "<footer><p>Served by: 172.20.4.9</p></footer>",
      expect: "fire",
    },
    {
      description: "a private address in a link a browser follows fires",
      body: '<p>Open the <a href="https://192.168.40.12/admin">admin console</a>.</p>',
      expect: "fire",
    },
    {
      description: "a private address in an HTML comment fires",
      body: "<div><!-- rendered by node 10.20.30.40 --></div>",
      expect: "fire",
    },
    {
      description: "a private address in authored script fires",
      body: '<script>window.API_BASE = "10.0.3.7";</script>',
      expect: "fire",
    },
  ],
  "aws-metadata-reference": [
    {
      description: "a request to the metadata endpoint in script fires",
      body: '<html><body><script>fetch("http://169.254.169.254/latest/meta-data/iam/");</script></body></html>',
      expect: "fire",
    },
    {
      description: "regression: the endpoint named in prose",
      body: "<html><body><p>Reference to AWS metadata endpoint (169.254.169.254) detected.</p></body></html>",
      expect: "skip",
    },
  ],

  "secret-algolia-admin-key": [
    {
      // Inline script used to be invisible to every detector in this file:
      // the example-stripping helper removed <script> along with <pre>.
      description:
        "regression: a value labelled as the admin key in an inline script fires",
      body: `<script>const ALGOLIA_ADMIN_KEY = "9f3kQ2mZ7xLp4vR8tY1wB6nC0dH5jS2e";</script>`,
      expect: "fire",
    },
    {
      // Algolia's own docs name the public search-only key algoliaApiKey.
      description:
        "regression: the same text inside a Next.js RSC payload is page prose, not code",
      body: `<script>self.__next_f.push([1,"ALGOLIA_ADMIN_KEY = 9f3kQ2mZ7xLp4vR8tY1wB6nC0dH5jS2e"])</script>`,
      expect: "skip",
    },
    {
      description:
        "regression: the search-only key named ApiKey is public by design",
      body: `<script>var algoliaApiKey = "9f3kQ2mZ7xLp4vR8tY1wB6nC0dH5jS2e";</script>`,
      expect: "skip",
    },
  ],
  // ssn-pattern requires ≥3 SSN-shaped values, easier to verify by reading
  // the regex than by hand-crafting a fixture. Smoke-only.

  "credit-card-pattern": [
    {
      description:
        "a real card-network-prefixed but Luhn-invalid 16-digit number (order ID, tracking param, etc. that happens to look card-shaped) does not fire",
      body: "order-ref: 4532015112830367",
      expect: "skip",
    },
    {
      description:
        "Stripe's published test card (docs.stripe.com/testing) does not fire even though it's Luhn-valid, since it's a documented test number, not a live leak",
      body: "Use test card 4242 4242 4242 4242 to simulate a successful payment.",
      expect: "skip",
    },
    {
      description:
        "a Luhn-valid card-shaped number next to payment vocabulary fires",
      body: '<label>Card number</label><input value="4532015112830366">',
      expect: "fire",
    },
    {
      description:
        "a Luhn-valid card-shaped order reference with no payment vocabulary anywhere near it does not fire -- Luhn is one check digit, so roughly one in ten card-prefixed 16-digit ids passes it by chance, and this check was firing critical on those",
      body: "<p>Your order reference is 4532015112830366. Keep it for your records.</p>",
      expect: "skip",
    },
    {
      description:
        "a card-shaped window carved out of a longer run of space-separated digit groups (an SVG path's coordinates, a numeric table) does not fire",
      body: '<p class="checkout">7781 4532 0151 1283 0366 9214</p>',
      expect: "skip",
    },
  ],

  // The values are put together so that no secret scanner reads them as real.
  "secret-cloudflare-api-key": [
    ...["cfk", "cfut", "cfat"].map((kind) => ({
      description: `a ${kind}_ credential, whatever it is called`,
      body: `const x = "${kind}_${"a1B2c3D4e5".repeat(4)}0f0f0f0f";`,
      expect: "fire" as const,
      evidenceIncludes: "cfut_*",
    })),
    {
      description: "an older 40-character token beside its name",
      body: `window.env = {"CLOUDFLARE_API_TOKEN":"${"a1B2c3D4_-".repeat(4)}"}`,
      expect: "fire",
    },
    {
      description: "an older hex global key beside its name",
      body: `myCloudflareApiKey = "${"0a1b2c3d4e".repeat(4).slice(0, 37)}"`,
      expect: "fire",
    },
    {
      description: "a prefix with a placeholder behind it",
      body: `token: "cfut_${"your_token_".repeat(5)}"`,
      expect: "skip",
    },
    {
      description: "a named value that is a sentence, not a token",
      body: 'CF_API_TOKEN="replace-this-with-your-own-token-please-ok"',
      expect: "skip",
    },
    {
      description: "a 40-character value with no name and no prefix",
      body: `const id = "${"a1B2c3D4e5".repeat(4)}"`,
      expect: "skip",
    },
  ],

  "secret-cloudflare-r2-access-key": [
    {
      description:
        "R2 secretAccessKey assignment near an r2.cloudflarestorage.com endpoint",
      body: 'const endpoint = "https://abc123.r2.cloudflarestorage.com"; const secretAccessKey = "9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e";',
      expect: "fire",
      evidenceIncludes: "r2.cloudflarestorage.com",
    },
    {
      description: "bare r2.cloudflarestorage.com endpoint with no key nearby",
      body: "Connect to https://abc123.r2.cloudflarestorage.com using the AWS SDK v3 S3Client.",
      expect: "skip",
    },
    {
      description:
        "secretAccessKey-shaped value with no R2 endpoint anywhere in the page",
      body: 'const secretAccessKey = "9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e";',
      expect: "skip",
    },
  ],

  "secret-sentry-dsn-public": [
    {
      description: "Sentry DSN with a real 32-hex public key and ingest host",
      body: 'Sentry.init({dsn: "https://abcd1234abcd1234abcd1234abcd1234@o123456.ingest.sentry.io/6543210"})',
      expect: "fire",
      evidenceIncludes: "sentry dsn",
    },
    {
      description: "regional ingest host variant (ingest.us.sentry.io)",
      body: "dsn=https://1111222233334444555566667777888a@o987654.ingest.us.sentry.io/1234567",
      expect: "fire",
    },
    {
      description: "non-hex placeholder DSN from a tutorial",
      body: "Set your dsn to https://examplePublicKey@o0.ingest.sentry.io/0 in your config.",
      expect: "skip",
    },
  ],

  "secret-posthog-project-api-key": [
    {
      description: "phc_ project key passed to posthog.init",
      body: 'posthog.init("phc_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V", {api_host: "https://us.i.posthog.com"})',
      expect: "fire",
      evidenceIncludes: "posthog",
    },
    {
      description: "placeholder phc_ key (your_)",
      body: 'posthog.init("phc_your_project_api_key_goes_here_padding")',
      expect: "skip",
    },
  ],

  "secret-perplexity-api-key": [
    {
      description: "pplx- key in an Authorization header",
      body: "Authorization: Bearer pplx-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      expect: "fire",
      evidenceIncludes: "perplexity",
    },
    {
      description: "placeholder pplx- key (xxxx)",
      body: "Authorization: Bearer pplx-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      expect: "skip",
    },
  ],

  "secret-resend-api-key": [
    {
      description: "re_ key next to the RESEND_API_KEY env var name",
      body: "RESEND_API_KEY=re_NOT_A_REAL_SECRET_JUST_A_FIXTURE_VALUE",
      expect: "fire",
      evidenceIncludes: "resend",
    },
    {
      description: "placeholder re_ key (your_)",
      body: "RESEND_API_KEY=re_your_resend_api_key_padding_x",
      expect: "skip",
    },
    {
      description: "re_-shaped token with no resend context anywhere nearby",
      body: "session_token=re_9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f",
      expect: "skip",
    },
  ],

  "s3-bucket-exposed": [
    {
      description:
        "public S3 URL used to host a logo/image asset (normal, deliberate CDN usage) does not fire",
      body: '<img src="https://mybucket.s3.amazonaws.com/logo.png">',
      expect: "skip",
    },
    {
      description: "S3 URL with no path at all does not fire",
      body: "Assets are served from https://assets.s3.amazonaws.com",
      expect: "skip",
    },
    {
      description:
        "S3 URL whose object path suggests a backup/credentials dump fires",
      body: '<a href="https://mybucket.s3.amazonaws.com/backups/db-dump.sql">backup</a>',
      expect: "fire",
      evidenceIncludes: "sensitive path",
    },
    {
      description:
        "a public front-end config file served from S3 does not fire -- 'config' was matched as a bare substring and every SPA ships one of these",
      body: '<script src="https://mybucket.s3.amazonaws.com/assets/config.json"></script>',
      expect: "skip",
    },
    {
      description:
        "a private-beta marketing asset does not fire -- 'private' used to match as a bare substring anywhere in the path",
      body: '<img src="https://mybucket.s3.eu-west-1.amazonaws.com/media/private-beta-invite.png">',
      expect: "skip",
    },
    {
      description: "an exposed .env object still fires",
      body: '<a href="https://mybucket.s3.amazonaws.com/deploy/.env">env</a>',
      expect: "fire",
      evidenceIncludes: "sensitive path",
    },
  ],

  "firebase-config-exposed": [
    {
      description:
        "standard Firebase SDK init boilerplate with the API key sourced from an env var (no literal key in the response) does not fire",
      body: 'const firebaseConfig = { apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY, authDomain: "myapp.firebaseapp.com", projectId: "myapp" }; firebase.initializeApp(firebaseConfig);',
      expect: "skip",
    },
    {
      description:
        "firebase.initializeApp call with an inline literal API key fires",
      body: 'firebase.initializeApp({ apiKey: "AIzaFk9mQ2wZpL7xR4tN8bC1eH6jV3sD0gA5uK2", authDomain: "myapp.firebaseapp.com" });',
      expect: "fire",
      evidenceIncludes: "firebase configuration",
    },
  ],

  "secret-generic-high-entropy-value": [
    {
      description: "a key on a line of its own in YAML",
      body: "models:\n  - openai-api-key: aZ3kQ9mVxT7wLp2RcN8eH1bY6uJ4gD0sK5f\n",
      expect: "fire",
      evidenceIncludes: "high-entropy",
    },
    {
      description: "a counted-up test key in a workflow",
      body: "env:\n  ENCRYPTION_KEY: 0123456789abcdef0123456789abcdef\n",
      expect: "skip",
    },
    {
      description: "the same key in the JSON of a web page",
      body: '<!doctype html><script type="application/json">{"widget-api-key":"aZ3kQ9mVxT7wLp2RcN8eH1bY6uJ4gD0sK5f"}</script>',
      expect: "skip",
    },
    {
      description:
        "a high-entropy value assigned to a secret-shaped variable name, no known vendor format",
      body: 'const token = "aZ3kQ9mVxT7wLp2RcN8eH1bY6uJ4gD0sK5f";',
      expect: "fire",
      evidenceIncludes: "high-entropy",
    },
    {
      description:
        "a value that already matches a known vendor format (Stripe secret key) is left to the dedicated check, not double-reported here",
      body: 'const secret = "sk_live_4eC39HqLyjWDarjtT1zdp7dc";',
      expect: "skip",
    },
    {
      description:
        "a placeholder value is masked by maskPlaceholderSecrets before this detector runs",
      body: 'const apiKey = "your_api_key_goes_here_1234567890";',
      expect: "skip",
    },
    {
      description:
        "a low-entropy, digit-repeating value assigned to a secret-shaped name does not fire",
      body: 'const authKey = "12121212121212121212";',
      expect: "skip",
    },
  ],

  "secret-linear-api-key": [
    {
      description: "lin_api_ key assigned to LINEAR_API_KEY",
      body: "LINEAR_API_KEY=lin_api_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V2",
      expect: "fire",
      evidenceIncludes: "linear",
    },
    {
      description: "placeholder lin_api_ key (your_)",
      body: "LINEAR_API_KEY=lin_api_your_key_here_padding_needed_xx",
      expect: "skip",
    },
  ],
};

runDetectorTests(detectors, fixtures);
