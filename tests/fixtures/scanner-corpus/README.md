# Scanner false-positive corpus

Stored responses that every check runs over, with no network. Two kinds of
case:

- a **true positive** is the real thing (a Django debug page, a live-mode key
  shape, active mixed content) and names the checks that must fire on it;
- a **look-alike** only resembles it (a blog post quoting `<script>alert(1)</script>`
  in a code block, AWS's documented example key, a single-page app that answers
  `/.env` with its index page) and names the checks that must stay quiet.

The harness is `tests/lib/scanner/corpus/_harness.ts` and the suite is
`tests/lib/scanner/corpus/corpus.test.ts`. A new check needs at least one case
of each kind naming it, or `tests/repo/check-fixture-coverage.test.ts` fails.

## Layout

```
tests/fixtures/scanner-corpus/<group>/<case>/
  response.json   the response: { url, status, headers, body | bodyFile }
  body.html       the body, when response.json names it in bodyFile
  expect.json     what must and must not fire
  probes.json     optional: recorded answers for path probes
  params.json     optional: how the server answers a value the active probes send
  dns.json        optional: the records the DNS checks read
  tls.json        optional: the handshake facts the TLS checks read
```

Groups are by family (`secrets`, `code`, `pages`, `forms`, `headers`,
`frameworks`, `disclosure`, `transport`, `cors`, `cookies`, `client-side`,
`probes`, `active-probes`). A
case is named after what it shows, never after a site.

### response.json

```json
{
  "comment": "Why any secret-shaped value in here is fake.",
  "url": "https://www.example.test/login",
  "status": 200,
  "headers": {
    "content-type": "text/html; charset=utf-8",
    "set-cookie": ["a=1; Secure; HttpOnly", "b=2; Secure"]
  },
  "bodyFile": "body.html"
}
```

- `url` is what the checks judge the response against (scheme, path, origin).
  Use an `example.test` host.
- A repeated header (`set-cookie`) is an array, one entry per header line.
- `body` holds a short body inline; `bodyFile` names a file beside it. Bodies
  over 256 KB are refused: reduce the response to what the case is about. A body
  of program code is always `body.txt`: it is a sample, and under its own
  extension the linters and CodeQL would read it as code of ours.
- A fake credential in a provider's own format (a `ghp_` token, an AWS key
  id, a JWT, a private key header) is never committed whole: GitHub's push
  protection refuses the push however fake it is. Write `{{fake1}}` in the
  body and put the value in halves under `"fakes": { "fake1": ["ghp_Abc",
"Def..."] }` in the same file as the body or `bodyFile` it fills; the
  harness joins them before any check runs. A recorded probe answer does the
  same in its own file. tests/repo/no-whole-fake-tokens.test.ts fails on a
  whole one.
- `status` and `content-type` decide which checks run, the same way a scan
  decides: a challenge or block page runs nothing, and a JSON answer skips the
  checks about an HTML document.

### expect.json

```json
{
  "kind": "look-alike",
  "note": "Optional: what the case shows, when the name does not say it.",
  "mustFire": [],
  "mustNotFire": "*",
  "allow": [
    {
      "checkId": "page-cookie-session-missing-host-prefix",
      "reason": "True on a default install."
    }
  ],
  "linear": true
}
```

- `kind` is `true-positive` or `look-alike`. A true positive names at least one
  check in `mustFire`; a look-alike names at least one in `mustNotFire`, or `"*"`.
- `mustNotFire: "*"` means nothing above info may fire, except the checks in
  `allow` and in `mustFire`. Every `allow` entry gives its reason, and must
  still fire: an entry that stops firing fails until it is removed.
- `linear: true` also runs the case with its body repeated to 256 KB and holds
  the whole engine to a time ceiling. Mark the cases that are heavy on text a
  regular expression could backtrack over (code blocks, long prose, minified
  script).
- Every id must be a check a kind in `tests/lib/scanner/corpus/kinds/` runs.
  The page kind runs every synchronous detector and every page check; path
  probes, DNS and TLS come with their own kind files.

### probes.json and dns.json

The kinds that make requests (path-probe, dns-pack, referenced-resource) read
stored answers instead of the network. `probes.json` maps a request to a file
in the case that holds the answer, in `response.json`'s format (its `url` is
ignored):

```json
{
  "/.env": "env.json",
  "https://bucket.s3.amazonaws.com/": "bucket.json",
  "*": "not-found.json"
}
```

- A key is a path, a full URL for another host, or `"*"` for every request no
  other key names. `"*"` also answers the random baseline paths, which is how a
  catch-all site is recorded.
- `{{path}}` in a body becomes the requested path, for an error page that
  echoes it.
- A request nothing answers gets a bare 404.

`dns.json` maps a name to its records, in the shapes
`lib/scanner/dns-records.ts` holds (`{ "a": [...], "cname": [...] }`). A name
it does not list does not exist; a type it does not list has no records, and
one that is `null` got no answer.
An `mta-sts.` name holds its policy file as
`"policy": { "status": 200, "body": "..." }`.

The loader is `tests/lib/scanner/corpus/_probe-fixtures.ts`.

### params.json

The probes that put a value of their own in a page's parameter (the
active-probe kind) send random numbers and names, so their answers are matched
rather than listed: a list of `[pattern, answer file]`, read against the value
sent, first match wins.

```json
[
  ["^7( AND (\\d+)=\\2)?$", "item.json"],
  ["", "empty.json"]
]
```

`{{0}}`, `{{1}}` and on, in an answer's headers or body, become what the
pattern matched. A value no pattern matches fails the case.

### tls.json

The handshake facts the check packs' TLS checks read, in the shape
`lib/scanner/tls-handshake.ts` builds:

```json
{
  "authorized": false,
  "authorizationError": "self-signed certificate",
  "protocol": "TLSv1.3",
  "cipher": { "name": "TLS_AES_128_GCM_SHA256", "version": "TLSv1.3" },
  "ephemeral": { "type": "ECDH", "name": "X25519", "size": 253 },
  "stapled": false,
  "cert": {
    "subject": { "CN": "www.example.test" },
    "valid_to": "Jan  1 00:00:00 2030 GMT",
    "raw": "3082...",
    "issuerCertificate": "self"
  }
}
```

- `cert` holds `getPeerCertificate(true)`'s fields. `raw` is the DER as hex.
- The issuer is nested in `issuerCertificate`, and `"self"` is a root's
  reference to itself, which is how Node ends a served chain.
- `authorizationError` is the message only; the kind turns it into an `Error`.
- The kind is `tests/lib/scanner/corpus/kinds/tls-pack.ts`.

## Known false positives

When an existing check fires on a look-alike, the pair goes in
`tests/lib/scanner/corpus/known-fp.json` with a note saying why the finding is
wrong. The suite skips exactly those pairs, fails on any new one, and fails on
an entry that no longer fires, so the list only shrinks. The kinds that make
requests keep theirs in `known-fp-probes.json` beside it, under the same rule. Never widen a case's
`allow` to hide a false positive: `allow` is for a finding that is true.

## Where cases come from

Every case is synthetic, or recorded from a site this project runs. Nothing is
fetched from anyone else's site, by the tests or to make a fixture. Values
shaped like secrets are fake, and the case's `comment` says so: they are
documentation placeholders, published test values, or random strings that
belong to no account.
