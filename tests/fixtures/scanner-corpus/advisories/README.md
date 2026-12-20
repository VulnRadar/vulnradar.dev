# Version check cases

The corpus cases for the built-in version checks in
`lib/scanner/packs/advisories.ts`. When a check an admin added on one server
is upstreamed through Propose upstream, its gate cases come with it and go
here, one directory per case, as `gateCorpusFiles` in
`lib/scanner/version-check-gate.ts` writes them:

```
tests/fixtures/scanner-corpus/advisories/<check-id>-<case>/
  response.json     a plain page on www.example.test
  detections.json   the inventory entry the case is about
  expect.json       true-positive (mustFire the check) or look-alike (mustNotFire it)
```

The `version-pack` kind (`tests/lib/scanner/corpus/kinds/version-pack.ts`)
runs the version checks over `detections.json`, or over what the inventory
engine detects in `response.json` when a case has no `detections.json`, which
is how a case built from a captured response is written.

`tests/repo/check-fixture-coverage.test.ts` holds every built-in version check
to a true positive and a look-alike, like every other check. Edit the
generated cases only to add more: the gate regenerates the same ones from the
check's ranges.
