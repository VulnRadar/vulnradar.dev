# scripts/release/

The operator runbook for the 4.0.0 release, and the scripts it runs against
the live host. Nothing here runs in CI: these are run by hand, from an
operator machine, in the order below. The CI side of the release (the
alias smoke test and the golden replay) lives in `scripts/ci/`.

| Script                             | What it checks                                                                                                                                                                                                                 | Writes anything?                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `verify-live-host.mjs [origin]`    | Health, both OpenAPI documents, the `api` block and v3 dates of `/api/version`, Deprecation, Sunset and Link on v3 aliases and nowhere else, the internal aliases, `x-request-id` on every answer                              | No, GET only                                            |
| `check-seo-live.mjs --built <url>` | What crawlers read from the live host against the built image: robots.txt, the sitemap and its stylesheet, titles and canonicals as Googlebot and GPTBot, retired check redirects, the language cache, the Organization sameAs | No, GET only                                            |
| `edge-rule-check.mjs [origin]`     | The edge rate limit covers both sign-in paths                                                                                                                                                                                  | No data: failed sign-ins for an address with no account |
| `check-cli-published.mjs`          | npm serves the v4-capable CLI (0.4.0 or later, default base `/api/v4`)                                                                                                                                                         | No                                                      |

Each exits 1 and says why when a check fails. Origins default to
`https://vulnradar.dev`.

## Before T0

1. **Mirror the edge rules (release blocker).** Export the Cloudflare zone's
   WAF custom rules, rate limiting rules, bot rules, Page Rules and
   Configuration Rules, cache rules and any Access (Zero Trust) policy. Every
   expression that matches `/api/v3/auth/login`, `/api/v3/admin`,
   `/api/v3/scan`, `/api/v3/auth/*` or a similar path must also match the
   `/api/internal/...` or `/api/v4/...` path it moved to; the simplest form is
   `starts_with(http.request.uri.path, "/api/")`. The old URLs still answer as
   aliases, so an old rule alone is not enough, and neither is a new rule
   alone. Any admin-path Access policy must also cover `/api/internal/admin`.
   Record the rule list before and after in the release notes.
2. **CI is green on the release commit**, the Self-host smoke test included:
   it runs `scripts/ci/smoke-api-aliases.mjs` and the runtime probes against
   the built image.
3. **The golden replay is green on the release commit.** Start CI by hand on
   it (Actions, CI, Run workflow, on `main` at that commit). The manual run
   adds the "Golden replay (3.9.1 against this commit)" job, which builds
   3.9.1 from its `v3.9.1` tag, boots it and this commit on copies of one
   seeded database and compares their answers through the v3 aliases. A difference it reports is a
   break for an installed client: fix it, do not ship around it.
4. **The v4-capable CLI is ready to publish** from
   github.com/VulnRadar/vulnradar-cli (0.4.0), and its npm trusted publisher
   is set up there. This repository publishes nothing to npm.
5. **Name T0.** The release cut commit sets the v3 dates (the Sunset is T0
   plus six calendar months, computed, never typed) and the brownout windows.
6. **Check, and leave alone:** the IPv4-only host's nginx block
   (`location = /api/v3/whoami-ip`) and `NEXT_PUBLIC_IPV4_ECHO_URL`; the
   Stripe dashboard webhook URL; the Google, GitHub, Discord and staff OIDC
   redirect URIs; uptime monitors and the Docker HEALTHCHECK
   (`/api/v3/health`). None of those URLs moved.

## T0, in this order

1. **Edge rules first**, as above, if not already live.
2. **Tag `v4.0.0`.** The Docker publish and release workflows follow. The
   GitHub Action is referenced as `scan-gate@v4.0.0`; the GitLab template is
   served by the deploy itself.
3. **Deploy with stop and start, never a rolling deploy.** A 4.0.0 browser
   tab calling `/api/internal/*` on a 3.9.1 instance that is still in the pool
   gets a 404. Then **purge the Cloudflare cache** (Purge Everything): chunks
   cached from 3.9.x name files the new build does not have.
4. **Verify the live host.**
   - `node scripts/release/verify-live-host.mjs`
   - Boot the release image locally (the compose quick start in
     docker-compose.yml, with the `v4.0.0` image), then
     `node scripts/release/check-seo-live.mjs --built http://localhost:3000`.
     When it fails it prints the URLs to purge; purge them, wait a minute
     and run it again. A robots.txt that differs only by an AI-crawler block
     at the top is Cloudflare's "Managed robots.txt": turn it off under
     Security, Bots, AI Crawl Control.
   - `node scripts/release/edge-rule-check.mjs`. Your own address stays rate
     limited for the rule's window afterwards; run it last, or from a machine
     you do not need for the rest of the checks.
   - By hand: one sign-in with each provider (GitHub, Discord, staff SSO), open
     `/api/v3/auth/oauth/google/callback` and confirm it lands on
     `/login?notice=google_removed`, one Stripe test event, one unsubscribe
     link, a badge on a third-party page.
5. **Publish the CLI, then check it:** `node scripts/release/check-cli-published.mjs`.
   The T0 email tells key owners to update; send it only after this passes.
6. **Send the T0 email** to owners of keys used in the previous 90 days.
7. **Day 7: submit extension 0.3.0** to the Chrome Web Store and AMO, after a
   clean week. A store submission cannot be recalled.

## If something goes wrong after T0

Recovery is **roll-forward**: a 4.0.x hotfix, not a 3.9.1 image. The schema
changes are additive, so 3.9.1 would start against the same database, but
browsers already hold 4.0.0 code that calls `/api/internal/*` and
`/api/v4/*`, cached chunks name those paths, and extension 0.3.0 speaks only
v4; a 3.9.1 instance answers all of it with 404. The boot backfills and the
super-admin bootstrap are one-way. What not to revert:

- the deploy itself, to a 3.x image;
- the edge rules mirrored for the new paths;
- the v3 dates once the T0 email has gone out. Announcing a Sunset is the one
  thing that cannot be taken back; moving it later is a one-line change to
  `CONFIG_API_V3_SUNSET` in a patch release.

## A 3.x security release during the v3 sunset

`workflow_run` always runs the default branch's copy of a workflow. Once 4.0.0
is on `main`, the arm64 leg of a 3.x release runs `main`'s
`docker-publish-arm64.yml`, which boots the image the 4.x way (no
`NEXT_PUBLIC_APP_URL` at boot) and fails on a 3.x image. That is what happened
to v3.9.2 (run 44971784552).

Dispatch the release branch's own copy instead, which builds the 3.x way:

```
gh workflow run docker-publish-arm64.yml --ref release/3.9.2 -f tag=v3.9.2
```

That is how v3.9.2 shipped (run 44975308621). Leave `main`'s workflow and the
test that pins it (tests/repo/workflow-hardening.test.ts) as they are.

## CodeQL alerts on the routing spike

CodeQL's default setup scans `tests/spike/` and `scripts/spike/`. The spike
fixture builds a rewrite target from the Host header and echoes fake
credentials back on purpose: that is what the spike measured. Dismiss those
alerts as "Used in tests", with a note naming the spike. Never change the
fixture to make them go away; it would stop measuring what it was built for.
