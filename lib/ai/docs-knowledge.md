# VulnRadar Public Docs: AI Knowledge

_Auto-compiled from `app/docs/*/page.tsx`._

This file is consumed by the AI system prompt at runtime so the
assistant can answer questions about every public docs page. Edit
the source pages; this file regenerates on `npm run build` and
`npm run dev`.

Extraction covers: DocsHero, DocsSection, DocsCallout,
DocsCodeTabs, CodeBlock, DocsTable, EndpointCard (typed endpoints array),
Feature[] arrays (platformFeatures, apiCategories, etc.), TOC
headings, prose paragraphs, and every setting in the settings registry.

---

## Documentation home
Route: /docs

**VulnRadar documentation**
Three ways in. Pick the one that sounds like you: each is three or four pages read in order, and all three lean on the same reference shelf.

### Notes
- Scan your own sites, read what comes back, fix what matters.
- Call the API, fail a build, receive webhooks.
- GPL-3.0, the same code that runs vulnradar.dev, on your server.
- Stuck? Getting help . Wrong page? Report it on GitHub .

## Run your first scan
Route: /docs/quickstart

By the end you will have a finished scan and its top finding open in front of you. Do it in the browser, or with the API if you want to script it.

### Sections
- **Before you start** (`#before`)
- **Steps** (`#steps`)
- **Check it worked** (`#check`)
- **If it did not work** (`#problems`)
- **What you are looking at** (`#what-you-see`)
- **Next** (`#next`)

### Tables
**Table: The three likeliest first-scan failures, and where each is explained**

| What you see | What to do |
|---|---|
| It is refused before it starts, or ends as failed straight away | The target is private, local or blocked. Scan a public hostname. The reasons are under Targets we refuse to scan . |
| You get a 429, or the daily limit message | On an account, you have used the day's scans, which reset at 00:00 UTC. On the demo page the limit is 5 scans per 12 hours per connection, and the message says when to try again. A scan that started and then failed still counts, and Does a failed scan cost quota says which outcomes are charged. |
| The scan finishes with no findings, or says some checks did not run | A clean result is not always a clean site. See A scan with no findings and Partial results . |

### Notes
- Signed in, it is Scan. Without an account, open the demo page : it runs the same engine, 5 scans per connection. You should see a box labelled Domain, URL, or IPv4 address.
- A bare domain such as example.com is enough. Leave the mode on Quick, which scans the one page you entered with every check family switched on. Press Scan (Scan it on the demo page). The form says Scanning <host> while it runs.
- A Quick scan typically finishes in under a minute. The result replaces the form and opens with the verdict, the danger score and the grade, and the findings underneath, grouped by severity with the worst first.
- Open the first one in the list. It shows its severity, the evidence the scanner saw on your site, why it matters, and fix steps with a snippet you can copy.
- Open Profile > Developer > API keys, name the key after where it will live, and press Create key. The key is shown once, so copy it now. Each plan holds a set number of active keys: 1 on Free. A wrong or revoked key answers 401, which API Errors lists.
- POST the target to /api/v4/scan with the key as a Bearer token. A bare hostname works. The answer is a 202 that comes straight back with a 32 character id and the status pending, and the scan carries on in the background.
- GET /api/v4/scan/status/<id> with the same key every 2 to 5 seconds. Polling costs nothing from your daily scans or the key's request budget. Stop when status is completed or failed.
- A completed response carries result. Each entry in result.findings has a stable id, a severity, the evidence that triggered it, and fix steps. The same check against the same URL always gives the same id.
- In the app, the result page shows a verdict, a danger score from 0 to 10 and a letter grade, with a findings list under them. Through the API, the status response reads completed and result.findings holds one entry per problem. An empty list means the checks that ran found nothing, not that every check ran.
- Each finding has a severity , from critical down to info, set by the check that found it. The whole scan gets a verdict : safe, caution or unsafe. The danger score puts a number on how far into that verdict the scan sits.

### Code examples
```bash
curl -X POST "https://app-url.invalid/api/v4/scan" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url": "example.com"}'
```

```text
{
  "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "status": "pending",
  "quota": {
    "scans": {
      "limit": 20,
      "used": 1,
      "remaining": 19,
      "resetsAt": "2026-12-08T00:00:00.000Z"
    },
    "requests": { "limit": 100, "used": 1, "remaining": 99, "resetsAt": "2026-12-08T09:30:00.000Z" }
  }
}
```

```bash
curl "https://app-url.invalid/api/v4/scan/status/9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f" \
  -H "Authorization: Bearer YOUR_API_KEY"
```

```text
{
  "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "status": "completed",
  "result": {
    "url": "https://example.com",
    "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
    "findings": [
      {
        "id": "hsts-missing--9f2c1a",
        "title": "Missing HTTP Strict Transport Security (HSTS)",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
        "fixSteps": ["..."]
      }
    ]
  }
}
```

## How a scan is scored
Route: /docs/results

Every finding has a severity. VulnRadar turns the whole set into a verdict (Clean, Caution, Exploitable), a danger score from 0 to 10, and a letter grade from A+ to F.

### Sections
- **The pieces** (`#model`)
- **Severity** (`#severity`)
- **Exploitable and hardening** (`#exploitable`)
- **Verdict** (`#verdict`)
- **Danger score** (`#danger-score`)
- **Grade** (`#grade`)
- **Confidence** (`#confidence`)
- **What Verify with AI changes** (`#ai`)
- **What marking a false positive does** (`#feedback`)
- **Scam check** (`#scam-check`)
- **Target type** (`#target-type`)
- **API quality** (`#api-quality`)
- **A worked example** (`#example`)
- **What this means for you** (`#for-you`)
- **Next** (`#next`)

### Callouts
> **INFO: Can a site use this to look safer?**
> Not beyond what it already could. The type is read from the same answer every check reads, so a site that shows the scanner something other than what browsers get can already hide anything from any check. The type only moves findings into a list you can see, never deletes them, and you can change it.

> **INFO: Same engine, every plan**
> Scoring is identical for every account and on a self-hosted instance. Plans change how much you can scan, not how a result is read.

### Tables
**Table: Each number on a scan result, the question it answers, and what it is computed from**

| Piece | Question it answers | Computed from |
|---|---|---|
| Severity | How bad is this one finding, if it is real? | The check's catalogue entry. Fixed per check, never per scan. |
| Verdict | Is there evidence the site can be attacked right now? | Only the exploitable findings, plus a few hardening gaps in bulk. |
| Danger score | How far into that verdict is this scan? | The verdict, then every finding's severity and kind. |
| Grade | The danger score as one letter. | The danger score, which weighs each finding by confidence. |
| Confidence | How sure is the scanner that this finding is real? | What the finding stands on, and what people's verdicts on the check say. |

**Table: The five severity levels, what each means, and a rule of thumb for when to fix it**

| Level | Meaning | Fix it |
|---|---|---|
| Critical | An attacker can use this now, and the damage is large. | Before anything else. |
| High | A serious weakness, or a likely route to a critical one. | This week. |
| Medium | Real but bounded: it needs a second condition to hurt you. | In the next round of normal work. |
| Low | A small gap or a missing precaution. | When you are next in that code or config. |
| Info | Something worth knowing about the site, not a fault. | No deadline. |

**Table: The three verdicts, the condition for each, and how each is shown**

| Verdict | When | Colour |
|---|---|---|
| Exploitable | Critical exploitable findings reach CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT (1), or high exploitable findings reach CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT (2). | red |
| Caution | Not Exploitable, and any of: a critical exploitable finding below the Exploitable bar, a single high exploitable finding, medium exploitable findings reaching CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT (3), or high or critical hardening findings reaching CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT (5). | amber |
| Clean | Everything else, including a scan with many hardening gaps and nothing exploitable. | green |

**Table: The five sources of a finding's confidence and what each does to the number**

| Source | What it does | Read by the grade |
|---|---|---|
| Evidence | Where the finding starts, from the table above. | Yes |
| History | What people's verdicts on the check say across sites. A check people keep marking as a false positive is pulled down, never below 30, and one they keep confirming gains 3. | Yes |
| Re-check | A re-check that saw the finding again adds 3. | No |
| AI | Verify with AI adds up to 8 when it confirms a finding and takes off up to 23 when it thinks one is a false positive. | No |
| You | Your own false-positive mark. It does not change the number, because it takes the finding out of the score altogether. | Not applicable |

**Table: Each answer the scam check can give, and what leads to it**

| Answer | What leads to it |
|---|---|
| On a list, or confirmed as a scam | A warning list names the link or its site, or staff confirmed a report about it. |
| High risk | The page asks for something scams ask for, and something else about the site is wrong too. For example, it wants card details, names no company, and its domain is a few days old. |
| Be careful | One strong sign, such as an address that imitates a known brand, or two weak ones, such as a new domain and no contact details. |
| No warning signs found | We read the page and saw none of the signs above. That is no proof: a new scam often shows no signs yet. |
| Could not check | We could not read the page, and nothing else about the link stood out. |

**Table: Each API quality letter and the lowest score that earns it**

| Letter | From score |
|---|---|
| A | 90 |
| B | 80 |
| C | 70 |
| D | 60 |
| F | 0 |

**Table: Scans of different shapes and the verdict, score and grade each one produces**

| Scan | Verdict | Score | Grade |
|---|---|---|---|
| 4 medium hardening gaps, nothing else | Clean | 2 | B |
| 200 low hardening gaps | Clean | 2 | B |
| 5 high hardening gaps | Caution | 6 | B |
| 1 high exploitable finding and 4 medium hardening gaps | Caution | 7 | D |
| 2 high exploitable findings | Exploitable | 8 | D |

**Table: Each rule, and the grade that needs it**

| Needed for | Rule | What has to hold |
|---|---|---|
| D | HTTPS that browsers trust | The site answers over HTTPS with a certificate that is valid today, matches the name and comes from a trusted authority. |
| D | No private file on the web server | No .env, no Git, SVN or other source folder, no database dump, no backup of a config file, no key file and no memory dump can be downloaded. |
| D | No secret in the page or its scripts | No private key, server token or password that the scanner recognises for certain is sent to visitors. Keys made to be public do not count. |
| D | No proven way in | Nothing the scanner proved lets a stranger run code, read data or sign in as somebody else. Not listed as malware or phishing either. Probes that send attack values are opt-in, so the report says whether they ran. |
| C | No data service open to anyone | Databases, queues, logs and internal APIs do not answer without a sign-in, and storage buckets do not list their files. |
| C | Nobody else can take over the name | No subdomain or storage address of the site points at a service that a stranger could claim. |
| C | No open redirect | The site does not send visitors to any address a link asks for. |
| C | No insecure parts on a secure page | Scripts, styles and forms on an HTTPS page all use HTTPS, and no script comes from a host known to have been hijacked. |
| B | HTTP goes to HTTPS | Port 80 is closed, or it redirects to HTTPS on the same site first. |
| B | Modern TLS only | TLS 1.2 or newer. TLS 1.0 and 1.1 are refused, and the certificate uses a strong key and signature. |
| B | At least three of the four core headers | Strict-Transport-Security, Content-Security-Policy, protection against framing (frame-ancestors or X-Frame-Options) and X-Content-Type-Options: nosniff. One may be missing. |
| B | Sign-in cookies are protected | Every session cookie has Secure and HttpOnly, is not easy to guess and is not sent with a page that shared caches may keep. |
| B | No debug tools or source left out | No debug page, development server, server status page, profiler, phpinfo page, database admin login or source map with the original code is public. |
| A | All four core headers | The same four headers, with none missing. |
| A | A Content Security Policy that really limits scripts | Enforced, not report-only. No unsafe-inline without a nonce or hash, no wildcard, no data: and no http: source for scripts. |
| A | HSTS for at least a year | max-age is 31536000 or more. |
| A | No library with a known hole | No script on the page is a version with a published vulnerability, when the version is read from the file itself. |
| A+ | HSTS covers subdomains | includeSubDomains is set. |
| A+ | The policy is locked down | The Content Security Policy also sets object-src, base-uri and frame-ancestors, and does not allow unsafe-eval. |
| A+ | A safe Referrer-Policy | Full addresses are not sent to other sites. |
| A+ | security.txt | A file at /.well-known/security.txt says how to report a problem, with a Contact and an Expires date that has not passed. |
| A+ | SameSite on sign-in cookies | Every session cookie sets SameSite. |
| A+ | Outside files that can be pinned are pinned | A script or style from another host whose address names one exact version (such as library@4.17.21/file.js) carries an integrity hash. A file its owner keeps changing under one address cannot be pinned, and some owners ask you not to: Stripe.js, Google Analytics and reCAPTCHA are examples. Those do not count. |

**Table: The four kinds of evidence, where each starts, and one real example of each**

| Evidence | Starts at | What it is | Example |
|---|---|---|---|
| proof | 97 | The scanner retrieved the problem itself. | A Git ref served at /.git/HEAD. |
| observed | 95 | A fact read straight from a response or a record. | A Content-Security-Policy header that is not there. |
| inferred | 65 | A pattern that usually means the problem but can match harmless code. | A script that writes location.hash into the page. |
| heuristic | 45 | A weak signal, reported so you can look. | A link parameter named like a redirect target. |

**Table: The three confidence labels, their scores, and how much each finding counts toward the danger score**

| Label | Score | Weight in the danger score | In the verdict |
|---|---|---|---|
| high | 80 and up | 100% | Counts as what it is. |
| medium | 60 to 79 | 50% | An exploitable finding counts as hardening. |
| low | under 60 | 25% | Does not count. |

**Table: Each target type, what the scanner saw to decide it, what a sure or chosen type runs, and what it sets aside**

| Type | API value | What it saw | What runs | Not applicable |
|---|---|---|---|---|
| Website | website | An HTML page that is none of the kinds below. | Every category | None |
| Single-page app | spa | An HTML page whose body is an empty mount node, or a notice asking for JavaScript, filled in by script bundles. | Every category | None |
| Static site | static-site | An HTML page from a host that only serves files (GitHub Pages, Netlify, Cloudflare Pages and the like), with no cookie and no form posting back. | Every category | None |
| REST API | rest-api | An answer labelled as JSON whose body parses as JSON, or a 401 or 403 that names its scheme in WWW-Authenticate with a JSON body. | Every category but Client-side, Supply chain and AI code | 133 browser-only checks |
| GraphQL endpoint | graphql | A /graphql address that answers with a GraphQL errors or data envelope. | Every category but Client-side, Supply chain and AI code | 133 browser-only checks |
| OpenAPI-described API | openapi-api | An OpenAPI or Swagger document, or a Link header pointing at one (rel=service-desc or describedby). | Every category but Client-side, Supply chain and AI code | 133 browser-only checks |
| gRPC-web | grpc-web | An application/grpc-web content type, or a grpc-status header on an answer that is not a page. | Every category but Client-side, Supply chain and AI code | 133 browser-only checks |
| Mail only | mail-only | Nothing serves HTTP (no A or AAAA record, or the connection is refused), and the name has MX records. | Only SSL, TLS, DNS, Email and Reputation | None |
| DNS only | dns-only | Nothing serves HTTP and the name has no MX record either. | Only SSL, TLS, DNS, Email and Reputation | None |
| Redirect only | redirect-only | The address sends every visitor to another site. | Every category but Content, Code, Secrets, Client-side, Supply chain and AI code | None |
| Not classified | unknown | None of the above: an empty answer, an error, a refusal or a file that is neither a page nor an API answer. | Every category | None |

**Table: Each API quality item, what it reads, what passes, and its weight in the score**

| Item | What it reads | What passes | Weight |
|---|---|---|---|
| Authentication | The scanned answer, asked for with no credential, and the OpenAPI document's security schemes. | A 401 or 403 that names its scheme in WWW-Authenticate. A list of records handed to an anonymous caller fails, or warns when the API's own document says it is public. | 3 |
| HTTPS only | The scanned address, its Strict-Transport-Security header, and the transport check that asks for http://. | HTTPS with HSTS. Plain HTTP, or http:// answering without a redirect, fails. | 3 |
| CORS policy | Access-Control-Allow-Origin on the answers, and the CORS findings by id. | No header, or a wildcard without credentials. Any origin allowed with credentials fails. | 2 |
| Verbose errors | The scan's error-disclosure and stack-trace findings, by id. It never detects anything a second time. | None of them fired. | 2 |
| Rate limit headers | The headers of every answer the scan holds. | RateLimit or RateLimit-Policy, X-RateLimit-*, or Retry-After on a 429. None is a warning, never a fail. | 2 |
| Error format | The answer to a path that cannot exist. | application/problem+json, or JSON with an error field. HTML from a JSON API fails. | 2 |
| Status codes | The scanned answer and the answer to a path that cannot exist. | Errors with an error status and an unknown path with 404. An error body sent with 200 fails. | 2 |
| Content type | The scanned answer's headers and body. | JSON served as application/json or a +json type, with X-Content-Type-Options: nosniff. | 1 |
| Versioning | The address, the OpenAPI document's servers, and version headers and media types. | A version in the path (/v1), a header or the media type. | 1 |
| Pagination | Every list of records the scan holds. | A Link header with rel=next, or a next, cursor or page field. Not applicable when no answer is a list. | 1 |
| OpenAPI document | The document the API links to, else the usual paths, and a few of its GET operations that need no input and no credential. | A document whose operations answer with the status and content type it declares. | 1 |
| Allowed methods | One OPTIONS and one TRACE request to the scanned address. | An Allow header without TRACE or CONNECT. TRACE echoing the request back fails. | 1 |
| GraphQL introspection | The scan's introspection findings, by id. | No schema back. A schema is a warning: some public APIs keep it on deliberately. | 1 |
| GraphQL query depth limit | One query nested 12 levels deep, with made-up field names. | A refusal that names depth or cost. Data coming back fails. Not applicable when only persisted queries run. | 2 |

### Notes
- Five levels, worst first. The level comes from the check's catalogue entry, so the same check reports the same severity on every site; what changes between sites is which checks fire. The fix-by column is a rule of thumb for planning, not something the scanner enforces.
- Each finding also carries a CVSS 3.1 score. It is a representative score for that kind of finding, worked out from its severity, its category and how it was detected, and it always lands in the same band NVD uses for the severity. It is not a measurement of your site's exact configuration, so use it to sort, not to quote.
- The scanner sorts findings into two kinds by what they are, and severity does not decide it. An exploitable finding is evidence the site can be attacked: a Confirmed Open Redirect via Location Header, credentials in a URL, a SQL injection. A hardening finding is a missing precaution: a Missing Content Security Policy (CSP) finding can be High and is still hardening.
- Only exploitable findings can make a site Exploitable. A finding that matches neither list counts as exploitable when it is Critical and as hardening when it is High, and is left out of the verdict otherwise. Info findings never count towards it.
- The verdict is the headline of a scan. It is read from the counts of exploitable and hardening findings against four bars. The bars are build-time constants, not admin settings: the scan page, the badge and the public lists all work the verdict out in the browser and on the server, and a bar that only one side knew would make them disagree.
- Lists and badges print the word in the first column; the stored value is safe, caution or unsafe. A scan with no findings at all reads "Nothing found" on the scan page rather than a verdict, and a scan that did not finish says so instead of calling the host clean.
- The danger score runs from 0 to 10 and is always a whole number. The verdict picks a band and the findings pick the place inside it: exploitable findings count most, hardening gaps a fraction, everything else almost nothing, and each is weighed by how sure the scanner is of it (see Confidence below). That is why a Clean site with a long list of hardening gaps never reads 10 out of 10, and why an Exploitable one never reads as low as a clean one.
- The curve changed in 4.0, and again in 4.1, which stopped giving an A to a site with a high-severity finding the scanner is sure of, or to one that sends none of the four main security headers (CSP, HSTS, clickjacking protection and nosniff). A scan from before 4.0 keeps the score it was given on the old curve until it is scanned or recomputed again, and so does a 4.0 scan, so do not read scores from different curves against each other as if the site had changed. The letter does not come from this score: rules decide it, as the next section sets out.
- Marking a finding as a false positive recomputes the score, the grade and the verdict without it, on your own copy of the scan. The finding stays in the list with its mark. What each mark changes is on Triage and remediation .
- Rules decide the grade, not the danger score. A site starts at F and climbs one grade each time every rule of the next grade holds, so the easiest rule it breaks sets the letter and the report names the rules that hold it back.
- Only a finding with high confidence breaks a rule. A scan that left out something that could change the letter, or that ran chosen categories only, gets no grade: a letter would claim more than was tested. The danger score beside it still counts everything that was found.
- Every finding carries a confidence score from 1 to 99: how sure the scanner is that the finding is real. It is not how bad the finding is, which is its severity. The score starts from what the finding stands on, which is one of four kinds of evidence.
- A check can sit a little off its kind's start when it is stronger or weaker than the rest of its kind. The reasons are on the finding: each step is listed with what it added or took away, from up to five sources.
- The score maps to three labels, and the label is what the grade reads.
- So a critical the scanner proved can make a site Exploitable, and a pattern that only looks like one cannot. A low-confidence finding is never hidden: it stays in the list and the exports and still weighs a little. Only your own false-positive mark takes a finding out of the score.
- The AI verdict and a re-check change the score shown on the finding and never the grade. The page the verifier reads, and the answer a re-check gets, are written by the site being scanned, so neither is allowed to lower that site's own rating. Other people's false-positive marks can lower the shown score too, but never the grade, so a few accounts cannot lift a site's rating. The grade reads the evidence source only.
- The scan as a whole has its own figure, returned as engineConfidence. It is the grade's confidence averaged across the findings, weighted by severity, and it drops when part of the scan could not finish (DNS records, the TLS and certificate checks, or the live page fetch), because a missing group of checks is not the same as a clean one. A low figure with a named incomplete group is usually a slow target, and running the scan again often clears it. See Partial results .
- Verify with AI re-reads a finding against live evidence and attaches a verdict (confirmed, possible false positive, or uncertain) with a reason. That is a suggestion shown on the finding. It does not change the severity, and it does not move the verdict, the danger score or the grade: the page the verifier reads was written by the site being scanned, so its opinion cannot be allowed to lower that site's own rating. Only a mark you give a finding yourself changes what counts. How to run it, and what it costs, is on AI features .
- Marking a finding as a false positive on your own scan hides it from your views and exports, recomputes the score, grade and verdict without it, and counts against that check's accuracy. Confirmed and Not applicable change nothing about the score. The full table is on Triage and remediation .
- A scan also looks for signs that the site is a scam, such as a page that asks to be paid with gift cards. To check one link without a scan or an account, paste it into the Link Checker . The scam check has its own answer and does not change the score, the grade or the verdict. Shared and public pages leave it out.
- Every answer lists what we saw and what we did not check. We read one page, and we do not run its scripts, submit a form or sign in. A domain counts as new for its first 30 days.
- If a warning is wrong, choose This isn't a scam under it. If the Link Checker missed one, choose Report as a scam. Staff look at every report, and nothing changes until they have. When they clear a site, our own signs about it are set aside for 180 days. The warning lists still count.
- Before anything is checked, the scanner reads the first answer it got and decides what kind of target it is. A JSON API is never rendered by a browser, so a missing Content-Security-Policy or framing header on it is not a weakness, and grading it as one made every API look worse than it is. The type decides what runs and which findings mean nothing for that target.
- Only a detection the scanner is sure of, at high confidence , or a type you chose changes anything. A medium or low one runs every category, counts every finding, and is shown on the result as a suggestion. If you picked the check families yourself, exactly those run, and the type only sets findings aside.
- A finding the type sets aside moves to a Not applicable list under the findings, with the reason. It never counts: not in the grade, the verdict, the totals, the filters, the badge or the alerts. It is never deleted either, so changing the type brings it back.
- Before a scan, pick it under Target type on the scan form, or send targetType with Start a scan or Start a crawl in the API. Auto-detect is the default. The form does not offer it for Bulk, where each address is read on its own, or for a Quick scan that signs in first, which cannot take one. On a Deep scan it covers the start page, and every other page is read from its own answer.
- After a scan, Change type on the result grades the same findings again under the new type, with no new scan and no quota. Categories the first type skipped never ran, so nothing can be graded for them: the result names them and offers to scan again as the new type. The scanner's own answer stays on the result beside yours.
- A scan whose type you chose, or whose check families you picked, stays your own view. The public host report, the browser extension's verdict and a badge that follows anyone's scans keep using the last scan that graded the whole site.
- Not beyond what it already could. The type is read from the same answer every check reads, so a site that shows the scanner something other than what browsers get can already hide anything from any check. The type only moves findings into a list you can see, never deletes them, and you can change it.
- A scan of an API gets a second grade beside the security grade: API quality, from A to F. The security grade says how exposed the API is. This one says how well it is built: whether it asks for a credential, tells clients their limits, answers errors in one shape and matches its own description. It appears only when the target type is REST API, GraphQL API, API with an OpenAPI description or gRPC-web API, detected at high confidence or chosen by you (see Target type ).
- An API type skips the categories that read a page's HTML and scripts, which an API never serves, and sets the browser-only header checks aside, as the table above shows. The API category runs in full, with the API exposure and API security packs.
- Then the quality pass reads the answers the scan already has and asks for a few more, all GET, through the same request budget and stops as every other probe: a path that cannot exist, the OpenAPI document (where the API's Link header points, else at most 4 usual paths such as /openapi.json), and at most 5 of the document's operations that need no input and no credential. It never sends a body, a write method or a credential.
- An API that wants a credential answers the scanner with 401 or 403. The page checks skip that answer, as they skip any refusal, but the quality pass reads it: it is exactly what the authentication item grades.
- Each item passes, warns or fails, or is left out because it was not checked or does not apply. A pass earns the item's weight, a warning half of it and a fail nothing. The score is what the checked items earned out of what they could have, from 0 to 100, and the letter is the highest one whose lowest score it reaches. An item left out costs nothing and earns nothing.
- A fail on Authentication, CORS policy, HTTPS only or Verbose errors caps the grade at C, however well the rest scored: an API anyone can read, or one that hands its stack traces out, is not well built. Fewer than 5 checked items give no grade, and the result says Not enough to grade instead of a letter built on a handful of answers.
- The report never changes the security grade. It is kept apart as apiQuality, and the grade, the verdict, the danger score, the badge, the benchmark, alerts and a CI gate all read the security findings only. Change the scan's type to anything but an API and the report is hidden, not deleted: change it back and it returns.
- Allowed methods (active-probes:api-methods ), GraphQL query depth limit ( active-probes:graphql-depth) and GraphQL introspection (active-probes:graphql) send requests that go further than a GET, so like every active probe they run only on a domain you have verified whose server also serves your token file , only at the address that served it, and only when the scan names their probe. Without that the item is Not checked and left out of the score.
- The bare active-probes selector runs the original 9 probes, the introspection one among them, but not the ones added since, Allowed methods and GraphQL query depth limit included: a schedule saved before those existed does not start sending them. On the result, a Not checked row opens the scan form with its probe already named; through the API, add the selector to scanners.
- A scan finds one high Confirmed Open Redirect via Location Header and four medium Missing Content Security Policy (CSP)-style hardening gaps, and the scanner is sure of all five. The redirect is exploitable, so a single one is enough for Caution , and a sure high exploitable finding holds the score at 7, grade D. Fix the redirect and the same scan becomes Clean , score 2, grade B, because what is left is hardening only.
- Now suppose the scanner is only fairly sure of the redirect, at 70. It then counts as a hardening gap in the verdict and at half weight in the score, and the scan reads Clean , score 4, grade B. The finding is still on the list, with its reasons.
- Scoring is identical for every account and on a self-hosted instance. Plans change how much you can scan, not how a result is read.

## Scanning a Site
Route: /docs/scanning

What the scan form does before you press Scan and what comes back after. The form sits at the top of the dashboard: paste a domain, a URL or an IPv4 address, pick a mode, and turn on anything extra. VulnRadar reads the target from the outside, so there is no agent to install.

### Sections
- **Quick, Deep and Bulk** (`#modes`)
- **Bulk scanning** (`#bulk`)
- **Options on the scan form** (`#options`)
- **What the result panels show** (`#panels`)
- **Scanning behind a login** (`#authentication`)
- **Importing targets from an API spec** (`#spec-import`)
- **Keeping pages out of a scan** (`#robots`)
- **What the scanner sends and refuses** (`#sends-and-refuses`)
- **What VulnRadar does not test** (`#not-tested`)
- **Next** (`#next`)

### Callouts
> **INFO: Bulk plus scheduled**
> The two compose: bulk-scan a list once to find out which of your sites need attention, then put a schedule on the handful that matter. A schedule per site is far cheaper on quota than re-submitting a large batch every day.

> **INFO: The Bulk limit still applies**
> Imported URLs land in the same list as ones you typed, so your plan's URLs per bulk scan is the real ceiling on how many run. Trim the list if an import takes you over it.

### Tables
**Table: The three scan modes, what each one does, and the plan limit that applies**

| Mode | What it does | Plan limit |
|---|---|---|
| Quick | Scans the one page you enter with every check family you left on. The default. | Scans per day |
| Deep | Crawls the site first and lists the pages it found, and you pick which ones to scan. Only pages you pick are scanned. | Pages one crawl may scan |
| Bulk | Takes a list with one full URL per line and scans each one separately, so each gets its own entry in your history. | URLs per bulk scan |

**Table: Each result panel, what it shows, and where its data comes from**

| Panel | What it shows | Where it comes from |
|---|---|---|
| Summary | The rating, risk score, severity counts and engine confidence | Worked out from this scan's own findings and how many checks completed. |
| Screenshot | An image of the page | A real browser session, only when you asked for one. |
| Response headers | The headers the page answered with | The scan's page fetch. |
| DNS records | The records published for the host | DNS lookups made during the scan. |
| Ports | Which services answered, and any version they gave away | The optional TCP sweep of 145 ports. |
| Threat intelligence | What each reputation source said about the host | Third-party reputation lookups during the scan. A source that could not be reached is shown as unavailable, never as clean. |
| Software inventory | Server, framework, CDN, analytics and client libraries, with known CVEs per version | Fingerprints in the response, matched against OSV.dev and the NVD and enriched with CISA KEV and FIRST.org EPSS. |
| Subdomains | Hostnames found under the domain | A separate discovery run over passive public sources. |
| Look this up elsewhere | Links to third-party analysis services | Nothing is fetched or stored. Each one is a link your own browser follows. |

**Table: The three ways to sign in and what each needs**

| Method | What you give it | Verified domain |
|---|---|---|
| Form login | A username and password, which the scanner submits to the target's own login page. The page has to come from the server that serves your token file, at the address that served it. | Required, plus the token file |
| Header / token | One request header, such as Authorization, sent with every request. | Not required |
| Cookie | One or more session cookies you copied from a signed-in browser. | Not required |

**Table: What the scanner refuses to scan, why, and what to do about it**

| Refused | Why | What to do |
|---|---|---|
| Private, loopback and link-local addresses, cloud metadata, localhost, and names under .local, .internal or .lan | Without this, anyone could use the service to probe its own infrastructure and your network. It is not configurable on the hosted service. | Scan a public hostname, or self-host inside the network. |
| A public name whose DNS answer is a private address | The name is checked after it resolves, not only as typed. The connection then goes to the address that was checked, so a second lookup that answers differently (DNS rebinding) cannot redirect it. | Fix the record, or scan the public name. |
| A redirect onto an internal address | Every redirect hop is checked again, so a public URL cannot send the scanner somewhere it would have refused to go directly. | Scan the page the redirect lands on, if it is public. |
| A domain that staff or its verified owner blocked | The owner of a domain has a say over who scans it, and staff can block hosts outright. | Owners lift their own block on the domain's page, see site-owner controls . A staff block goes through a support ticket. |
| Active probes and the port sweep on a domain you have not verified | Both send traffic a site owner may not want. They are refused outright with a 403, not quietly turned into a passive scan. | Verify the domain on the Attack Surface page first, or scan without them. |

### Notes
- The numbers for each limit are on Plans and Billing . Every URL in a Deep or Bulk scan uses the same engine as a Quick scan. If a scan fails or comes back empty, start with Troubleshooting Scans ; once you have findings, Fixing and tracking findings is what happens next.
- DNS, TLS, email and reputation belong to a host, not to a page, so a Deep scan checks them once. Those findings and the site grade are on the crawl's own result, which merges what every page turned up. The pages are in your history too, each marked as page checks only and without a grade. While the crawl runs, the first page to finish shows its findings and the other pages show where they stand.
- A schedule repeats one URL over time. A bulk scan is the other axis: many URLs, once. On the Bulk tab, paste a list with one full URL per line, or POST /api/v4/scan/bulk with an array. Either way you get a scan id per URL back immediately and the batch drains in the background. The Bulk tab lists every URL as waiting, being scanned or done, and each result opens as soon as it is ready. You can also close the tab and read the results from your history later.
- The cap per batch is a plan limit, listed alongside the others on Plans and Billing . Going over it is refused outright rather than silently truncated, so you always know which URLs were accepted. How often you may submit a batch is capped separately, per account, on Rate Limits .
- The two compose: bulk-scan a list once to find out which of your sites need attention, then put a schedule on the handful that matter. A schedule per site is far cheaper on quota than re-submitting a large batch every day.
- The findings list is the report. The panels around it are the evidence about the host, and a panel with nothing to show does not appear.
- Open Sign in first on the scan form to scan a page as a logged-in user. Login details are used for that one scan and never stored: the form clears them the moment you submit. The result can include what only a logged-in user sees, so a signed-in scan is private unless you make that one scan public: the account default does not apply. The form turns on Keep this scan private when you add a login, and you turn it off yourself only if you mean to publish the result. Through the API, the signed-in scan route stays private unless the request sends isPublic: true.
- A form login sends your password to whatever server the name points at, so owning the DNS is not enough: the server serves your token file , and the login goes to the address that served it.
- A signed-in Quick scan does not take a screenshot or sweep ports, because the authenticated scan path has neither.
- On the Bulk tab, Import spec reads an OpenAPI 3, Swagger 2 or Postman collection and adds the URLs it declares to your list. They are merged in, so you can import more than one spec or add URLs by hand, and you still press Scan yourself.
- Imported URLs land in the same list as ones you typed, so your plan's URLs per bulk scan is the real ceiling on how many run. Trim the list if an import takes you over it.
- When VulnRadar crawls a site for a multi-page scan, its crawler identifies itself as VulnRadar and reads /robots.txt before discovering pages. To keep specific paths out of a VulnRadar scan, add a group that names VulnRadar with Disallow rules:
- Only a group that names VulnRadar specifically is honored. A blanket User-agent: * rule does not fence the scanner out, so a site's general bot policy never quietly narrows a security scan you asked for. Rules are matched as standard robots.txt path prefixes.
- This affects page discovery only. Search engines follow their own * rules, so anything you disallow for VulnRadar stays fully indexable for them. And a URL you enter directly is always scanned, robots.txt or not: the rule shapes what the crawler wanders into, not what you deliberately point it at.
- To refuse requests outright instead, see Blocking VulnRadar : the exact User-Agent, firewall rules and the hosted block.
- Anyone pointing a scanner at a site, yours or someone else's, should be able to tell what it will do. This is the short version; the failure messages themselves are on Troubleshooting Scans .
- A target refused before the scan starts comes back at once and costs no daily quota. Your own robots.txt does not refuse a scan: a URL you enter directly is always scanned, as above .
- A scan is a fast first pass, not a penetration test. It reads what the target serves and, when you switch the active probes on, sends a small set of canary requests. Everything below is outside that, so cover it another way.
- How the tool compares with ones that do these, and where it is the weaker pick, is on the comparison page . The active probes and their limits are in the list of checks .

### Code examples
```text
User-agent: VulnRadar
Disallow: /checks
Disallow: /generated/
```

## Fixing and tracking findings
Route: /docs/triage

A scan tells you what is wrong. This is what happens next: give each finding a status, an assignee and a due date, and see what changed between two scans. Your decisions carry over to the next rescan of the same target.

### Sections
- **Overview** (`#overview`)
- **Track a finding to fixed** (`#remediation`)
- **False positives** (`#false-positives`)
- **Comparing two scans** (`#compare`)
- **Limits and gotchas** (`#limits`)
- **Next** (`#next`)

### Callouts
> **WARNING: Remediation is a personal checklist, not a team task board**
> Status, notes and assignees are visible only to you, and whoever you name as assignee is not notified. To hand a finding to someone, share the scan with the team and put their name in the scan's note, or use a support ticket or a webhook.

> **WARNING: Bulk is deliberately conservative**
> Status is always applied. Assignee and due date are applied only when you actually set them in the dialog, so a bulk "mark fixed" does not wipe assignees or dates you set on individual findings. The per-finding note is never touched by a bulk action. Setting the bulk status to Open clears each selected row, exactly like the single-finding control.

### Tables
**Table: The five remediation statuses and how each shows in the list**

| Control label | In the list |
|---|---|
| Open | No badge. Open is the default, so setting a finding back to Open clears everything you saved on it. |
| In progress | Brand-coloured badge. Counts as active work, so the row keeps full opacity in the list. |
| Fixed | Success-coloured badge. The row dims slightly so still-open findings stand out. |
| Accepted risk | Muted badge (shown as Accepted). Dims in the list like Fixed. |
| Won't fix | Muted badge. Dims in the list like Fixed. |

**Table: The three verdicts and what each one changes**

| Verdict | Your views and exports | Scan score | Regression alerts | Global accuracy |
|---|---|---|---|---|
| False positive | Hidden | Recomputed without it | Excluded | Counts against the check |
| Confirmed | Stays | Unchanged | Still counted | Counts for the check |
| Not applicable | Stays | Unchanged | Still counted | Counts in the check's total |

**Table: The four groups a compare produces**

| Group | What it means |
|---|---|
| New | In the newer scan but not the older one: findings that appeared. |
| Fixed | In the older scan but not the newer one: findings that were fixed or are gone. |
| Severity changed | In both scans, at a different severity. Shown only when there is one. |
| Unchanged | In both scans at the same severity: findings that have been there the whole time. |

**Table: Triage limits and what happens when you reach one**

| Limit | Value | What happens |
|---|---|---|
| Findings per bulk update | 200 | Select fewer. A bigger selection is refused. |
| Note | 2000 characters | A longer note is not saved. |
| Assignee | 120 characters | A longer name is not saved. |
| Who sees your tracking | Only you | Teammates, share links and host pages never show a status, note or assignee, and an assignee is not notified. |
| Scans a compare can use | Finished scans of your own | A running, failed or someone else's scan is not found. |

### Notes
- After a scan, the useful question is what you decided about each finding, and whether that decision is still there on the next scan. That is remediation tracking. It is private to you: it is per-user and never appears on a shared or public view of a scan.
- Remediation tracking is separate from the accuracy feedback on a finding (confirmed, false positive, not applicable). That feedback tunes the global detection confidence model; remediation records what you have done about the finding and nothing else. The two controls sit next to each other on an open finding but never touch the same data. What each verdict changes is under False positives .
- Asking us for help is on Getting help .
- Any finding on a scan you ran has a Remediation tracking control beside its evidence. A shared or public view shows none of it unless you publish the note.
- Start at In progress when you begin work, and move it to Fixed when the change is live. The row in the list takes the badge.
- Press Add details for a note, an assignee and a due date. All three are optional.
- Switch on Show on shared pages to let your team and anyone with the share link read the status and the note, for example why you accepted a risk. It is off until you do, and the assignee and due date are never shown.
- Scan the same target again. A finding you marked Fixed still reads Fixed. If it is back in the list, the fix did not hold.
- Five states, in the order they appear in the control. Open is the default; the other four are saved.
- Once a finding is anything other than Open, the control offers Add details, or Edit details once something is saved. It opens a dialog with three optional fields:
- This is the part that makes tracking worth doing. What you saved is attached to the finding, not to the scan that surfaced it. A finding id is <check id>--<hash>, for example hsts-missing--9f2c1a: the same check firing against the same URL always gives the same id, which is the identity that compare and the regression alerts already use.
- So a finding you marked fixed on Monday still reads fixed when you rescan the same host on Friday, even though that is a new scan. Shared links and host pages never show it, so your private tracking cannot leak onto a link you hand out.
- Setting one finding at a time is fine for a couple of them, but a fresh scan can surface dozens. The findings list on your own scan has an opt-in Select mode: the list stays clean (no checkboxes) until you turn it on, and only then do row checkboxes and a sticky bulk bar appear. The bar holds the count, Set status and Cancel. Set status opens a dialog: pick a status, optionally an assignee and a due date, and apply it to everything you selected, up to 200 findings at a time.
- Status is always applied. Assignee and due date are applied only when you actually set them in the dialog, so a bulk "mark fixed" does not wipe assignees or dates you set on individual findings. The per-finding note is never touched by a bulk action. Setting the bulk status to Open clears each selected row, exactly like the single-finding control.
- An open finding on your own scan offers three verdicts about whether the scanner got it right. Read what the check actually looks for first: every check has a page in the check catalogue .
- Accepted risk and Won't fix are different in kind: they are remediation statuses, and they say the finding is real and you have decided not to act on it. The finding stays in your views, your exports and your score, the check's accuracy figure is not touched, and it only becomes a SARIF suppression if you ask for one with applyTriage=true. Use false positive when the scanner was wrong, not when the fix is not worth doing.
- Only a verdict you give yourself does any of this. When AI verification doubts a finding, the buttons stay unpressed with a line saying what it suggested, and the finding stays visible, still counts in the score and still fails the CI gate until you mark it.
- A low confidence score is not a verdict. A finding the scanner is less sure of stays in the score and only weighs less, and nothing but your own false-positive mark takes it out. How the score works is under Confidence .
- The verdict buttons call POST /scan/feedback, which takes a signed-in session only, with no API key equivalent.
- Go to Compare. It lists the hosts you have at least two finished scans of, since a diff needs a before and an after.
- With exactly two scans it runs the diff at once. With more, you pick the pair, and the older one becomes the base. A scan that is still running or failed is not offered.
- The summary at the top counts what moved between the two runs; the findings underneath are grouped the same way.
- Findings are matched by their id, not by their title, so two findings that share a title on different pages of a crawl are not merged. Both scans have to be yours: a scan on another account is not found. The choice lives in the address (?a=&b=), so a comparison is a link you can keep or send to a teammate who can see both scans.

## Scheduled Scans
Route: /docs/scheduled-scans

Point a URL at a schedule and it is rescanned on its own: hourly, every 6 hours, daily, weekly or monthly. Each run lands in your history and fires your alerts, so a regression shows up without anyone remembering to check.

### Sections
- **Create a schedule** (`#create`)
- **Frequencies and plan limits** (`#frequencies`)
- **Time of day and timezones** (`#timezone`)
- **Where results go** (`#delivery`)
- **Pausing, teams, auto-disable** (`#control`)
- **Limits and gotchas** (`#limits`)
- **The schedules API** (`#api`)
- **How runs are triggered** (`#worker`)
- **Next** (`#next`)

### Callouts
> **WARNING: Schedules share your quota**
> Every scheduled run spends one scan from your daily allowance (resets 00:00 UTC) and needs a free concurrent-scan slot. A schedule set to Crawl the site spends one scan per page the crawl scans, instead of one. Rule of thumb: runs per day = sum over schedules of (24 hourly, 4 for every 6 hours, 1 daily); keep it under your plan's scans per day, with headroom for manual scans. If you are over quota, that run is skipped and the schedule tries again at its next slot. If all your slots are busy, the run is retried a few times, 2 minutes apart, before it counts as skipped. The reason shows on the schedule's row as Not running, and the first skip in a row is emailed to you.

> **INFO: Runs land near the slot, not on the second**
> Each schedule gets a small, fixed per-schedule offset added to its next run: up to 25% of the interval, capped at 59 minutes, and capped at 15 minutes for hourly. That is what keeps a wave of same-cadence schedules from all firing in the same tick. Combined with the polling interval, expect a run close to its slot rather than to the exact minute.

> **INFO: A one-off failure never disables a schedule**
> A run that something temporary stops before it begins (a name that does not resolve, a database hiccup) is tried again a few times, 2 minutes apart. If it still cannot run, it is recorded as Last run failed and the schedule carries on at its normal cadence. Only a failed safety check disables it.

> **INFO: Self-hosted with billing off**
> When BILLING_ENABLED is false, every plan gate here is lifted: no count cap and every cadence unlocked, the same way each other plan-gated feature behaves on a self-hosted deployment. Staff accounts are treated as Pro, not unlimited.

### Tables
**Table: Schedule frequency and the minimum plan it needs**

| Frequency | Minimum plan | Notes |
|---|---|---|
| Hourly | Business | Fires at the top of every hour, so the time of day has no effect. The heaviest option. |
| Every 6 hours | Team | Four runs a day, anchored to your time of day plus the interval. |
| Daily | Pro | Once a day at your time of day. |
| Weekly | Free | Once a week on your day and time. |
| Monthly | Free | Once a month on your day (1 to 28) and time. Every month has a 28th, so February never needs a guess. |

**Table: Scheduled scan limits, their values and what happens when you reach one**

| Limit | Value | What happens |
|---|---|---|
| Schedules you can keep | 2 on Free, 10 on Pro, 30 on Team, 100 on Business | Adding another is refused. 0 would mean your plan cannot schedule at all, and an admin can retune these numbers. |
| Cadences | weekly on Free, daily on Pro, every 6 hours on Team, hourly on Business | The lock and an Upgrade link show in the add form. A schedule on a plan that dropped below its cadence is slowed down, not deleted. |
| Daily scans | Shared with your manual scans | A run over your quota is skipped, and the first skip in a row is emailed. |
| Day of month | 1 to 28 | A later day is not offered. |

### Notes
- Go to Schedules. The list of recurring scans is under the add form, and a new account starts with none.
- Choose a cadence in the box beside the URL. The ones your plan does not include show a lock and an Upgrade link. For weekly and monthly pick the day, and for everything but hourly the time of day. The pickers are in your local time; the browser converts it to UTC once before saving.
- Who can see the results starts at Private, only you and your team. How much of the site is Start page only or Crawl the site. You can also capture a screenshot, scan common ports (that needs a verified domain) and narrow the scanners.
- Keep only the newest result stops a schedule from filling your history. After each run that works, the older scheduled results of that site are deleted for good. Scans you started yourself stay, and so does a scan with a share link. A public result stays while the newer one is private, so a badge always has a scan to show.
- Review with AI does by itself what the AI buttons on a report do. After each run that works, AI checks every finding and writes a summary. Both are saved with the scan, and the summary is in the report email. It uses your AI allowance and then your AI credits, or your own AI key if you added one. If the allowance runs out or the AI does not answer, the scan is still complete and the schedule's row says what was left out.
- The URL is checked first, the same way a live scan checks it: a private, loopback or cloud-metadata address is refused. The new row shows the next run and, later, the last one.
- To change a schedule afterwards, press the pencil on its row. Pause and resume are the pause button, and delete asks before it removes anything. A team picker sits on each row, for handing the schedule to a team.
- Five cadences, and each plan has a fastest one: weekly on Free, daily on Pro, every 6 hours on Team, hourly on Business. Faster cadences are gated by plan because an hourly schedule is up to 24 times the scan volume of a daily one. Every plan can also run the slower ones.
- Every scheduled run spends one scan from your daily allowance (resets 00:00 UTC) and needs a free concurrent-scan slot. A schedule set to Crawl the site spends one scan per page the crawl scans, instead of one. Rule of thumb: runs per day = sum over schedules of (24 hourly, 4 for every 6 hours, 1 daily); keep it under your plan's scans per day, with headroom for manual scans.
- If you are over quota, that run is skipped and the schedule tries again at its next slot. If all your slots are busy, the run is retried a few times, 2 minutes apart, before it counts as skipped. The reason shows on the schedule's row as Not running, and the first skip in a row is emailed to you.
- The frequency gate is re-checked at run time, not just at creation. If your plan drops below what a schedule's cadence needs, the schedule is rewritten to the fastest cadence your plan allows and keeps running, instead of being deleted or disabled. A schedule past your plan's count is skipped and its owner is emailed once. Until the plan-changes date on Plans and Billing , every account keeps the higher of its old and new schedule limits. Re-upgrade and you can set the faster cadence again.
- Schedules are stored in UTC, and the app never asks you to think in it: the pickers hold your local selection and convert once, at save.
- Each schedule gets a small, fixed per-schedule offset added to its next run: up to 25% of the interval, capped at 59 minutes, and capped at 15 minutes for hourly. That is what keeps a wave of same-cadence schedules from all firing in the same tick. Combined with the polling interval, expect a run close to its slot rather than to the exact minute.
- A scheduled run is a normal scan. It shows up in your history, in reports, and in the diff against the previous scan of that URL. Nobody is watching a run, so it is private unless you set Who can see the results to Public on that schedule. Your account default does not apply, and making a schedule public asks you to confirm first.
- Press the pause button on a row to skip it until you resume it. Nothing else about the schedule changes, and flipping it back on is one press.
- Press Run now, the round arrows on a row, to run your schedule without waiting for its time. It starts within two minutes and uses your scan allowance like any other run. The next planned run stays where it was.
- The safe-target check runs before every scan, not just when you add the schedule. If a target that was public later resolves to a private or blocked address (an infrastructure change, DNS rebinding), the schedule is switched off and you are emailed why. That is deliberate: unlike a transient network blip, this describes the target itself and will not clear on its own. Point the URL back at a public host and resume it.
- A run that something temporary stops before it begins (a name that does not resolve, a database hiccup) is tried again a few times, 2 minutes apart. If it still cannot run, it is recorded as Last run failed and the schedule carries on at its normal cadence. Only a failed safety check disables it.
- A schedule can be given to a team so a co-member can manage it and the team's webhooks fire for its runs. Each row on the Scheduled Scans page carries the same picker the webhooks have: pick a team, or none to stop sharing. Only the owner can change the team, but pausing and resuming is open to any team member whose role grants scan management. The list shows your own schedules plus every schedule on a team you belong to.
- When BILLING_ENABLED is false, every plan gate here is lifted: no count cap and every cadence unlocked, the same way each other plan-gated feature behaves on a self-hosted deployment. Staff accounts are treated as Pro, not unlimited.
- Everything on this page works from a script too. A key needs schedule:read to list schedules and schedule:write to make, change, pause or delete them, and no key has either until you turn it on. The calls are in the API reference .
- Adding a schedule does not run a scan. A background worker does, on a poll, and it is built to stay safe under a backlog or a crash rather than to fire on the exact second.
- The poll interval, how many are claimed per tick and the batch concurrency are admin settings, so an operator can dial the worker up or down without a code change. Bulk scanning, the other way to scan many URLs, is on Scanning a Site .

## Blocking VulnRadar
Route: /docs/scanning/blocking

If you do not want VulnRadar scanning your site, you can say so at four levels: a robots.txt group, a rule on your own server or CDN, a block on the hosted service, or both of the last two. This page has the exact strings and what each one does and does not stop.

### Sections
- **What to match on** (`#user-agent`)
- **robots.txt** (`#robots`)
- **Ready-to-paste rules** (`#rules`)
- **On vulnradar.dev** (`#hosted`)
- **What needs proof you own the site** (`#needs-proof`)
- **What blocking cannot do** (`#limits`)
- **Reporting abuse** (`#abuse`)
- **Next** (`#next`)

### Callouts
> **INFO: The hosted service has no IP list**
> The hosted service does not publish its scan addresses, so there is no IP allowlist or blocklist to build. Match on the User-Agent.

### Tables
**Table: Scan features that need proof you own the site**

| Feature | What it does | What it needs |
|---|---|---|
| Active probes | Sends canary payloads through forms and endpoints | A verified domain, and the server the scan connects to has to answer /.well-known/vulnradar-verify/<token> with the domain's verification value. The scan then talks only to that proven address. |
| Port sweep | Opens raw TCP connections to a curated list of ports | A verified domain, and the server at the address being swept has to answer /.well-known/vulnradar-verify/<token> with the domain's verification value |
| Form login | Submits a username and password to the site's own login page | A verified domain, and the server the scan connects to has to answer /.well-known/vulnradar-verify/<token> with the domain's verification value. The scan then talks only to that proven address. |

### Notes
- Every HTTP request the scanner sends to a target carries a User-Agent containing VulnRadar/1.0. The page fetch, the TLS and header probes and the exposed-file checks send this string as the hosted service at https://vulnradar.dev sends it:
- The URL at the end is the instance's own address. A self-hosted copy puts its own address there, so the string tells you whose scanner it is. The crawler adds (Crawler) after the product token, and an authenticated login or an active probe say what they are doing in the same place, so one contains-match on VulnRadar covers all of them.
- Two steps do not match: the optional screenshot and opening the login page of a form login run in a hosted browser and send that browser's own User-Agent. The full list is on Troubleshooting Scans .
- The crawler reads /robots.txt before it discovers pages for a Deep scan. Add a group that names it:
- These refuse the request before it reaches your application, so they cover a scan someone typed in directly. All three match without regard to case.
- Security, Security rules, Custom rules, Create rule. Choose Edit expression, paste this, and set the action to Block:
- A rule on your server stops requests reaching you. A block on the hosted service stops the scan from being started at all, and it is enforced on every scan route: single, bulk, crawl and signed-in.
- A blocked target is refused before the scan starts and costs the person who tried it no daily quota. Results that already exist are not deleted by either route.
- A normal scan reads what any visitor's browser sees: the page, the TLS handshake, the DNS records and a short list of well-known paths. The features that send something a site owner may not want are refused with a 403 unless the account has verified the domain and shown it controls the server itself, by serving a token file the scan fetches first:
- The same gate applies to scheduled scans, which prove the server again on every run, so a schedule cannot turn these on for a server the account does not control. Owning a domain is not enough on its own: a name pointed at someone else's server fails the token check. A signed-in scan with a header or cookie you already hold needs no verification, since the caller is using a session of their own.
- VulnRadar is GPL-3.0 open source at its repository . Anyone can run a copy, and a modified copy can change its User-Agent, ignore robots.txt or drop the block list. So:
- The hosted service does not publish its scan addresses, so there is no IP allowlist or blocklist to build. Match on the User-Agent.
- The address in the User-Agent tells you whose copy sent the request. If it is https://vulnradar.dev, that is the hosted service: send the time, your domain and a log line to the contact page or support@vulnradar.dev. If it is some other address, that is a self-hosted copy run by somebody else, and its operator is the one to contact. We do not run it and cannot stop it.

### Code examples
```text
Mozilla/5.0 (compatible; VulnRadar/1.0; +https://vulnradar.dev)
```

```text
User-agent: VulnRadar
Disallow: /
```

```text
(lower(http.user_agent) contains "vulnradar")
```

```nginx
# inside your server { } block
if ($http_user_agent ~* "VulnRadar") {
    return 403;
}
```

```text
# .htaccess or the vhost, needs mod_rewrite
RewriteEngine On
RewriteCond %{HTTP_USER_AGENT} VulnRadar [NC]
RewriteRule ^ - [F]
```

## Alerts: email, Discord, Slack, Teams
Route: /docs/alerts

Get told when a scan finishes or a new critical or high finding turns up, in the channel your team already reads. Discord, Slack and Teams each have a setup button that walks you through it.

### Sections
- **Send scan alerts to Discord** (`#discord`)
- **Send them to Slack** (`#slack`)
- **Send them to Microsoft Teams** (`#teams`)
- **Send them to your own endpoint** (`#generic`)
- **Email alerts** (`#email`)
- **Limits and gotchas** (`#limits`)
- **Next** (`#next`)

### Callouts
> **INFO: Failed scans send nothing**
> A scan that failed, was cancelled or timed out never fires a webhook, so silence is not proof the site is fine. A scan that finished with some checks missing does fire one.

### Tables
**Table: Alert limits, their values and what happens when you reach one**

| Limit | Value | What happens |
|---|---|---|
| Webhooks per account | 1 on Free, 5 on Pro, 25 on Team, 100 on Business | Adding another is refused until you delete one or move to a plan with more. |
| Answer deadline | 10 seconds | A timeout, a 408, a 429 or a 5xx is tried once more after 5 seconds. Any other answer is final. |
| Failed events in a row | 5 | The webhook pauses itself, or at once if the endpoint answers 410 Gone. The first failure of a streak emails you, and a good delivery resets the count. Resume it from its row. |
| Test sends | 10 per 10 minutes per account, 30 per 60 minutes per destination | The test is refused for a while. Discord, Slack and Teams count per webhook, since every webhook there shares one domain. |
| Who can see the address | Teams | A webhook can be handed to a team. Members who manage scans see the full address. Others see its host only, because the address is what lets someone post to your channel. |

**Table: The scan emails, when each one is sent and whether it starts on**

| Category | When you get it | Starts |
|---|---|---|
| Scan finished | Every scan, as soon as it has a result. | On |
| Critical findings | A finished scan found something rated critical. If that scan also sends the new critical or high findings alert, you only get the alert. Scheduled runs send this only for a new finding. | On |
| New critical or high findings | A critical or high finding on a target that did not have it on the last scan, including the first scan of a target. | On |
| Scheduled scans | Results from the scans you set to run on a schedule. | On |
| Certificate expiry | A TLS certificate on a site you watch is close to expiring. The warnings stop once it is renewed. | On |
| Posture digest | A periodic summary across every site you have scanned: new critical and high findings, and whether your open count is going up or down. | Off until you turn it on |
| Reminders | One reminder a week after your first scan, only if you are not watching a site yet, and one note if you have not been back in a while. | On |

### Notes
- The add form asks what to send, with two boxes: Every completed scan, and Only new critical or high findings. Discord, Slack and Microsoft Teams start with only the second, so a schedule that runs every hour does not post twenty-four times a day. Tick the first box as well to hear about every scan. Discord, Slack and Teams addresses are a Pro feature (email alerts and plain webhooks stay on every plan), and they stay open to every plan until the plan-changes date on Plans and Billing.
- Press the paper plane, Send test webhook, on its row. A short test message lands in the channel within a few seconds. If nothing arrives, open Recent deliveries on the same row to see what the destination answered.
- In Discord, open the channel's settings, then Integrations, Webhooks, New Webhook, and press Copy Webhook URL. It starts with https://discord.com/api/webhooks/. Treat it like a password: anyone with it can post to that channel.
- Open Alerts. Give it a name, such as Discord Alerts, paste the address into the URL field and press Add. The service is recognised from the address. Your plan sets how many you can add: 1 on Free, 5 on Pro, 25 on Team, 100 on Business.
- The message is an embed coloured by the scan's verdict, with the severity counts and the time it took. A new webhook also shows a signing secret once. Discord does not check it, so you can press Done and carry on.
- In Slack, create an app for your workspace, turn on Incoming Webhooks, choose Add New Webhook to Workspace, pick the channel, and copy the address. It starts with https://hooks.slack.com/.
- Open Alerts, name it, paste the address and press Add.
- Slack gets a Block Kit message with the severity counts, plus a plain text line that shows in the notification preview.
- In Teams, open the channel's menu (the three dots), choose Workflows, and pick the template Post to a channel when a webhook request is received. Finish its steps and copy the address it gives you at the end. It is on logic.azure.com or api.powerplatform.com. The old Office 365 connector addresses no longer work.
- Open Alerts and press Microsoft Teams above the form. Paste the address and save: the webhook is created and a test message is sent straight away. Slack and Discord have the same button.
- The button sends only new critical or high findings. To hear about every completed scan as well, press Edit webhook on its row and tick Every completed scan.
- Teams gets an Adaptive Card with the site, its grade, the severity counts and a button that opens the result. An alert for new findings lists up to ten of them.
- Any other HTTPS address gets plain JSON, signed so you can check it came from here. A generic endpoint starts with both events, because it is a program rather than a channel people read. How to verify a delivery, what each header means and the payload for each event are on Webhooks .
- A scan that failed, was cancelled or timed out never fires a webhook, so silence is not proof the site is fine. A scan that finished with some checks missing does fire one.
- Email is separate from webhooks and is switched per category under Profile > Notifications, in the Scans section. The two to know are Critical findings, for a scan that found something critical, and New critical or high findings, which compares against the last scan of the same target. If a scan sends both, you get the second one only.
- A scheduled run does not send the ordinary scan finished email, so an hourly schedule does not fill your inbox; it sends Scheduled scans instead, and the new critical or high alert when a run finds one. The posture digest and the rest of the account emails are on Account and sign-in , and the schedule side is under Where results go .

## Teams
Route: /docs/teams

A team lets several accounts share scan reports and the things attached to them. One account owns the team, everyone else joins by invitation, and a role decides what each person can do.

### Sections
- **Set up a team** (`#creating`)
- **Plan limits** (`#plan-limits`)
- **Roles and permissions** (`#roles`)
- **Invitations** (`#invitations`)
- **Transfer ownership** (`#transfer`)
- **Share scans with a team** (`#sharing`)
- **Webhooks and domains** (`#team-resources`)
- **Limits and gotchas** (`#limits`)
- **API Endpoints** (`#endpoints`)
- **Next** (`#next`)

### Callouts
> **INFO: Team roles are not staff roles**
> A member's team role (owner, admin, manager, operator, member, viewer) is completely separate from their account-level staff role ( user, support, moderator, admin, super_admin, and the specialist tiers) that governs the /admin panel. The members list surfaces a person's staff role as a badge, but it grants no team capability: being a site admin does not make you a team admin, and vice versa.

### Tables
**Table: Team limits and what happens when you reach one**

| Limit | Value | What happens |
|---|---|---|
| Seats | Members plus pending invites | An invite that would go over the owner's cap is refused. Withdraw one or wait for it to expire. |
| Invite lifetime | 7 days | An expired invite cannot be accepted. Send a new one. |
| The owner | Exactly one | They cannot leave or be removed. Transfer ownership first. |
| Roles you can hand out | Subsets of your own | Roles above your own are not offered. |
| The feature switch | FEATURE_TEAMS | An operator can turn teams off. Creating a team is then refused. |

**Table: Team ownership and seat limits per plan**

| Limit | Free | Pro | Team | Business |
|---|---|---|---|---|
| Teams you can own | Not included | Not included | 3 | 10 |
| Seats per team | 1 | 1 | 10 | 50 |

**Table: Team role capability matrix**

| Role | Rename team | Manage members | Run/edit team scans | View reports | Delete team |
|---|---|---|---|---|---|
| owner | Yes | Yes | Yes | Yes | Yes |
| admin | Yes | Yes | Yes | Yes | No |
| manager | Yes | Yes | No | Yes | No |
| operator | Yes | No | Yes | Yes | No |
| member | No | No | Yes | Yes | No |
| viewer | No | No | No | Yes | No |

### Notes
- Go to Teams. Teams need a plan that includes them, which the limits further down list. On a plan without teams the create step is refused with the plan limit.
- In Create a team, fill in Team name. Invite people (optional) takes an email and a role per row, with Add another for more. You can always invite more later, and each invite is sent on its own, so the team is still made if one address fails. Press Create team.
- On the team's page press Invite, enter an email address and pick a role, then press Send invite. You cannot give anyone a role above your own, and the table under Roles and permissions says what each role can do. The default is Viewer.
- The invite appears under Pending invites with its expiry. After you send it, a copy-once link is shown too, which is the only way to deliver it on a self-hosted instance with no email set up. Invites expire after 7 days.
- The pencil beside the team's name renames it, for anyone whose role can manage the team. Delete team and Transfer ownership are in the Team actions menu, for the owner only.
- Two independent caps apply, and both are read from the owner's plan, not the plan of whoever is doing the inviting: how many teams an account may own, and how many seats a team may hold. A seat is one member plus one pending, unexpired invite, so outstanding invites count against the cap until they are accepted, declined, or expire. The rest of each plan is on Plans and Billing .
- There are 6 team roles, built from four capabilities: rename the team, manage members (invite, remove, change roles), manage scans (create and edit team scans), and view reports, plus the owner-only delete team. Every role can view reports.
- Manager and operator are deliberate opposites: a manager handles people and settings but does not run scans, while an operator runs scans and adjusts settings but does not handle onboarding. That is why the roles are not a single ladder.
- Because the roles are a partial order rather than a strict ranking, you may only invite, promote, demote, or remove someone at a role whose permissions are a subset of your own. Without that, a manager (who can manage members but not scans) could promote someone to admin and hand out a capability the manager itself lacks, or evict a higher-privileged admin. The owner holds every permission, so the owner can act on any role; the owner's own role can never be changed or removed through the member controls.
- Both ways in need a signed-in session:
- Either way, the signed-in account's email has to match the invite's email, so a guessed invite is useless. An expired invite is refused, and so is joining a team you are already on.
- On the team's page, open Team actions and choose Transfer ownership. Only the owner sees it.
- The list is everyone else on the team, so the person has to have joined first. Their plan has to allow owning another team and cover the team's members and pending invites.
- Press Transfer ownership. You stay on as an admin, both of you get an email, and only the new owner can transfer it back or delete the team.
- The owner cannot leave a team until they hand it over. The same goes for deleting your account: one that owns a team with other people in it is held back until you transfer ownership or delete the team first. The deletion steps are on Account and sign-in .
- On one of your own scans, open its actions menu and choose Share with a team.
- Pick as many teams as you like. Only teams where your role can manage scans are listed. Just me stops sharing with every team.
- Everyone on a team you ticked can open the scan from their own history. A scan is personal by default: it belongs to no team and only its owner sees it, even between teammates.
- Once a scan is shared, what a teammate can do with it follows one rule:
- The assignee field on a finding suggests your teammates' names as a convenience. It is a private label: only you see it, and teammates are not notified. The status and note are private too, unless you switch on Show on shared pages for that note. See Fixing and tracking findings . A teammate reading a shared report can look up any finding on its own page in the check catalogue , which has the explanation and the fix steps.
- Scans are not the only thing a team shares. Webhooks, scheduled scans and verified domains can each be given to a team from the picker on their row, and they follow the same rule: a team-scoped one is visible to every co-member and changeable by those who can manage scans. The lists union your own with any whose team you belong to, so shared and personal ones come back together. A teammate with read-only access sees a team-scoped webhook's host, never its full address. Webhooks are on Webhooks and Alerts , and the assets and verified domains are under Assets and attack surface .

## Sharing and public pages
Route: /docs/sharing

A completed scan does not have to stay in your history. Hand someone a read-only link, list it in a public directory, publish a stable per-host report, or drop a live badge in a README. Each one has its own switch.

### Sections
- **Who can see your scan results** (`#who-can-see`)
- **Share one scan with a link** (`#share-links`)
- **The Public Scans directory** (`#public-scans`)
- **Per-host reports** (`#host-reports`)
- **Assets and attack surface** (`#assets`)
- **Verified domains and site-owner controls** (`#domain-owner-controls`)
- **Proving the server: the token file** (`#server-token`)
- **Security badges** (`#badges`)
- **Limits and gotchas** (`#limits`)
- **Next** (`#next`)

### Callouts
> **WARNING: A foreign badge scan is redacted**
> A live security badge set to update from anyone's scan can show a public scan someone else ran. That person never consented to being named because a stranger's badge picked up their scan, so for a foreign scan the viewer shows only the aggregate findings: the note is blanked, the identity becomes "Community scan" with no avatar and a plain user role, and profile badges are skipped. A share link you create for your own scan redacts nothing.

> **INFO: Directory rate limit**
> The directory is open to anyone, so there is no session or key to throttle against. It is limited per IP to 60 requests every 1 minute; over that returns a 429 with a Retry-After header.

> **INFO: It never reflects a private scan**
> A private scan never feeds the host page, and flipping a scan from public to private removes what it published. A scan with a login attached lands here only when its own request asks for that, which on the scan form means you switched Keep this scan private off after adding a login. A host nobody has publicly scanned shows as unknown, and a bare IP address is not a valid host page.

> **WARNING: A staff block cannot be lifted here**
> If staff blocked the domain, Manage shows the block with no way to lift it, and trying to lift it anyway answers 409. Proving you own a domain is not an answer to why staff stopped it being scanned, so open a support ticket if you think it is a mistake.

> **INFO: Updating from anyone's scan keeps other people private**
> When the badge resolves to a scan you did not run, only the findings summary is shown. That scan's notes, the tags its owner typed and the identity of whoever ran it stay private; only the tags generated from its findings are shown. Because the scan has to be public and not signed-in, a private or logged-in scan can never be pulled in this way.

### Tables
**Table: The three public surfaces of a scan, who can reach each one, what they see, and what controls it**

| Surface | Who can reach it | What they see | What controls it |
|---|---|---|---|
| Share link | Anyone who has the URL, no account needed. It is listed in the directory below only if you turn that on. | The whole report on your own scan: findings, severity summary, response headers, tags, any note you attached, who ran it, and any finding note you switched on for shared pages. The rest of your remediation tracking stays private. | Created from the scan's menu, revoked there or on the Shared reports page. |
| Public Scans directory | Anyone, browsable. Off until you turn it on for a link. | The report the link points to, or less of it on a site its owner has not verified. | The listing switch on that link. |
| Host page, /host/<hostname> | Anyone, no account. Off by default for a new account. | The host's latest public scan: score, findings, headers and the rest of the result panels, or less on a site its owner has not verified. Never a private scan. | Profile > Privacy, Scans are public by default, or Keep this scan private on the scan form. A scan with a login attached stays private until you switch Keep this scan private off for it. |

**Table: The conditions a scan must meet to appear in the Public Scans directory**

| Condition | What it means |
|---|---|
| It has a live share link | Revoke the link and the scan drops out of the directory too. |
| List in Public Scans is on | The listing switch is per link, and separate from the host page. |
| The link has not expired | The same live check the viewer uses. |

**Table: What each site-owner control does and what it leaves alone**

| Control | What it does | What it leaves alone |
|---|---|---|
| Unpublish | For one scan or all of them: clears the public flag and removes the snapshot it produced from /host/<hostname>. | The report stays in its owner's private history. A live share link keeps working, and it is the share link that puts a scan in the Public Scans directory, so revoke that too. |
| Revoke share links | Every /shared/<token> link for the scan stops working for everyone holding it, and the scan drops off the Public Scans directory. | The scan is not deleted and can be shared again later. This does not change what the host page shows. |
| Block scanning | Refuses every new scan of the domain and of any host beneath it, from every account, including yours. | Existing results are untouched, so unpublish those separately. Allow scanning on the same page lifts it. |

**Table: What each feature needs: the DNS record alone, or the DNS record and the token file**

| Feature | DNS record | Token file on the server |
|---|---|---|
| Site-owner controls: unpublish, revoke share links, block scanning | Required | Not needed |
| Active probes | Required | Required |
| Port sweep | Required | Required |
| Form login (signed-in scan, Deep scan and page discovery) | Required | Required |
| Scanning past the hourly per-site limit | Required | Required |
| Ordinary scans, header or cookie sign-in, subdomain discovery | Not needed | Not needed |

**Table: Badge scope options and which scan each one resolves to**

| Switch | Resolves to |
|---|---|
| Off (the default) | Only your own completed scans of that URL that are public and were not run behind a login. The badge follows your newest such scan, so a later private or logged-in rescan never shows through it. |
| On | The newest completed scan of that URL by anyone, but only if that scan is public and was not run behind a login. Lets the badge stay current when other people scan the URL too. |

**Table: Sharing limits and what happens when you reach one**

| Limit | Value | What happens |
|---|---|---|
| Link expiry | 7 days, 30 days, 90 days, Never | After it the link answers like a revoked one. |
| Who can publish | The person who ran the scan | A teammate can revoke and edit notes, but cannot create, list or publish. |
| Directory requests | 60 per 1 minute per IP | 429 with a Retry-After header. |
| Hosts in the public browse | 500 | The list stops there. It is a browse, not an export. |
| Badge image cache | 5 minutes | A fresh scan can take that long to show through a CDN. |

### Notes
- A live security badge set to update from anyone's scan can show a public scan someone else ran. That person never consented to being named because a stranger's badge picked up their scan, so for a foreign scan the viewer shows only the aggregate findings: the note is blanked, the identity becomes "Community scan" with no avatar and a plain user role, and profile badges are skipped. A share link you create for your own scan redacts nothing.
- Anyone can scan a public website, so a report can exist before the site's owner has heard of it. Until the person who ran the scan verifies the domain, a stranger sees the grade, the risk score and the results for headers, TLS, DNS and email records. Exposed files, secrets, code findings, software with known CVEs, the results of active tests and the scan's notes and tags stay hidden, and the page says so.
- This covers the host page, links listed in Public Scans, badge pages, the public lists, the API and search previews, for old scans too. The person who ran the scan and its teams still see everything, and so does anyone they send an unlisted share link. A badge page also shows the whole report once the badge's owner has verified the domain.
- Only the person who ran a scan can publish it. The scan has to be finished: one that has not completed cannot be shared.
- List in Public Scans starts off, so only someone with this exact link can open the report. Turn it on and the scan is also browsable in the directory below.
- Link expires offers 7 days, 30 days, 90 days, Never. A link made without choosing never expires, and choosing an expiry is free on every plan. Press Copy and send it. Anyone with it reads the report without logging in.
- Open Shared and use Revoke in the row menu. The link stops working at once for everyone who has it, and the scan leaves the directory with it.
- An expired link behaves exactly like a revoked one: its findings never reach a response. Sharing again a scan that still has a live link gives you the same link, so one you already handed out stays valid. Only once a link has lapsed does the next share replace it with a fresh one.
- A teammate with write access on a scan can still revoke its link and edit its notes, but cannot create the link, list it or make the scan public: that stays with the person who ran it. Anyone without write access, including a team admin looking for a teammate's private personal scan, gets a plain not found, so nothing confirms the scan exists.
- Shared lists every one of your links that still works. Each row can open the share modal, turn its public listing on or off, or revoke it.
- The Public Scans directory is a most-recent-first list of scans someone chose to make discoverable, open to anyone without an account. Each entry links straight to its read-only report. A scan appears only when all three of these hold.
- A new link starts unlisted. There is no account setting that lists new links for you: a link appears in Public Scans only when the request that makes it asks for listing, or when you turn on List in Public Scans for that link afterwards.
- After that, the listing only changes through the switch on that link, in the share modal or the row menu on the Shared reports page. It needs a live link, and only the person who ran the scan can flip it.
- The directory is open to anyone, so there is no session or key to throttle against. It is limited per IP to 60 requests every 1 minute; over that returns a 429 with a Retry-After header.
- /host/<hostname> is a public, crawlable report for a host, in the spirit of securityheaders.com or SSL Labs. It shows a host's most recent public scan: the danger score, severity counts, findings, response headers, SSL grade, DNS, ports, software inventory, auto-tags, and an AI summary if the owner generated one. What the score and grade mean is on How a scan is scored , and the exports of a report are on Reports and exports . On a site its owner has not verified, the page shows less: see Sites nobody verified .
- A private scan never feeds the host page, and flipping a scan from public to private removes what it published. A scan with a login attached lands here only when its own request asks for that, which on the scan form means you switched Keep this scan private off after adding a login. A host nobody has publicly scanned shows as unknown, and a bare IP address is not a valid host page.
- The report also charts the host's danger score over time, from up to its 30 most recent public, completed scans, oldest to newest. It matches the host with its www. form, so example.com and www.example.com both count while evil.example.com does not.
- Two signed-in views sit next to History and Public Scans and roll per-scan data up to the host and portfolio level.
- The Assets page groups your scans by host, most-recently-scanned first, with each host's latest safety verdict and scan count. A scope toggle switches what you are looking at:
- The Attack surface page is your verified-domain portfolio, and it is where you add and verify a domain. Verifying a domain proves you control its DNS: a verified apex covers every subdomain beneath it and gives you the site-owner controls below. Active probing, port sweeps and form logins also need each server you scan to serve a token file .
- Anyone can point VulnRadar at your site and leave the result public, so owning the domain comes with a say over those reports. Ownership is proved with DNS: add the domain on the Attack surface page, publish the TXT record it shows you (for example.com, at _vulnradar-verify.example.com), and verify. A verified apex covers every subdomain beneath it.
- Open Manage on the verified domain. It lists every scan of that domain a stranger could already read, whoever ran it: scans marked public and scans with a share link. A private scan someone else ran is not listed, and the list does not say who ran anything except to flag your own.
- If staff blocked the domain, Manage shows the block with no way to lift it, and trying to lift it anyway answers 409. Proving you own a domain is not an answer to why staff stopped it being scanned, so open a support ticket if you think it is a mistake.
- The DNS record proves you control the domain's names, and a name can point at any server, including one that is not yours. So everything that sends attack-shaped traffic or your password to a server also asks that server to answer for itself, by serving your token at a fixed path. The proof is taken again at the start of every such scan, scheduled runs included, so leave the file in place.
- It is the same token as the DNS record. The TXT value you published reads vulnradar-verify=YOUR_TOKEN, and the token is the 64-character string after the =. The Attack surface page shows the value when you add a domain. If you no longer have it, read the record back from DNS:
- When the check fails, the scan is refused with DOMAIN_NOT_VERIFIED and a message naming the address it asked and the exact text it expected.
- nginx, inside the server block for the host:
- Apache, or any server that serves a document root: write the file into it. Check that no rewrite rule redirects /.well-known/ before you verify.
- A static host (Netlify, Vercel, Cloudflare Pages, S3 and the like): add a file named after your token in a .well-known/vulnradar-verify/ folder of the site you publish, holding the value on one line. Some site generators leave out folders whose names start with a dot; Jekyll, and so GitHub Pages, needs include: [".well-known"] in _config.yml.
- Check it the way the scanner will, with no redirects followed:
- A badge is an SVG image that reads "Secured by VulnRadar" alongside the site's latest grade (A+ through F) and scan date, linking through to the full read-only report. The verdict is the colour of the right-hand half: green, amber or red. A badge made from 4.0.0 on uses darker shades of those so all of its text meets WCAG AA contrast; a badge embedded before that keeps its original look. What a badge shows is saved with it on the server, so editing the image link cannot restyle it.
- A badge is tied to a URL, not to one frozen scan: every time you scan that URL again, the same embedded image updates on its own. Paste the snippet once and leave it.
- Open Badge and choose a scan of the URL. It issues an auto-updating token for that URL. Asking twice returns the same one, so your embed code never has to change.
- HTML, Markdown and Image URL each have a Copy button. Paste it into the README or page.
- The image lives at /api/badge/<token> and the click-through goes to /shared/<token>. The image is cached for at most five minutes, so a fresh scan may take up to that long to show through a CDN.
- The switch Update from anyone's scan decides which scan a badge reflects, and you can flip it any time without regenerating the token.
- When the badge resolves to a scan you did not run, only the findings summary is shown. That scan's notes, the tags its owner typed and the identity of whoever ran it stay private; only the tags generated from its findings are shown. Because the scan has to be public and not signed-in, a private or logged-in scan can never be pulled in this way.
- Turning a badge off stops its token from resolving without touching the scan itself, and an expired or revoked token renders a neutral "Link Expired" image instead of a verdict.

### Code examples
```bash
dig +short TXT _vulnradar-verify.example.com
```

```nginx
location = /.well-known/vulnradar-verify/YOUR_TOKEN {
    default_type text/plain;
    return 200 "vulnradar-verify=YOUR_TOKEN\n";
}
```

```bash
mkdir -p /var/www/html/.well-known/vulnradar-verify
echo "vulnradar-verify=YOUR_TOKEN" > /var/www/html/.well-known/vulnradar-verify/YOUR_TOKEN
```

```bash
curl -i https://app.example.com/.well-known/vulnradar-verify/YOUR_TOKEN
```

```html
<a href="https://app-url.invalid/shared/YOUR_TOKEN" target="_blank" rel="noopener noreferrer" style="display: inline-block;"><img src="https://app-url.invalid/api/badge/YOUR_TOKEN" alt="Secured by VulnRadar" style="border: 0;"/></a>
```

```text
[![Secured by VulnRadar](https://app-url.invalid/api/badge/YOUR_TOKEN)](https://app-url.invalid/shared/YOUR_TOKEN)
```

## Reports and exports
Route: /docs/reports

Every completed scan can be pulled back out as SARIF, PDF, Markdown, CSV, raw JSON, or a compliance crosswalk. One endpoint, one query param, the same auth as the scan itself. Point it at CI to gate a build, hand a PDF to a stakeholder, or generate an auditor-facing control summary from the same findings.

### Sections
- **Overview** (`#overview`)
- **Export a report** (`#export`)
- **Get a report from the API** (`#endpoint`)
- **Report formats** (`#formats`)
- **Access control** (`#access`)
- **SARIF and CI** (`#sarif`)
- **Compliance crosswalk** (`#compliance`)
- **What the crosswalk is not** (`#caveats`)
- **Next** (`#next`)

### Callouts
> **INFO: You need a completed scan id first**
> This endpoint reports on a scan that already ran. Start one with POST /scan, poll GET /scan/status/{id} until it is completed, then put its 32 character id where the samples say SCAN_ID. See the API reference for the scan and polling flow.

> **INFO: Re-imports deduplicate**
> Both tools key on the SARIF partialFingerprints described above, so importing a later scan of the same target updates the existing findings and closes the ones that are gone, rather than piling up duplicates. Import on a schedule and the manager shows the trend on its own.

> **WARNING: Guidance, not a compliance determination**
> The crosswalk is indicative. It points an engineer or a reviewer at the requirements a finding is relevant to; it does not make a site compliant and it is not an audit, certification, or attestation. The report says exactly this in a disclaimer at the top of its output.

### Tables
**Table: Report formats, their content types, and when to reach for each**

| format | Content-Type | When to use it |
|---|---|---|
| sarif | application/sarif+json | Upload to GitHub Code Scanning so findings show up as annotated alerts on the Security tab instead of a report nobody opens. |
| pdf | application/pdf | A branded, self-contained report to hand to a stakeholder or client who will not open a terminal. |
| md | text/markdown | Paste into a pull request, an issue, a wiki, or a chat message. Renders as a readable severity-ordered report. |
| compliance | text/markdown | The control crosswalk below, as a Markdown summary for an auditor or GRC reviewer to prioritise remediation. |
| csv | text/csv | One row per finding for a spreadsheet: finding id, severity, affected target, triage status, CWE, OWASP, CVE, CVSS, KEV, EPSS, plus the prose fields. The finding id is what makes two weeks' exports diffable. |
| json | application/json | The same scan object GET /history/{id} returns (findings, summary, grade, response headers) when you would rather parse it yourself. This is the default. |

**Table: Compliance frameworks in the crosswalk and what a mapping to each means**

| Framework | References | What a mapping means |
|---|---|---|
| PCI DSS 4.0.1 | Requirement numbers (e.g. 6.2.4, 4.2.1) | The requirements a finding is relevant to, not an assessed pass or fail. A mapping of findings to controls, not an assessment, audit or certification. |
| SOC 2 (Trust Services Criteria) | 2017 Common Criteria, CC series (e.g. CC6.1) | The Common Criteria a Type II audit would gather evidence against. A mapping of findings to controls, not an assessment, audit or certification. |
| ISO/IEC 27001:2022 (Annex A) | Annex A controls (e.g. A.8.28) | The finding is in scope for that control, not that the control is implemented or broken. A mapping of findings to controls, not an assessment, audit or certification. |
| OWASP ASVS 4.0.3 | Verification chapters V1 to V14 (e.g. V5) | The verification requirements that cover this class of finding. A mapping of findings to controls, not an assessment, audit or certification. |
| HIPAA Security Rule | 45 CFR Part 164 safeguards (e.g. 164.312(e)(1)) | The technical or administrative safeguard a finding touches. An external scan cannot judge policies, BAAs, or physical safeguards. A mapping of findings to controls, not an assessment, audit or certification. |
| GDPR (Art. 32) | Security-of-processing articles (e.g. 32(1)(a)) | The security obligation a finding touches, not lawful basis or data-subject rights. A mapping of findings to controls, not an assessment, audit or certification. |

### Notes
- VulnRadar stores each scan once and renders reports from it on demand. There is no separate "report" object to create or poll: if you can open a scan, you can export it in any of the formats below, from the app or over the API with the same scan id.
- Go to History and open the scan, or stay on the result right after a scan finishes.
- The Scan actions menu lists one entry per format: Export as JSON, Export as CSV, Export as PDF, Export as SARIF (GitHub Code Scanning) and Export as Markdown. The file downloads when the menu entry stops saying Exporting. The PDF entry is missing when an operator has switched PDF reports off.
- Export compliance crosswalk (Markdown) lists each finding against the controls it touches. Read what the crosswalk is not before you hand it to anyone: it is a map for prioritising work, not an audit.
- Findings you marked a false positive are left out, so the export matches the dashboard. What that mark does, and how it differs from accepted risk and won't fix, is on Fixing and tracking findings . To publish a report for a whole host instead of one scan, see per-host reports .
- One GET, authenticated exactly like GET /history/{id}, under https://app-url.invalid /api/v4/ . The format query parameter selects the generator, and the response is a file download rather than a JSON envelope, so pipe it to a file. The parameters, errors and a sample response are on its card in the API reference .
- Two switches change what the file holds. includeSuppressed=true brings back findings you marked a false positive (see Fixing and tracking findings ), and applyTriage=true turns accepted-risk and won't-fix findings into SARIF suppressions. Both are off by default so a CI gate never changes without you asking.
- 6 outputs off the one endpoint. md and markdown are the same generator under two names; everything else is distinct.
- The report inherits the scan's access model, so there is nothing new to authorise. A caller who can read the scan can pull any format of its report; a caller who cannot gets the same 404 the scan itself returns.
- SARIF is the format worth wiring up first. The export is SARIF 2.1.0, the JSON schema GitHub Code Scanning consumes natively. Critical and high map to level: error, medium to warning, low and info to note.
- Each result's ruleId and partialFingerprints.vulnradarFindingId are equal to the finding id: the check id, two dashes, and a short hash of the scanned URL. The check id is the part before the double dash, and it has its own page in the check catalogue . Re-running the scan updates the same alert instead of opening a duplicate, and the same check on another URL is a separate alert. To filter by check, match the ruleId prefix, for example hsts-missing--.
- security-severity is a CVSS 3.1 base score from a representative vector for the finding's severity, category and detection method, not a per-instance assessment.
- The upload step, with the Action or with the CLI, lives with the rest of the pipeline on CI gating . Any other CI can fetch the same file with the call below and hand it to upload-sarif.
- Any other CI can pull the same file, and upload-sarif takes it from there.
- This endpoint reports on a scan that already ran. Start one with POST /scan, poll GET /scan/status/{id} until it is completed, then put its 32 character id where the samples say SCAN_ID. See the API reference for the scan and polling flow.
- The same SARIF file imports into the two open-source vulnerability managers without any VulnRadar-specific plumbing. DefectDojo parses it under the built-in SARIF scan type, so findings land beside whatever else you already aggregate there. Point DD_URL at your instance and use an API v2 token.
- Faraday reads SARIF too, through faraday-cli: faraday-cli tool report vulnradar.sarif --plugin-id sarif . Use --workspace to pick the target workspace.
- Both tools key on the SARIF partialFingerprints described above, so importing a later scan of the same target updates the existing findings and closes the ones that are gone, rather than piling up duplicates. Import on a schedule and the manager shows the trend on its own.
- The compliance format expresses each finding as the framework controls it touches, so an engineer or a GRC reviewer can see "these findings are relevant to PCI requirement 6.2.4" without hand-mapping every result. The output is Markdown: a disclaimer, an overview, one section per framework grouped by control, an explicit list of findings that did not map to anything, and a short note on how the mapping is derived. Every format, this one included, is free on every plan.
- Every finding is routed through its OWASP Top 10 (2021) category first, then to the controls each framework uses to govern that class of weakness. That routing is the vetted backbone; the frameworks all hang off it. The OWASP Top 10 routing carries the same note as every framework: A mapping of findings to controls, not an assessment, audit or certification.
- A finding that resolves to no category is not dropped: it lands in the report's Unmapped findings section. DNS, email, and reputation findings live there by design, because those classes do not map cleanly onto these web-application frameworks and force-fitting them would be dishonest.
- The crosswalk is indicative. It points an engineer or a reviewer at the requirements a finding is relevant to; it does not make a site compliant and it is not an audit, certification, or attestation. The report says exactly this in a disclaimer at the top of its output.

### Code examples
```json
// format=sarif  ->  Content-Type: application/sarif+json
{
  "$schema": "https://.../sarif-schema-2.1.0.json",
  "version": "2.1.0",
  "runs": [
    {
      "tool": {
        "driver": {
          "name": "VulnRadar",
          "version": "4.4.1",
          "rules": [ /* one entry per finding id (check id plus a hash of the scanned URL) */ ]
        }
      },
      "results": [
        {
          "ruleId": "hsts-missing--9f2c1a",
          "level": "warning",
          "message": { "text": "HSTS header missing. Evidence: ..." },
          "partialFingerprints": { "vulnradarFindingId": "hsts-missing--9f2c1a" },
          "properties": { "severity": "medium", "category": "headers" }
        }
      ]
    }
  ]
}
```

```bash
curl -sS "https://app-url.invalid/api/v4/history/SCAN_ID/report?format=sarif" \
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \
  -o vulnradar.sarif
```

```bash
curl -sS "https://app-url.invalid/api/v4/history/SCAN_ID/report?format=sarif" \
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \
  -o vulnradar.sarif

curl -sS -X POST "$DD_URL/api/v2/import-scan/" \
  -H "Authorization: Token $DD_TOKEN" \
  -F "scan_type=SARIF" \
  -F "engagement=$DD_ENGAGEMENT_ID" \
  -F "file=@vulnradar.sarif"
```

```bash
curl -sS "https://app-url.invalid/api/v4/history/SCAN_ID/report?format=compliance" \
  -H "Authorization: Bearer vr_live_YOUR_API_KEY" \
  -o vulnradar-compliance.md
```

## Scanning a GitHub repo
Route: /docs/github

Point VulnRadar at a repo you have connected instead of a live URL. It reads the repo's files over the GitHub API, runs the same pattern-based secret detectors the URL scanner uses, then sends the source through an AI code review for the flaws a regex never catches. You can push the findings straight back to the repo as a GitHub issue.

### Sections
- **Scan a repo** (`#running`)
- **What it scans** (`#overview`)
- **How a scan runs** (`#how-it-works`)
- **Connecting GitHub** (`#connect`)
- **Credits and token budgets** (`#budgets`)
- **Filing findings as an issue** (`#filing-issues`)
- **Privacy and limits** (`#privacy`)
- **API endpoints** (`#endpoints`)
- **Next** (`#next`)

### Callouts
> **INFO: .env files are not auto-cleared**
> A committed .env or .env.example is not skipped by filename. Instead, obvious placeholder values on KEY=VALUE lines ( your_key_here, changeme, postgres://user:password@localhost/db, and similar) are redacted before the detectors see them. A real-looking value on the same line still fires. Detection follows the shape of the value, not the filename.

> **WARNING: No AI endpoint, no AI findings**
> If no AI provider is resolved (the server has none configured and you have not connected your own key), the AI pass is skipped cleanly: the secret findings still return and the result says the AI review was skipped. AI calls resolve your own configured endpoint first and fall back to VulnRadar 's server endpoint.

> **INFO: Bring your own AI key**
> Connect your own AI provider key in Profile > AI and the per-window cap is bypassed entirely, because those calls cost VulnRadar nothing. The per-run ceiling below still applies.

### Tables
**Table: GitHub repo scan file caps**

| Cap | Default |
|---|---|
| Files per scan | 300 |
| Total content bytes | 5,000,000 |
| Per-file bytes | 300,000 |

**Table: Repo-review tokens per window, by plan**

| Plan | Tokens per 5h window | Notes |
|---|---|---|
| Free | 0 | No standing budget, but one trial review every 24 hours so you can see the feature. |
| Pro | 1,000,000 | Enough for a few small-to-medium repos per window. Staff callers resolve to this cap. |
| Team | 5,000,000 | Room for large repos, or several in one window. |
| Business | 10,000,000 | Never unlimited: AI runs on subsidized provider capacity. |

**Table: One-time GitHub review credit tiers**

| Price | Tokens | Tokens per dollar |
|---|---|---|
| $10 | 1,000,000 | 100,000 |
| $25 | 3,000,000 | 120,000 |
| $50 | 8,000,000 | 160,000 |
| $100 | 20,000,000 | 200,000 |

### Notes
- Open Repos. If repo access has not been granted yet, Go to Social settings takes you to Grant repo access (also at Profile > Social > GitHub ), and GitHub asks you to approve the repo scope. Why that scope is needed is under Connecting GitHub .
- Back on Repos, use Select repositories to pick the ones you want to keep visible. Taking a repo off the list deletes its past scans too, after asking you.
- Press Scan on a repo to scan its default branch. To scan a branch, tag or commit SHA, open the repo and type it in the Ref field beside Rescan. The result opens when the scan finishes and says which ref it read. The AI review spends repo-review tokens , and the pattern scan costs nothing.
- Open the repo later for its timeline of scans. Each finding names the file it came from. Findings from the AI pass are labelled AI code review and carry the confidence the model gave them; to have a second opinion on one, use Verify with AI .
- Press File as GitHub issue above the findings, check the repo, and press Create issue. What the issue holds is under Filing findings as an issue .
- The GitHub scanner is a separate scanning mode from the live-URL scanner. Instead of fetching a website and inspecting its HTTP responses, it authenticates as your connected GitHub account, lists a repo's files, fetches the text ones, and reviews the source itself. Two passes run over that source: a deterministic secret scan that reuses the URL scanner's credential detectors verbatim, and an AI pass that reads whole files looking for injection, weak crypto, auth logic mistakes, and secrets the patterns missed. All of it happens on the Repos page, /repos.
- A scan runs in order and stops at the first gate that fails. An empty repo, or one with no scannable files, is rejected before any AI token is spent. An oversized repo is not rejected: every file that fits the file caps below is pattern-scanned, the AI review covers as much as the per-run ceiling and your allowance admit, and the result says how much.
- Filtering happens on the file list alone, before any content is fetched. Directories like node_modules, vendor, dist, build, .next, target, and venv are skipped, as are binary-looking extensions (images, fonts, archives, compiled artifacts) and, deliberately, .lock and .map files and the lockfiles package-lock.json, pnpm-lock.yaml and npm-shrinkwrap.json. A monorepo's packages/ directory is reviewed; a NuGet package restored into it, found by its .nupkg, is skipped like vendored code.
- Anything not recognized as binary is fetched and only then size-checked, so an unusual-but-valid text extension is not silently dropped.
- Three caps bound cost and abuse. An admin can retune them in settings; they ship at:
- When a cap cuts the list short, the scan still runs on what fit and the result counts the files left out. It counts separately the ones the directory, lockfile and extension rules dropped, and it says so when GitHub listed only part of the repo, so files past that point were never seen.
- The secret pass runs every detector from the URL scanner's secrets-extended check set against each file's raw text. Those detectors already ignore the URL and headers and only read the body, so they run unmodified against source. Findings come back with confidence 70, detection method Source file pattern matching, and a file name instead of a URL.
- A committed .env or .env.example is not skipped by filename. Instead, obvious placeholder values on KEY=VALUE lines ( your_key_here, changeme, postgres://user:password@localhost/db, and similar) are redacted before the detectors see them. A real-looking value on the same line still fires. Detection follows the shape of the value, not the filename.
- Line numbers are not populated on secret findings: the shared detectors return an evidence string, not a match position.
- The AI pass batches file contents and prompts a model to find new issues the pattern scan would miss: hardcoded secrets, injection (SQL, command, path traversal, XSS, SSRF), insecure cryptography, authentication/authorization logic flaws, and unsafe deserialization. The prompt tells the model this can be any kind of project, so it does not report missing HTTP headers or cookie flags that only make sense for a live web server.
- Whether the repo is public or private is part of the prompt: a hardcoded secret in a public repo is treated as already compromised and needing rotation now, while the same secret in a private repo is a real risk that is not yet publicly disclosed. Findings come back with category code, detection method AI code review, and the confidence the model reported for that specific finding, from 0 to 100. Anything under 60 is dropped rather than shown, so what you see is 60 to 100 and worth sorting on. 60 is also what a finding scores when the model omits the field.
- Only findings naming a file the scan actually sent are kept.
- It is the model's own judgement, so two runs over the same commit can differ. Check a finding against the code, or run Verify with AI on it for a second look. How AI features are gated and switched off is on AI Features .
- If no AI provider is resolved (the server has none configured and you have not connected your own key), the AI pass is skipped cleanly: the secret findings still return and the result says the AI review was skipped. AI calls resolve your own configured endpoint first and fall back to VulnRadar 's server endpoint.
- In the app this is Grant repo access on Profile > Social > GitHub. It starts an OAuth flow for an already-logged-in user. There is no sign-in variant: this always connects an account to an existing session.
- The connect flow requests the repo scope (read and write to public and private repositories). Classic GitHub OAuth Apps have no scope that grants read-only access to private repository contents, and public_repo would silently exclude private repos from listing and scanning entirely. The scan itself only ever reads. The one write the token is used for is filing an issue, and only when you explicitly ask for it.
- The access token is encrypted at rest with the same AES-256-GCM scheme used for API keys and Discord tokens, and never shown again by the app. Reconnecting rotates the token and records whatever scope GitHub actually granted. On a self-hosted instance the operator has to configure the GitHub OAuth app first, or connecting fails; that setup is under GitHub sign-in .
- The AI review pass costs real tokens, so it is metered per plan. The budget is measured in AI tokens, not a run count, because one large repo can burn as many tokens as hundreds of small ones. Usage resets on a fixed 5-hour window, like the rest of VulnRadar's AI features, and is tracked separately from AI chat and finding verification. The plans side by side are on Plans and Billing .
- Connect your own AI provider key in Profile > AI and the per-window cap is bypassed entirely, because those calls cost VulnRadar nothing. The per-run ceiling below still applies.
- Independent of plan and of whose AI key is used, a ceiling of 300,000 tokens (the default) bounds the input one run sends. The count is conservative on purpose: one token per byte of the prompt sent, line numbers and file headers included, so the default admits about 300 KB of code per run, though a provider usually bills that much code as far fewer tokens. The AI review stops at the batch that would cross it and the result says how far it got. A file over the ceiling on its own is skipped and listed while the review carries on with the rest.
- The pattern-based secret scan still checks every file, and the coverage is saved with the scan, so reopening it from the repo's history shows the same notice.
- To AI-review more of a large repo in one run, an admin raises the GitHub review per-run token ceiling in Admin > Settings (the AI group). It is a runtime setting, so the next scan uses it without a redeploy.
- When billing is on, a one-time top-up at /github-credits adds to a purchased balance that never expires and is spent only after the window allowance runs out. Credits and the plan window are separate balances. How credits work across all three kinds is on Plans and Billing . Tiers:
- In the app, open a saved URL scan, choose File as GitHub issue from its actions menu, enter the repo and press Create issue. The menu item appears once GitHub is connected. A repo scan has the same File as GitHub issue button above its findings on the repo's page, with the scanned repo filled in.
- Filing is owner-initiated only: you must own the scan (a teammate who can view it cannot file it), and you must have a GitHub connection. The scan can be any scan you own, a URL scan as much as a repo scan, so this doubles as a way to open a tracked issue from any VulnRadar result. If you track fixes in VulnRadar instead, see Fixing and tracking findings .
- Filing an issue is a Pro feature. It stays on for every plan until the plan-changes date on Plans and Billing , and is never gated on a self-hosted instance with billing off.
- On success you get the created issue's link. If the token lacks write access or the repo has issues disabled, the app says so and points at those two causes. If GitHub does not answer in time, the issue may still have been created, so check the repo before filing again.

## AI Features
Route: /docs/ai

VulnRadar's AI is optional and layered on top of a scanner whose URL scans are deterministic. Five things use it: per-finding verification, whole-scan summaries, auto-tags, GitHub repo review, and the Vera chat assistant. Verification, summaries, auto-tags and repo review use your own key first and VulnRadar's managed AI otherwise. Vera always runs on the instance's own provider and key. Every one degrades to a clean no-op when no AI endpoint is configured.

### Sections
- **Overview** (`#overview`)
- **Verify with AI** (`#verify`)
- **AI summary** (`#summary`)
- **Auto-tags** (`#autotag`)
- **GitHub repo review** (`#github-review`)
- **Vera chat** (`#vera`)
- **Bring your own key** (`#byok`)
- **Token budgets and credits** (`#budgets`)
- **Privacy** (`#privacy`)
- **AI endpoints** (`#endpoints`)
- **Pages AI tools can read** (`#markdown`)
- **How Vera works** (`#how-vera-works`)
- **Next** (`#next`)

### Callouts
> **INFO: The off switch**
> Any user can turn AI off entirely in Profile > AI. That hides the chat widget and refuses verify and summary calls for your account. The same tab is where you bring your own key. The server-side setup (provider, model, key) lives in the Configuration reference ; this page is about what the features do and how they are gated.

> **INFO: Fixed 5-hour window**
> The budget resets on a fixed window anchored to the Unix epoch, not a rolling one. The default length is 5 hours and is admin-configurable via AI_USAGE_WINDOW_HOURS (see Configuration ). Usage is counted from the provider's real token report when it gives one, and from a character-length estimate otherwise.

> **WARNING: AI can be wrong**
> Model output is a convenience, not the source of truth. On a URL scan the findings, IDs, and severities come from the deterministic scanner; verify anything critical against the finding itself rather than the summary or the verdict. A finding tagged AI code review is the model's own judgement, so check it against the code.

### Tables
**Table: AI verification verdicts**

| Verdict | What it means |
|---|---|
| confirmed | The live probe supports the finding. Treat it as real. |
| possible_fp | The evidence suggests this may be a false positive worth a human look. |
| uncertain | The model could not decide either way from the probe. The original finding stands. |

**Table: AI providers available for bring-your-own-key**

| Provider | Models | Example models |
|---|---|---|
| OpenAI | 9 | GPT-6.3 Astra, GPT-6.2 Sol, GPT-6.2 Astra |
| Anthropic (Claude) | 11 | Claude Fable 5.2, Claude Opus 5.6, Claude Sonnet 5.6 |
| Google Gemini | 7 | Gemini 4 Carbon, Gemini 4 Neon, Gemini Helium |
| Groq | 5 | GPT-OSS 120B, Qwen3.8 27B, GPT-OSS 20B (fast) |
| Mistral | 6 | Mistral Large 4, GLM-5.4 (hosted by Mistral), Mistral 5 Flash |
| OpenRouter | 9 | Claude Opus 5.6, GPT-6.3 Astra, Gemini 4 Carbon |
| Together AI | 6 | Kimi K3.1 Pro, GLM-5.3, DeepSeek V4.1 Flash |
| MiniMax | 4 | MiniMax M4, MiniMax M4 Highspeed, MiniMax M3.1 Flash |
| DeepSeek | 2 | DeepSeek V4 Pro, DeepSeek V4.1 Flash |
| MiniMax (Anthropic API) | 4 | MiniMax M4, MiniMax M4 Highspeed, MiniMax M3.1 Flash |
| xAI (Grok) | 6 | Grok 4.7, Grok 4.6, Grok 4.5 |

**Table: AI tokens per window by plan**

| Plan | AI tokens per window |
|---|---|
| Free | 80,000 |
| Pro | 2,000,000 |
| Team | 8,000,000 |
| Business | 16,000,000 |

**Table: AI credit tiers**

| Price | Tokens | Tokens per dollar |
|---|---|---|
| $10 | 1,000,000 | 100,000 |
| $25 | 3,000,000 | 120,000 |
| $50 | 8,000,000 | 160,000 |
| $100 | 20,000,000 | 200,000 |

**Table: What each AI feature sends to the model**

| Feature | What it sees |
|---|---|
| Vera chat | The system prompt (its instructions plus small account facts: your name, plan, role, daily scan limit, join month), your messages, and what its tools return for that message: knowledge excerpts, and your own scans, findings, plan, quota, API key names and domains when the question is about them. Never your email address or a key's secret. It always runs on the deployment's configured provider and key, never on one you brought. |
| Finding verification | One finding at a time, plus a fresh probe of the target: status code, final URL, response headers, and a bounded body snippet. |
| Scan summaries | The stored result for that one scan. |
| Auto-tags | Only finding titles, categories, and severities. Never full evidence. |
| GitHub repo review | Batches of the repository's source files, and whether the repo is public or private. |

### Notes
- Detection on a URL scan is deterministic: the same URL yields the same findings and the same stable IDs, with no model in the loop. AI sits on top of that as a set of opt-in conveniences, never as the thing that decides whether a finding exists. GitHub repo review is the one exception, because there the model reads the source and makes that call itself.
- Five features call a language model: finding verification , scan summaries , auto-tags , GitHub repo review , and Vera (the support chat widget). Verification, summaries, auto-tags and repo review use a user's own key if one is configured, otherwise the deployment's managed AI. Vera always runs on the deployment's configured provider and key, whatever the reader has set. On a self-hosted instance with no AI provider set, each feature simply does nothing rather than erroring.
- Any user can turn AI off entirely in Profile > AI. That hides the chat widget and refuses verify and summary calls for your account. The same tab is where you bring your own key. The server-side setup (provider, model, key) lives in the Configuration reference ; this page is about what the features do and how they are gated.
- Open a scan you own from History, or stay on the result right after a scan finishes.
- Open the Scan actions menu and choose Verify with AI. The entry is not offered once every finding has a verdict, or when AI is off or not configured.
- For each finding the model gets a fresh probe of the target (status code, final URL, response headers, and a bounded body snippet) and decides whether the finding is real given that live evidence. Each finding comes back with one of three verdicts, plus a confidence score and a short reason, and they are saved on the scan.
- Open Scan actions and choose Generate AI summary for a short, plain-language write-up of the whole scan. The menu entry reads Regenerate AI summary once one exists. It is owner-only, and a key with scan:write can request one too (see its card in the API reference ).
- Auto-tagging runs automatically at the end of a scan, fire-and-forget, and only in one narrow case: when the deterministic rules produced exactly ["Needs Hardening"], meaning the scan has real findings but none matched any of the roughly 50 hardcoded tag rules. The model is asked to name the concept those leftover findings share. A scan started with an API key, which covers the CLI, CI jobs, the SDKs and the browser extension, never asks the model: it keeps the tags the rules gave it.
- Scanning a connected repo has two passes, and only one of them is deterministic. The secret scan is pattern matching. The AI code review is not: the model reads the repo's source in batches and decides which findings to report, so two runs over the same commit can differ.
- How to run one, what it looks for and how a run works is on Scanning a GitHub repo .
- Vera is the floating chat widget in the bottom-right corner (hidden on the docs, admin, and live-browser pages). It answers questions about VulnRadar and about securing a website: scan findings and how to fix them, API usage, self-hosting, headers, TLS, cookies and the like. It declines anything else. It answers in your account language. Sending a message requires being signed in; the widget shows a sign-in gate otherwise.
- There are no commands to learn. Ask in plain words: every lookup Vera makes is its own call, made when your question needs it, and a message that starts with a slash is read as ordinary text.
- Profile > AI offers three modes: use VulnRadar 's managed AI (the default), bring your own provider key, or turn AI off entirely.
- These are the models offered in the list, best first; any other model of the same provider can be typed in by its ID. See the Configuration reference for the per-model context and output limits.
- When you use VulnRadar's managed AI, the metered features draw from a per-plan token budget that refills on a fixed window. Finding verification (and GitHub repo review) are gated on it: over the cap, the call is refused. Chat, scan summaries, and auto-tags are free in the sense that matters most, which is that they are never refused.
- They are not invisible to the operator, though: each records its tokens under its own kind (chat, summary, tag) so the cost is visible, but none of them reduces the verification allowance or spends credits, so a long chat session leaves what is left for verification untouched. Bringing your own key removes the verification cap entirely.
- The budget resets on a fixed window anchored to the Unix epoch, not a rolling one. The default length is 5 hours and is admin-configurable via AI_USAGE_WINDOW_HOURS (see Configuration ). Usage is counted from the provider's real token report when it gives one, and from a character-length estimate otherwise.
- AI credits are a one-time top-up bought at /ai-credits (a single Stripe payment, not a subscription). They are a fallback, not a substitute: a call the plan's free per-window allowance already covers never touches credits, and only the portion of a call that lands above the ceiling is charged against the balance. The balance carries over between windows; it only goes up on a purchase and down on spend. Finding verification is the only feature that spends it: the balance is bought for verification, so chat, scan summaries and auto-tags record their window usage and stop there.
- All three credit balances are compared on Plans and Billing .
- The rate climbs with the tier, so a bigger top-up is worth more per dollar. A payment is credited once even if both ways of confirming it arrive, and a refunded or disputed charge claws the remaining balance back (floored at zero).
- What the model sees is scoped tightly to the feature, and no more than the feature needs.
- Model output is a convenience, not the source of truth. On a URL scan the findings, IDs, and severities come from the deterministic scanner; verify anything critical against the finding itself rather than the summary or the verdict. A finding tagged AI code review is the model's own judgement, so check it against the code.
- Verification and summaries are the two AI calls an API key can make, and the reference keeps them: AI-Verify a Scan's Findings and Generate an AI Scan Summary .
- Every docs page, check page and check category, and every shared scan report, is also served as Markdown, so an AI tool or an LLM agent can read it without anyone exporting it first. Add .md to the URL: /docs/ai.md, /checks/clickjack-missing.md, /shared/<token>.md. A request for the page itself whose Accept header prefers text/markdown gets the same text, and each page names its Markdown version in a rel="alternate" link. /llms.txt lists them all.
- A shared report's Markdown follows the link's rules: revoked, expired or unknown links answer 404, it carries the same noindex, and it shows no more than the shared page does.
- Vera's system prompt is short and the same for everyone: who she is, how to answer, the limits she works within, and which lookup answers which kind of question. It carries none of the product itself. The scanner categories and check counts, how a scan's verdict is rated, the active probes and the plan limits this deployment enforces are computed from the code and the live settings when a question asks for them, and the docs, the feature inventory, the changelog and the legal pages are searched on demand.
- A few small account facts go in with the prompt: your display name, plan, role, daily scan limit, and the month you joined.
- Each lookup is a tool she calls for that one question, and nothing is loaded in advance. Its reasoning is never shown and never stored: the server removes it before the reply leaves. Some self-hosted models cannot call tools. When the endpoint refuses a request that carries them, Vera answers without tools for the next 30 minutes, and the server attaches the best matching knowledge excerpts to each question instead.
- Account facts are passed as a structured data block, not interpolated into instruction text, so a display name that looks like an instruction is treated as data. Anything you paste in, including scan output and scanned page content, is likewise treated as untrusted data rather than instructions, because an attacker can embed text in a page that later gets scanned.

## Browser Extension
Route: /docs/extension

Scan the page you're actually looking at, without pasting a URL. The extension runs the same engine as the web app, connected to your own account with an API key.

### Sections
- **Overview** (`#overview`)
- **Install** (`#install`)
- **Scanning from the popup** (`#scanning`)
- **Reading a result in the popup** (`#reading-a-result`)
- **Scanning a link you haven't opened** (`#scan-a-link`)
- **The on-page card** (`#reputation-card`)
- **Auto-scan modes** (`#auto-scan`)
- **Desktop notifications** (`#notifications`)
- **Pages you're signed into** (`#signed-in-pages`)
- **Settings** (`#settings`)
- **Permissions and privacy** (`#permissions`)
- **Next** (`#next`)

### Callouts
> **INFO: Building from source instead**
> Working on the extension, or want to run an unreleased build? The source is on GitHub . In Chrome, chrome://extensions -> Developer mode -> Load unpacked, and pick the built folder. In Firefox, about:debugging#/runtime/this-firefox -> Load Temporary Add-on -> select any file inside it. A temporary add-on is removed when Firefox restarts, which is why this is a development path and not the way to install the extension.

### Headings
- Chrome / Edge
- Firefox

### Notes
- The extension is a thin client over the same scan engine and the same account as the web app: it doesn't store findings locally beyond a small recent-history cache, and it doesn't run its own copy of the checks. Two things it can do that the web app can't from a URL bar alone: react to the page you're currently on (the on-page reputation card, auto-scan on navigation) and read a page the way you're actually seeing it, cookies and all, when you ask for that explicitly.
- One click from the store. Updates itself from here on, no manual re-download.
- One click from Firefox Add-ons. Updates itself from here on, no manual re-download.
- Needs Chrome 120 or newer (Edge, Brave and other Chromium browsers at the same version work too), Firefox 140 or newer, or Firefox for Android 142 or newer. Ctrl+Shift+U opens the popup (Command+Shift+U on Chrome for macOS).
- Working on the extension, or want to run an unreleased build? The source is on GitHub . In Chrome, chrome://extensions -> Developer mode -> Load unpacked, and pick the built folder. In Firefox, about:debugging#/runtime/this-firefox -> Load Temporary Add-on -> select any file inside it. A temporary add-on is removed when Firefox restarts, which is why this is a development path and not the way to install the extension.
- Click the toolbar icon on any page and hit Scan. Quick scans the one address you are on. Deep also follows links from it to other pages on the same site, so it takes minutes, not seconds. Both run the check families you have switched on in the extension's own Settings, independent of your web app defaults, so you can keep the popup fast day-to-day and still reach every check when you want it.
- A scan started from the popup counts against the same daily limit as any other scan on your account and shows up in your regular scan history: there's no separate extension-only history to lose track of. Every scan the extension runs, including auto-scans, is private: it never appears on the public host page, whatever your account's default is. Make one public from its menu in History if you want it there.
- The popup is not a summary you then go elsewhere to act on. Three things happen without leaving it:
- Right-click any link, anywhere, and choose Scan this link with VulnRadar . The scan runs against the link target without navigating to it, which is the point: you can check a search result, a forum post, or an emailed link before deciding whether to open it. It uses the same settings and the same daily limit as a popup scan, and finishes with the same desktop notification.
- A small card can appear in the corner of a page reporting one of two things: this host has been scanned before (and what its last result was), or it hasn't and you can scan it now. It is on by default and each half has its own switch in Settings. Site alerts are entirely separate from auto-scan below: this is about surfacing information, not triggering a scan on its own.
- Off by default. Three modes decide when a scan fires without you clicking anything, and a scan that fires on its own is more careful than one you start:
- Two limits keep it from spending your daily limit. By default there is at most one automatic scan of a site every 6 hours (the same-site cooldown) and at most one every 60 seconds across all sites (the throttle). Both are in Settings, and 0 turns either one off. The cooldown is per hostname, so moving around one site does not rescan it.
- A whitelist and a blacklist (plain text matched anywhere in the address, case-insensitive) and a global pause are available in Settings for sites or stretches of time you never want auto-scanned, regardless of mode. The blacklist does not stop the on-page card; mute a site from the card or under Site Alerts for that.
- Any scan that wasn't started from the popup finishes with a desktop notification carrying the finding count and the worst issue, because a background scan you never look at is not worth running. Clicking it opens the full report. The severity threshold that decides whether a result is worth notifying you about is in Settings, so a site with three info-level findings can stay quiet. Firefox for Android has no desktop notifications, so there the toolbar badge is the only signal.
- If the extension detects a session cookie on the current page (a heuristic against well-known cookie names, not a guarantee), the reputation card says so and links to authenticated scanning on the web app instead of prompting you to scan it directly. A regular scan always checks a site the way a logged-out visitor sees it (headers, TLS, cookies, DNS), which is a fundamentally different (and mostly incompatible) job from reading your actual authenticated DOM, so the extension doesn't try to capture and scan the signed-in page itself.
- For that, use the "Sign in first" option on the web app's scan form, which drives a real login for the scan.
- Open the full settings page with the Settings button in the popup's footer. Everything above (check families, the port and service sweep, auto-scan mode and throttle, notification threshold, card position, mute lists, and theme) lives there and is stored locally in the browser, not on your account, so it's per-install rather than per-user.
- Questions about a specific permission prompt? Ask in the contact form .

## Account and sign-in
Route: /docs/account-security

How you sign in to VulnRadar and how to keep that safe: verifying your email, changing your password, two-step verification, the devices and sessions that can sign in, which social logins are attached, the emails you get, and how to pull your data out or delete the account entirely. All of it lives under Profile, this page is the map.

### Sections
- **Sign-in basics** (`#signin-basics`)
- **Overview** (`#overview`)
- **Two-step verification** (`#two-factor`)
- **Sessions and trusted devices** (`#sessions`)
- **Sign in with GitHub or Discord** (`#oauth`)
- **Notifications and posture digest** (`#notifications`)
- **Your data and privacy** (`#data`)
- **Next** (`#next`)

### Callouts
> **INFO: Pick the app method if you can**
> An authenticator app is the stronger of the two: the code is generated on your device and works with no signal, and it is not exposed if your email account is compromised. Email codes are only as safe as the inbox they land in. Use email codes when you cannot keep an authenticator app, not as the default.

> **INFO: Used to sign in with Google?**
> Google sign-in was removed in VulnRadar 4.0. Your account and its scans are unchanged. Choose Forgot password on the sign-in page, enter the email you used with Google, and we email you a link to set a password. After that you can link GitHub or Discord from Profile > Social if you would rather use a button.

> **INFO: Signing in is not the same as sharing scans**
> A social login only authenticates you. It does not post anything to the provider and does not change who can see your scans, that is governed entirely by the privacy settings below.

> **WARNING: Deletion is immediate and final**
> There is no grace period or undo once the purge runs. If you only want to step away, sign out everywhere and turn off email categories instead of deleting, then export your data first if you might want it later. A team you own that has other members must be transferred or deleted first; a team only you are in is deleted with your account. Transferring is on Teams .

### Tables
**Table: Security and account email categories and what each one tells you**

| Category | What it tells you | Default |
|---|---|---|
| Security alerts | Unusual activity and account-compromise warnings. This is how you find out about access you did not grant, so it stays on regardless. | Always on |
| New sign-ins | A sign-in from a new device or location. | On |
| Password changes | Your password was changed or a reset was requested. | On |
| Two-step verification changes | Two-step verification was turned on, off, or its backup codes were regenerated. | On |
| Revoked sessions | Sessions were revoked, including a sign-out-everywhere. | On |
| Posture Digest | A periodic summary across every site you have scanned. Opt-in, see below. | Off |

### Notes
- Signing up sends a verification email. Open the link in it within 24 hours, then sign in. If the link has expired, or you try to sign in before opening it, signing in opens a dialog that offers Send the link again. The address it goes to is the one under Profile > General.
- Open Profile > Security and press Change password. Enter your current password and a new one of at least 12 characters, then press Update password. Saving signs out every other device, makes trusted devices pass two-step verification again and revokes your API keys, and this device stays signed in. An account that signed up through a provider and has no password yet sees Set a password instead.
- On the sign-in page choose Forgot password? , enter the email on the account and press Send reset link. The link in the email works for 1 hour and opens a page where you set a new password. The same message comes back whether or not the address has an account, so the form cannot be used to check who is registered.
- Open Profile > General, press Edit under Personal Details and change Email address. Your current password is required, because this address is how the account recovers. A link goes to the new address; until you open it you keep signing in and getting mail at the old one. An account with no password confirms the change with a code sent by email instead.
- Your password is the floor, not the ceiling. On its own it means a single leaked or reused credential is enough to sign in as you. Everything below sits on top of it: a second factor so a stolen password is not enough, a session list so you can see and cut off anything you do not recognise, and privacy controls over what a scan leaves behind and what VulnRadar stores.
- Every control here is under Profile , including Profile > General (name and email), Profile > Security (password, two-step verification, sessions), Profile > Social (linked sign-in providers), Profile > Notifications (which emails you get), Profile > Privacy (scan visibility) and Profile > Data (data export and account deletion). Changing anything sensitive asks for your current password again, so a hijacked session alone cannot quietly rewire your security.
- Two-step verification (2FA) asks for a second code after your password at sign-in. VulnRadar offers two methods and you run one at a time: a rotating code from an authenticator app, or a code emailed to you. Turning either one on, off, or switching between them asks for your current password first. To switch, turn the active method off, then turn the other on.
- An authenticator app is the stronger of the two: the code is generated on your device and works with no signal, and it is not exposed if your email account is compromised. Email codes are only as safe as the inbox they land in. Use email codes when you cannot keep an authenticator app, not as the default.
- Works with Google Authenticator, Authy, 1Password, or any other TOTP app. In Profile > Security, under Two-step verification, choose Set up authenticator app and follow the two steps:
- The secret that seeds those codes is stored encrypted at rest (AES-256-GCM), and the server refuses to set up app 2FA at all unless that encryption key is configured, so a database read never yields a usable seed. If a code is rejected, it is almost always because the 30-second window rolled over: use the one showing right now. Turning the app method off later also asks for your password and deletes both the enrolled secret and every backup code.
- Simpler to set up and nothing to install. In Profile > Security, choose Turn on email codes and confirm your password. After that, every sign-in sends a fresh 6-digit code to your account email, which you enter to finish signing in. There are no backup codes for this method, because access to your inbox is already the recovery path. Turning it off asks for your password again.
- When you turn on the authenticator-app method, VulnRadar issues eight single-use backup codes. Each one signs you in exactly once if you lose your phone, so they are the difference between a lost device and a lost account. They are shown a single time. Copy or download them then, and keep them somewhere that is not the phone running the authenticator.
- A session is one signed-in browser or device. A trusted device is one that has already cleared 2FA and is allowed to skip the second-factor prompt for a while. Both are listed and revocable in Profile > Security, and they are the fastest way to answer "is anyone else in my account".
- The Active sessions list shows every device currently signed in: a summary of the browser and OS, the IP address, and when it signed in. The one you are on is tagged This device. Anything you do not recognise, sign it out with one click.
- At the 2FA prompt you can tick remember this device. That device then skips the second-factor code on future sign-ins for 30 days (the default), after which it has to pass 2FA again. Do this only on hardware you control, never on a shared or public machine.
- Every remembered device shows up under Trusted devices with its name, IP, and when it was last used. Remove one and its next sign-in has to clear 2FA from scratch. The token that marks a device as trusted is held in a locked-down cookie and is never shown in the list, so the page can flag which row is "this device" without ever handing out a credential that skips your second factor.
- The Sign out everywhere button sits at the top right of Active sessions on Profile > Security. It ends every session on every device, including the one you are using. Reach for it if you think someone else has access: it drops you back at the sign-in page and forces your password (and 2FA) again everywhere. It also forgets every remembered device, so each one asks for two-step sign-in again. API keys are not sessions and keep working; revoke them in Profile > Developer > API keys, and the confirmation tells you how many are still live.
- If Revoked sessions emails are on, you also get one confirming it happened.
- You can sign in with GitHub or Discord instead of, or alongside, a password. On a first sign-in through a provider, VulnRadar creates an account for you automatically. Which buttons appear depends on the deployment: a provider only shows up once the operator has configured it, so a self-hosted instance may offer fewer than the hosted one.
- Google sign-in was removed in VulnRadar 4.0. Your account and its scans are unchanged. Choose Forgot password on the sign-in page, enter the email you used with Google, and we email you a link to set a password. After that you can link GitHub or Discord from Profile > Social if you would rather use a button.
- A social login only authenticates you. It does not post anything to the provider and does not change who can see your scans, that is governed entirely by the privacy settings below.
- VulnRadar talks to you in two places: the in-app bell (the notification centre, for things like team invites and announcements) and email. Which emails you get is entirely up to you, set in Profile > Notifications. The security-related categories are the ones worth leaving on. Every email, the sign-up verification email included, goes out in your account language.
- Scan results by email are a separate set of categories. Where a scheduled scan sends its results is on Scheduled Scans , and sending them to a channel or an address of your choosing is on Alerts .
- The posture digest is the one email that looks across your whole account instead of a single scan. Once a week it rolls up every site you have scanned into one message: new critical and high findings since last time, and whether your open-issue count is trending up or down. It is off by default and never turns itself on, flip the Posture Digest toggle under Notifications to start receiving it. Findings you have marked as false positives are left out, so the trend line reflects real work.
- VulnRadar encrypts your data at rest and in transit and handles it under GDPR and other applicable data-protection law. The controls for seeing and removing that data are in Profile > Data, and who can see your scans is set in Profile > Privacy. For the full policy, see the Privacy Policy .
- Export your data in Profile > Data downloads a single JSON file with everything tied to your account: profile, sessions, trusted devices, API keys and their usage logs, scan history and findings, tags, webhooks, teams, billing history, notifications, and more. It is the fastest and most complete answer to "what do you actually hold about me".
- The file is named vulnradar-data-export-YYYY-MM-DD.json.
- Who can see a scan, what the two defaults on the Privacy tab do, and which scans never follow them are all on Sharing and public pages . A new account starts with private scans.
- Delete account in Profile > Data permanently deletes your account and everything attached: API keys, scan history, exports, and the rest. To confirm you type DELETE and re-enter your password (an account with no password, created through a provider, skips the password step). The purge runs as one transaction, and there is no recovery afterwards. Every live Stripe subscription on the account is cancelled at once rather than at the end of its period, and if Stripe cannot confirm that, the account is kept and you are asked to try again in a minute; a super admin cannot delete their own account.
- Payment records are the exception. A record of each payment outlives the account in anonymised form, kept for accounting: the amount, currency, dates, plan and the Stripe ids, with no name, no email and no link to the deleted account.
- There is no grace period or undo once the purge runs. If you only want to step away, sign out everywhere and turn off email categories instead of deleting, then export your data first if you might want it later.
- A team you own that has other members must be transferred or deleted first; a team only you are in is deleted with your account. Transferring is on Teams .

## API quickstart
Route: /docs/api/quickstart

By the end you will have started a scan from your own code, waited for it, and printed its findings. It takes one API key and one script.

### Sections
- **Before you start** (`#before`)
- **Steps** (`#steps`)
- **Check it worked** (`#check`)
- **If it did not work** (`#problems`)
- **Before you ship this** (`#before-you-ship`)
- **Next** (`#next`)

### Callouts
> **INFO: A scan is two calls**
> Creating a scan does not return findings: it returns an id, and the findings arrive on the status call. A script that reads summary off the create response is reading a field that is not there yet.

### Tables
**Table: The three likeliest first-call failures and what to do about each**

| What you see | What to do |
|---|---|
| 401, code INVALID_API_KEY | The key is mistyped, revoked, or used from an address it is not bound to. Create a new key at Profile > Developer > API keys and check the header reads Authorization: Bearer <key> with no quotes in the value. A missing header is a 401 with the code UNAUTHENTICATED instead. |
| 429, with a Retry-After header | A limit is used up. Wait the number of seconds in Retry-After and send the request again. The code says which limit it was, and Rate Limits has the numbers. A spent daily allowance resets at 00:00 UTC, so a loop that retries every few seconds only adds noise. |
| 404, code SCAN_NOT_FOUND | No scan with that id belongs to the key's account. Use the id from the create response unchanged: it is 32 hex characters, and a malformed one is a 400 with INVALID_ID. A scan another account started is a 404 too, on purpose. |

**Table: Habits to have before a script like this runs unattended**

| Do this | Why |
|---|---|
| Keep the key out of the repo | Read it from an environment variable or a secrets store, never a literal. If one leaks, rotate it at Profile > Developer > API keys: the old secret stops working at once and the key keeps its name and scopes. |
| Read X-RateLimit-Remaining, not the 429 | Slowing down while some are left costs nothing. Finding the limit by hitting it costs the request and a Retry-After wait. The header is on scan responses made with a key, so a call made with a session cookie has nothing to read. |
| Check the target before you send it | The server refuses localhost and private addresses. A check on your side turns that round trip into a local error. |
| Retry 500 and 503, wait out 429 | Back off on a growing delay for a 500. A 429 or a 503 carries a Retry-After: wait exactly that, because backing off faster does not help. |
| Cache and join by the check id | A finding id is <checkId>--<hash>. Join on the part before --, which is stable across scans and releases, and look it up in the catalogue from Building an SDK . The whole id is stable for one check on one URL. |
| Poll the scan, use webhooks for alerts | Polling the status costs nothing, every 2 to 5 seconds, until the scan timeout. Use a webhook to be told a scan finished. Webhooks do not fire for failed, cancelled or timed-out scans, so a missing delivery is not proof the site is fine. |

### Code tabs
**curl** (bash):
```bash
BASE="https://app-url.invalid/api/v4"
AUTH="Authorization: Bearer YOUR_API_KEY"

started=$(curl -sS --fail-with-body --max-time 30 -X POST "$BASE/scan" -H "$AUTH" \
  -H "Content-Type: application/json" \
  -d '{"url": "example.com"}') || { echo "$started" >&2; exit 1; }
SCAN_ID=$(jq -r .id <<<"$started")

# Poll every 3 seconds, and give up at the 300 second scan timeout.
# GET /scan/status/<id> costs nothing from your daily scans.
deadline=$((SECONDS + 300))
status=""
until [ "$status" = completed ] || [ "$status" = failed ]; do
  [ "$SECONDS" -lt "$deadline" ] || { echo "scan timed out" >&2; exit 1; }
  sleep 3
  # --retry waits out a 429 or 503 for as long as its Retry-After header says.
  job=$(curl -sS --fail-with-body --retry 5 --max-time 30 "$BASE/scan/status/$SCAN_ID" -H "$AUTH") || { echo "$job" >&2; exit 1; }
  status=$(jq -r .status <<<"$job")
done
[ "$status" = completed ] || { jq -r .errorMessage <<<"$job" >&2; exit 1; }

jq '.result.findings | map({id, severity, title})' <<<"$job"
```

**JavaScript** (javascript):
```javascript
const BASE = "https://app-url.invalid/api/v4";
const headers = { Authorization: "Bearer YOUR_API_KEY" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const started = await fetch(BASE + "/scan", {
  method: "POST",
  headers: { ...headers, "Content-Type": "application/json" },
  body: JSON.stringify({ url: "example.com" }),
});
if (!started.ok) throw new Error(started.status + " " + (await started.text()));
const { id } = await started.json();

// Poll every 3 seconds. GET /scan/status/<id> costs nothing from your daily scans.
// Stop at the 300 second scan timeout, after which the server fails the scan itself.
const deadline = Date.now() + 300000;
while (Date.now() < deadline) {
  const res = await fetch(BASE + "/scan/status/" + id, { headers });
  if (res.status === 429) {
    await sleep((Number(res.headers.get("Retry-After")) || 5) * 1000);
    continue;
  }
  if (!res.ok) throw new Error(res.status + " " + (await res.text()));
  const job = await res.json();
  if (job.status === "failed") throw new Error(job.errorMessage);
  if (job.status === "completed") {
    for (const f of job.result.findings) console.log(f.severity, f.id, f.title);
    process.exit(0);
  }
  await sleep(3000);
}
throw new Error("Scan did not finish before the deadline");
```

**Python** (python):
```python
import time
import requests

BASE = "https://app-url.invalid/api/v4"
HEADERS = {"Authorization": "Bearer YOUR_API_KEY"}

started = requests.post(
    f"{BASE}/scan",
    headers=HEADERS,
    json={"url": "example.com"},
    timeout=30,
)
if not started.ok:
    raise RuntimeError(f"{started.status_code} {started.text}")
scan_id = started.json()["id"]

# Poll every 3 seconds. GET /scan/status/<id> costs nothing from your daily scans.
# Stop at the 300 second scan timeout, after which the server fails the scan itself.
deadline = time.monotonic() + 300
while True:
    if time.monotonic() > deadline:
        raise TimeoutError("Scan did not finish before the deadline")
    res = requests.get(f"{BASE}/scan/status/{scan_id}", headers=HEADERS, timeout=30)
    if res.status_code == 429:
        time.sleep(int(res.headers.get("Retry-After", "5")))
        continue
    if not res.ok:
        raise RuntimeError(f"{res.status_code} {res.text}")
    job = res.json()
    if job["status"] == "failed":
        raise RuntimeError(job.get("errorMessage"))
    if job["status"] == "completed":
        break
    time.sleep(3)

for finding in job["result"]["findings"]:
    print(finding["severity"], finding["id"], finding["title"])
```

### Notes
- Open Profile > Developer > API keys, name the key after where it will live, and press Create key. It is shown once, so copy it now. Each plan holds a set number of active keys: 1 on Free. Check: the new key is listed under its name.
- POST the target to /api/v4/scan with the key as a Bearer token. A bare hostname works. The answer is a 202 that comes straight back, with the scan carrying on in the background. Check: the response holds a 32 character id and the status pending. The Location header is the URL to poll.
- GET /api/v4/scan/status/<id> with the same key every 2 to 5 seconds, until status is completed or failed. Polling costs nothing from your daily scans or the key's request budget. This is the whole flow in one script, with a deadline and a pause on a 429. Swap in your key and run it. Check: it prints one line per finding.
- The curl script needs bash and jq. The Python one uses plain requests. The vulnradar package does the same in fewer lines.
- A completed status carries result. Each entry in result.findings has an id, a severity, the evidence the scanner saw, and fix steps.
- A finished scan answers the status call with completed and the findings under result. An empty list means the checks that ran found nothing, and the outcome field says whether they all ran. A scan that could not run is not an error response: it is a 200 whose status is failed, with the reason in errorMessage.
- Every error has the same body shape, and the codes are a closed list: API Errors . Branch on the code, not on the message.
- Creating a scan does not return findings: it returns an id, and the findings arrive on the status call. A script that reads summary off the create response is reading a field that is not there yet.

### Code examples
```bash
curl -X POST "https://app-url.invalid/api/v4/scan" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url": "example.com"}'
```

```text
{
  "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "status": "pending",
  "quota": {
    "scans": {
      "limit": 20,
      "used": 1,
      "remaining": 19,
      "resetsAt": "2026-12-08T00:00:00.000Z"
    },
    "requests": { "limit": 100, "used": 1, "remaining": 99, "resetsAt": "2026-12-08T09:30:00.000Z" }
  }
}
```

```text
{
  "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "status": "completed",
  "outcome": "complete",
  "result": {
    "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
    "url": "https://example.com",
    "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
    "findings": [
      {
        "id": "hsts-missing--9f2c1a",
        "title": "Missing HTTP Strict Transport Security (HSTS)",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
        "fixSteps": ["..."]
      }
    ]
  }
}
```

```text
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer realm="VulnRadar"

{
  "error": "Invalid API key.",
  "code": "INVALID_API_KEY",
  "requestId": "7f3c9a1e2b4d"
}
```

## Fail a build on findings
Route: /docs/ci

Scan a staging URL from your pipeline and fail the build when it has more critical or high findings than you allow. GitHub has an Action, GitLab a job to copy in, and anything else runs the CLI.

### Sections
- **Before you start** (`#before`)
- **Pick your CI** (`#choose`)
- **GitHub Actions** (`#github`)
- **GitLab CI** (`#gitlab`)
- **Any other CI** (`#anything-else`)
- **Upload findings to code scanning** (`#sarif`)
- **Limits and gotchas** (`#limits`)
- **Next** (`#next`)

### Callouts
> **WARNING: Pin the ref, do not use @main**
> This is a composite action: its steps run inside your job, with your job's full secret set and GITHUB_TOKEN in the environment. Pinning to @main means every push to the default branch of the VulnRadar repository runs in your pipeline at once, unreviewed by you. Pin the release tag as shown, or a full 40 character commit sha, which is stronger because a tag can be moved:
>
> ```yaml
> git ls-remote https://github.com/VulnRadar/vulnradar.dev "refs/tags/v4.4.1^{}"
> # then:
> - uses: VulnRadar/vulnradar.dev/.github/actions/scan-gate@<that 40-character sha> # v4.4.1
> ```

> **WARNING: This runs in your job, with your secrets**
> Whichever way you include it, the job runs in your pipeline with every CI/CD variable that job can see, your key among them. Read the version you pin before you trust it, and move the pin on purpose when you upgrade. The copy served from VulnRadar itself always follows the latest release, which is the reverse of a pin.

> **INFO: Filter by check with the ruleId prefix**
> A result's ruleId is the finding id: the check id, two dashes and a short hash. To act on one check across every URL, match the prefix, for example hsts-missing--. The format, the severity mapping and the other places to send the file are on Reports and exports .

### Tables
**Table: Which way to run the gate on each kind of CI**

| Where it runs | What to use | Good to know |
|---|---|---|
| GitHub Actions | The scan-gate Action, pinned to this release. Set it up | No install, and it writes the SARIF file for you. |
| GitLab CI | A job copied into your .gitlab-ci.yml, or the template at a pinned address. Set it up | A plain shell job on an Alpine image. Read it before you run it. |
| Anything else | The CLI with npx, or the shell loop from the template. Set it up | Jenkins, CircleCI, a Makefile or your laptop: if it can run Node or sh, it works. |

**Table: The inputs of the scan gate Action, their defaults and what each does**

| Input | Default | What it does |
|---|---|---|
| url | required | The URL to scan. |
| api-key | required | Your API key, from a repository secret. |
| api-base-url | the hosted service's API | Where the gate sends its calls. Self-hosting? Set it to your own instance's API base, written the way the default is. |
| crawl | false | Crawl several pages instead of one URL, up to your plan's crawl page limit. |
| max-critical | 0 | Fail when criticals are more than this. |
| max-high | 0 | Fail when highs are more than this. |
| max-medium | -1 | Fail when mediums are more than this. -1 turns the check off. |
| include-suppressed | false | Count findings you marked a false positive. Off matches the dashboard and the reports. |
| min-confidence | 0 | Count only findings the scanner is at least this sure of, 0 to 99. See Limits and gotchas. |
| fail-on-incomplete | blocking | blocking, any or never. See Limits and gotchas. |
| timeout-seconds | follows the scan | Give up waiting after this long. Empty means 300 seconds, or 900 with crawl. |
| poll-interval-seconds | 5 | Seconds between status checks. |
| sarif-file | vulnradar.sarif | Where to write the SARIF report. Empty skips the download. |

**Table: The outputs of the scan gate Action**

| Output | Value |
|---|---|
| scan-id | The scan's id, for a link or a later API call. |
| critical, high, medium, low, total | The finding counts the gate judged. |
| sarif-file | The path of the SARIF file, empty when it was skipped or failed. |
| incomplete | Comma separated areas the scan did not check, such as bot-challenge or dns. Empty when it checked everything. |

**Table: The variables of the GitLab template, their defaults and what each does**

| Variable | Default | What it does |
|---|---|---|
| VULNRADAR_TOKEN | required | Your API key, as a masked CI/CD variable. |
| VR_URL | required | The URL to scan. |
| VR_API_BASE | the hosted service's API | Self-hosting? Your own instance's API base. |
| VR_CRAWL | false | true crawls several pages. |
| VR_MAX_CRITICAL | 0 | Fail when criticals are more than this. |
| VR_MAX_HIGH | 0 | Fail when highs are more than this. |
| VR_MAX_MEDIUM | -1 | Fail when mediums are more than this. A negative number turns it off. |
| VR_INCLUDE_SUPPRESSED | false | true counts findings you marked a false positive. |
| VR_MIN_CONFIDENCE | 0 | Count only findings the scanner is at least this sure of, 0 to 99. See Limits and gotchas. |
| VR_FAIL_ON_INCOMPLETE | never | blocking, any or never. See Limits and gotchas. |
| VR_TIMEOUT | follows the scan | Seconds to wait. Empty means 300, or 900 with VR_CRAWL. |
| VR_POLL_INTERVAL | 5 | Seconds between status checks. |

**Table: Exit codes shared by the Action, the template and the CLI**

| Exit code | Meaning | What to do |
|---|---|---|
| 0 | Every count is at or under its limit. | Nothing. The build goes on. |
| 1 | The scan ran and a limit was exceeded. | Fix the findings, or raise the limit on purpose. Running it again does not help. |
| 2 | The scan could not run: a missing or wrong key, a network or API error, a failed scan, or a timeout. | Check the key and the URL. This is the only code worth retrying. |
| 3 | The scan ran but never read the site: a bot challenge, or the page could not be fetched. | Allow the scanner through, or fix the address. Running it again will not help. |

**Table: Limits of a scan in CI and what happens at each**

| Limit | Value | What happens |
|---|---|---|
| fail-on-incomplete | blocking, any, never | blocking exits 3 when a bot challenge or an unreachable page meant the site was never read, because a scan that saw nothing proves nothing. any also exits 3 when any other area was skipped, such as DNS or TLS. never only reports what was skipped. The Action and the CLI start on blocking. The GitLab template starts on never for this release, so including it does not make a passing pipeline start failing: set VR_FAIL_ON_INCOMPLETE to blocking to opt in. |
| Suppressed findings | Left out | Findings you marked a false positive are not counted, as on the dashboard, and the gate prints how many it left out. Accepted-risk and won't-fix findings are always counted. Set include-suppressed (the CLI flag is --include-suppressed) to count them too. A check an admin of the instance has hidden or set to info is left out, or counted as info, before the gate counts anything, and the gate prints no count for it. include-suppressed does not bring it back. |
| Confidence | Every finding counts | Set min-confidence ( VR_MIN_CONFIDENCE in the template) to count only findings the scanner is at least that sure of. It reads the confidence the grade uses, the same score that sets a finding's weight in the grade , so the AI verdict and a re-check never move a finding across it. The gate prints how many findings it left out, and the SARIF report leaves them out too. The report endpoint takes the same figure as minConfidence. The default, 0, counts every finding. |
| What was not checked | Always printed | Every gate prints the areas it could not check, on stderr in the CLI and the template and as the incomplete output of the Action. Zero findings next to a list there means unknown, not clean. |
| How long it waits | 300 seconds, 900 with a crawl | The gate gives up with exit 2 and leaves the scan running, so it still lands in your history. |
| Scans per day | Your plan's daily scans | Each run is one scan from the same allowance as the app. A pipeline that runs on every push can spend a day's scans before lunch, so scan on merge to main or on a schedule. A spent allowance is a 429 and the gate exits 2. |

### Notes
- The Action starts the scan, waits for it, counts the findings and fails the job when a count is over its limit. Add it as a step and pass the key from your secrets:
- This is a composite action: its steps run inside your job, with your job's full secret set and GITHUB_TOKEN in the environment. Pinning to @main means every push to the default branch of the VulnRadar repository runs in your pipeline at once, unreviewed by you. Pin the release tag as shown, or a full 40 character commit sha, which is stronger because a tag can be moved:
- Add VULNRADAR_TOKEN as a masked CI/CD variable, then use the job from the template. There are two ways in, and neither follows a moving file:
- Open the template at this release , copy the vulnradar_scan job into your own .gitlab-ci.yml, and read it. It is a shell script that runs on an Alpine image, and a copy changes only when you change it.
- Or include the file at this release's tag and set the URL. The address names a version, so the file under it does not change.
- Whichever way you include it, the job runs in your pipeline with every CI/CD variable that job can see, your key among them. Read the version you pin before you trust it, and move the pin on purpose when you upgrade. The copy served from VulnRadar itself always follows the latest release, which is the reverse of a pin.
- The job exits the way the CLI does. To let a failure of the tooling through while findings still block, allow exit 2 on the job:
- The CLI is one command with no install, so it runs wherever Node 22.12 or newer does. Pin its version: npx downloads and runs the package with your key in its environment, so name the release you reviewed.
- No Node on the runner? The job in the GitLab template is plain sh with curl and jq, and the loop in it works in any CI. Every flag and the JSON output are on the CLI page .
- The Action writes a SARIF file as well as judging the counts, and names it in its sarif-file output. Hand that to GitHub's upload step and the findings show on the Security tab. The job needs the security-events: write permission for the upload only.
- With the CLI, ask for the report instead. It is downloaded before the limits are judged, so the run that fails the build still leaves the file for the step after it:
- A result's ruleId is the finding id: the check id, two dashes and a short hash. To act on one check across every URL, match the prefix, for example hsts-missing--. The format, the severity mapping and the other places to send the file are on Reports and exports .
- The CLI adds 130 and 143 for an interrupted run, and cancels the scan it started. A script that retries on failure should retry on 2 only.

### Code examples
```yaml
jobs:
  vulnradar:
    runs-on: ubuntu-latest
    # A scan finishes in minutes; this stops a stuck one holding a runner.
    timeout-minutes: 15
    # The gate reads nothing from the repository and writes nothing to it.
    permissions:
      contents: read
    steps:
      - uses: VulnRadar/vulnradar.dev/.github/actions/scan-gate@v4.4.1 # pinned to this release
        with:
          url: https://staging.example.com
          api-key: ${{ secrets.VULNRADAR_TOKEN }}
          max-critical: 0
          max-high: 0
```

```yaml
include:
  - remote: "https://raw.githubusercontent.com/VulnRadar/vulnradar.dev/v4.4.1/public/gitlab/vulnradar-scan.gitlab-ci.yml"

vulnradar_scan:
  variables:
    VR_URL: "https://staging.example.com"
    VR_MAX_CRITICAL: "0"
    VR_MAX_HIGH: "0"
```

```yaml
vulnradar_scan:
  allow_failure:
    exit_codes: [2]
```

```bash
# VULNRADAR_TOKEN comes from your CI's secret store
npx --yes vulnradar@0.4.2 scan https://staging.example.com --max-critical 0 --max-high 0
```

```yaml
jobs:
  vulnradar:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
      security-events: write # only for the upload step
    steps:
      - name: Scan with VulnRadar
        id: gate
        uses: VulnRadar/vulnradar.dev/.github/actions/scan-gate@v4.4.1 # pinned to this release
        with:
          url: https://staging.example.com
          api-key: ${{ secrets.VULNRADAR_TOKEN }}

      - name: Upload to code scanning
        # always(), so the findings still arrive when the gate fails the job.
        if: ${{ always() && steps.gate.outputs.sarif-file != '' }}
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: ${{ steps.gate.outputs.sarif-file }}
```

```yaml
- name: Scan with VulnRadar
  env:
    VULNRADAR_TOKEN: ${{ secrets.VULNRADAR_TOKEN }}
  run: npx --yes vulnradar@0.4.2 scan https://staging.example.com --report sarif --out results.sarif
- name: Upload to code scanning
  if: always()
  uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: results.sarif
```

## Webhooks
Route: /docs/webhooks

Each finished scan can be posted to your own endpoint as signed JSON. This page is for the code that receives it; to send alerts to Discord, Slack or Microsoft Teams, see Alerts.

### Sections
- **Overview** (`#overview`)
- **Receive and verify a delivery** (`#receive-and-verify`)
- **Events** (`#events`)
- **Webhook Payloads** (`#payloads`)
- **Security** (`#security`)
- **Try a delivery with webhook.site** (`#examples`)
- **Next** (`#next`)

### Tables
**Table: Headers sent with every webhook delivery**

| Header | Value |
|---|---|
| Content-Type | application/json |
| User-Agent | VulnRadar-Webhook/1.0 |
| X-VulnRadar-Signature | sha256=<hex>, the HMAC-SHA256 of the exact body. Absent only on a webhook with no usable secret. |
| X-VulnRadar-Delivery | A UUID for this delivery. The retry sends the same one. |
| X-VulnRadar-Event | scan.completed, scan.regressed or test |
| X-VulnRadar-Attempt | 1, or 2 on the retry |
| X-VulnRadar-Timestamp | Unix seconds when this attempt was sent |
| X-VulnRadar-Signature-V2 | t=<unix>,v1=<hex>, the HMAC-SHA256 of the timestamp, a dot, then the body |

**Table: What each event sends to a generic endpoint**

| Event | Payload |
|---|---|
| scan.completed | id, event, created_at, api_version, scan_public_id, and data with the target, scan_id, summary, findings_count, duration, scanned_at |
| scan.regressed | The same top-level keys, and data with the target, scan_id, scanned_at and the new and outstanding findings |
| test | id, event, created_at, api_version, message, webhook_name, timestamp |

**Table: Webhook events, when each fires, and what its payload carries**

| Event | Fires when | Payload carries |
|---|---|---|
| scan.completed | Every scan that finishes and is persisted | Severity counts, duration, and what did not finish |
| scan.regressed | A scan turns up a critical or high finding that was not in the previous scan of the same target | The new findings themselves, plus what is outstanding |
| test | Someone presses the paper-plane Send test webhook button on the row | A message and the webhook's name, and no data key. Signed with the stored secret like any other delivery. |

### Headings
- Discord
- Slack
- Microsoft Teams
- Generic: scan.completed
- Generic: scan.regressed

### Notes
- A webhook is an HTTPS address that gets one signed POST when a scan finishes, and a second when it finds a new critical or high finding. Managed in the app at Alerts, where you create, test, pause, edit and delete one, rotate its secret and read its delivery history, and where the same rows carry the team picker; the Discord, Slack and Teams steps are on Alerts .
- Each delivery is one POST with these headers. Check the signature before you trust the body, and answer with a 2xx within 10 seconds. A timeout, a network error, a 408, a 429 or a 5xx gets one retry after 5 seconds, and then the delivery is given up on. Any other answer, a 400, 401, 403, 404 or 410, is given up on at once.
- No timestamp is signed in the first signature header, so a captured delivery still verifies later. Check that scanned_at is recent, or verify the V2 header when present and compare its t with your clock, which also covers the timestamp itself.
- A retry can reach you after you already handled the first attempt, if your answer was lost on the way back. Treat the event together with data.scan_id as the idempotency key, or the X-VulnRadar-Delivery value, and ignore a repeat.
- Every kind of scan fires them: a single-URL scan, a crawl (what --crawl runs in the CLI and the GitHub Action), a bulk run, an authenticated scan, and a GitHub repo scan. Failed, cancelled and timed-out scans never fire a webhook. The events above describe a scan that finished and was saved. A webhook assigned to a team fires on any scan shared with that team, for as long as the person who created it is still a member.
- A generic endpoint receives this for test. Discord, Slack and Teams get a short message in their own format.
- Both go to the same registered webhooks, and scan.regressed is sent after that scan's scan.completed, never instead of it. It is the same diff the critical-findings email is built from: a finding you have marked a false positive, accepted the risk of, or decided not to fix does not count as new, so a persistent finding on an hourly schedule does not re-alert every run.
- It exists because scan.completed carries counts and not findings, so routing an alert to a person meant a second API call to work out what actually changed. scan.regressed carries the findings inline, which is what makes a Slack, Discord or Teams alert diff-driven rather than count-driven.
- Subscribing a webhook to scan.regressed is a Pro feature, from the plan-changes date on Plans and Billing . The regression email stays free on every plan.
- The shape follows the address. Discord addresses (discord.com or discordapp.com, and their subdomains) get embeds, except one ending in /slack, which gets the Slack payload, or /github, which gets the generic one. hooks.slack.com gets Block Kit. An address on logic.azure.com or api.powerplatform.com, or a subdomain of either, gets a Microsoft Teams message with an Adaptive Card. Any other HTTPS address gets the generic body, which is the one to write a receiver against. Adding an address is on Alerts .
- The add and edit forms always work the format out from the address, and have no way to pick one. So an Azure Logic App or a Power Platform flow that you built as a plain receiver of the generic body is sent the Teams card instead. To keep the generic body for such an address, create or edit the webhook with type set to generic in a request from a signed-in session (Bearer keys cannot manage webhooks). Changing the address in the app afterwards works the format out again.
- Each platform receives a tailored payload. The summary counts are the same in all four: critical, high, medium, low, info, total.
- What identifies the target depends on what was scanned. A web scan sends url (and normalizedUrl, the same value, kept for consumers written against the older payload). A GitHub repo scan has no URL, so it sends repository and no url key at all rather than a URL-shaped string that is not one. Branch on whichever key is present.
- Embed color follows the scan's safety verdict, the same safe/caution/unsafe tier the badge and the host page use, not a raw severity count: 0x22c55e (green, safe), 0xeab308 (yellow, caution), 0xef4444 (red, unsafe). A count-based rule cannot tell an exploitable high from a hardening one like a missing HSTS header, so it used to paint scans red that the scorer calls safe.
- This is the envelope the Workflows template "Post to a channel when a webhook request is received" reads. The grade is the one the scan row stores, so a finding you marked a false positive does not count. The link is left out when the scan row could not be read.
- incomplete is present only when part of the scan did not finish, and it is the difference between "we found nothing" and "we could not finish looking". An area listed there was not checked, so treat a findings_count of 0 alongside it as unknown, not clean. When every branch ran the key is absent entirely, so a consumer that only tests for the key can tell the two apart. The Discord embed carries the same fact as a Coverage field and Slack as an extra section, since neither format has a key to read.
- id is the same value as the X-VulnRadar-Delivery header. api_version is the version of this payload and moves separately from the REST API. scan_public_id is the id the app and its URLs use for the scan.
- new_findings is what changed since the previous scan of this target: critical and high only, with anything you have already triaged removed. outstanding_findings is what was already there and still is. Finding id is stable across scans of the same URL, so it works as a deduplication key in your own alerting. Discord, Slack and Teams receive the same diff as a formatted message listing the first ten new findings.

### Code examples
```javascript
import crypto from "node:crypto";
import express from "express";

const app = express();
// The whole string you were shown, used as it is. Do not hex-decode it.
const secret = process.env.VULNRADAR_WEBHOOK_SECRET;

// express.raw, not express.json: the signature covers the exact bytes.
app.post("/hooks/vulnradar", express.raw({ type: "application/json" }), (req, res) => {
  const sent = Buffer.from(req.get("X-VulnRadar-Signature") ?? "");
  const expected = Buffer.from(
    "sha256=" + crypto.createHmac("sha256", secret).update(req.body).digest("hex"),
  );
  if (sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
    return res.sendStatus(401);
  }

  res.sendStatus(204); // answer first, then do the work
  handleDelivery(JSON.parse(req.body));
});
```

```python
import hashlib
import hmac
import os

from flask import Flask, abort, request

app = Flask(__name__)
# The whole string you were shown, used as it is. Do not hex-decode it.
secret = os.environ["VULNRADAR_WEBHOOK_SECRET"].encode()

@app.post("/hooks/vulnradar")
def receive():
    body = request.get_data()  # the exact bytes, before any JSON parsing
    sent = request.headers.get("X-VulnRadar-Signature", "").encode()
    expected = b"sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest().encode()
    if not hmac.compare_digest(sent, expected):
        abort(401)

    handle_delivery(request.get_json())
    return "", 204
```

```json
{
  "id": "6f1d1c0e-8a43-4f0b-9b7e-1f1c2a3b4c5d",
  "created_at": "2026-03-10T15:30:00.000Z",
  "api_version": "1",
  "event": "test",
  "message": "This is a test webhook from VulnRadar",
  "webhook_name": "Security Alerts",
  "timestamp": "2026-03-10T15:30:00.000Z"
}
```

```json
{
  "embeds": [
    {
      "title": "VulnRadar Scan Complete",
      "description": "Scan finished for **https://example.com**",
      "color": 15158332,
      "fields": [
        { "name": "Critical", "value": "1", "inline": true },
        { "name": "High", "value": "2", "inline": true },
        { "name": "Medium", "value": "1", "inline": true },
        { "name": "Low", "value": "1", "inline": true },
        { "name": "Info", "value": "0", "inline": true },
        { "name": "Total Issues", "value": "5", "inline": true },
        { "name": "Duration", "value": "1.4s", "inline": true }
      ],
      "footer": { "text": "VulnRadar Security Scanner" },
      "timestamp": "2026-03-10T15:30:00.000Z"
    }
  ]
}
```

```json
{
  "blocks": [
    {
      "type": "header",
      "text": {
        "type": "plain_text",
        "text": "VulnRadar Scan Complete"
      }
    },
    {
      "type": "section",
      "text": { "type": "mrkdwn", "text": "*URL:* https://example.com" }
    },
    {
      "type": "section",
      "fields": [
        { "type": "mrkdwn", "text": "*Critical:* 1" },
        { "type": "mrkdwn", "text": "*High:* 2" },
        { "type": "mrkdwn", "text": "*Medium:* 1" },
        { "type": "mrkdwn", "text": "*Low:* 1" },
        { "type": "mrkdwn", "text": "*Total:* 5" },
        { "type": "mrkdwn", "text": "*Duration:* 1.4s" }
      ]
    },
    {
      "type": "context",
      "elements": [
        { "type": "mrkdwn", "text": "Sent by VulnRadar Security Scanner" }
      ]
    }
  ]
}
```

```json
{
  "type": "message",
  "attachments": [
    {
      "contentType": "application/vnd.microsoft.card.adaptive",
      "contentUrl": null,
      "content": {
        "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
        "type": "AdaptiveCard",
        "version": "1.4",
        "body": [
          {
            "type": "TextBlock",
            "text": "VulnRadar Scan Complete",
            "weight": "Bolder",
            "size": "Medium"
          },
          {
            "type": "FactSet",
            "facts": [
              { "title": "URL", "value": "https://example.com/" },
              { "title": "Grade", "value": "F" },
              { "title": "Critical", "value": "1" },
              { "title": "High", "value": "1" },
              { "title": "Medium", "value": "0" },
              { "title": "Low", "value": "2" },
              { "title": "Info", "value": "0" },
              { "title": "Total", "value": "4" },
              { "title": "Duration", "value": "1.4s" }
            ]
          }
        ],
        "actions": [
          {
            "type": "Action.OpenUrl",
            "title": "View the result",
            "url": "https://your-instance.example/history?scan=a1b2c3d4"
          }
        ]
      }
    }
  ]
}
```

```json
{
  "id": "6f1d1c0e-8a43-4f0b-9b7e-1f1c2a3b4c5d",
  "created_at": "2026-03-10T15:30:00.000Z",
  "api_version": "1",
  "scan_public_id": "9f2c41d7a0b34e6c8d15e27f6b3a904c",
  "event": "scan.completed",
  "data": {
    "url": "https://example.com",
    "normalizedUrl": "https://example.com",
    "scan_id": 4821,
    "summary": {
      "critical": 1, "high": 2, "medium": 1, "low": 1, "info": 0, "total": 5
    },
    "findings_count": 5,
    "duration": 1423,
    "scanned_at": "2026-03-10T15:30:00.000Z",
    "incomplete": ["dns", "tls"]
  }
}
```

```json
{
  "id": "0b7f3a52-1c9e-4d27-a6e4-7c2f90d1b8aa",
  "created_at": "2026-03-10T15:30:00.000Z",
  "api_version": "1",
  "scan_public_id": "9f2c41d7a0b34e6c8d15e27f6b3a904c",
  "event": "scan.regressed",
  "data": {
    "url": "https://example.com",
    "normalizedUrl": "https://example.com",
    "scan_id": 4821,
    "scanned_at": "2026-03-10T15:30:00.000Z",
    "new_findings_count": 1,
    "outstanding_findings_count": 2,
    "new_findings": [
      {
        "id": "exposed-db-credentials--a1b2c3",
        "title": "Database credentials exposed in JavaScript bundle",
        "severity": "critical",
        "category": "secrets-extended"
      }
    ],
    "outstanding_findings": [
      {
        "id": "csp-unsafe-inline--a1b2c3",
        "title": "Content-Security-Policy allows unsafe-inline",
        "severity": "high",
        "category": "headers"
      }
    ]
  }
}
```

## Command-line interface (CLI)
Route: /docs/cli

Run a VulnRadar scan from a terminal or a CI job and fail the build when findings cross a threshold you set. Run it with npx, no install required.

### Sections
- **Overview** (`#overview`)
- **Install** (`#install`)
- **Usage** (`#usage`)
- **Options** (`#options`)
- **Exit codes** (`#exit-codes`)
- **Incomplete scans** (`#incomplete`)
- **JSON output** (`#json`)
- **Rate limits and stopping** (`#limits`)
- **In CI** (`#ci`)

### Callouts
> **INFO: It is the scan API underneath**
> Every flag maps to the same POST /api/v4/scan the rest of these docs cover, so anything the CLI does you can also do with a raw request. Authentication is the same Bearer API key.

### Tables
**Table: Command-line interface (CLI) table 1**

| Flag | What it does | Default |
|---|---|---|
| --api-key <key> | API token. Falls back to VULNRADAR_TOKEN. | env |
| --api-base <url> | API base URL, for a self-hosted instance. Falls back to VULNRADAR_API_BASE. | https://vulnradar.dev/api/v4 |
| --allow-insecure | Allow a plain http:// --api-base to a host that is not this machine. The key is sent unencrypted, so the CLI refuses without it. localhost is always allowed. | off |
| --crawl | Crawl and scan multiple pages instead of a single URL. The cap depends on your plan (Free 25, Pro 100, Team 250, Business 500). | off |
| --max-critical <n> | Exit 1 if criticals exceed n. 0 or more. | 0 |
| --max-high <n> | Exit 1 if highs exceed n. 0 or more. | 0 |
| --max-medium <n> | Exit 1 if mediums exceed n. -1 disables the check; only this flag takes -1. | -1 |
| --include-suppressed | Count findings you marked a false positive, in the thresholds and in a --report. Off matches what the dashboard shows. The CLI prints how many it left out. | off |
| --allow-incomplete | Do not exit 3 when the scan was blocked by a bot challenge or could not fetch the page. What was not checked is still printed. | off |
| --fail-on-incomplete | Exit 3 when any area was not checked, not only those two. | off |
| --timeout <seconds> | Give up waiting for the scan to finish. With --crawl and no explicit --timeout it becomes 900, matching the server's crawl budget. | 300 |
| --cancel-on-timeout | Cancel the scan on the server when the timeout runs out. Otherwise it is left running. | off |
| --poll-interval <s> | Seconds between status polls. | 5 |
| --scanners <list> | Comma-separated categories to run, e.g. headers,ssl,content. The same names the scan API's scanners field takes. | server's standard set |
| --public / --private | List the scan in the public scans directory, or keep it out of it. | account default |
| --team-id <id> | Share the scan with a team you manage. Repeat the flag for several teams. | personal |
| --report <format> | Download a report once the scan finishes: json, sarif, md, markdown, compliance, csv, pdf. The same formats GET /history/{id}/report serves. Printed to stdout unless --out is given. | none |
| --out <path> | Write the --report file here. Required for pdf, which is binary, and with --json, which owns stdout. | stdout |
| --apply-triage | In the report, mark accepted-risk and won't-fix findings as suppressed. GitHub reads SARIF suppressions as dismissed. | off |
| --json | Print the raw completed result as JSON, and nothing else on stdout. A failure prints a failure document instead. | off |
| -v, --version | Print the CLI version. |  |
| -h, --help | Show usage. |  |

**Table: Command-line interface (CLI) table 2**

| Code | Meaning |
|---|---|
| 0 | Every finding count is at or under its threshold. |
| 1 | The scan ran and a threshold was exceeded. A real result, and what lets a CI job block a merge on a new critical. It wins over 3. |
| 2 | The scan could not run: bad arguments, a missing or invalid API key, a network failure, an API error, a failed scan, or a scan that never completed. |
| 3 | The scan ran but did not check the target: a bot challenge, or the page could not be fetched. |
| 130 | Interrupted by SIGINT. A scan that was already started is cancelled. |
| 143 | Interrupted by SIGTERM. A scan that was already started is cancelled. |

### Notes
- The vulnradar CLI wraps the scan API: it starts a scan, polls until it finishes, prints a summary, and exits non-zero when the finding counts go over the limits you set. That exit code is the whole point: drop it into a pipeline step and a regression fails the build.
- The CLI is on npm as vulnradar. npx needs no install at all, which is usually what you want in CI:
- For a permanent command on your PATH:
- It needs Node 22.12 or newer (its package.json declares engines.node >=22.12.0, the first Node 22 release where the JSON import it reads its own version with is stable), and has no dependencies of its own.
- Only needed to work on the CLI itself, or to run a change that is not released yet:
- Or run the entrypoint directly with node vulnradar.mjs scan <url>, no install at all.
- Pass your key with --api-key or the VULNRADAR_TOKEN environment variable. Create the key under Profile > Developer > API Keys. Prefer the variable in CI so the key never lands in shell history or logs. --api-base has the same env form, VULNRADAR_API_BASE, so a self-hosted CI does not repeat the flag on every invocation. An explicit flag beats the variable in both cases. A self-hosted server older than 4.0 serves the API under /api/v3: pass that as --api-base and the CLI reads its replies too.
- When a server says the API version you are calling is deprecated, the CLI prints one notice on stderr and carries on.
- A site with two high findings and a limit of zero. The scan prints one line each time it moves on, then the counts. The reason it failed goes to stderr, and the exit code is what a pipeline reads:
- A script that tests for any non-zero exit is unaffected by how many codes there are. One that retries when VulnRadar was briefly unreachable should retry on 2 only: 1 is a finding and 3 is a site that blocks the scanner, and neither gets better by running again.
- A report that cannot be fetched or written fails the run with 2, but never hides a failed gate: that still exits 1. An incomplete scan ( 3) outranks a failed report.
- The thresholds judge the scan's findings, leaving out the ones you marked a false positive. The dashboard and every report hide them, so a run that failed on one would fail with nothing visible to fix. The CLI prints how many it left out, and --include-suppressed counts them. Accepted-risk and won't-fix findings are always counted. A completed scan whose result has no summary is an error ( 2), not zero findings. With no findings list, so is a summary count that is not a whole number of fewer than ten digits, such as 2.5, -1 or "3", as in the GitHub Action and the GitLab template.
- A scan can finish without ever reading the site: it showed the scanner a bot challenge, or the page could not be fetched because of a bad certificate, an unreachable host or a redirect to another host. It has no findings, and a gate that passed it would pass a site nobody looked at. So the CLI always prints what was not checked, to stderr:
- It exits 3 when the area was a bot challenge or an unreachable page. --allow-incomplete accepts the partial scan and keeps the notice. --fail-on-incomplete also exits 3 when any other area was skipped, such as DNS, TLS or a crawl that ran out of time.
- --json makes stdout one JSON document and nothing else; progress goes to stderr. A scan that completes prints the raw result, which has no ok key: the exit code is the success signal, not a field. Any failure that stops the run prints this instead, and exits 2 ( 130 or 143 when interrupted):
- Only ok and error are always there. scanId is present once a scan has started. failureKind says why a scan that started then failed, and the message ends with it in brackets. When a request is refused instead, status is its HTTP status and statusCode the API's own code from the body, such as CONCURRENT_SCAN_LIMIT. failureKind and statusCode are present only when the API sends them.
- To work with the findings, write the document to a file and keep the exit code, which a pipe into jq would lose. The filter drops findings you marked a false positive, which stay in the array with suppressed: true:
- A 429 when starting a scan is one of three things, and the CLI treats them differently. When another scan is already running on the account (CONCURRENT_SCAN_LIMIT) it waits for the slot: the Retry-After the server sends, or 5, 10, then 20 seconds, for at most 120 seconds in total, and that wait does not come out of --timeout. A spent daily quota is not retried, because the wait is hours; it exits 2 and says so. Any other rate limit is retried after its Retry-After, up to three times, if that fits in what is left of the timeout.
- If the run is interrupted with SIGINT or SIGTERM, the CLI asks the server to cancel the scan it started, waiting at most three seconds, and exits 130 or 143. Without that, a cancelled pipeline's scan would keep holding your only scan slot and the re-run would be refused until it finished. When --timeout runs out the scan is left running by default, because it will finish and appear in your history; --cancel-on-timeout cancels it instead.
- The exit codes above are all a pipeline needs: run npx vulnradar scan with the limits you want and the step fails when they are crossed. The GitHub Action, the GitLab job, SARIF upload and the pinned install are on Fail a build on findings .

### Code examples
```bash
VULNRADAR_TOKEN=vr_live_... npx vulnradar scan https://example.com --max-high 0
```

```bash
npm i -g vulnradar
vulnradar scan https://example.com --api-key vr_live_...
```

```bash
git clone https://github.com/VulnRadar/vulnradar-cli.git
cd vulnradar-cli
npm install -g .
```

```text
vulnradar scan <url> [options]
```

```text
$ VULNRADAR_TOKEN=vr_live_... npx vulnradar scan https://example.com --max-high 0
Started scan 3f9a1c07b2d84e65a0c1d9e8f7b6a523 for https://example.com
Scanning: headers (3/18)
Scanning: dns (11/18)
Scan complete: critical=0 high=2 medium=1 low=0 total=3
2 high finding(s) exceed the max of 0
$ echo $?
1
```

```text
Not checked: The page itself: the scanner could not fetch it, so only the checks that never read a page ran
Page unreachable: <the reason>
```

```json
{
  "ok": false,
  "error": "Scan failed: Could not reach the target. [target_unreachable]",
  "scanId": "3f9a1c07b2d84e65a0c1d9e8f7b6a523",
  "failureKind": "target_unreachable"
}
```

```bash
npx vulnradar scan https://example.com --json > result.json
status=$?
jq -r '.findings[]? | select(.suppressed != true) | [.severity, .id, .title] | @tsv' result.json
exit $status
```

## API Playground
Route: /docs/api/playground

Send real requests to the VulnRadar API from your browser and copy the same call as ready-to-run code in your language. Driven by the live OpenAPI spec, so it never drifts from the real API.

### Sections
- **Setup** (`#setup`)
- **Endpoints** (`#endpoints`)

### Callouts
> **WARNING: These are real calls**
> Requests run against your own account. A POST /scan starts an actual scan and counts against your quota, and a DELETE removes real data, so both ask before they send.

### Notes
- Paste an API key to send calls that take one. Make it under Profile > Developer > API keys with Create key. The key stays in this browser tab, is sent only to , and is never stored or logged. Operations marked Public need no key and are sent without one. Prefer the raw contract? The OpenAPI 3.1 spec is JSON you can import into Postman, Insomnia, or Bruno.
- Requests run against your own account. A POST /scan starts an actual scan and counts against your quota, and a DELETE removes real data, so both ask before they send.
- Request failed (network, CORS, or an invalid URL).

## Building an SDK
Route: /docs/sdk

Write a client library for the VulnRadar API in the language your team uses. This page has the parts a client has to get right: the catalogue of checks, the finding id, errors and polling.

### Sections
- **Overview** (`#overview`)
- **Finding types** (`#finding-types`)
- **Finding ids** (`#finding-ids`)
- **Building an SDK** (`#building-sdks`)
- **SDK checklist** (`#sdk-checklist`)
- **The Python package** (`#python`)
- **Next** (`#next`)

### Tables
**Table: The calls an SDK is built around**

| Call | What it does |
|---|---|
| POST /api/v4/scan | Start a scan. Answers 202 with an id. |
| GET /api/v4/scan/status/{id} | Poll a scan. The finished result is on the completed status. Costs no quota. |
| POST /api/v4/scan/bulk | Queue 5/25/100/250 URLs by plan in one request, then poll each id. |
| POST /api/v4/scan/crawl | Crawl and scan up to 25/100/250/500 pages by plan. |
| GET /api/v4/history | List scans, newest first, paged with limit and offset. Read maxLimit and truncated off the response. |
| GET /api/v4/history/{id} | One scan with its findings and response headers. |
| GET /api/v4/finding-types | The catalogue of checks. No key needed. |

**Table: The fields of one row of the finding types response**

| Field | Type | Meaning |
|---|---|---|
| id | string | The check id, such as hsts-missing. A finding's id is this plus two dashes and a hash. |
| type | string | How it is detected, such as header, content or combined. |
| title | string | A title to show a person. |
| category | string | One of 18 categories: headers, ssl, tls, content, cookies, configuration, information-disclosure, dns, email, api, code, secrets-extended, vibe-code, client-side, supply-chain, host-validation, reputation, active-probes. |
| severity | string | critical, high, medium, low or info. |
| description | string | One sentence on what the check looks for. |
| emitted | false, when present | A write-up entry that no scan reports under its own id. emittedAs lists the ids a scan reports for it. |
| idPrefix | string, when present | Live probes only: every finding of this check has an id that starts with this and two dashes. |

### Notes
- An SDK is a thin client over /api/v4/*: it signs requests, waits for scans and turns errors into something typed. Endpoints, request bodies and responses are in the API reference , and the limits are on Rate Limits . Writing a script rather than a library? The API quickstart is shorter.
- The catalogue lists every check, so an SDK can show a human title, group by category or know each id before a scan runs. It needs no key.
- count is the number of rows and categories the rows in each category. The rows come from the scanner's registry; see Architecture for where a check is defined.
- A finding in a scan has an id of the form <checkId>--<hash>. The hash follows the scanned URL, so the same check on the same URL gives the same id on every scan, and the same check on another URL gives another one.
- A scan is two calls, and a client library should hide that. Start it, then poll the status every 2 to 5 seconds until it is completed or failed. A failed scan is a 200 whose status says so, with the reason in errorMessage.
- Every request carries the key as Authorization: Bearer vr_live_.... A failed call answers with { error, code, requestId }. Raise a typed error from the code, never from the message, and map a code you do not know to the generic one for its status. The statuses in use are 400, 401, 402, 403, 404, 405, 409, 410, 413, 422, 429, 500, 503, and the codes are listed on API Errors . On a 429 or 503, wait the Retry-After.
- The vulnradar package on PyPI is our own client. It needs Python 3.11 or newer and a server on VulnRadar 4.0 or later.
- Without api_key it reads the key from VULNRADAR_TOKEN. For your own server, pass base_url, ending in /api/v4. A server still on 3.9 needs the older release: pip install "vulnradar<4". Everything else it does is in the README at github.com/VulnRadar/Python-SDK .
- Built one in another language? Open an issue on GitHub with a link and it can be listed here. It needs a GPL-3.0 compatible license, typed models, and tests that run against a live instance.

### Code examples
```bash
curl https://app-url.invalid/api/v4/finding-types
```

```text
hsts-missing--9f2c1a
└── check id ──┘  └ hash ┘
```

```bash
pip install vulnradar
```

```python
from vulnradar import VulnRadar

client = VulnRadar(api_key="vr_live_...")
result = client.scan("https://example.com")

for finding in result.findings:
    print(finding.severity.value, finding.title)
```

## API Reference
Route: /docs/api


### Sections
- **Overview** (`#overview`)
- **Authentication** (`#authentication`)
- **The finding object** (`#finding-object`)
- **Endpoints** (`#endpoints`)
- **Status codes** (`#status-codes`)
- **Moved to internal, unsupported** (`#moved-to-internal`)

### Callouts
> **WARNING: API v3 is being retired**
> API v3 still answers, with Deprecation and Sunset headers on the routes that moved, and stops on 2027-06-24. The permanent URLs are not part of that, but their old v3 addresses are: what moved . Move to v4 before then: the migration guide lists every difference, and versioning has the dates.

> **INFO: What this page covers**
> The cards on this page and the OpenAPI document are the supported integrator surface. Every answer links the document in a Link header with rel="service-desc". Every other route is the web app's back end: unversioned, unsupported, and free to change in any release. The old cards for those routes are listed under Moved to internal .

> **WARNING: Keys leak, so rotate them**
> Each plan caps how many active keys you can hold. Keep them out of version control, and rotate one at Profile > Developer > API keys: the old secret stops working at once, and the key keeps its id, name, scopes and today's usage. Rotating, revoking and binding a key to a network are done in the app, not over the API.

> **INFO: Scopes**
> scan:write starts and cancels scans, scan:read reads history, status and reports, and scan:delete deletes scans. badge:read lists your badges and badge:write makes, changes and turns them off, and schedule:read and schedule:write do the same for scheduled scans. share:write makes and removes share links, and tag:write adds and removes tags. finding:write sets what you did about a finding. domain:read lists your domains and domain:write adds one and checks its DNS record. webhook:read lists your webhooks and what they sent, and webhook:write makes, changes and deletes them. A new key has only the first two until you tick more, and a key you already have never gains one by itself. Each card names the one it needs. A call without it is a 403 with SCOPE_MISSING. Call GET /auth/me to see what a key may do.

### Tables
**Table: Every field of a finding, and when it is present**

| Field | Type | Present | What it holds |
|---|---|---|---|
| id | string | Always | The check id, two dashes and a short hash of the URL the check ran on: <checkId>--<hash>. Stable for one check on one URL. |
| title | string | Always | A one-line name for the problem. |
| severity | string | Always | critical, high, medium, low or info. |
| category | string | Always | The group of checks that raised it. The list is below. |
| description | string | Always | What the check looks for and why it matters. |
| evidence | string | Always | What the scanner saw on this page, as a sentence. |
| riskImpact | string | Always | What an attacker gains from it. |
| explanation | string | Always | A plain-language walk through the problem. |
| fixSteps | string[] | Always | Ordered steps that fix it. |
| codeExamples | { label, language, code }[] | Always | Config or code to paste, one entry per stack. May be empty. |
| references | string[] | When the check cites any | Links to the standard or write-up behind the check. |
| cwe | string | When one CWE fits | The Common Weakness Enumeration id, such as CWE-319. |
| owasp | string | When one category fits | The OWASP Top 10 (2021) category, such as A02:2021. |
| confidence | number | When the check rates itself | 0 to 100: how sure the check is that this is a real problem. |
| detectionMethod | string | When the check names one | How it was found, such as a header presence check. |
| evidenceExcerpts | { label, value, line? }[] | When the check keeps proof | Verbatim text from the response, so you can check the finding without running the scan again. |
| alsoReportedBy | string[] | When findings were merged | Check ids that found the same problem and were folded into this one. |
| affectedPages | string[] | Crawls, when it recurs | Every page of a crawl this finding appeared on. A crawl reports one finding and lists where. |
| component | string | When one library is the cause | The software involved, as package@version. |
| aiVerdict | string | After AI verification | confirmed, possible_fp or uncertain. Written by POST /scan/verify, never by the scan itself. |
| aiConfidence | number | With aiVerdict | 60 to 97: how sure the AI is of its own verdict. |
| aiReason | string | With aiVerdict | One sentence on why the AI decided as it did. |
| location | { file, line? } | Repository scans only | Where in the source the problem is, for a finding that came from code. |
| cveIds | string[] | When the text names a CVE | CVE ids found in the finding's own text. |
| epssScore | number | When a CVE was looked up | 0 to 1: the modelled chance the CVE is exploited in the next 30 days. |
| inKev | boolean | When the catalogue was reachable | Whether CISA lists one of the CVEs as exploited in the wild. Absent, not false, when the lookup failed. |
| cvssVector | string | Always on a finished scan | A representative CVSS 3.1 vector for this kind of finding, not an assessment of your instance. |
| cvssScore | number | Always on a finished scan | The base score of that vector, 0.0 to 10.0. |
| suppressed | boolean | On your own scan, when you marked it | True when you marked it a false positive. History reads and reports leave such findings out of the counts. |
| remediation | { status, note?, notePublic?, assignee?, dueAt? } | On your own scan, when you set one | Your own tracking for the finding: open, in progress, fixed, accepted risk or won't fix. |
| ownerNote | { status, note } | On a teammate's scan or a share link, when its owner published one | Why the owner of the scan marked the finding the way they did, in their words. |

**Table: HTTP status codes the v4 API sends and what each one means**

| Status | Meaning | When you see it |
|---|---|---|
| 400 | Bad request | Unreadable JSON, a missing or invalid field (INVALID_REQUEST), or a scan id in the path that is not 32 hex characters (INVALID_ID). details names each problem. |
| 401 | Unauthorized | A call with no credential is a JSON 401 with the code UNAUTHENTICATED, never a redirect to the login page. The scheme name is case-insensitive, so bearer works as well as Bearer. A key that is unknown, revoked, expired or bound to another address is INVALID_API_KEY: a bound key used from the wrong network is a 401, not a 403. Every 401 carries WWW-Authenticate. |
| 403 | Forbidden | The key is fine and the call is not allowed: a scope it lacks (SCOPE_MISSING), terms to accept in the app (TERMS_ACCEPTANCE_REQUIRED), a target on the blocklist (BLOCKED), a domain you have not verified (DOMAIN_NOT_VERIFIED), more crawl pages than your plan allows (CRAWL_PAGE_LIMIT), or a request from a browser page that failed the cross-site check (CSRF_REJECTED). |
| 404 | Not found | SCAN_NOT_FOUND for a scan that does not exist or is not yours. The two answers are the same on purpose. |
| 409 | Conflict | Cancelling a scan that already finished (SCAN_NOT_CANCELLABLE), exporting one that has not completed, or an AI provider key that cannot be read. |
| 413 | Payload too large | The body is bigger than the route accepts (PAYLOAD_TOO_LARGE). Send a smaller one, such as fewer URLs in a bulk request. |
| 422 | Unprocessable | A login that failed or could not be confirmed (AUTH_FAILED), or a demo scan target that could not be fetched. |
| 429 | Too many requests | A limit was reached, and code says which. Reads are limited too, not only scans: a spent request budget answers history, status and reputation reads with a 429. Every 429 carries Retry-After, so wait that long. DAILY_LIMIT clears at 00:00 UTC, so retrying it in a loop only adds noise. |
| 500 | Internal error | INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing. |
| 502 | Bad gateway | Something the call depends on failed: the AI provider on a summary, or the page after a successful login on an authenticated scan. |
| 503 | Service unavailable | SERVICE_PAUSED when an operator paused the service or switched scanning off, and SERVICE_UNAVAILABLE when a dependency is down. Both always carry Retry-After in whole seconds, so wait that long before retrying. |
| 504 | Gateway timeout | Not sent by the API. A proxy or load balancer in front of it gave up waiting, most often on the slow AI calls (POST /scan/verify and POST /scan/verify-batch). Raise the client timeout, and do not assume the work failed. |

### Endpoints
#### `POST /scan`: Start a scan
Start a scan of one page in the background. Each page scanned counts against the plan's daily scans. Poll GET /scan/status/{id} with the id it returns.

- **Auth:** An API key with scan:write, or a signed-in session
- **Request body:**
```json
{
  "url": "example.com",
  "scanners": ["headers", "ssl", "dns"],
  "isPublic": false
}
```

- **Response (202):**
```json
{
  "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "status": "pending",
  "quota": {
    "scans": { "limit": 20, "used": 1, "remaining": 19, "resetsAt": "2026-12-09T00:00:00.000Z" },
    "requests": { "limit": 100, "used": 1, "remaining": 99, "resetsAt": "2026-12-09T09:30:00.000Z" }
  }
}
```

- **Body parameters:**
  - `url` (string) required: A hostname, full URL or public IPv4. https:// is added when the scheme is left out.
  - `scanners` (string[]): Categories of checks to run. Leave it out for all of the defaults. active-probes is opt-in and needs a verified domain.
  - `isPublic` (boolean): Whether the result is listed publicly. Leave it out for the account default.
  - `captureScreenshot` (boolean): Capture a screenshot of the page with the findings.
  - `portScan` (boolean): Also sweep common ports and services. Needs the target's domain to be verified on the account, like active-probes.
  - `teamIds` (integer[]): Teams to share the scan with when it is created. You must be a member of each.
  - `targetType` (auto | website | spa | static-site | rest-api | graphql | openapi-api | grpc-web | mail-only | dns-only | redirect-only) default "auto": What the target is, when you know better than the scanner. auto lets the scanner tell from the first response. A type you give decides which checks run and which are marked not applicable, and the scanner's own answer is still kept beside it. Any other value is a 400 that lists these.

- **Notes:**
  - The answer is a 202 that comes straight back, with the scan carrying on in the background. The Location header names the status URL to poll, and the finished scan sends its webhook and email when the job ends, not when this call returns.
  - url is a bare hostname (https:// is added), a full URL with one of the 15 protocols (http, https, ws, wss, ftp, ftps, ssh, sftp, smtp, smtps, imap, imaps, pop3, pop3s, mongodb), or a public IPv4 address. An address skips the web checks, which need a hostname, and runs DNS, email and the port sweep. localhost and private ranges are refused.
  - scanners picks categories (headers, ssl, tls, content, cookies, configuration, information-disclosure, dns, email, api, code, secrets-extended, vibe-code, client-side, supply-chain, host-validation, reputation). Leave it out to run all 17. active-probes is never in that default: name it, or one probe as active-probes:xss.
  - portScan and active-probes send real requests at the target, so they need its domain verified on your account. Without that the call is a 403 with DOMAIN_NOT_VERIFIED before anything starts, and no scan is spent. Contact and comment forms really get submitted: up to 6 test messages per form in each scan.
  - Leave isPublic out and the scan follows your account's private-by-default setting. A request from the browser extension is private unless it sends isPublic: true.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /scan/status/{id}`: Get a scan's progress and result
Progress while the scan runs and the full result under result once it has completed. A scan that failed is still a 200, with status failed, errorMessage and failureKind.

- **Auth:** An API key with scan:read, or a signed-in session
- **Response (200):**
```json
{
  "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "status": "completed",
  "currentCategory": null,
  "categoriesCompleted": 12,
  "categoriesTotal": 12,
  "elapsedMs": 2841,
  "outcome": "complete",
  "result": {
    "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
    "url": "https://example.com",
    "scannedAt": "2026-12-08T10:14:03.000Z",
    "duration": 2841,
    "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
    "findings": [
      {
        "id": "hsts-missing--v03177",
        "title": "Missing HTTP Strict Transport Security (HSTS)",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
        "fixSteps": ["Add Strict-Transport-Security to every HTTPS response."]
      }
    ],
    "siteGrade": "B",
    "outcome": "complete"
  }
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Notes:**
  - status is pending, running, completed or failed. While it runs, the answer carries progress and partialFindings, a list of { severity, title } for what has been found so far. A running crawl also carries crawlProgress: the state of each page, and firstResult once a page has finished. A completed one carries result, the Scan resource.
  - A scan that could not run is still a 200. Its status is failed, errorMessage says why, and failureKind is one of cancelled, admin_cancelled, quota_refused, not_run, interrupted, stale, timeout, target_unreachable, target_timeout, target_tls, target_redirect_offhost, target_blocked, internal. Branch on the kind, not on the sentence.
  - outcome says whether the scan looked at what it was asked to: complete, partial (see result.incomplete), blocked or unreachable. Only complete makes a clean result a clean site.
  - A scan that runs past its time budget (300 seconds for one page, 900 for a crawl, 1800 for a bulk batch) is failed by the server with timeout, not left running. Polling costs nothing from your daily scans or the key's request budget.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `DELETE /scan/status/{id}`: Cancel a scan
Stop a scan that is still pending or running. It stays in history as failed, with failureKind cancelled. Cancelling does not count against the daily scans.

- **Auth:** An API key with scan:write, or a signed-in session
- **Response (200):**
```json
{
  "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "status": "failed",
  "failureKind": "cancelled"
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Notes:**
  - Only a scan that is still pending or running can be cancelled. A finished one is a 409 with SCAN_NOT_CANCELLABLE: read its result instead.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `409`: The scan has already finished (SCAN_NOT_CANCELLABLE).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /scan/authenticated`: Scan a page behind a login
Log in, then scan one page. Unlike POST /scan this waits for the result, so there is nothing to poll. The login details stay in memory for the length of the call and are never written to a table, a log line or an audit record. The scan is private unless isPublic is true.

- **Auth:** An API key with scan:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://example.com/account",
  "auth": {
    "method": "form",
    "username": "scanner",
    "password": "a-throwaway-password"
  }
}
```

- **Response (200):**
```json
{
  "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "url": "https://example.com/account",
  "scannedAt": "2026-12-08T10:14:03.000Z",
  "duration": 6120,
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
  "findings": [
    {
        "id": "hsts-missing--v03177",
        "title": "Missing HTTP Strict Transport Security (HSTS)",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
        "fixSteps": ["Add Strict-Transport-Security to every HTTPS response."]
      }
  ],
  "authenticated": true,
  "outcome": "complete",
  "persisted": true
}
```

- **Body parameters:**
  - `url` (string) required: 
  - `scanners` (string[]): Categories of checks to run. Leave it out for all of the defaults. active-probes is opt-in and needs a verified domain.
  - `isPublic` (boolean) default false: false unless sent as true, whatever the account default: a page behind a login can show anything.
  - `auth` (object) required: 

- **Notes:**
  - Use a throwaway account on a site you own. The login details stay in memory for the length of the call and are never written to a table, a log line or an audit record, but they travel in this request.
  - This call waits for the result, so it answers 200 with the finished scan and there is nothing to poll. persisted says whether it was saved; id is null when it was not.
  - auth.method is form (username and password), header (a header sent with every same-origin request) or cookie (a list of name and value pairs). Cookies and headers are dropped on any redirect to another origin.
  - A login that did not work is a 422 with AUTH_FAILED. A login that worked but left the page unreachable is a 502.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `422`: The login failed or could not be confirmed (AUTH_FAILED).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `502`: The login worked but the page could not be reached afterwards.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /scan/bulk`: Start a scan of several URLs
Queue a one-page scan for each URL, up to the plan's per-request cap. Each URL is one daily scan. Every URL gets a row in results, queued with its scan id or refused with an error code, and submitted counts every entry sent.

- **Auth:** An API key with scan:write, or a signed-in session
- **Request body:**
```json
{
  "urls": ["https://example.com", "https://example.org", "not a url"]
}
```

- **Response (202):**
```json
{
  "submitted": 3,
  "queued": 2,
  "failed": 1,
  "skipped": 0,
  "results": [
    { "url": "https://example.com", "success": true, "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f", "status": "pending" },
    { "url": "https://example.org", "success": true, "id": "3b7e5d1a9c2f4e6a8d0b1c3e5f7a9b2d", "status": "pending" },
    { "url": "not a url", "success": false, "error": "Not a URL this scanner can scan.", "code": "INVALID_REQUEST" }
  ]
}
```

- **Body parameters:**
  - `urls` (string[]) required: 
  - `isPublic` (boolean): 
  - `teamIds` (integer[]): 

- **Notes:**
  - Every entry gets a row in results, in the order sent: queued with its scan id, or refused with a code. Poll each queued id as you would one from POST /scan. Each URL spends one daily scan.
  - Bulk ignores scanners, portScan and captureScreenshot. Use POST /scan per URL for those.
  - URLs not started within 1800 seconds fail with failureKind not_run. Their daily scan is already spent.
  - One request takes up to 250 URLs, and your plan caps it lower: bulkScanUrls on GET /auth/me says by how much, with null for no cap. More than that is a 400.
  - URLs are normalised before they run, so a queued row's url is the canonical address and can differ from the one you sent, while a refused row echoes yours. isPublic and teamIds apply to the whole batch, and skipped counts URLs your remaining daily scans did not cover.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /scan/crawl`: Start a crawl
Scan several pages of one site, up to the plan's crawl page limit: the pages in urls, or the ones the crawler finds. Each page scanned counts against the plan's daily scans. Poll GET /scan/status/{id} with the id it returns.

- **Auth:** An API key with scan:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://example.com",
  "urls": ["https://example.com/", "https://example.com/pricing"]
}
```

- **Response (202):**
```json
{
  "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "status": "pending",
  "quota": {
    "scans": { "limit": 20, "used": 1, "remaining": 19, "resetsAt": "2026-12-09T00:00:00.000Z" },
    "requests": { "limit": 100, "used": 1, "remaining": 99, "resetsAt": "2026-12-09T09:30:00.000Z" }
  }
}
```

- **Body parameters:**
  - `url` (string) required: A hostname, full URL or public IPv4. https:// is added when the scheme is left out.
  - `scanners` (string[]): Categories of checks to run. Leave it out for all of the defaults. active-probes is opt-in and needs a verified domain.
  - `isPublic` (boolean): Whether the result is listed publicly. Leave it out for the account default.
  - `captureScreenshot` (boolean): Capture a screenshot of the page with the findings.
  - `portScan` (boolean): Also sweep common ports and services. Needs the target's domain to be verified on the account, like active-probes.
  - `teamIds` (integer[]): Teams to share the scan with when it is created. You must be a member of each.
  - `targetType` (auto | website | spa | static-site | rest-api | graphql | openapi-api | grpc-web | mail-only | dns-only | redirect-only) default "auto": What the target is, when you know better than the scanner. auto lets the scanner tell from the first response. A type you give decides which checks run and which are marked not applicable, and the scanner's own answer is still kept beside it. Any other value is a 400 that lists these.
  - `urls` (string[]): The pages to scan, usually picked from POST /scan/crawl/discover. Leave it out to let the crawler choose.
  - `auth` (object): 

- **Notes:**
  - Leave urls out and the crawler picks the pages. Send the ones you want and it scans only those, up to your plan's crawl page limit; more is a 403 with CRAWL_PAGE_LIMIT. Each page spent is one daily scan.
  - The finished scan has a crawl block with a row per page, and a finding seen on several pages is reported once with affectedPages. A crawl is held to 900 seconds.
  - DNS, TLS, email and reputation are checked once for the host and reported on the crawl's own scan. The pages it saves to history have crawlPage set, hold page checks only, and have no siteGrade or dangerScore.
  - Send auth (the same object as on POST /scan/authenticated) to crawl behind a login. A login that failed is a 422.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `422`: auth was sent and the login failed or could not be confirmed (AUTH_FAILED).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /scan/crawl/discover`: List the pages a crawl would scan
The same-host links a crawl would cover, without scanning any of them, so it costs no daily scan. Pass the ones you want to POST /scan/crawl as urls.

- **Auth:** An API key with scan:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://example.com"
}
```

- **Response (200):**
```json
{
  "urls": ["https://example.com/", "https://example.com/pricing", "https://example.com/docs"]
}
```

- **Body parameters:**
  - `url` (string) required: Where to start. http and https only. Discovery stays on this hostname.
  - `auth` (object): Log in first, to find the pages behind the login. A form login needs the domain to be verified on the account.

- **Notes:**
  - It lists same-host links without scanning any of them, so it costs no daily scan. Pass the ones you want to POST /scan/crawl as urls. Discovery stays on the hostname you gave and follows http and https only.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `422`: auth was sent and the login failed or could not be confirmed (AUTH_FAILED).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /scan/discover`: Find subdomains
Subdomains of a domain from passive sources and a DNS sweep of common names. Answers are cached per domain for 4 hours. The call waits until discovery finishes; send a progressToken to follow it meanwhile.

- **Auth:** An API key with scan:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://www.example.com",
  "progressToken": "discover-1"
}
```

- **Response (200):**
```json
{
  "domain": "example.com",
  "subdomains": [
    { "host": "www.example.com", "source": "certificate-transparency", "reachable": true },
    { "host": "staging.example.com", "source": "dns", "reachable": false }
  ],
  "total": 2,
  "reachable": 1,
  "cached": false
}
```

- **Body parameters:**
  - `url` (string) required: A hostname or URL. Its registrable domain is searched.
  - `forceRefresh` (boolean): Search again instead of answering from the cache.
  - `progressToken` (string): A token you choose for this call. Poll GET /scan/discover/progress/{progressToken} with it while the call runs; without one there is nothing to poll.

- **Notes:**
  - The input is reduced to its registrable domain, and the results cover the whole root, not the host you typed.
  - The call waits until discovery ends. Send a progressToken of your own choosing and poll GET /scan/discover/progress/{progressToken} meanwhile. Answers are cached per domain for 4 hours; forceRefresh searches again.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /scan/discover/progress/{progressToken}`: Follow a subdomain discovery
The stage a POST /scan/discover with this progressToken has reached. Read-only: the POST's own answer is the result. An unknown token reports queued, so a poll that starts early looks the same as a typo. Progress is kept in memory on the instance that runs the discovery and is dropped soon after it ends.

- **Auth:** An API key with scan:read, or a signed-in session
- **Response (200):**
```json
{
  "stage": "dns_resolution",
  "stageIndex": 3,
  "stagesTotal": 6
}
```

- **Path parameters:**
  - `progressToken` (string) required: The progressToken sent with POST /scan/discover. Not a scan id.

- **Notes:**
  - An unknown token answers queued, so a poll that starts early looks the same as a typo. Progress lives in memory on the instance running the discovery and is dropped soon after it ends: the POST's own answer is the result.

- **Errors:**
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /scan/verify`: AI-check a scan's findings
Run every finding of a scan you own past the AI check and save its verdict, confidence and reason onto the scan, or pass findingId to check one finding and leave the rest as they are (an id that is not in the scan answers 404). Uses the account's AI allowance unless it has its own AI provider key. Shares its rate limit with POST /scan/verify-batch. Long-running, so allow a generous client timeout.

- **Auth:** An API key with scan:write, or a signed-in session
- **Request body:**
```json
{
  "scanId": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f"
}
```

- **Response (200):**
```json
{
  "findings": [
    {
      "id": "hsts-missing--v03177",
      "title": "Missing HTTP Strict Transport Security (HSTS)",
      "severity": "medium",
      "category": "headers",
      "aiVerdict": "confirmed",
      "aiConfidence": 91,
      "aiReason": "The response sets no Strict-Transport-Security header over HTTPS."
    }
  ],
  "ai": { "configured": true, "verdicts": 1, "attempted": 1 }
}
```

- **Body parameters:**
  - `scanId` (string) required: A scan id: 32 lowercase hex characters.
  - `findingId` (string): Check only this finding of the scan, and leave the others as they are. An id that is not in the scan answers 404.

- **Notes:**
  - ai says whether the AI pass really ran. verdicts: 0 next to attempted: 1 means nothing was judged, not that everything was cleared. rateLimited and budgetExhausted appear when the pass stopped early.
  - It uses your AI allowance unless the account has its own provider key, and shares its rate limit with POST /scan/verify-batch. It is slow, so give your client a generous timeout. See AI features.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /scan/verify-batch`: AI-check findings you send
The same check as POST /scan/verify over findings that need not belong to a stored scan. Nothing is saved: the answer is your findings with the verdicts added. A pass the AI allowance stopped partway is a 200 with ai.budgetExhausted; one it stopped before any verdict is a 429. Long-running, so allow a generous client timeout.

- **Auth:** An API key with scan:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://example.com",
  "findings": [
    {
      "id": "hsts-missing--v03177",
      "title": "Missing HTTP Strict Transport Security (HSTS)",
      "severity": "medium",
      "category": "headers",
      "evidence": "Header 'Strict-Transport-Security' is not present in the response."
    }
  ]
}
```

- **Response (200):**
```json
{
  "findings": [
    {
      "id": "hsts-missing--v03177",
      "title": "Missing HTTP Strict Transport Security (HSTS)",
      "severity": "medium",
      "category": "headers",
      "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
      "aiVerdict": "confirmed",
      "aiConfidence": 91,
      "aiReason": "The response sets no Strict-Transport-Security header over HTTPS."
    }
  ],
  "ai": { "configured": true, "verdicts": 1, "attempted": 1 }
}
```

- **Body parameters:**
  - `url` (string) required: 
  - `findings` (object[]) required: The findings to check, up to the deployment's batch cap. Over it is a 400 that names the cap.

- **Notes:**
  - Nothing is saved. Every element of findings must be an object whose id is a non-empty string of at most 200 characters, and whose title, category, severity and evidence are strings when present. Anything else is a 400 that names the first bad element in details.index.
  - A pass the AI allowance stopped partway is a 200 with ai.budgetExhausted; one stopped before any verdict is a 429.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /scan/reputation`: Look up a host's reputation
Whether the host has been scanned by anyone, and what the latest scan found. Pass url too for an exact-page answer where one exists. A host-level answer never echoes the URL someone else scanned.

- **Auth:** An API key with scan:read, or a signed-in session
- **Response (200):**
```json
{
  "known": true,
  "host": "example.com",
  "dangerScore": 3.2,
  "verdict": "caution",
  "severityCounts": { "critical": 0, "high": 0, "medium": 2, "low": 1, "info": 4 },
  "lastScannedAt": "2026-12-08T10:14:03.000Z",
  "scanId": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
  "matchType": "host",
  "scannedUrl": null
}
```

- **Query parameters:**
  - `host` (string) required: The hostname to look up.
  - `url` (string): A full URL on that host. A scan of this exact page wins over the host-level answer, and matchType is then exact.

- **Notes:**
  - A host nobody has scanned answers 200 with known: false and nulls, not a 404. A host-level answer never echoes the URL someone else scanned.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /history`: List scan history
The caller's own past scans, most recent first, a page at a time. Compare offset + scans.length with matched, or read truncated, to know whether there is another page.

- **Auth:** An API key with scan:read, or a signed-in session
- **Response (200):**
```json
{
  "scans": [
    {
      "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
      "url": "https://example.com",
      "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
      "findingsCount": 1,
      "duration": 2841,
      "scannedAt": "2026-12-08T10:14:03.000Z",
      "source": "api",
      "status": "completed",
      "errorMessage": null,
      "incomplete": false,
      "tags": [{ "tag": "production", "source": "user" }],
      "targetType": "website",
      "crawlPage": false
    }
  ],
  "total": 14,
  "matched": 14,
  "q": null,
  "tag": null,
  "limit": 20,
  "offset": 0,
  "maxLimit": 100,
  "truncated": false,
  "type": null
}
```

- **Query parameters:**
  - `limit` (integer): Rows to return. Clamped to the deployment's largest page, which the answer reports as maxLimit.
  - `offset` (integer) default 0: Rows to skip.
  - `q` (string): Only scans whose URL contains this text.
  - `tag` (string): Only scans carrying this tag.
  - `type` (website | spa | static-site | rest-api | graphql | openapi-api | grpc-web | mail-only | dns-only | redirect-only | unknown | unclassified): Only scans of this target type. unclassified is the scans the scanner could not or did not classify: older scans, single-page scans behind a login, raw IP and non-HTTP targets, and ones it could not tell apart. Repository scans are never in it. Any other value is a 400 that lists these.

- **Notes:**
  - Every key is camelCase. tags is a list of { tag, source }, where the source is auto or user. limit is clamped to maxLimit, the deployment's largest page, and truncated says there is more.
  - A row with incomplete: true is a scan that did not check everything, so a zero in findingsCount on it is not a clean result.
  - Reading history costs one request from the key's budget, and a spent budget is a 429 with Retry-After, like any other call.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /history/{id}`: Get one scan
One past scan with its full result. Owner, or a member of a team it is shared with.

- **Auth:** An API key with scan:read, or a signed-in session
- **Response (200):**
```json
{
    "id": "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f",
    "url": "https://example.com",
    "scannedAt": "2026-12-08T10:14:03.000Z",
    "duration": 2841,
    "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
    "findings": [
      {
        "id": "hsts-missing--v03177",
        "title": "Missing HTTP Strict Transport Security (HSTS)",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
        "fixSteps": ["Add Strict-Transport-Security to every HTTPS response."]
      }
    ],
    "siteGrade": "B",
    "outcome": "complete",
    "tags": [{ "tag": "production", "source": "user" }],
    "notes": "Fixed in the next deploy.",
    "isPublic": false,
    "teamIds": []
  }
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Notes:**
  - It is the Scan resource plus the fields only the history read carries: notes, isPublic and teamIds. The owner, or a member of a team the scan is shared with, can read it.
  - A scan's screenshot is a reference (size and capture time), not the image.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `PATCH /history/{id}`: Update a scan's notes, visibility or teams
Send only the fields to change: a field left out is kept, and a body with none of them is a 400. Only the owner may change isPublic, and turning it off revokes the share link. teamIds is the complete set of teams to share with, not a list to add.

- **Auth:** An API key with scan:write, or a signed-in session
- **Request body:**
```json
{
  "notes": "Fixed in the next deploy.",
  "isPublic": false,
  "teamIds": []
}
```

- **Response (200):**
```json
{
  "notes": "Fixed in the next deploy.",
  "isPublic": false,
  "teamIds": []
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Body parameters:**
  - `notes` (string): Your notes on the scan. Cut at 2000 characters.
  - `isPublic` (boolean): Whether the scan has a public share link. false revokes the link. Owner only.
  - `teamIds` (integer[]): Every team the scan is shared with. [] unshares it. A team you cannot share into fails the whole request.

- **Notes:**
  - Send only the fields to change. A field left out is kept, and a body with none of them is a 400.
  - isPublic: false revokes the share link at once, and teamIds is the complete set of teams, so [] unshares it. Only the owner may change visibility.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `DELETE /history/{id}`: Delete one scan
Remove one past scan. A whole-site scan goes with the page results it wrote. Owner only. It cannot be undone.

- **Auth:** An API key with scan:delete, or a signed-in session
- **Response (200):**
```json
{
  "success": true,
  "message": "Scan deleted."
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Notes:**
  - Owner only, and it cannot be undone.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `DELETE /history`: Clear all scan history
Delete every one of the caller's own past scans, not only the page GET returns. It cannot be undone.

- **Auth:** An API key with scan:delete, or a signed-in session
- **Response (200):**
```json
{
  "success": true,
  "message": "History cleared."
}
```

- **Notes:**
  - It deletes every one of your scans, not only the page GET /history returns, and it cannot be undone.

- **Errors:**
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /history/{id}/report`: Export a scan report
One scan rendered as JSON, SARIF, PDF, Markdown, CSV or a compliance summary. The file is the answer, in the format's own media type.

- **Auth:** An API key with scan:read, or a signed-in session
- **Response (200):**
```json
{
  "url": "https://example.com",
  "scannedAt": "2026-12-08T10:14:03.000Z",
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
  "findings": [
    {
        "id": "hsts-missing--v03177",
        "title": "Missing HTTP Strict Transport Security (HSTS)",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
        "fixSteps": ["Add Strict-Transport-Security to every HTTPS response."]
      }
  ]
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Query parameters:**
  - `format` (json | sarif | pdf | md | markdown | compliance | csv) default "json": markdown is the same as md.
  - `includeSuppressed` (boolean) default false: Include findings marked a false positive. summary always counts the findings actually returned.
  - `applyTriage` (boolean) default false: Mark findings closed as accepted risk or won't fix as SARIF suppressions, which GitHub Code Scanning reads as dismissed. Turning it on changes what a CI gate counts.
  - `minConfidence` (integer) default 0: Leave out findings the scanner is less sure of than this. It reads the confidence the grade uses, which the AI verdict and a re-check never move, so a gate built on it judges what the scan proved. The findings left out are not in findings or summary, and the JSON answer and the SARIF run's properties carry excludedLowConfidence, how many. 0, the default, keeps every finding. Anything that is not a whole number from 0 to 99 is a 400.

- **Notes:**
  - The answer is the file itself, in the format's own media type. The example is the json format. A scan that has not completed is a 409. See Reports and compliance for what is in each format.
  - includeSuppressed brings back findings you marked a false positive, and summary always counts the findings actually returned. applyTriage marks accepted-risk and won't-fix findings as SARIF suppressions, which GitHub code scanning reads as dismissed. It changes what a CI gate counts.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `409`: The scan has not completed (CONFLICT). Export it once it has.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /history/{id}/summary`: Summarise a scan in plain English
An AI summary of a completed scan you own, saved onto the scan. Once one exists a plain call returns it without a new AI call; pass regenerate=true to replace it.

- **Auth:** An API key with scan:write, or a signed-in session
- **Response (200):**
```json
{
  "success": true,
  "summary": "The site is mostly in good shape. One medium finding: it does not send an HSTS header, so a visitor can be moved to plain HTTP on first contact."
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Query parameters:**
  - `regenerate` (boolean) default false: Write a fresh summary over the saved one.

- **Notes:**
  - It writes the summary onto the scan. Once one exists, a plain call returns it with cached: true and makes no AI call; regenerate=true replaces it.
  - A 409 means the account's saved AI provider key cannot be read, and a 502 means the provider returned nothing usable.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `409`: The account's saved AI provider key can no longer be read. Save it again, or switch back to the deployment's AI.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `502`: The AI provider returned nothing usable.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /history/{id}/compare`: Compare two scans
What changed between two finished scans of yours, the older one as before whichever way round you name them. A finding that is only in the older scan is in removed, one at a new severity in changed. Look at incomplete first: a scan that could not read everything may miss a finding that is still there.

- **Auth:** An API key with scan:read, or a signed-in session
- **Response (200):**
```json
{
  "before": {
    "id": "9f8e7d6c5b4a39281706f5e4d3c2b1a0",
    "url": "https://example.com",
    "scannedAt": "2026-12-01T09:00:00.000Z",
    "findingsCount": 2,
    "incomplete": false
  },
  "after": {
    "id": "0a1b2c3d4e5f60718293a4b5c6d7e8f9",
    "url": "https://example.com",
    "scannedAt": "2026-12-08T10:14:03.000Z",
    "findingsCount": 1,
    "incomplete": false
  },
  "counts": { "added": 0, "removed": 1, "changed": 0, "unchanged": 1 },
  "added": [],
  "removed": [
    { "id": "hsts-missing--1a2b3c4d", "title": "Missing HSTS header", "severity": "medium" }
  ],
  "changed": [],
  "unchanged": [
    { "id": "csp-missing--1a2b3c4d", "title": "Missing Content-Security-Policy header", "severity": "medium" }
  ]
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Query parameters:**
  - `with` (string): The other scan's id. Left out, it is the finished scan of the same address before this one.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `409`: One of the scans did not finish (CONFLICT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /history/{id}/screenshot`: Get a scan's screenshot
The picture of the page taken with the scan. The image is the answer, in its own media type. A scan has one only when it was asked for one.

- **Auth:** An API key with scan:read, or a signed-in session
- **Response (200):**
```json
"The image itself, not JSON."
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `PATCH /history/{id}/findings/{findingId}`: Set what you did about a finding
Your own tracking of one finding. It holds on every scan of the same address, before and after this one, and does not change the grade. accepted_risk and wont_fix also stop its alerts for this address. open clears it, with its note and date. A new note is private: showing one on shared pages is done on the website.

- **Auth:** An API key with finding:write, or a signed-in session
- **Request body:**
```json
{
  "status": "open",
  "dueAt": "2027-01-31"
}
```

- **Response (200):**
```json
{
  "findingId": "hsts-missing--1a2b3c4d",
  "status": "fixed",
  "note": "Set in nginx on Monday",
  "assignee": null,
  "dueAt": null,
  "updatedAt": "2026-12-08T11:02:40.000Z"
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.
  - `findingId` (string) required: The finding's id, as the scan lists it.

- **Body parameters:**
  - `status` (open | in_progress | fixed | accepted_risk | wont_fix) required: 
  - `note` (string): Left out keeps the stored one, null clears it.
  - `assignee` (string): Left out keeps the stored one, null clears it.
  - `dueAt` (string): A date, or a date and time with its offset. Left out keeps the stored one, null clears it.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /history/{id}/share`: Make a share link
A link that shows one finished scan of yours to anyone who has it, without an account. A scan has one link: asking again returns it, with the fields you sent changed. Send {} for a private link that never expires.

- **Auth:** An API key with share:write, or a signed-in session
- **Request body:**
```json
{}
```

- **Response (200):**
```json
{
  "url": "https://vulnradar.dev/shared/<token>",
  "token": "<token>",
  "expiresAt": "2027-01-24T09:00:00.000Z",
  "publiclyListed": false
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Body parameters:**
  - `expiresInDays` (7 | 30 | 90 | null): Null never expires. Left out, an existing link keeps its date.
  - `publiclyListed` (boolean): List it on the Public Scans page. Off unless you say so.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `409`: The scan has not completed (CONFLICT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `DELETE /history/{id}/share`: Remove a share link
The link stops working. Sharing the scan again makes a new one.

- **Auth:** An API key with share:write, or a signed-in session
- **Response (200):**
```json
{
  "success": true,
  "message": "Share link removed."
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /history/{id}/tags`: Add a tag to a scan
Stored trimmed and in lower case. A tag the scan already has changes nothing. GET /history/{id} lists a scan's tags.

- **Auth:** An API key with tag:write, or a signed-in session
- **Request body:**
```json
{
  "tag": "production"
}
```

- **Response (200):**
```json
{
  "tags": [
    { "tag": "production", "source": "user" }
  ]
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.

- **Body parameters:**
  - `tag` (string) required: 

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `DELETE /history/{id}/tags/{tag}`: Remove a tag from a scan
Yours or one VulnRadar added. A tag the scan does not have changes nothing.

- **Auth:** An API key with tag:write, or a signed-in session
- **Response (200):**
```json
{
  "tags": [
    { "tag": "production", "source": "user" }
  ]
}
```

- **Path parameters:**
  - `id` (string) required: A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.
  - `tag` (string) required: The tag, URL encoded. Upper and lower case are equal.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /badges`: List your badges
The site badges that are switched on, newest first, with what each one shows and the address of its image.

- **Auth:** An API key with badge:read, or a signed-in session
- **Response (200):**
```json
{
  "badges": [
    {
  "token": "9d2f6b1c",
  "url": "https://example.com/",
  "scope": "user",
  "options": {
    "v": 1,
    "label": "secured",
    "parts": ["grade", "date"],
    "date": "short",
    "style": "classic",
    "size": "default",
    "theme": "dark"
  },
  "preset": "grade-date",
  "imageUrl": "https://vulnradar.dev/api/badge/9d2f6b1c",
  "reportUrl": "https://vulnradar.dev/shared/9d2f6b1c",
  "createdAt": "2026-12-25T17:20:00.000Z"
}
  ],
  "limit": 200,
  "truncated": false
}
```

- **Errors:**
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /badges`: Make a badge for a site
A badge for a site you have a finished scan of. It follows that site's newest public scan, so the image never has to be replaced. Asking again for the same site answers 200 with the badge you already have, and making one that was turned off gives it a new token.

- **Auth:** An API key with badge:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://example.com"
}
```

- **Response (200):**
```json
{
  "token": "9d2f6b1c",
  "url": "https://example.com/",
  "scope": "user",
  "options": {
    "v": 1,
    "label": "secured",
    "parts": ["grade", "date"],
    "date": "short",
    "style": "classic",
    "size": "default",
    "theme": "dark"
  },
  "preset": "grade-date",
  "imageUrl": "https://vulnradar.dev/api/badge/9d2f6b1c",
  "reportUrl": "https://vulnradar.dev/shared/9d2f6b1c",
  "createdAt": "2026-12-25T17:20:00.000Z"
}
```

- **Body parameters:**
  - `url` (string) required: The address of a site you have scanned.

- **Notes:**
  - Embed imageUrl and link it to reportUrl. The badge follows your newest public scan of the site: with only private scans it has nothing to show.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: You have no finished scan of this address.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `PATCH /badges/{token}`: Change a badge
Send scope or options, one at a time. The embed does not change: the image shows the new look within five minutes. A look of your own needs a plan with the badge builder and is a 403 without it; scope and options: null work on every plan.

- **Auth:** An API key with badge:write, or a signed-in session
- **Request body:**
```json
{}
```

- **Response (200):**
```json
{
  "token": "9d2f6b1c",
  "url": "https://example.com/",
  "scope": "user",
  "options": {
    "v": 1,
    "label": "secured",
    "parts": ["grade", "date"],
    "date": "short",
    "style": "classic",
    "size": "default",
    "theme": "dark"
  },
  "preset": "grade-date",
  "imageUrl": "https://vulnradar.dev/api/badge/9d2f6b1c",
  "reportUrl": "https://vulnradar.dev/shared/9d2f6b1c",
  "createdAt": "2026-12-25T17:20:00.000Z"
}
```

- **Path parameters:**
  - `token` (string) required: The badge's token, the last part of its image address.

- **Body parameters:**
  - `scope` (user | global): Whose scans it follows: user is only yours, global is anyone's newest public scan of the site.
  - `options` (object): The whole look, not only what changes. Null goes back to the original badge.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: No such badge, or it is not yours.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `DELETE /badges/{token}`: Turn a badge off
The image stops showing a result everywhere it is embedded. No scan is deleted.

- **Auth:** An API key with badge:write, or a signed-in session
- **Response (200):**
```json
{
  "success": true,
  "message": "Badge turned off."
}
```

- **Path parameters:**
  - `token` (string) required: The badge's token, the last part of its image address.

- **Notes:**
  - Every page that embeds it shows an expired badge from then on, and making the badge again gives it a new address.

- **Errors:**
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: No such badge, or it is not yours.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /schedules`: List your scheduled scans
Your own schedules and the ones your teams share with you, newest first. owned tells them apart.

- **Auth:** An API key with schedule:read, or a signed-in session
- **Response (200):**
```json
{
  "schedules": [
    {
  "id": 42,
  "url": "https://example.com",
  "active": true,
  "frequency": "daily",
  "preferredHourUtc": 9,
  "preferredDayOfWeek": 1,
  "preferredDayOfMonth": 1,
  "isPublic": true,
  "mode": "quick",
  "scanners": null,
  "portScan": false,
  "captureScreenshot": false,
  "keepLatestOnly": true,
  "aiReview": false,
  "owned": true,
  "lastRunAt": "2026-12-25T09:00:12.000Z",
  "nextRunAt": "2026-12-26T09:00:12.000Z",
  "lastOutcome": "scanned",
  "lastOutcomeReason": null,
  "createdAt": "2026-12-20T17:20:00.000Z"
}
  ]
}
```

- **Errors:**
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /schedules`: Make a scheduled scan
A scan that runs by itself, weekly and private unless you say otherwise. A site has one running schedule: asking again answers 200 with the one it has, unchanged. Each run spends a daily scan, or one per page when mode is deep. The plan caps how many schedules you hold and how often they run, and a cap is a 400. keepLatestOnly deletes scans, so it also needs scan:delete. aiReview spends your AI allowance, so it also needs scan:write.

- **Auth:** An API key with schedule:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://example.com"
}
```

- **Response (200):**
```json
{
  "id": 42,
  "url": "https://example.com",
  "active": true,
  "frequency": "daily",
  "preferredHourUtc": 9,
  "preferredDayOfWeek": 1,
  "preferredDayOfMonth": 1,
  "isPublic": true,
  "mode": "quick",
  "scanners": null,
  "portScan": false,
  "captureScreenshot": false,
  "keepLatestOnly": true,
  "aiReview": false,
  "owned": true,
  "lastRunAt": "2026-12-25T09:00:12.000Z",
  "nextRunAt": "2026-12-26T09:00:12.000Z",
  "lastOutcome": "scanned",
  "lastOutcomeReason": null,
  "createdAt": "2026-12-20T17:20:00.000Z"
}
```

- **Body parameters:**
  - `url` (string) required: An http or https URL.
  - `frequency` (hourly | 6hourly | daily | weekly | monthly): How often it runs.
  - `preferredHourUtc` (integer): The hour it runs, in UTC. An hourly schedule ignores it.
  - `preferredDayOfWeek` (integer): For a weekly schedule: 0 is Sunday.
  - `preferredDayOfMonth` (integer): For a monthly schedule.
  - `isPublic` (boolean): Whether its results are public. A badge only follows public ones.
  - `mode` (quick | deep): quick is the start page, deep crawls the site.
  - `scanners` (string[]): The scanner categories to run. Null is all of them.
  - `portScan` (boolean): Only for a domain you have verified.
  - `captureScreenshot` (boolean): 
  - `keepLatestOnly` (boolean): After each run that works, delete this site's older scheduled results. Scans you started and scans with a share link stay.
  - `aiReview` (boolean): After each run that works, check the findings with AI and write a summary. It uses your AI allowance and then your AI credits, or your own AI key.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `PATCH /schedules/{scheduleId}`: Change, pause or resume a schedule
Send only the fields to change. active: false pauses it and true resumes it, at the next time it was due to run. A teammate who may run scans can change when it runs; what it scans is the owner's.

- **Auth:** An API key with schedule:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://example.com"
}
```

- **Response (200):**
```json
{
  "id": 42,
  "url": "https://example.com",
  "active": true,
  "frequency": "daily",
  "preferredHourUtc": 9,
  "preferredDayOfWeek": 1,
  "preferredDayOfMonth": 1,
  "isPublic": true,
  "mode": "quick",
  "scanners": null,
  "portScan": false,
  "captureScreenshot": false,
  "keepLatestOnly": true,
  "aiReview": false,
  "owned": true,
  "lastRunAt": "2026-12-25T09:00:12.000Z",
  "nextRunAt": "2026-12-26T09:00:12.000Z",
  "lastOutcome": "scanned",
  "lastOutcomeReason": null,
  "createdAt": "2026-12-20T17:20:00.000Z"
}
```

- **Path parameters:**
  - `scheduleId` (integer) required: The schedule's id.

- **Body parameters:**
  - `active` (boolean): False pauses, true resumes.
  - `url` (string): An http or https URL.
  - `frequency` (hourly | 6hourly | daily | weekly | monthly): How often it runs.
  - `preferredHourUtc` (integer): The hour it runs, in UTC. An hourly schedule ignores it.
  - `preferredDayOfWeek` (integer): For a weekly schedule: 0 is Sunday.
  - `preferredDayOfMonth` (integer): For a monthly schedule.
  - `isPublic` (boolean): Whether its results are public. A badge only follows public ones.
  - `mode` (quick | deep): quick is the start page, deep crawls the site.
  - `scanners` (string[]): The scanner categories to run. Null is all of them.
  - `portScan` (boolean): Only for a domain you have verified.
  - `captureScreenshot` (boolean): 
  - `keepLatestOnly` (boolean): After each run that works, delete this site's older scheduled results. Scans you started and scans with a share link stay.
  - `aiReview` (boolean): After each run that works, check the findings with AI and write a summary. It uses your AI allowance and then your AI credits, or your own AI key.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: No such schedule, or not one you may see.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `DELETE /schedules/{scheduleId}`: Delete a schedule
It stops running. The scans it made stay.

- **Auth:** An API key with schedule:write, or a signed-in session
- **Response (200):**
```json
{
  "success": true,
  "message": "Schedule deleted."
}
```

- **Path parameters:**
  - `scheduleId` (integer) required: The schedule's id.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: No such schedule, or not one you may see.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /webhooks`: List your webhooks
Your own webhooks and the ones your teams share with you, newest first. The address is never in an answer, only its host: on Discord and Slack the address is what lets anyone post there.

- **Auth:** An API key with webhook:read, or a signed-in session
- **Response (200):**
```json
{
  "webhooks": [
    {
  "id": 7,
  "type": "generic",
  "urlHost": "example.com",
  "active": true,
  "name": "Deploy bot",
  "events": ["scan.completed", "scan.regressed"],
  "minSeverity": "high",
  "owned": true,
  "consecutiveFailures": 0,
  "lastFailureAt": null,
  "pausedBySystem": false,
  "createdAt": "2026-12-26T09:00:00.000Z"
}
  ]
}
```

- **Errors:**
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /webhooks`: Make a webhook
An address told about every finished scan. It has to be a public https one. The type is read from the address unless you name it, and Discord, Slack and Teams need a plan with chat alerts. secret signs every delivery and is in this answer only: a new one is made on the website. The plan caps how many you can have, and the account gets a mail. Its deliveries say what your scans found, so it also needs scan:read.

- **Auth:** An API key with webhook:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://example.com/hooks/vulnradar"
}
```

- **Response (201):**
```json
{
  "id": 7,
  "type": "generic",
  "urlHost": "example.com",
  "active": true,
  "name": "Deploy bot",
  "events": ["scan.completed", "scan.regressed"],
  "minSeverity": "high",
  "owned": true,
  "consecutiveFailures": 0,
  "lastFailureAt": null,
  "pausedBySystem": false,
  "createdAt": "2026-12-26T09:00:00.000Z",
  "secret": "shown once, 64 characters"
}
```

- **Body parameters:**
  - `url` (string) required: A public https address.
  - `type` (auto | discord | slack | teams | generic): auto, or left out, reads it from the url sent with it.
  - `name` (string): What it is called in your list.
  - `events` (scan.completed | scan.regressed[]): What it is told about.
  - `minSeverity` (critical | high | medium | low | info | null): Only scans with a finding this severe or worse. Null is every scan.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `PATCH /webhooks/{webhookId}`: Change, pause or resume a webhook
Send only the fields to change. active: false pauses it, and true resumes it with a clean failure count. A teammate who may edit it can pause, rename and filter it; where it sends is the owner's. A new address, a new type or a pause mails the owner, and a new address also needs scan:read.

- **Auth:** An API key with webhook:write, or a signed-in session
- **Request body:**
```json
{
  "url": "https://example.com/hooks/vulnradar"
}
```

- **Response (200):**
```json
{
  "id": 7,
  "type": "generic",
  "urlHost": "example.com",
  "active": true,
  "name": "Deploy bot",
  "events": ["scan.completed", "scan.regressed"],
  "minSeverity": "high",
  "owned": true,
  "consecutiveFailures": 0,
  "lastFailureAt": null,
  "pausedBySystem": false,
  "createdAt": "2026-12-26T09:00:00.000Z"
}
```

- **Path parameters:**
  - `webhookId` (integer) required: The webhook's id.

- **Body parameters:**
  - `active` (boolean): False pauses, true resumes.
  - `url` (string): A public https address.
  - `type` (auto | discord | slack | teams | generic): auto, or left out, reads it from the url sent with it.
  - `name` (string): What it is called in your list.
  - `events` (scan.completed | scan.regressed[]): What it is told about.
  - `minSeverity` (critical | high | medium | low | info | null): Only scans with a finding this severe or worse. Null is every scan.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: No such webhook, or not one you may see.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `DELETE /webhooks/{webhookId}`: Delete a webhook
Nothing more is sent to it, and its delivery log goes with it.

- **Auth:** An API key with webhook:write, or a signed-in session
- **Response (200):**
```json
{
  "success": true,
  "message": "Webhook deleted."
}
```

- **Path parameters:**
  - `webhookId` (integer) required: The webhook's id.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: No such webhook, or not one you may see.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /webhooks/{webhookId}/deliveries`: See what a webhook sent
Its last 50 attempts, newest first, with the status the address answered. What was sent, and the text of the answer, are not in it.

- **Auth:** An API key with webhook:read, or a signed-in session
- **Response (200):**
```json
{
  "deliveries": [
    {
      "id": 912,
      "event": "scan.completed",
      "httpStatus": 200,
      "attemptedAt": "2026-12-26T09:01:12.000Z"
    }
  ]
}
```

- **Path parameters:**
  - `webhookId` (integer) required: The webhook's id.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: No such webhook, or not one you may see.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /domains`: List your domains
Your own domains and the ones your teams share with you, newest first. usableForScanning says whether you may run active probes and port scans on it.

- **Auth:** An API key with domain:read, or a signed-in session
- **Response (200):**
```json
{
  "domains": [
    {
  "id": 7,
  "domain": "example.com",
  "status": "pending",
  "owned": true,
  "usableForScanning": false,
  "verificationRecordName": "_vulnradar-verify.example.com",
  "verificationRecordValue": "vulnradar-verify=4f1c...",
  "verifiedAt": null,
  "lastCheckedAt": null,
  "lastCheckError": null,
  "createdAt": "2026-12-20T17:20:00.000Z"
}
  ]
}
```

- **Errors:**
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /domains`: Add a domain
It starts pending. Publish the TXT record in the answer, then check it. Asking again for a domain you have answers 200 with the one it has. Your plan caps how many domains you hold, and that cap is a 400. Removing a domain, sharing it with a team and blocking scans of it stay on the website.

- **Auth:** An API key with domain:write, or a signed-in session
- **Request body:**
```json
{
  "domain": "example.com"
}
```

- **Response (200):**
```json
{
  "id": 7,
  "domain": "example.com",
  "status": "pending",
  "owned": true,
  "usableForScanning": false,
  "verificationRecordName": "_vulnradar-verify.example.com",
  "verificationRecordValue": "vulnradar-verify=4f1c...",
  "verifiedAt": null,
  "lastCheckedAt": null,
  "lastCheckError": null,
  "createdAt": "2026-12-20T17:20:00.000Z"
}
```

- **Body parameters:**
  - `domain` (string) required: A domain or a subdomain. A URL is read as its host. A domain covers its subdomains.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /domains/{domainId}/verify`: Check a domain's DNS record
Looks the TXT record up now and answers what it found. A record that is missing or wrong is a 200 with verified: false and the reason in error, and a domain that was verified stops being so. When DNS does not answer it is a 503 and nothing changes.

- **Auth:** An API key with domain:write, or a signed-in session
- **Response (200):**
```json
{
  "verified": true,
  "status": "verified",
  "error": null
}
```

- **Path parameters:**
  - `domainId` (integer) required: The domain's id.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `404`: No such domain, or not one you may see.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /auth/me`: Identify the API key
Who the key belongs to, the key itself and its scopes, and where the account stands on its daily scans and on the key's request budget. Any valid key may call it, and it does not spend the request budget, so it is the check to run before anything else. The quota figures are cached briefly per key and can lag a moment behind. quota is left out when it could not be read; everything else is still answered. Limited per key: a 429 here is that limit, never a sign the key stopped working.

- **Auth:** An API key with any scope
- **Response (200):**
```json
{
  "userId": 42,
  "email": "dev@localhost",
  "name": "Dev",
  "plan": "free",
  "role": "user",
  "totpEnabled": false,
  "twoFactorMethod": null,
  "avatarUrl": null,
  "scansPrivateByDefault": true,
  "bulkScanUrls": 5,
  "key": { "id": 7, "name": "CI", "scopes": ["scan:read", "scan:write"] },
  "quota": {
    "scans": { "limit": 20, "used": 1, "remaining": 19, "resetsAt": "2026-12-09T00:00:00.000Z" },
    "requests": { "limit": 100, "used": 1, "remaining": 99, "resetsAt": "2026-12-09T09:30:00.000Z" }
  }
}
```

- **Notes:**
  - Run it first. It does not spend the key's request budget, so it is the cheap way to check a key and read its scopes. A session cookie alone is a 401.
  - null in limit, remaining or bulkScanUrls means unlimited. quota is left out when it could not be read, and the figures can lag a moment behind. This call is limited per key, and a 429 here is that limit, never a sign the key stopped working.

- **Errors:**
  - `401`: No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /finding-types`: List finding types
Every check the engine can report: id, type, title, category, severity and description, with per-category counts. Read the count from the answer rather than hardcoding it. The same body is served at /api/v3/finding-types until API v3 is retired. Limited per address; every answer says how much is left in RateLimit and RateLimit-Policy.

- **Auth:** None. Anyone can call it.
- **Response (200):**
```json
{
  "success": true,
  "count": 1156,
  "categories": {
    "headers": 156,
    "ssl": 14,
    "tls": 31
  },
  "data": [
    {
      "id": "hsts-missing",
      "type": "combined",
      "title": "Missing HTTP Strict Transport Security (HSTS)",
      "category": "headers",
      "severity": "medium",
      "description": "The server does not send the Strict-Transport-Security header, which tells browsers to only connect via HTTPS."
    },
    {
      "id": "csp-missing",
      "type": "header-missing",
      "title": "Missing Content Security Policy (CSP)",
      "category": "headers",
      "severity": "medium",
      "description": "No Content-Security-Policy header was found. CSP helps prevent cross-site scripting (XSS) and data injection attacks."
    }
  ]
}
```

- **Notes:**
  - Read count from the answer instead of typing a number. The example is cut to two entries. Entries for live probes carry idPrefix, and a write-up no scan reports under its own id carries emitted: false and emittedAs.
  - Split a finding's id on the last -- to get the check id this list holds. The same answer is served at the v3 address until v3 is retired.

- **Errors:**
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /billing/plan-limits`: List plan limits
What each plan includes, by plan id: daily scans, API requests, keys, teams, schedules and the rest. null means unlimited and 0 means the plan does not include it. These are the plans' own numbers, so read quota from GET /auth/me for what one account has left. A server with billing switched off applies none of them. Limited per address; every answer says how much is left in RateLimit and RateLimit-Policy.

- **Auth:** None. Anyone can call it.
- **Response (200):**
```json
{
  "plans": {
    "pro": {
      "dailyScans": 200,
      "apiKeys": 10,
      "apiRequestsPerDay": 5000,
      "teams": 0,
      "teamMembers": 1,
      "webhooks": 5,
      "scheduledScans": 10,
      "bulkScanUrls": 25,
      "crawlPages": 100,
      "githubReviewTokensPerWindow": 1000000,
      "aiTokensPerWindow": 2000000,
      "browserbaseMinutesPerMonth": 60,
      "concurrentScans": 3,
      "scheduleMinIntervalHours": 24,
      "verifiedDomains": 10,
      "historyRetentionDays": 730
    }
  }
}
```

- **Notes:**
  - No key needed. The example is cut to one plan. null means unlimited and 0 means the plan does not include it. For what your own account has left, read quota from GET /auth/me.

- **Errors:**
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `POST /demo-scan`: Run a demo scan
A quick anonymous scan of one page, the one the landing page runs. Nothing is stored, and the answer arrives in the response rather than by polling. The budget is small and per visitor: remaining and limit in the answer say how much of it is left.

- **Auth:** None. Anyone can call it.
- **Request body:**
```json
{
  "url": "https://example.com"
}
```

- **Response (200):**
```json
{
  "url": "https://example.com",
  "scannedAt": "2026-12-08T10:14:03.000Z",
  "duration": 1930,
  "findings": [
    {
        "id": "hsts-missing--v03177",
        "title": "Missing HTTP Strict Transport Security (HSTS)",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
        "fixSteps": ["Add Strict-Transport-Security to every HTTPS response."]
      }
  ],
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
  "remaining": 4,
  "limit": 5
}
```

- **Body parameters:**
  - `url` (string) required: An http or https URL.

- **Notes:**
  - The landing page's scan. Nothing is stored and the answer comes in the response, so there is no id to poll. The budget is small and per visitor: remaining and limit say how much is left. A target that could not be fetched is a 422.

- **Errors:**
  - `400`: The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.
  - `403`: The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).
  - `422`: The target could not be fetched.
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /openapi.json`: Get this document
The OpenAPI 3.1 description of API v4, this document. The v3 one, at /api/v3/openapi.json, retires with API v3.

- **Auth:** None. Anyone can call it.
- **Response (200):**
```json
{
  "openapi": "3.1.0",
  "info": { "title": "VulnRadar API", "version": "4.0.0" },
  "servers": [{ "url": "/api/v4" }],
  "paths": {}
}
```

- **Notes:**
  - The answer is cut short here. It is the document this page is built from, and the one to import into Postman, Insomnia or Bruno.

- **Errors:**
  - `500`: INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.
  - `503`: SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.

#### `GET /api/health/ready`: Readiness check
Whether this deployment can serve traffic: the database answers and its schema is ready. 200 when it can and 503 when it cannot, so an orchestrator can act on the status alone. This URL keeps working whatever API version is current.

- **Auth:** None. Anyone can call it.
- **Response (200):**
```json
{ "status": "ok" }
```

- **Notes:**
  - 200 when the database answers and its schema is ready, 503 when it is not, so an orchestrator can act on the status alone. This address is permanent: it keeps answering whatever API version is current.

- **Errors:**
  - `503`: Not ready (status: degraded or unhealthy)

#### `GET /api/health`: API versions and client releases
Which API versions this server speaks, the retirement date of any that is deprecated, and the current and minimum release of each first-party client, for a client deciding whether to warn its user. It never tells a client to switch API version. This URL keeps working whatever API version is current.

- **Auth:** None. Anyone can call it.
- **Response (200):**
```json
{
  "status": "ok",
  "api": { "current": "v4", "supported": ["v3", "v4"], "deprecated": [] },
  "clients": {
    "python-sdk": {
      "minimum": "3.0.0b1",
      "latest": "4.2.1"
    },
    "cli": {
      "minimum": "0.3.0",
      "latest": "0.4.2"
    },
    "extension": {
      "minimum": "0.2.5",
      "latest": "0.3.2"
    }
  }
}
```

- **Notes:**
  - For a client deciding whether to warn its user: which versions this server speaks, when a deprecated one retires, and the current and minimum release of each first-party client. It never tells a client to switch versions. This address is permanent.

- **Errors:**
  - `429`: A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.

### Headings
- Getting a key
- Severity
- Category
- Try these calls in your browser

### Notes
- API v3 still answers, with Deprecation and Sunset headers on the routes that moved, and stops on 2027-06-24. The permanent URLs are not part of that, but their old v3 addresses are: what moved . Move to v4 before then: the migration guide lists every difference, and versioning has the dates.
- The cards on this page and the OpenAPI document are the supported integrator surface. Every answer links the document in a Link header with rel="service-desc". Every other route is the web app's back end: unversioned, unsupported, and free to change in any release. The old cards for those routes are listed under Moved to internal .
- Every operation lives under https://app-url.invalid/api/v4. This deployment answers ["v3","v4"] , and an additive change to v4 never breaks a client: ignore fields you do not know. Coming from v3? See Migrating to v4 . New here? Start with the API quickstart .
- Authentication is a Bearer API key prefixed vr_live_. Quota is counted per key, so read Rate Limits before you wire this into CI, and API Errors for what to retry.
- The API sends no CORS headers and answers no preflight request, so call it from a server, a script or CI, not from a page on another site. A call that carries a key and an Origin header from another site is refused with CSRF_REJECTED.
- POST /scan, POST /scan/crawl and POST /scan/bulk each spend daily scans, and a timeout does not tell you whether the server accepted the call. Do not retry them blind: look for the URL in GET /history first, and start again only if it is not there. Reads and cancels are safe to repeat.
- Each plan caps how many active keys you can hold. Keep them out of version control, and rotate one at Profile > Developer > API keys: the old secret stops working at once, and the key keeps its id, name, scopes and today's usage. Rotating, revoking and binding a key to a network are done in the app, not over the API.
- scan:write starts and cancels scans, scan:read reads history, status and reports, and scan:delete deletes scans. badge:read lists your badges and badge:write makes, changes and turns them off, and schedule:read and schedule:write do the same for scheduled scans. share:write makes and removes share links, and tag:write adds and removes tags. finding:write sets what you did about a finding. domain:read lists your domains and domain:write adds one and checks its DNS record. webhook:read lists your webhooks and what they sent, and webhook:write makes, changes and deletes them.
- A new key has only the first two until you tick more, and a key you already have never gains one by itself. Each card names the one it needs. A call without it is a 403 with SCOPE_MISSING. Call GET /auth/me to see what a key may do.
- A scan's findings are the same objects in a status result, a history read, a report and a verify answer. One fully populated finding:
- The id is <checkId>--<hash>. The hash follows the URL the check ran on, so one check has a different id on every page. To get the check id, split on the last -- and look the part before it up in the list GET /finding-types returns. Join and deduplicate on the check id, and use the whole id only for one check on one URL.
- critical , high , medium , low , info , most serious first. A summary counts one of each.
- headers , ssl , tls , content , cookies , configuration , information-disclosure , dns , email , api , code , secrets-extended , vibe-code , client-side , supply-chain , host-validation , reputation , active-probes .
- A scan of an API also carries apiQuality beside its findings: the API quality report, with a grade of its own from A to F, a score out of 100, and one entry for each of its 14 items with a status, the evidence and the fix. It never changes siteGrade, dangerScore, the badge or a CI gate, and it is absent on any target that is not an API. How it is worked out is in API quality .
- The API Playground loads the same document and sends real requests: pick an operation, paste a key, and read the live answer. Your key stays in the browser and is never stored.
- Every error is the same object: { error, code, requestId, details? }. Branch on code, never on the sentence, and treat a code you do not know as the generic one for its status. The full list is on API Errors , and the numbers behind each limit are on Rate Limits .
- Everything the web app calls for itself, such as sign-in, API keys, domains, webhooks, teams, billing and settings, lives under /api/internal. Those routes carry no contract: they can change shape or disappear in any release without notice, and nothing on this page covers them. Do the same things in the app, or with an operation above where one exists: badges, schedules and domains have their own. If you need another, ask on the issue tracker. A link to one of these routes still lands on its line below, and the list goes when the internal aliases do.

### Code examples
```http
Authorization: Bearer YOUR_API_KEY_HERE
```

```json
{
  "id": "hsts-missing--v03177",
  "title": "Missing HTTP Strict Transport Security (HSTS)",
  "severity": "medium",
  "category": "headers",
  "description": "The page does not tell browsers to use HTTPS only.",
  "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
  "riskImpact": "A visitor on a hostile network can be moved to plain HTTP before the first secure request.",
  "explanation": "HSTS makes a browser refuse plain HTTP for your domain for a set time. Without it, the first request of every visit can be intercepted.",
  "fixSteps": [
    "Add Strict-Transport-Security to every HTTPS response.",
    "Set max-age to at least 31536000."
  ],
  "codeExamples": [
    {
      "label": "nginx",
      "language": "nginx",
      "code": "add_header Strict-Transport-Security \"max-age=31536000; includeSubDomains\" always;"
    }
  ],
  "references": ["https://developer.mozilla.org/docs/Web/HTTP/Headers/Strict-Transport-Security"],
  "cwe": "CWE-319",
  "owasp": "A02:2021",
  "confidence": 95,
  "detectionMethod": "HTTP header presence check",
  "evidenceExcerpts": [
    { "label": "Response headers", "value": "server: nginx; content-type: text/html" }
  ],
  "cvssVector": "CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:L/A:N",
  "cvssScore": 4.2
}
```

## API Errors
Route: /docs/api/errors

Every error code the VulnRadar API can return, the status it travels with, whether to retry, and what to do about it. The table is generated from the same list the server checks, so it cannot list a code the API does not send.

### Sections
- **Overview** (`#overview`)
- **The error body** (`#envelope`)
- **What to retry** (`#handling`)
- **Error codes** (`#codes`)

### Callouts
> **INFO: A spent quota is not a fault**
> DAILY_LIMIT and API_QUOTA_EXCEEDED mean a budget is used up, and retrying every few seconds until it resets only makes noise. Stop the batch, and resume after the time in Retry-After.

### Tables
**Table: Every error code, its HTTP status, whether to retry, where it comes from and what to do**

| Code | Status | Retry | Raised by | What it means and what to do |
|---|---|---|---|---|
| INVALID_REQUEST | 400, 422 | No | Any route that reads a body or a query | The body, query or parameters are malformed or fail validation. Validation problems are listed in details. Fix the request. Each problem is listed in details, so read it instead of guessing. |
| INVALID_ID | 400 | No | Routes with a scan id in the path | A path id is not a 32 character hex scan id. Send the 32 character hex id the scan call returned. |
| UNAUTHENTICATED | 401 | No | Any route, before it runs | No credential was sent. Send an Authorization: Bearer header with an API key. |
| INVALID_API_KEY | 401 | No | Any route that takes a key | The API key is unknown, revoked, used from an address it is not bound to, or belongs to a disabled account. These cases share one answer on purpose, so a leaked key gets no validity oracle. Check the key is current, not revoked, and used from the address it is bound to. Make a new one if it was rotated. |
| UPGRADE_REQUIRED | 402 | No | Registered; no v4 route returns it yet | The feature needs a paid plan. Move to a plan that has it, or leave it out. |
| BROWSER_QUOTA_EXHAUSTED | 402 | No | Registered; no v4 route returns it yet | The browser session quota is used up. Wait for next month, or buy more minutes. |
| FORBIDDEN | 403 | No | Any route | The caller is not allowed to do this. The account may not do this. Retrying with the same credentials gives the same answer. |
| SCOPE_MISSING | 403 | No | Routes that need a scope | The API key lacks the scope this operation needs. Create a key with the scope the operation names, or add the scope to the key. |
| TERMS_ACCEPTANCE_REQUIRED | 403 | No | Any route that takes a key | The account has not accepted the current terms. Sign in to the web app and accept the current terms once. |
| CSRF_REJECTED | 403 | No | Writes made with a session cookie, before the route runs | The request failed the Origin check that protects state-changing calls. Send the request from the page that owns the session, or use a key. A script calling with a key and no Origin header is not checked. |
| BLOCKED | 403 | No | Scan creation | The target may not be scanned. details.reason says why. The target is not allowed. details.reason says why, and details.reasonCode names the kind of rule: BLOCKED_BY_OWNER, BLOCKED_BY_ADMIN, NOT_ON_ALLOWLIST or RULES_UNAVAILABLE. Do not retry the same target, except after RULES_UNAVAILABLE, which clears on its own. A refused row of a bulk scan carries the same reasonCode beside its code. |
| DOMAIN_NOT_VERIFIED | 403 | No | Scans that ask for active probes or a port scan | The operation needs a domain the account has verified. Verify the domain on the Attack surface page, or drop the option that needs it. |
| CRAWL_PAGE_LIMIT | 403 | No | Crawl scans | The crawl asks for more pages than the plan allows. Ask for fewer pages, or move to a plan that allows more. |
| NOT_FOUND | 404 | No | Any unknown path or resource | No such path or resource. Check the path and the id. |
| SCAN_NOT_FOUND | 404 | No | Routes that read, change or cancel one scan | No scan with this id belongs to the caller. The id is wrong, or the scan belongs to another account. The two look the same on purpose. |
| NOT_IN_V4 | 404 | No | A path under /api/v4 that v4 does not have | The path is not part of the v4 API. Dashboard routes are not part of the API. Check the path against the API reference. |
| UNSUPPORTED_API_VERSION | 404 | No | A version segment this instance does not serve | The API version in the path is not served by this instance. Use a version the instance serves. GET /api/version lists them in api.supported. |
| METHOD_NOT_ALLOWED | 405 | No | Any route | The path exists, but not for this HTTP method. The path exists for another HTTP method. |
| CONFLICT | 409 | No | Routes that change a resource | The request conflicts with the current state of the resource. Read the resource again, then send the change against what is there. |
| SCAN_NOT_CANCELLABLE | 409 | No | Cancelling a scan | The scan has already finished, so it cannot be cancelled. The scan already finished. Read its result instead. |
| API_VERSION_SUNSET | 410 | No | Retired versions, when the operator turned the switch on | This API version has been retired on this instance. Move the client to the current version. |
| PAYLOAD_TOO_LARGE | 413 | No | Any route that takes a body, before it runs | The request body is over the size limit. Send a smaller body. |
| AUTH_FAILED | 422 | No | Authenticated scans | The authenticated scan could not log in with the details given. The login did not work with the details given. Test them in a browser, then send corrected ones. |
| DAILY_LIMIT | 429 | Yes, after Retry-After | Scan creation: single, crawl, bulk and authenticated | The plan's daily scan quota is used up. The plan's scans for the day are used. Wait until the reset in details.resetsAt, which is 00:00 UTC, or upgrade. |
| API_QUOTA_EXCEEDED | 429 | Yes, after Retry-After | Routes that spend the key's request budget | The API key's request budget is used up. The key's 24 hour budget is used. Wait for Retry-After, or spread calls across keys. |
| CONCURRENT_SCAN_LIMIT | 429 | Yes, after Retry-After (10 seconds) | Scan creation | Too many scans are already running for this account. Too many of your scans are running. Poll the running ones and start the next when one finishes. |
| TARGET_RATE_LIMIT | 429 | Yes, after Retry-After | Scan creation | This target was scanned too often in a short time. This domain was scanned too often in the last hour, by anyone. Wait, or verify the domain to lift it. |
| BULK_RATE_LIMIT | 429 | Yes, after Retry-After | Bulk scan | Too many bulk submissions in a short time. Too many batches in an hour. Send fewer, larger batches. |
| RATE_LIMITED | 429 | Yes, after Retry-After | Routes with a burst limit | Too many requests in a short time. Slow down and wait for Retry-After. |
| INTERNAL_ERROR | 500 | Yes, with backoff | Any route | Something failed on the server. Retry a few times on a growing delay. If it keeps failing, report the requestId. |
| SERVICE_PAUSED | 503 | Yes, after Retry-After (300 seconds) | Scan creation, and every route during maintenance | The service is paused for maintenance, or scanning is paused by an operator. An operator paused the service. Wait for Retry-After. |
| SERVICE_UNAVAILABLE | 503 | Yes, with backoff | Routes that need a dependency that is down | A dependency is unavailable. Retry later. Retry on a growing delay, and honour Retry-After when it is sent. |

### Notes
- A failed call answers with a non-2xx status and a JSON body that always has a human message and a machine code. Branch on the code, not on the message: messages are written for people and get reworded, the codes are a closed list that only grows.
- These codes are the v4 contract, and they are also what the edge sends when it refuses a request before any route runs (a body over the size limit, a cross-origin write, an unknown path). A scan that was accepted and then failed is not an error response: it is a 200 whose scan has status: "failed". Routes the web app owns keep their own bodies and are not covered here.
- Every 401 carries WWW-Authenticate: Bearer realm="VulnRadar" .
- Almost nothing is worth retrying as it stands: a 4xx means the request or the account has to change first. The exceptions are the limits and the two 503 codes, and each of them says how long to wait. The Rate Limits page has the numbers behind each limit and a backoff sample that honours Retry-After.
- DAILY_LIMIT and API_QUOTA_EXCEEDED mean a budget is used up, and retrying every few seconds until it resets only makes noise. Stop the batch, and resume after the time in Retry-After.

### Code examples
```http
HTTP/1.1 429 Too Many Requests
Retry-After: 43200
X-Request-Id: 7f3c9a1e2b4d

{
  "error": "Daily scan limit reached.",
  "code": "DAILY_LIMIT",
  "requestId": "7f3c9a1e2b4d",
  "details": {
    "limit": 150,
    "used": 150,
    "remaining": 0,
    "resetsAt": "2026-11-01T00:00:00.000Z"
  }
}
```

## API Versioning
Route: /docs/api/versioning

How the VulnRadar API changes without breaking you: what a version promises, how long each one is supported, how to stay on one, which addresses moved out of /api/v3, and which URLs never move.

### Sections
- **The compatibility promise** (`#promise`)
- **Support windows** (`#windows`)
- **Pinning a version** (`#pinning`)
- **The enforcement switch** (`#enforcement`)
- **Addresses that moved out of /api/v3** (`#moved`)
- **What permanent means** (`#permanent`)
- **Next** (`#next`)

### Callouts
> **WARNING: Scheduled brownouts**
> On an instance that enforces the Sunset, v3 answers 410 during these windows, so a caller finds out before the real date: .

### Tables
**Table: What changes inside a version, what needs a new one, and what you do about each**

| Kind of change | What it covers | What your client does |
|---|---|---|
| Within a version | A new endpoint. A new optional request field or query parameter. A new key in a response object. A new error code. | Ignore keys you do not know. Treat a code you do not know as the generic code of its HTTP status. |
| Needs a new version | Removing or renaming an endpoint, a field or a parameter. Changing what a field means or its type. Changing a status code, the credential an operation takes, or the shape of an error. | Nothing, until you choose to move. The old version keeps answering for its window. |
| Applies to every version at once | Who may do something: key scopes, terms acceptance, ownership, quotas, which targets may be scanned. | A tightened gate is announced in the release notes, not given a window. A rule one version lacks is a rule nobody has. |

**Table: Each API version, its status and how long it is supported**

| Version | Status | Deprecated on | Support ends |
|---|---|---|---|
| /api/v4 | Current | Not deprecated | Supported until a successor exists, then for at least 6 months after that successor launches. |
| /api/v3 | Deprecated | 2026-12-24 | Sunset on 2027-06-24, 6 calendar months after it was deprecated. |

**Table: The headers a deprecated version sends**

| Header | What it says |
|---|---|
| Deprecation | The moment the version was deprecated, as a Unix timestamp with a leading @. |
| Sunset | The date after which this instance may refuse the version, as an HTTP date. |
| Link | Two of them: rel="deprecation" points at the migration guide , and rel="successor-version" names the same operation on v4 with your path parameters kept. |

**Table: The 12 URLs that never move**

| URL | What it is for |
|---|---|
| /api/health/ready | Readiness for load balancers and containers: 200 or 503. |
| /api/webhooks/stripe | The endpoint registered with Stripe. |
| /api/account/unsubscribe | The unsubscribe link in the mail we send. |
| /api/auth/discord/callback | The Discord connect redirect address, registered with Discord. |
| /api/auth/oauth/:provider/callback | The sign-in redirect address registered with each sign-in provider. |
| /api/auth/staff-oidc/callback | The redirect address registered with a staff single sign-on provider. |
| /api/whoami-ip | The address the server sees you coming from. |
| /api/avatar/:userId | Avatar image addresses saved in profiles. |
| /api/badge/:token | Badge images embedded in READMEs and pages. |
| /api/version | The API versions this server answers. |
| /api/security-txt | Served at the well-known security.txt address. |
| /api/health | The API versions in service, the retirement date of v3 and the current client releases. |

**Table: The 10 addresses that moved out of /api/v3**

| Old address | New address | What you change |
|---|---|---|
| /api/v3/health | /api/health/ready | Your own health check, if you wrote one. The image and compose file already use the new one. |
| /api/v3/webhooks/stripe | /api/webhooks/stripe | The endpoint URL in the Stripe dashboard. The signing secret stays the same. |
| /api/v3/account/unsubscribe | /api/account/unsubscribe | Nothing. Mail sent from 4.0.0 on carries the new link, and older mail keeps working until v3 retires. |
| /api/v3/auth/discord/callback | /api/auth/discord/callback | The redirect URI in the Discord developer portal. |
| /api/v3/auth/oauth/:provider/callback | /api/auth/oauth/:provider/callback | The redirect URI in the GitHub OAuth app and the Discord developer portal. |
| /api/v3/auth/staff-oidc/callback | /api/auth/staff-oidc/callback | The redirect URI registered with your staff identity provider. |
| /api/v3/whoami-ip | /api/whoami-ip | NEXT_PUBLIC_IPV4_ECHO_URL, and the proxy on the IPv4-only host if it names the path. |
| /api/v3/avatar/:userId | /api/avatar/:userId | Nothing. Stored avatar addresses are rewritten when 4.0.0 first boots. |
| /api/v3/badge/:token | /api/badge/:token | The badge snippet in your README or page: copy it again from the badge builder. |
| /api/v3/openapi.json | /api/v4/openapi.json | A tool that imported the v3 document by URL: import the v4 document instead. |

### Notes
- The version is the first segment of the path: /api/v4 is the contract this documentation describes. Inside a version the API only grows, so code that works today keeps working. Anything that could break it ships as a new version.
- Routes under /api/internal belong to the web app. They carry no contract, never accept an API key, and may change in any release. Do not call them.
- v3 is supported for 6 months after v4 launches. The Sunset date is the deprecation date plus those calendar months, not a count of days, so it lands on the same day of the month. A successor to v4 gets at least 6 months, and that is a minimum: the release notes name the real date when it is announced.
- From the day v3 is deprecated, every answer from a v3 path that has a v4 equivalent carries three headers, and so do the web app routes the 3.9.1 documentation listed, which have no v4 successor to name. They are absent before that day, and they are never sent on a v4 path, a permanent URL. The old v3 addresses of the permanent URLs carry them too, with the new address as the successor.
- To read the dates without making a call that could be refused, ask GET /api/health. It is anonymous, rate limited per address, and lists a version under api.deprecated only once it has a date. The same block is in GET /api/version.
- On an instance that enforces the Sunset, v3 answers 410 during these windows, so a caller finds out before the real date: .
- There is no version header and no default version. The prefix you call is the version you get, and the server never moves your calls to another one. A client built for v3 stays on v3 until you ship one for v4.
- The Sunset date is a statement. Whether an instance acts on it is the API_V3_SUNSET_ENFORCE environment variable, and it is off unless you set it to exactly true.
- The dates are read at the edge, before any route runs, so they are constants in the build and not settings you can edit at runtime.
- Until 4.0.0 the addresses that outside systems hold lived under /api/v3, which tied them to one API version: retiring v3 would have meant keeping part of it forever, and the same again for every later version. In 4.0.0 they moved to addresses with no version in them, so no future version can move them again.
- Everything this server writes uses the new address from 4.0.0 on: the sign-in redirect it sends to GitHub, Discord and your identity provider, the Stripe endpoint it registers, unsubscribe links, avatar and badge addresses, and the health check in the image. The old address is served by the same code, so it answers exactly as before, with the same signature, state and token checks. It is never a redirect: Stripe and the sign-in providers expect the answer itself.
- It retires with v3 on 2027-06-24: until then it carries the Deprecation and Sunset headers with the new address as the successor, and on an instance that enforces the Sunset it then answers 410.
- A self-hosted server tells its operator when an outside system still calls an old address: one line in the server log an hour per address, and a row on the admin Overview while one was used in the last 30 days. The step-by-step changes for Stripe and each sign-in console are in the upgrade guide .
- Some URLs are registered or saved somewhere this server cannot reach: an OAuth console, Stripe, an email already delivered, a README badge. None of them carries an API version, so none retires with one. They carry no Deprecation or Sunset header and never answer 410, even with enforcement on.
- The catalogue of checks is a versioned operation like the rest: call GET /api/v4/finding-types. Its old address GET /api/v3/finding-types retires with the rest of v3: it carries the same three headers and answers 410 under enforcement, with the v4 address as its successor.

### Code examples
```text
{"status":"ok","api":{"current":"v4","supported":["v3","v4"],"deprecated":[{"version":"v3","sunset":"2027-06-24T00:00:00.000Z"}]},"clients":{"python-sdk":{"minimum":"3.0.0b1","latest":"4.2.1"},"cli":{"minimum":"0.3.0","latest":"0.4.2"},"extension":{"minimum":"0.2.5","latest":"0.3.2"}}}
```

## Migrating to API v4
Route: /docs/api/migrate-v4

Every difference between the v3 and v4 VulnRadar API, the path of each operation in both, and what to change in each client. v3 keeps answering while you do it.

### Sections
- **What you have to do** (`#what-to-do`)
- **Paths** (`#paths`)
- **What changed** (`#changes`)
- **Client by client** (`#clients`)
- **Addresses that moved out of /api/v3** (`#moved`)
- **What the 410 says** (`#the-410`)
- **Next** (`#next`)

### Callouts
> **INFO: Using a first-party client?**
> If you use the extension, the CLI, the Action or the GitLab template, you do not edit anything: update it. The client sections say how.

### Tables
**Table: Each operation, its method, and its path in v3 and v4**

| Operation | Method | v3 path | v4 path |
|---|---|---|---|
| auth.me | GET | /api/v3/auth/me | /api/v4/auth/me |
| demoScan.create | POST | /api/v3/demo-scan | /api/v4/demo-scan |
| findingTypes.list | GET | /api/v3/finding-types | /api/v4/finding-types |
| openapi.get | GET | /api/v3/openapi.json | /api/v4/openapi.json |
| planLimits.list | GET | /api/v3/billing/plan-limits | /api/v4/billing/plan-limits |
| history.list | GET | /api/v3/history | /api/v4/history |
| history.clear | DELETE | /api/v3/history | /api/v4/history |
| history.get | GET | /api/v3/history/:id | /api/v4/history/:id |
| history.update | PATCH | /api/v3/history/:id | /api/v4/history/:id |
| history.delete | DELETE | /api/v3/history/:id | /api/v4/history/:id |
| history.report | GET | /api/v3/history/:id/report | /api/v4/history/:id/report |
| history.summarize | POST | /api/v3/history/:id/summary | /api/v4/history/:id/summary |
| scan.create | POST | /api/v3/scan | /api/v4/scan |
| scan.createAuthenticated | POST | /api/v3/scan/authenticated | /api/v4/scan/authenticated |
| scan.createBulk | POST | /api/v3/scan/bulk | /api/v4/scan/bulk |
| scan.createCrawl | POST | /api/v3/scan/crawl | /api/v4/scan/crawl |
| scan.discoverCrawl | POST | /api/v3/scan/crawl/discover | /api/v4/scan/crawl/discover |
| scan.discover | POST | /api/v3/scan/discover | /api/v4/scan/discover |
| scan.discoverProgress | GET | /api/v3/scan/discover/progress/:requestId | /api/v4/scan/discover/progress/:requestId |
| scan.reputation | GET | /api/v3/scan/reputation | /api/v4/scan/reputation |
| scan.status | GET | /api/v3/scan/status/:id | /api/v4/scan/status/:id |
| scan.cancel | DELETE | /api/v3/scan/status/:id | /api/v4/scan/status/:id |
| scan.verify | POST | /api/v3/scan/verify | /api/v4/scan/verify |
| scan.verifyBatch | POST | /api/v3/scan/verify-batch | /api/v4/scan/verify-batch |

**Table: What you see, why, and what to do**

| What you see | Why | What to do |
|---|---|---|
| A pinned scan-gate Action, pointed at the v4 base, fails with no scan id in the reply. | The v4 create answer has id, and an Action built for v3 reads scanId. | Update the Action to the latest release. Changing only the base URL is not enough. |
| A client prints the 410 message and stops. | The instance enforces the Sunset and the client still calls a v3 path. | Update the first-party client, or move your own code to the v4 path in the table above. |
| A 400 INVALID_ID on a path you used to call. | The path carried a numeric scan id. v4 takes only the 32 character hex id. | Read id from the create answer or the history list, and store that. |

**Table: The 10 addresses that moved out of /api/v3**

| Old address | New address | What you change |
|---|---|---|
| /api/v3/health | /api/health/ready | Your own health check, if you wrote one. The image and compose file already use the new one. |
| /api/v3/webhooks/stripe | /api/webhooks/stripe | The endpoint URL in the Stripe dashboard. The signing secret stays the same. |
| /api/v3/account/unsubscribe | /api/account/unsubscribe | Nothing. Mail sent from 4.0.0 on carries the new link, and older mail keeps working until v3 retires. |
| /api/v3/auth/discord/callback | /api/auth/discord/callback | The redirect URI in the Discord developer portal. |
| /api/v3/auth/oauth/:provider/callback | /api/auth/oauth/:provider/callback | The redirect URI in the GitHub OAuth app and the Discord developer portal. |
| /api/v3/auth/staff-oidc/callback | /api/auth/staff-oidc/callback | The redirect URI registered with your staff identity provider. |
| /api/v3/whoami-ip | /api/whoami-ip | NEXT_PUBLIC_IPV4_ECHO_URL, and the proxy on the IPv4-only host if it names the path. |
| /api/v3/avatar/:userId | /api/avatar/:userId | Nothing. Stored avatar addresses are rewritten when 4.0.0 first boots. |
| /api/v3/badge/:token | /api/badge/:token | The badge snippet in your README or page: copy it again from the badge builder. |
| /api/v3/openapi.json | /api/v4/openapi.json | A tool that imported the v3 document by URL: import the v4 document instead. |

### Notes
- Nothing breaks on the day v4 launches. A v3 path is an alias for the same operation, so an installed extension, a pinned Action and a script you wrote last year keep working through the window the versioning page describes. Once it is announced, every v3 answer says so in its headers.
- Moving is two steps. Swap the prefix, using the table below. Then make the 11 changes in What changed , mostly renamed keys, and a status code you accept as a range instead of as one number. The 4.0.0 summary lists the other things that change when you upgrade.
- If you use the extension, the CLI, the Action or the GitLab template, you do not edit anything: update it. The client sections say how.
- Every v4 path is its v3 path with the prefix changed. The operation names are the operation ids in the OpenAPI document at /api/v4/openapi.json. auth.me answers a key only on v4.
- The web app's own routes moved to /api/internal. They are not part of this table because they never were part of the API: they take a browser session, not a key.
- B1 to B6 are the six contract changes. The rest are smaller and each touches one or two operations. The operation cards in the API reference show the ones that apply to them.
- Update to the latest release, 0.3.2. Browsers update extensions on their own. There is nothing to configure: the address is built in. An older copy keeps working through the window, and a 410 does not clear the key it has stored, so updating is all it needs.
- Update to the latest release, 0.4.2. If you pin it in CI, change the pin. A self-hosted server needs its v4 base in --api-base or VULNRADAR_API_BASE. The CLI reads both v3 and v4 replies, so a self-hosted server older than 4.0 works with its v3 base.
- Move the pin to the latest scan-gate release. Its default base is the v4 one, and it reads v3 and v4 replies, so a self-hosted server on either works. On a self-hosted server set api-base-url to that server's v4 base. Do not change the base on an old pin and stop there: the v4 create answer has no scanId, so the job fails reading it.
- Take the template from the release you run, or copy its job again. It reads v3 and v4 replies and logs a line when the server calls its API version deprecated. Set VR_API_BASE to your server's v4 base.
- These are not API operations but addresses that Stripe, the sign-in providers, load balancers, mailboxes and other people's pages hold. In 4.0.0 they moved to addresses with no version in them. The old ones are served by the same code until v3 retires, with the same headers as every other v3 answer, and then stop like the rest of v3.
- An instance that enforces the Sunset answers a v3 path with 410 and the code API_VERSION_SUNSET, after the Sunset and during a brownout window before it. The message is one sentence meant to be printed as it is by a client that cannot be updated in time: it says update first, because a client merely pointed at the new prefix fails in a more confusing way. The link to this page is in details.migrationGuide.
- A 410 is never sent for a permanent URL or for a v3 path that reaches one of the web app's own routes. /api/v3/finding-types is not one of them: it retires with v3, so call /api/v4/finding-types. The old v3 address of a permanent URL does get it, with the new address in details.successor. During a brownout it carries Retry-After and details.brownout is true, which is a cue to retry later and not to give up. The answer is never cached.
- The error codes are listed on API Errors . Read this page at /docs/api/migrate-v4 on any instance: it is the address the headers and the 410 point at.

### Code examples
```bash
VULNRADAR_API_BASE=https://scanner.example.com/api/v4 \
  VULNRADAR_TOKEN=vr_live_... npx vulnradar scan https://example.com
```

```yaml
with:
  api-base-url: https://scanner.example.com/api/v4
```

## Self-Hosting
Route: /docs/self-hosting

Run VulnRadar on your own server with Docker, from the prebuilt image or your own build, to a first admin and a first scan. TLS, email, backups and upgrades are on the next two pages.

### Sections
- **Overview** (`#overview`)
- **Prebuilt image or your own build** (`#image-or-build`)
- **Hardware Requirements** (`#hardware`)
- **Prerequisites** (`#prerequisites`)
- **Clone and Configure** (`#clone`)
- **Create .env** (`#env`)
- **docker-compose** (`#docker`)
- **Start the Stack** (`#start`)
- **First Admin User** (`#admin`)
- **Network egress** (`#network-egress`)
- **Troubleshooting** (`#troubleshooting`)
- **Next** (`#next`)

### Callouts
> **INFO: Note**
> A managed PostgreSQL (Neon, Supabase, RDS) is recommended over running your own DB. See Using a managed PostgreSQL for the compose setup.

> **ERROR: HTTPS required**
> Put the app behind a reverse proxy (see TLS ). Cookie flags (secure), CSP headers and the redirect of plain HTTP all assume HTTPS.

> **WARNING: SMTP on/off changes sign-up**
> With SMTP_HOST, SMTP_USER and SMTP_PASS set, the app believes it can send mail and every new account has to confirm its address before it can sign in. Nothing tests those values, so placeholders count: the mail never arrives and login refuses the account with "Please verify your email before logging in." That includes the first account, which is your admin. With them unset, new accounts are verified as they are created. Already locked out? See Going to production, Troubleshooting .

> **WARNING: No TLS yet?**
> Uncomment ALLOW_INSECURE_HTTP=1 to reach the app over plain HTTP. Without it every request redirects to an https port nothing is listening on. Traffic and the session cookie are then unencrypted, so use it only on a trusted network, and take it out once a proxy terminates TLS. Compose publishes the port on 127.0.0.1 only, so reaching it from another machine also needs HOST_BIND=0.0.0.0.

> **INFO: Configured Google sign-in before 4.0?**
> Google sign-in was removed in 4.0. GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are no longer read: the app starts with them set and logs one warning, and you can delete them. Accounts that only ever signed in with Google keep their scans and settings; when email is configured, each gets one email with a link to set a password, and Forgot password on the sign-in page sends the same link. Without SMTP nothing is sent, so see the breaking changes before you upgrade. Once nothing else uses it, the OAuth client in Google Cloud can be deleted too.

> **INFO: Note**
> Lock the file down (chmod 600 .env, outside any web root); the app reads plain environment variables only.

> **INFO: /api/version is not a probe**
> It asks GitHub for the newest release and caches the answer for an hour, and it never touches the database. It answers 200 with the database up, down or half migrated, so it cannot tell you whether the app works. Use /api/health/ready for anything that restarts or reroutes.

> **INFO: Note**
> Full reference on which settings live where: Configuration → Admin Settings Page .

> **WARNING: A restart re-promotes the lowest-id verified account**
> On every boot, if no account at all holds super_admin, the app promotes the account with the lowest id that is verified and not disabled, and records it in the audit log. That is normally the first one ever registered. If no account qualifies, nobody is promoted. It is the way back for a first account you demoted by mistake, and it is also why you cannot retire the last super admin by editing the role: the next restart hands the role to whoever qualifies with the lowest id then. While any account holds super_admin the check does nothing.

> **WARNING: db:repair-2fa is not this**
> node scripts/maintenance/db-repair-2fa.mjs only touches rows that node scripts/maintenance/db-diagnose-2fa.mjs proves are corrupt, such as totp_enabled = true with no secret. A healthy row whose email simply cannot be delivered is not corrupt, so the repair script will report nothing to do. Use the SQL above.

### Tables
**Table: First-run symptoms, their likely cause, and the fix**

| Symptom | Likely cause | Fix |
|---|---|---|
| Container restarts after Schema version lines | DATABASE_URL or DATABASE_SSL wrong, or Postgres not healthy | docker compose logs postgres. On a provider's database, see Using a managed PostgreSQL . |
| Schema version mismatch on startup | The database is older than this build requires | docker compose run --rm app node scripts/migrate/migrate.mjs . Step 4 of Upgrade . |
| API_KEY_ENCRYPTION_KEY invalid | Not 64 hex chars, or unset | Generate one with openssl rand -hex 32, then Create .env. |
| Build fails: TypeScript errors in lib/config | Renamed or removed a CONFIG_* constant that registry.ts or constants.ts still imports by name | Run npm run typecheck; the error points at the exact import site. Clone and Configure lists the constants to edit. |
| Cannot log in: Please verify your email | SMTP was set when the account was created, and the verification mail never arrived | One UPDATE statement fixes it, see Going to production, Troubleshooting . Then fix or comment out the SMTP lines, see Create .env. |
| Login succeeds but 2FA code never arrives | SMTP not configured | Set the SMTP lines, see Email (SMTP) . If you are already locked out, clear 2FA from the database, see Locked out of your own instance . /api/internal/auth/2fa/disable needs a completed login and cannot help here. |

**Table: Self-Hosting table 2**

| Workload | CPU | RAM | Disk |
|---|---|---|---|
| Demo / personal use | 1 vCPU | 1 GB | 20 GB |
| Small team (10 users) | 2 vCPU | 2 GB | 50 GB |
| Public SaaS (100s of users) | 4+ vCPU | 8+ GB | 200+ GB |

**Table: What each health status means**

| status | HTTP | Meaning |
|---|---|---|
| ok | 200 | The database answered, its schema is at least v3.0.0 and every required table exists. |
| degraded | 503 | The database answered, but its schema is older than this build needs or a required table is missing (named in database.missing_tables). Run node scripts/migrate/migrate.mjs. |
| unhealthy | 503 | The database probe timed out after 3 seconds or failed outright. database.connected is false. The driver's error text is logged, not returned. |

**Table: Everyday docker compose commands**

| Task | Command |
|---|---|
| Tail logs | docker compose logs -f app |
| Stop (keep data) | docker compose down |
| Full reset (drop volumes) | docker compose down -v |
| Apply a .env change | docker compose up -d app |
| Restart only the app (does not reload .env) | docker compose restart app |
| Open a psql shell | docker compose exec postgres psql -U vulnradar -d vulnradar |

**Table: Outbound calls made on a scan, with no key needed**

| Host | What is sent | If it is blocked |
|---|---|---|
| api.osv.dev | The package name and exact version of each client-side library the scanned page loads. | The library check is recorded as not checked on that scan, never as clean. |
| services.nvd.nist.gov | Vendor, product and version of server software the response headers disclosed, as a CPE match string, with a cap on lookups per scan. NVD_API_KEY goes in a header when you set one and raises the rate limit. | That item's CVE status is unknown in the software inventory, not clean. |
| www.cisa.gov | Nothing about the scan. It downloads the Known Exploited Vulnerabilities catalog, and only when a finding names a CVE. The catalog is cached in the database for the CVE_KEV_CACHE_TTL_HOURS setting. | Findings come back without the in-the-wild flag. Nothing is marked as not exploited. |
| api.first.org | The CVE ids the findings name, in one batched EPSS request. Scores are remembered in memory. | Findings come back without an exploit probability score. |
| dns.google and cloudflare-dns.com | The scanned domain name, asked over HTTPS for A, DNSKEY, DS and NSEC3PARAM records. The DNSSEC checks also ask for a TXT record under a throwaway random label of that domain, and for DANE, TLSA records at the names of up to four of its own mail servers. Both resolvers are asked every time. | If neither answers, the DNSSEC checks report nothing rather than a failure. |
| 9.9.9.9 and 1.1.1.1 | The scanned hostname, resolved through Quad9 and through a neutral resolver to see whether Quad9's threat feed blocks it. Plain DNS on port 53, not HTTPS. | Quad9 shows as unavailable in the threat intelligence panel, never clean. |
| data.iana.org and the registry it names | For the scam check: IANA's public list of domain registries is fetched with nothing about the site in it. The registry it names for that ending is then sent the site's domain name, to ask when it was registered. | The domain's age shows as not checked, never as a good sign. |
| urlhaus-api.abuse.ch | The scanned hostname and URLHAUS_AUTH_KEY, in a POST. abuse.ch refuses every request without a free Auth-Key, so with no key set nothing is sent and the panel shows URLhaus as needing a key. | URLhaus shows as unavailable in the threat intelligence panel, never clean. |
| *.s3.amazonaws.com and the regional S3 hosts, storage.googleapis.com, *.blob.core.windows.net | An anonymous listing request for each storage bucket or container the scanned page links to, up to the bucket probe cap. Only the bucket name the page itself names is in it. | The check for publicly listable storage buckets gets no answer for that scan. |
| *.firebaseio.com, *.firebasedatabase.app, firebasestorage.googleapis.com, *.digitaloceanspaces.com, *.wasabisys.com, *.backblazeb2.com, *.linodeobjects.com, *.vultrobjects.com, *.scw.cloud | An anonymous GET of a storage bucket or Firebase database the scanned page itself names, to see whether it is open or no longer exists. At most 5 per scan across these hosts and the S3 and Google Cloud Storage hosts above, and each request stays on the host the page named. | The checks for open Firebase databases, buckets anyone can list on these providers and pages loading code from a deleted bucket get no answer for that scan. |

**Table: Passive subdomain sources**

| Host | What it is |
|---|---|
| crt.sh | Certificate transparency log search. |
| api.certspotter.com | Certificate transparency issuances. |
| api.hackertarget.com | Host search. |
| api.subdomain.center | Subdomain database. |
| rapiddns.io | Passive DNS. |
| otx.alienvault.com | AlienVault OTX passive DNS. |
| jldc.me | The Anubis subdomain database. It redirects to jonlu.ca, and the redirect is followed after the destination passes the same private-address check as every other hop, so allow both names. |
| urlscan.io | Public scan search. |
| web.archive.org | Wayback Machine URL index. |

**Table: Outbound calls made when someone signs up**

| Host | What is sent | If it is blocked |
|---|---|---|
| www.gravatar.com | A HEAD request carrying the MD5 hash of the new user's lowercased email, to see whether a Gravatar picture exists. It runs in the background and has no setting. | Ignored silently. The account simply gets no Gravatar picture. |

**Table: Outbound calls that need a key or a client id**

| Host | Needs | What is sent | If it is blocked |
|---|---|---|---|
| webrisk.googleapis.com | WEB_RISK_API_KEY | The full scanned URL, path and query included, with the key. | Google Web Risk shows as unavailable in the threat intelligence panel, never clean. With no key it is left out of that panel entirely. |
| api.browserbase.com, and the debugging socket host it returns | BROWSERBASE_API_KEY and BROWSERBASE_PROJECT_ID | Session create and release calls with your project id, then the URL to open, sent over the debugging socket BrowserBase returns. Used by the View Page button, the opt-in scan screenshot and the browser sign-in of an authenticated scan. | Those three fail. A scan without a screenshot or a browser sign-in does not use it. |
| The AI endpoint | AI_BASE_URL or AI_PROVIDER, AI_MODEL, AI_API_KEY | What each feature works on: chat messages with the knowledge and scan data loaded for them, the finding being verified, the scan being summarized. Also whatever provider a user sets in their own AI settings. | Chat, finding verification and audit summaries fail or are skipped. Scans do not depend on them. |
| api.stripe.com | STRIPE_SECRET_KEY, with billing enabled | Customer, checkout, billing portal and subscription calls, which carry the account's email, name and chosen plan. | Checkout and the other billing actions that call Stripe fail until it is reachable. |
| challenges.cloudflare.com | TURNSTILE_SECRET_KEY and NEXT_PUBLIC_TURNSTILE_SITE_KEY | The visitor's Turnstile token, your secret and the visitor's IP address, at signup, on the contact forms, in the link check, with a scam report and when a support ticket is created. | Those forms cannot be submitted, because the check cannot pass without an answer from Cloudflare. |
| discord.com | DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET; DISCORD_BOT_TOKEN and DISCORD_GUILD_ID for joining your server and badge roles | The OAuth code exchange, the user lookup and, with the bot token, the requests that add a user to your server when they ask for it and that give or take off the roles of their badges. | Discord sign-in and Profile, Connections, Discord fail with an OAuth error. Password sign-in is unaffected. |
| github.com and api.github.com | GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET | The OAuth code exchange, the user and email lookups, and the repository API calls for the code scan, made with the user's own token. | GitHub sign-in, linking and the repository scanner fail. Password sign-in is unaffected. |

**Table: Outbound calls that check for a newer release**

| Host | What is sent | If it is blocked |
|---|---|---|
| api.github.com | A GET for the latest release of VulnRadar/vulnradar.dev, the repository this build was configured with, so a fork that changes CONFIG_APP_REPO asks about its own. Nothing about your instance is in the request. It is made once at startup (5 second limit), when /api/version is hit (cached for an hour), and when an admin opens the Updater, which also downloads the release files from the URLs that response names. | Startup carries on. /api/version answers with status unknown, and the Updater shows no latest version and cannot install one. |

### Notes
- The fastest path to running VulnRadar yourself: one Linux server with Docker, from the first command to a signed-in admin. For Kubernetes, multi-region, or bare-metal setups, adapt the same steps. What comes after a first run has its own pages: Going to production for TLS, email, Stripe and hardening, and Backups, upgrades and rollback .
- The same compose file runs either one, so decide before you start. Next.js writes every NEXT_PUBLIC_* value into the browser bundle when the image is built, and setting one in .env afterwards cannot change a bundle that already exists. Your URL is the exception: the server reads NEXT_PUBLIC_APP_URL when it starts.
- The GHCR image takes your URL when it starts: set NEXT_PUBLIC_APP_URL in .env and every page, link preview, email, report and sitemap.xml names your domain. What it cannot take is a Turnstile or Stripe publishable key, so Turnstile and Stripe Checkout cannot work on it. In return there is no build on your server, and an upgrade is: edit the tag, pull, migrate, up. Take both files from the release you want to run, then skip to Create .env :
- From a release tag, never from main . The compose file pins the image to its own version, and on main that version can be one whose image has not been published yet, which fails on manifest unknown before anything starts.
- Turnstile, Stripe Checkout, a support address or Discord invite in the UI: any NEXT_PUBLIC_* value but the URL needs docker compose up -d --build from a checkout. So do edits to lib/config/config-values.ts. Start at Clone and Configure .
- Which build-time values exist, and which a restart picks up, is in the build-time and runtime table .
- docker-compose.yml caps the containers: the app at 1G of memory and 2 CPUs, Postgres at 512M and 1 CPU. On a bigger machine, raise deploy.resources.limits in that file or the extra capacity goes unused.
- The table is for running VulnRadar. Building it from source, with npm run build or docker compose build, needs more: a build peaks at about 4.5 GB of memory, so do it on a machine with 8 GB. On a smaller server, pull the prebuilt image, or build it on another machine.
- Edit lib/config/config-values.ts to set:
- If you don't want billing features, set:
- Commit the edit. An upgrade rebases this branch onto the next release tag, so your settings ride along instead of blocking the update.
- Full reference on the Configuration page.
- Put the app behind a reverse proxy (see TLS ). Cookie flags (secure), CSP headers and the redirect of plain HTTP all assume HTTPS.
- With SMTP_HOST, SMTP_USER and SMTP_PASS set, the app believes it can send mail and every new account has to confirm its address before it can sign in. Nothing tests those values, so placeholders count: the mail never arrives and login refuses the account with "Please verify your email before logging in." That includes the first account, which is your admin. With them unset, new accounts are verified as they are created. Already locked out? See Going to production, Troubleshooting .
- Uncomment ALLOW_INSECURE_HTTP=1 to reach the app over plain HTTP. Without it every request redirects to an https port nothing is listening on. Traffic and the session cookie are then unencrypted, so use it only on a trusted network, and take it out once a proxy terminates TLS. Compose publishes the port on 127.0.0.1 only, so reaching it from another machine also needs HOST_BIND=0.0.0.0.
- After any later edit to .env, apply it with docker compose up -d app: restart reuses the container's old environment; up -d recreates it with the new .env.
- There is no DATABASE_URL to fill in here. docker-compose builds it for the bundled Postgres from POSTGRES_USER, POSTGRES_PASSWORD and POSTGRES_DB, and sets it on the app service, where it wins over anything in .env. The password goes into that URL as-is, which is why the example uses hex: an @, / or : in it breaks the connection string. Postgres only reads POSTGRES_PASSWORD the first time it initialises its volume, so changing it later does not change the database's password; set it before the first docker compose up.
- GitHub and Discord sign-in only work once the provider has this instance's callback URL registered, character for character. The addresses to register, and how the app decides what its own address is behind a proxy, are in Configuration, OAuth redirect URIs .
- Google sign-in was removed in 4.0. GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are no longer read: the app starts with them set and logs one warning, and you can delete them. Accounts that only ever signed in with Google keep their scans and settings; when email is configured, each gets one email with a link to set a password, and Forgot password on the sign-in page sends the same link. Without SMTP nothing is sent, so see the breaking changes before you upgrade. Once nothing else uses it, the OAuth client in Google Cloud can be deleted too.
- The default docker-compose.yml provisions Postgres and the app container, each with a healthcheck, and the app waits for Postgres to report healthy before it starts. The app reads .env via env_file, so every variable in that file reaches the container; the values compose derives itself, such as the in-network database URL, are set on the service and take precedence.
- Because compose sets DATABASE_URL itself, putting your provider's URL in .env does nothing on its own: the app keeps talking to the bundled database. The repository ships docker-compose.managed-db.yml for this. It hands the app your DATABASE_URL, turns SSL on by default, and moves the bundled Postgres behind a profile so it does not start. Add to .env:
- With DATABASE_SSL=true the app and the db scripts verify the certificate and ignore any TLS setting in the URL, such as sslmode. A URL that sets sslcert or sslkey is refused at startup. On a source install the database commands read .env.local and then .env, and a variable already set in the shell wins over both. Keep the POSTGRES_* lines from .env.example, since the base file still names them. This needs Docker Compose 2.24 or newer. Check what compose will actually run with docker compose config --services, which should list app and not postgres.
- --build matters on a source checkout. The compose file names both the published image and a build context, and when both are present a plain docker compose up pulls the published image rather than building yours. That image was built from upstream's config-values.ts with no NEXT_PUBLIC_* values, so the edits from the previous steps would silently not be there.
- On boot, instrumentation.ts checks the schema version, then calls apply-boot-schema ( lib/database/boot/apply-boot-schema.ts), which runs the idempotent CREATE ... IF NOT EXISTS statements in lib/database/schema/ for every table. On an empty database the version check stamps the vulnradar_schema_meta row first, at schema v 3.0.0. A database that has tables but no recorded version is not touched: the app prints a SCHEMA VERSION NOT SET box and exits, and node scripts/migrate/migrate.mjs is what records one. Look for Database schema verified successfully in the logs.
- GET /api/health/ready answers one question: can this process serve traffic right now. It needs no credentials. The image's HEALTHCHECK and the compose healthcheck both call it, and it is the address to give a load balancer. Anything but a 200 means take the instance out of rotation. Before 4.0.0 it was /api/v3/health, which still answers until API v3 retires: move a probe you wrote yourself. /api/health is a different thing, the API versions for installed clients, rate limited and cached, so never point a probe at it.
- A probe must never read a healthy deployment as down, so two things that gate everything else skip this endpoint. Maintenance mode does not cover it, whether you switched it on in the admin panel or with the MAINTENANCE_MODE environment variable, so an orchestrator does not restart the container in a loop for as long as maintenance lasts. And the redirect of plain-HTTP requests to HTTPS does not apply, because a probe connects directly over HTTP and a redirect to a TLS port nothing listens on would fail every check. The answer is never cached; the response carries Cache-Control: no-store.
- It asks GitHub for the newest release and caches the answer for an hour, and it never touches the database. It answers 200 with the database up, down or half migrated, so it cannot tell you whether the app works. Use /api/health/ready for anything that restarts or reroutes.
- The move to API v4 keeps every v3 URL answering for six calendar months after the release, so your own scripts and CI jobs have time to move. During that window each v3 answer carries Deprecation, Sunset and Link headers that name the date and the v4 address to use instead.
- Nothing on your instance is switched off unless you ask for it. Set API_V3_SUNSET_ENFORCE=true in .env and run docker compose up -d app, and a v3 call to a public operation answers 410 in the short brownout windows before the Sunset date and for good after it. Leave it out and v3 keeps answering. Either way the permanent URLs, such as the health check above, never retire. The old v3 addresses they had before 4.0.0 do retire with v3: see addresses that moved for what to change first.
- Moving to a new version is more than a pull: follow Upgrade . From 3.9, start with Upgrading from 3.9 to 4.0 , which covers the in-place and the side-by-side path and every change you have to act on.
- The first account created on a fresh instance is given the super_admin role automatically, so signing up is all it takes to get an admin account.
- On every boot, if no account at all holds super_admin, the app promotes the account with the lowest id that is verified and not disabled, and records it in the audit log. That is normally the first one ever registered. If no account qualifies, nobody is promoted. It is the way back for a first account you demoted by mistake, and it is also why you cannot retire the last super admin by editing the role: the next restart hands the role to whoever qualifies with the lowest id then. While any account holds super_admin the check does nothing.
- What your server calls, read off the code that calls it: the fixed hosts below, plus the addresses you configure yourself. It is the server's traffic only. What a visitor's browser loads is a separate list, set by the Content-Security-Policy in middleware.ts and never relayed through your server. Everything is HTTPS on port 443 unless the row says otherwise.
- None of these lookups has an off switch. A key-gated one is off until you set its key; the rest you stop by blocking the host. Either way the scan does not claim a clean result for something it could not look up, and the last column says what shows instead.
- The host-based lookups are skipped when the target is a raw IP address or a private hostname. Each call carries its own timeout, so a blocked host costs the scan seconds, not a failure.
- A scan of a domain whose cached subdomain list is older than 4 hours (the SUBDOMAIN_CACHE_TTL_HOURS setting), and every press of Discover on a cold cache, asks these nine free sources for the domain's subdomains. Each is sent only the registrable domain. The scan does not wait for them: the sweep runs in the background, and the next scan of that domain reads the cached result and calls none of them. A blocked source contributes no hosts. The others and the DNS brute force still run, so you get a shorter list, not an error.
- Each of these stays idle until the variable in the second column is set, so a deployment that sets none of them makes none of these calls.
- These are not fixed hosts, so no list can name them. Open the ones you use.
- Behind a proxy, with mail or with Stripe, the symptoms are on Going to production . For a scan that fails rather than an install, see Troubleshooting scans .
- The app has no self-service escape from a second factor you cannot receive. POST /api/internal/auth/2fa/disable calls getSession() and 401s without one, and an account stopped at the 2FA prompt has no session yet: the interim state is a separate signed token, not a session cookie. The only recovery is from outside the app, against the database.
- The user can sign in with their password afterwards and re-enrol. Nothing else about the account changes.
- node scripts/maintenance/db-repair-2fa.mjs only touches rows that node scripts/maintenance/db-diagnose-2fa.mjs proves are corrupt, such as totp_enabled = true with no secret. A healthy row whose email simply cannot be delivered is not corrupt, so the repair script will report nothing to do. Use the SQL above.

### Code examples
```bash
curl -O https://raw.githubusercontent.com/VulnRadar/vulnradar.dev/v4.4.1/docker-compose.yml
curl -O https://raw.githubusercontent.com/VulnRadar/vulnradar.dev/v4.4.1/.env.example
```

```bash
git clone https://github.com/VulnRadar/vulnradar.dev.git
cd vulnradar.dev

# Work from the release tag, never main, on a branch of your own.
git switch -c local-config v4.4.1

# Generate a 32-byte API encryption key (64 hex chars).
# Paste it into API_KEY_ENCRYPTION_KEY in the next step.
openssl rand -hex 32
```

```typescript
export const CONFIG_APP_NAME = "YourBrand Scanner";
export const CONFIG_APP_URL = "https://scanner.yourdomain.com";
export const CONFIG_APP_REPO = "yourname/your-repo";
export const CONFIG_DISCORD_INVITE_URL = ""; // optional

export const CONFIG_SUPPORT_EMAIL = "<your support address>";
export const CONFIG_LEGAL_EMAIL = "<your legal address>";
export const CONFIG_SECURITY_EMAIL = "<your security address>";
export const CONFIG_ENTERPRISE_EMAIL = "<your enterprise address>";
export const CONFIG_NOREPLY_EMAIL = "<your no-reply address>";
```

```typescript
export const CONFIG_BILLING_ENABLED = false;
```

```bash
git add lib/config/config-values.ts
git commit -m "Local configuration"
```

```bash
cp .env.example .env
```

```bash
# Required. Generate each secret with: openssl rand -hex 32
POSTGRES_PASSWORD=<output of: openssl rand -hex 32>
API_KEY_ENCRYPTION_KEY=<output of: openssl rand -hex 32>
NEXT_PUBLIC_APP_URL=https://scanner.yourdomain.com

# ALLOW_INSECURE_HTTP=1  # only for a trusted LAN

# Optional: SMTP for transactional email. Leave these commented until you
# have working credentials (see the callout below).
# SMTP_HOST=smtp.yourdomain.com
# SMTP_PORT=587
# SMTP_USER=...
# SMTP_PASS=...
# SMTP_FROM=<an address on your domain>

# Optional: Discord OAuth
# DISCORD_CLIENT_ID=...
# DISCORD_CLIENT_SECRET=...
# DISCORD_BOT_TOKEN=...
# DISCORD_GUILD_ID=...

# Optional: Cloudflare Turnstile. Real keys only: any value in the site key
# puts a captcha on sign-up, and a placeholder's captcha can never pass.
# NEXT_PUBLIC_TURNSTILE_SITE_KEY=...
# TURNSTILE_SECRET_KEY=...

# Optional: Stripe (only if CONFIG_BILLING_ENABLED=true)
# STRIPE_SECRET_KEY=sk_live_...
# STRIPE_PUBLISHABLE_KEY=pk_live_...
# NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_...
# STRIPE_WEBHOOK_SECRET=whsec_...
```

```bash
DATABASE_URL=postgresql://user:password@your-db-host:5432/vulnradar
DATABASE_SSL=true
# DATABASE_SSL_CA="-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"

# Compose reads this from .env, so every command below uses both files.
COMPOSE_FILE=docker-compose.yml:docker-compose.managed-db.yml
```

## Going to production
Route: /docs/self-hosting/production

Put a working VulnRadar install behind TLS, turn on the services you use, and close what a public server leaves open.

### Sections
- **Before you start** (`#before`)
- **TLS behind a reverse proxy** (`#tls`)
- **Email (SMTP)** (`#email`)
- **Stripe billing** (`#stripe`)
- **AI providers** (`#ai`)
- **Off-site backups** (`#offsite-backups`)
- **Running on a Node host** (`#node-host`)
- **Renaming a fork** (`#renaming`)
- **Hardening checklist** (`#checklist`)
- **Troubleshooting** (`#troubleshooting`)
- **Next** (`#next`)

### Callouts
> **WARNING: Setting SMTP changes sign-up, and can lock you out**
> With SMTP_HOST, SMTP_USER and SMTP_PASS set, the app believes it can send mail and every new account has to confirm its address before it can sign in. Nothing tests those values, so placeholders count: the mail never arrives and login refuses the account with "Please verify your email before logging in." That includes the first account, which is your admin. Leave the lines commented out until the credentials work. Already locked out? See Troubleshooting.

> **INFO: Note**
> Skip this section if CONFIG_BILLING_ENABLED = false.

> **INFO: When the event list gets backfilled onto a live endpoint**
> That route is the only code that compares the endpoint's events with the list above and adds what is missing, and it only gets that far while STRIPE_WEBHOOK_SECRET is still unset. Once the secret is in .env it answers configured: true without calling Stripe, and nothing runs it at boot, so a restart never re-checks anything. When a release adds an event to the list, add it to the existing endpoint in the Stripe dashboard yourself.

> **WARNING: Bring a real context window**
> These features load actual scan output into the prompt, not a short chat message. As a floor, use a model with around 300,000 tokens of context. A small local model, e.g. Ollama's default llama3.2, does not have that headroom and will degrade or break outright once enough context is loaded.

> **WARNING: Two things must not be renamed**
> The webhook signature header is part of the wire protocol: every receiver your users have already written parses it by name, so renaming it breaks them silently. And the changelog is a historical record of releases that shipped under this name; templating it would rewrite history rather than rebrand it. Leave both alone.

> **INFO: Note**
> The full security policy and disclosure procedure live in SECURITY.md at the repo root and are served at /.well-known/security.txt.

### Tables
**Table: Symptoms of a production setup, their likely cause, and the fix**

| Symptom | Likely cause | Fix |
|---|---|---|
| Too many redirects | The proxy does not send X-Forwarded-Proto: https, so the app keeps redirecting to https | Add the header, see TLS. With no TLS at all, set ALLOW_INSECURE_HTTP=1 in .env, see Create .env . |
| Everyone is rate limited together | The app sees one address for every visitor: X-Forwarded-For is missing, the proxy reaches the app from an address it does not trust, or a second proxy sits in front and TRUSTED_PROXY_CIDR is unset | Send the header, and set TRUSTED_PROXY_CIDR behind a CDN. Both are in TLS. If the log or System Health names an untrusted address, see client IPs. If the app was started with next start, see Start it with npm start . |
| 502 from reverse proxy | App not listening on the expected port | Check APP_PORT (default 3000) and docker compose ps, then the proxy target in TLS. |
| Cannot log in: Please verify your email | SMTP was set when the account was created, and the verification mail never arrived | In psql ( docker compose exec postgres psql -U vulnradar -d vulnradar ), run UPDATE users SET email_verified_at = NOW() WHERE email = '<your-email>' . Then fix or comment out the SMTP lines, see Email (SMTP). |
| Login succeeds but 2FA code never arrives | SMTP not configured | Set SMTP_HOST/PORT/USER/PASS/FROM in .env, then docker compose up -d app. If you are already locked out, clear 2FA from the database, see Locked out of your own instance . /api/internal/auth/2fa/disable needs a completed login and cannot help here. |
| Stripe webhook 400s | Wrong signing secret or missing STRIPE_WEBHOOK_SECRET | Re-copy it from the Stripe dashboard into .env, then docker compose up -d app. See Stripe billing. |

### Notes
- After any edit to .env, apply it with docker compose up -d app: restart reuses the container's old environment; up -d recreates it with the new .env.
- VulnRadar does not terminate TLS itself. Put a reverse proxy in front. Minimal Caddy config:
- Caddy auto-provisions a Let's Encrypt certificate.
- The same thing in nginx, which leaves certificates to you:
- Caddy sets the forwarded headers for you. In nginx, each one does a job:
- The two symptoms to know are a browser that reports too many redirects, and every visitor sharing one rate limit. Both have a row, with the fix, under Troubleshooting.
- Rate limits, session and API key IP binding, and the audit log all read the visitor's address from X-Forwarded-For. Left unset, the app takes the right-most entry, which is correct with exactly one proxy in front of it: the Caddy above appends the visitor's address, and a visitor cannot forge the entry their proxy adds last. Put a second hop in front, such as a CDN ahead of Caddy, and the right-most entry becomes the CDN's edge address instead, so every visitor arriving through the same edge shares one rate-limit bucket.
- Set TRUSTED_PROXY_CIDR to the ranges of every proxy between the internet and the app, and the app walks the header from the right, skipping those, and uses the first address that is not one of yours.
- The list also decides whose header is read at all. Unset, that is loopback, 172.16.0.0/12 and 192.168.0.0/16. A proxy that connects from anywhere else is ignored, and that includes nginx on the same server when it reaches the app over the server's public address, as on a Pterodactyl-style panel. The app says so once in its log and under System Health in the admin panel, with the address and the line to add, such as TRUSTED_PROXY_CIDR=203.0.113.7/32.
- Compare the address with your own server's before you add it. Anyone who can reach the app's port can send the header themselves and have their address named there, and an address you trust can tell the app it is anybody. If you run no proxy, or do not recognise it, change nothing and close the port to outsiders.
- List only ranges you control or your CDN publishes. A range that covers the public internet lets a visitor put any address they like in the header and have it believed. None of this holds if the app was started with a hand-written next start: see Start it with npm start .
- The bundled Postgres talks to the app on the compose network, which never leaves the host. A database on another machine, including a provider's, has to be reached over TLS. With DATABASE_SSL=true the app verifies the certificate. When DATABASE_URL reaches a remote database with neither that nor sslmode=require, verify-ca or verify-full in the URL, the app logs a plaintext-database warning at startup and shows it on the admin System Health overview. Set DATABASE_SSL_REQUIRED=true to make that warning a refusal to start in production.
- A socket, localhost or a single-label name such as the compose service postgres counts as local. A database on the same machine reached through its public address does not, because the app cannot tell that address from a remote one: use localhost there if the app can reach it. The details are in Configuration, Database .
- VulnRadar sends password resets, address verification, emailed sign-in codes, scan alerts and billing notices through the SMTP relay you give it. With none configured it sends nothing, and new accounts are verified as they are created. Add the relay to .env once you have working credentials:
- With SMTP_HOST, SMTP_USER and SMTP_PASS set, the app believes it can send mail and every new account has to confirm its address before it can sign in. Nothing tests those values, so placeholders count: the mail never arrives and login refuses the account with "Please verify your email before logging in." That includes the first account, which is your admin. Leave the lines commented out until the credentials work. Already locked out? See Troubleshooting.
- Check it with a password reset to an address you control. Admin, Email logs lists every attempt with the mail server's answer, which says the relay accepted or rejected the message, not that it arrived. Spam filters read the name the server gives when it greets the relay, so if your sending address does not resolve to your app URL's host, set SMTP_EHLO_NAME as described in Configuration, Email (SMTP) .
- Admin > Revenue has a Stripe setup panel until the first webhook event arrives. Its Create webhook endpoint button calls POST /api/internal/stripe/setup-webhook , which registers the endpoint in Stripe with the events above. It asks for your admin password and a second factor first, because it writes to your live Stripe account.
- It never returns the signing secret, not even on the call that creates the endpoint: a secret in a response ends up in browser history, proxy logs and terminal scrollback. Read it from Stripe instead:
- Once the secret is set the route answers { success: true, configured: true } without calling Stripe. Create products and prices beside it does the same for the plan catalog, behind the same confirmation.
- That route is the only code that compares the endpoint's events with the list above and adds what is missing, and it only gets that far while STRIPE_WEBHOOK_SECRET is still unset. Once the secret is in .env it answers configured: true without calling Stripe, and nothing runs it at boot, so a restart never re-checks anything. When a release adds an event to the list, add it to the existing endpoint in the Stripe dashboard yourself.
- Chat, finding verification, and audit summaries are off unless you point them at an AI endpoint. Add to .env: AI_BASE_URL (or the AI_PROVIDER shorthand), AI_MODEL, and AI_API_KEY. Full variable reference and a real per-model context-window / max-output-token table are on Configuration → AI Providers & Models . The model can also be picked in the admin panel, on the AI tab of System Settings, with no restart.
- These features load actual scan output into the prompt, not a short chat message. As a floor, use a model with around 300,000 tokens of context. A small local model, e.g. Ollama's default llama3.2, does not have that headroom and will degrade or break outright once enough context is loaded.
- A backup that sits on the machine it protects goes down with that machine. Admin, Backup, Off-site copies sends every backup the app makes (the Back up now button and the scheduled run) to storage you choose, on top of the local backup directory. A super admin sets targets up. Any admin who can open the Backup tab can test a target, list what it holds and sync now.
- Pick a provider, fill the form, press Test, then switch the target on. Test writes a small probe file named vulnradar-probe-<random>, reads its size back and deletes it, on the form as it stands, before you save anything. Each backup goes to every target that is on. The panel shows how many may be on at once.
- Credentials are sealed with API_KEY_ENCRYPTION_KEY and never shown again: the form says Saved, ends in the last four characters, and an empty field keeps what is stored. If that key changes and the stored secret can no longer be opened, the target is skipped and asks for the secret again.
- Backups are encrypted with BACKUP_ENCRYPTION_KEY, or with API_KEY_ENCRYPTION_KEY when it is not set, and only an encrypted file is uploaded. With neither key nothing is uploaded, the run records that the off-site copy was skipped because backups are not encrypted, and the switches in the panel stay off. A separate BACKUP_ENCRYPTION_KEY is recommended, and the panel says so while the fallback is in use: the fallback also locks the saved target passwords, so one leaked key would open both.
- Objects are named <folder>/<the local file name>, and the file name carries its timestamp, so an upload never overwrites an earlier one. A target that fails is marked with its last error and counts as a failed run for the scheduled backup alert. The other targets still get their copy.
- Each target can keep the newest N backups, delete the ones older than D days, or both. It runs after a successful upload and only looks inside the target's own folder, at names that match the backup file pattern from end to end. Anything else in the bucket or folder is left alone, even when it is old, and so is a sibling folder whose name starts with yours ( backups and backups-old). Deleting a target in the panel never deletes remote files.
- By default a target must resolve to a public address. A MinIO or Nextcloud on your LAN needs the private network allowance, which only a super admin can switch on. The panel asks first, because it lets the server connect to addresses on its own network for that target, and the change is written to the audit log. Link-local and cloud metadata addresses are refused whatever the allowance says, and redirects are not followed.
- There is no accept-unknown-key option. With no key pinned, Test connects, shows the fingerprint the server offered and uploads nothing. Compare it with the one on the server before you pin it:
- Pin it, save, and any other key is refused before the login completes.
- node scripts/backup-db.mjs from cron or the command line still uses BACKUP_OFFSITE_UPLOAD_URL, a single presigned URL. That is a fine stop-gap, but it expires (an S3 presigned URL lasts at most seven days) and every backup overwrites the same object, so it is not a history. Targets apply to backups the app makes itself.
- With the app running, Backups under a target lists what it holds. Download saves the encrypted file in your browser, and Fetch to this server copies it into the backup directory and shows the command to run. No button replaces a live database: the restore stays a terminal command with its own prompts.
- When the database itself is gone the app cannot start, so there is no panel. Download the object from your provider's console or with its own tool, set the same key the backup was made with ( BACKUP_ENCRYPTION_KEY, or API_KEY_ENCRYPTION_KEY if it was made without one), and run the same command against the file:
- The flags and what a restore does are on Restore a backup . Try it once on a throwaway database before you need it.
- Serverless hosts are not supported. Background workers and detached scans never run there. Docker is the supported way to run VulnRadar. A Linux server with Node 22 LTS and PostgreSQL 14+ works too: clone the release tag, install with npm ci, fill in .env , run npm run build, then keep it running under systemd or PM2 behind the reverse proxy above.
- npm start runs server.mjs, the same process the image runs. Use it, or node server.mjs, in every service file, panel startup command and process manager. A hand-written next start is the wrong command: it skips the step that replaces a forged X-Forwarded-For, so a client can choose the IP address that the per-IP limits and the audit rows use, and the app prints an error at boot when it happens. -p and -H still work when you pass them to node server.mjs, and TRUSTED_PROXY_CIDR is what tells it which proxies to believe.
- Set User and WorkingDirectory for your server, and the ExecStart path to what which npm prints. The app reads .env from the working directory. Then:
- A restart gives running requests and scans up to 30 seconds to finish, and PM2 kills the process after 1.6 seconds unless told otherwise, so the timeout matches the 40 second grace period in the compose files.
- GPL-3.0 makes a rebranded fork an expected use, so this is a real question rather than a discouraged one. Here is the honest scope of the work.
- CONFIG_APP_NAME in lib/config/config-values.ts is exported as APP_NAME, and that one value already drives the application chrome, page titles and social cards, every email the app sends, all four report exporters (PDF, Markdown, SARIF and the compliance crosswalk), the scanner's own User-Agent on every outbound request, the comparison pages, and this documentation. Change it and rebuild, and those all follow. CONFIG_APP_SLUG, CONFIG_APP_URL, CONFIG_LOGO_URL and the support email constants sit alongside it and want the same treatment.
- Roughly two hundred further occurrences of the name are literal strings, of which maybe sixty are visible to a user of a renamed instance. The clusters worth doing, in order: the browser extension (which has its own constants file and its own store listing), the OAuth error strings in the sign-in callbacks, and the SDK sample code in the API reference. Everything else is either a comment or somewhere nobody looks.
- The webhook signature header is part of the wire protocol: every receiver your users have already written parses it by name, so renaming it breaks them silently. And the changelog is a historical record of releases that shipped under this name; templating it would rewrite history rather than rebrand it. Leave both alone.
- Go through it once before you point real users at the instance, and again after a big upgrade. The first admin is already the highest role, so nothing here asks you to change a role in the database.
- Staff two-factor is worth a line of its own. Even with Require 2FA for staff off, applying an update from the admin panel and starting an impersonation both ask for a second factor, a code from an authenticator app or a freshly emailed one. Administration has the details.
- The full security policy and disclosure procedure live in SECURITY.md at the repo root and are served at /.well-known/security.txt.
- Failures while installing, such as a container that restarts or a schema mismatch, are on the install page . The health check is /api/health/ready, described under Health check .

### Code examples
```caddyfile
scanner.yourdomain.com {
    reverse_proxy localhost:3000
    encode zstd gzip
}
```

```nginx
server {
    listen 443 ssl;
    server_name scanner.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/scanner.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/scanner.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```env
# .env: your proxies' ranges, comma-separated
TRUSTED_PROXY_CIDR=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16
```

```env
SMTP_HOST=smtp.yourdomain.com
SMTP_PORT=587
SMTP_USER=<your-relay-user>
SMTP_PASS=<your-relay-password>
SMTP_FROM=<an address on your domain>
```

```bash
docker compose up -d app
```

```bash
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

```bash
node scripts/restore-db.mjs --file=./backups/<the file you downloaded>
```

```ini
[Unit]
Description=VulnRadar server
After=network.target postgresql.service

[Service]
User=vulnradar
WorkingDirectory=/opt/vulnradar.dev
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/npm start
Restart=on-failure
# An update builds the new version. If that runs out of memory, only the build stops.
OOMPolicy=continue

[Install]
WantedBy=multi-user.target
```

## Backups, upgrades and rollback
Route: /docs/self-hosting/upgrades

Take a backup you can restore, upgrade a self-hosted VulnRadar by release tag, and go back without losing data.

### Sections
- **Before you start** (`#before`)
- **Backups** (`#backups`)
- **Restore a backup** (`#restore`)
- **Upgrade** (`#upgrade`)
- **Upgrading from 3.9 to 4.0** (`#upgrade-3-9`)
- **Breaking changes in 4.0** (`#breaking-4-0`)
- **What the first boot changes on its own** (`#first-boot`)
- **With billing off** (`#billing-off`)
- **Roll back** (`#rollback`)
- **Schema migration** (`#migration`)
- **Version check** (`#version`)
- **Database diagnostics and repair** (`#diagnostics`)
- **Next** (`#next`)

### Callouts
> **INFO: postgresql-client is preferred, not required**
> The scripts use pg_dump and psql (from the postgresql-client system package) when they are on PATH, and fall back on their own to a built-in JavaScript dumper and an in-process restore when they are not. Minimal Node images, including the Pterodactyl and Pelican Node eggs , do not ship postgresql-client and give the operator no way to add it, which is exactly why the fallback exists: backups work there with nothing installed. The file it writes is plain SQL in pg_dump's own shape, so it restores with node scripts/restore-db.mjs, psql, pgAdmin, or a managed provider's importer. It covers the public schema only. Encryption, gzip, retention and offsite upload are identical on both paths. Force the JavaScript path with node scripts/backup-db.mjs --js, or BACKUP_FORCE_JS=1 when the admin panel is what runs it. Installing postgresql-client is still worth it where you can: pg_dump is the more complete tool. The official Docker image includes it for PostgreSQL 16. pg_dump refuses a server newer than itself, so a newer one is dumped by the JavaScript dumper.

> **WARNING: Use a persistent volume**
> BACKUP_DIR defaults to ./backups at the app root. The compose files mount a backup_data volume there, so a backup survives docker compose up -d. On a container with no mount, such as a plain docker run or a Kubernetes pod, the directory is ephemeral: mount a persistent volume there (or set BACKUP_DIR to a mounted path), otherwise every backup is wiped on the next rebuild or redeploy. Set BACKUP_OFFSITE_UPLOAD_URL as well so a copy leaves the host entirely.

> **INFO: Encryption and restore**
> Each dump is encrypted with AES-256-GCM. When BACKUP_ENCRYPTION_KEY is unset the script falls back to API_KEY_ENCRYPTION_KEY, so a plaintext backup is never written by accident. A separate BACKUP_ENCRYPTION_KEY is still recommended for defense in depth. An encrypted .enc file made by 4.0.0 or later carries its IV and auth tag inside it and is restored using the same key resolution, so a new backup needs only the file and the key. A backup from before that format keeps them in a .json sidecar, which has to stay next to the file. Rehearse a restore against a throwaway database before you rely on it.

> **INFO: Every update starts with a backup**
> The first start of a new version backs up the database before it changes anything, whether you pulled a new image or new code. The in-app updater takes one itself, before it changes anything. It is a normal backup: same folder, same key, pruned after BACKUP_RETENTION_DAYS. On a start, a backup from the last hour counts and no second one is taken. The app answers once the backup is done, which takes a few minutes on a large database. If the backup cannot be written, the new version does not start and the log says why. Fix the cause, or go back to the version you ran before. SKIP_UPDATE_BACKUP=true in the environment updates without one, for when you already hold a backup of your own.

> **INFO: Migrations take their own backup**
> node scripts/migrate/migrate.mjs writes a dump before it runs any DDL, whenever the plan has steps to run, so you do not have to remember step 1 of the upgrade for the migration itself. It uses the same format and the same key as a normal backup (the built-in dumper when pg_dump is missing), lands in <BACKUP_DIR>/pre-migration, and is pruned after MIGRATION_BACKUP_RETENTION_DAYS rather than BACKUP_RETENTION_DAYS. Because that folder sits inside BACKUP_DIR, the volume you mounted for backups already covers it. The in-app updater runs the same migrator, so it takes the same dump. If the dump cannot be written (a full volume, a folder the app cannot write to), the migration stops before it changes anything and says why. node scripts/migrate/migrate.mjs --skip-backup is the explicit way past it, for when you already hold a backup of your own.

> **WARNING: Keep the old key longer than you expect**
> Out of .env is not out of use. Every backup taken before the rotation still needs the old key to restore, and a restored database is back on the old key until node scripts/maintenance/db-rotate-key.mjs runs on it again. For that restore, set the old key as BACKUP_ENCRYPTION_KEY, and as PREVIOUS_API_KEY_ENCRYPTION_KEY until the rotation has been run again. Keep a copy of the old key somewhere safe until every backup that needs it has been retired. If the old key leaked, those backups are as exposed as it is: retire them first.

> **WARNING: Do not run db:repair mid-rotation**
> node scripts/maintenance/db-diagnose.mjs and node scripts/maintenance/db-diagnose-2fa.mjs try both keys, so a value still on the old key is reported as on the previous key, not as broken. What they call broken is a value neither key opens, and in the middle of a rotation that is most often a value under a key you have not set: one from before an earlier rotation, or from a restored backup. The repairs for it, node scripts/maintenance/db-repair.mjs and node scripts/maintenance/db-repair-2fa.mjs , clear the value, delete the row, revoke the key, pause the webhook or reset two-factor, which cannot be undone without the backup. Finish the rotation first, rule out an older key, and only then apply a repair.

> **WARNING: Rehearse this before you need it**
> A restore path you have never run is not a rollback plan. Point a throwaway database at a copy of your dump and bring the app up against it once, so the first time you run these commands is not during an outage.

> **ERROR: Upgrading to 4.0.0 cannot be undone by putting 3.9.1 back**
> Take the backup in step 1 and keep it: it is your way back. Four changes in 4.0.0 are one-way. API keys are stored as a digest, so a 3.9.1 binary on the upgraded database accepts no API key. Webhook addresses and the secret admin settings are stored as ciphertext, so 3.9.1 delivers no webhook and loses staff single sign-on and the admin alert webhook. The stored Google sign-in data is deleted, so 3.9.1 on the upgraded database cannot sign an account in with Google. To go back, restore the backup taken just before the upgrade, as in Roll back . Everyone is signed out once, because over HTTPS the session cookie is now __Host-vulnradar_session. An install without HTTPS keeps the old name and signs nobody out. Tell your users before you start, and expect to sign in again yourself.

> **WARNING: Before 4.0.0: give Google-only accounts a password**
> Google sign-in is gone, and the way back into an account that only ever used it is a password, set from an email link. With no SMTP configured nothing is sent, and forgot-password cannot send either, so an instance whose super admin only signs in with Google would be locked out. Before you upgrade, have every such account, staff first, set a password under Profile, Security. Without SMTP a fresh sign-in is enough to do that. Or configure SMTP first, and each account gets one email with the link.

> **WARNING: Why step 4 uses the new image**
> Two things make the ordering matter. instrumentation.ts applies the schema through apply-boot-schema at process boot, which is after the new container is already the running one, so leaving it to boot means there is no moment where the schema is advanced while the old code is still live. And the migrator that knows about the new schema version ships inside the new image, so running docker compose exec app would run the old version's migrator and find nothing to do. docker compose run --rm app gets you the new migrator without giving the new code any traffic. Skip step 4 and the new container boots, sees a database older than MIN_SCHEMA_VERSION, prints a SCHEMA VERSION MISMATCH box and exits 1, which is a crash loop, not a rollback.

> **WARNING: Upgrade note: staff SSO needs email_verified**
> Staff single sign-on now trusts an email address only when the ID token says email_verified is true. Microsoft Entra ID sends no such claim unless you configure it, so on an Entra install every staff SSO sign-in is refused after this upgrade. Either add the claim at your provider, or have the super admin turn on STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED in Settings, Advanced. Only the super admin can set it, and a token that says false is still refused with it on. Until then, staff sign in another way, such as with a password. The details are in the staff SSO section of the administration docs .

> **WARNING: Do not use the 3.9 in-app updater for this path**
> The 3.9 updater ends by running npm run db:migrate as a child of the running server, and that child inherits the server's environment. The database scripts read .env.local and .env but never replace a variable the shell already set, so it migrates whatever DATABASE_URL the server started with: the old database, which is the one this path exists to leave alone. Do the steps above by hand.

### Tables
**Table: Backups, upgrades and rollback table 1**

| Variable | Default | Purpose |
|---|---|---|
| BACKUP_DIR | ./backups | Directory backups are written to (relative to the app root). |
| BACKUP_RETENTION_DAYS | 14 | Prune local backups older than this after a successful run. 0 keeps everything. |
| MIGRATION_BACKUP_RETENTION_DAYS | 90 | The same rule for the pre-migration dumps below, pruned on their own clock. 0 keeps everything. |
| BACKUP_ENCRYPTION_KEY | API_KEY_ENCRYPTION_KEY | 64-hex-char AES-256 key. Unset falls back to the app base key, so backups are encrypted by default. |
| BACKUP_OFFSITE_UPLOAD_URL | (none) | Presigned PUT URL (S3/R2/B2 or any receiver). It receives exactly one object after the local write: the encrypted file, with the IV and auth tag inside it. |

**Table: Actions for a self-hosted upgrade from 3.9**

| What changed | Was | Is now | You |
|---|---|---|---|
| Stripe webhook endpoint | /api/v3/webhooks/stripe | /api/webhooks/stripe | Change the URL on the endpoint in the Stripe dashboard. The signing secret is the same. The old address answers until API v3 retires. |
| GitHub and Discord sign-in, and the GitHub repository connection | /api/v3/auth/oauth/:provider/callback | /api/auth/oauth/:provider/callback | Register the new redirect address in the GitHub OAuth app and the Discord portal. The GitHub repository connection uses the same GitHub address as sign-in. |
| Discord server-join connection | /api/v3/auth/discord/callback | /api/auth/discord/callback | Add it as a second redirect in the Discord portal. |
| Staff single sign-on | /api/v3/auth/staff-oidc/callback | /api/auth/staff-oidc/callback | Add the new redirect URI at your identity provider. |
| Google sign-in | A sign-in and link option, with GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET | Gone. Those two variables are no longer read | Have Google-only accounts set a password before you upgrade, see the warning above. Delete the variables and the Google Cloud client when you like. |
| Commands inside the Docker image | npm run db:migrate and the other npm scripts | node scripts/..., because the image has no npm, npx, corepack or yarn | Change anything of yours that runs npm in the container: cron jobs, aliases, runbooks. A source install keeps npm. |
| Encryption keys | API_KEY_ENCRYPTION_KEY | The same key, protecting more of the database | Do not change it during the upgrade. |
| A reverse proxy that reaches the app over a public address | Its X-Forwarded-For was read, whoever sent it | Ignored unless the proxy connects from loopback, 172.16.0.0/12 or 192.168.0.0/16 | Set TRUSTED_PROXY_CIDR, or every visitor shares one rate limit. See other things to check . |

**Table: npm scripts and their node commands**

| On a source install | In the image |
|---|---|
| npm run db:migrate | node scripts/migrate/migrate.mjs |
| npm run db:migrate:dry-run | node scripts/migrate/migrate.mjs --dry-run |
| npm run db:create | node scripts/create-fresh-db/create-fresh-db.mjs |
| npm run db:create:dry-run | node scripts/create-fresh-db/create-fresh-db.mjs --dry-run |
| npm run db:backup | node scripts/backup-db.mjs |
| npm run db:restore | node scripts/restore-db.mjs |
| npm run db:diagnose | node scripts/maintenance/db-diagnose.mjs |
| npm run db:diagnose-2fa | node scripts/maintenance/db-diagnose-2fa.mjs |
| npm run db:repair | node scripts/maintenance/db-repair.mjs |
| npm run db:repair-2fa | node scripts/maintenance/db-repair-2fa.mjs |
| npm run db:repair-sequences | node scripts/maintenance/db-repair-sequences.mjs |
| npm run db:rotate-key | node scripts/maintenance/db-rotate-key.mjs |
| npm run db:privatize-extension-scans | node scripts/maintenance/privatize-extension-scans.mjs |
| npm run db:mask-saved-secrets | node scripts/maintenance/mask-saved-secrets.mjs |

**Table: The status values of the version check**

| status | Meaning |
|---|---|
| up-to-date | Running the latest release. |
| behind | A newer release exists, and release_url points to it. To move to it, follow the Upgrade section above. |
| ahead | Running a version newer than the latest release (development or a release candidate). |
| unknown | GitHub is unreachable or rate-limited, or the repository does not exist. |

**Table: Backups, upgrades and rollback table 5**

| Command | What it does |
|---|---|
| node scripts/maintenance/db-diagnose.mjs | Introspects the live schema and reports data corruption: foreign-key orphans, encrypted columns that will not decrypt, out-of-range enum values, impossible timestamps. |
| node scripts/maintenance/db-repair.mjs | Applies the fixes db:diagnose found. Dry run by default; a real write needs --apply --admin-id=<id> and is recorded in admin_audit_log. |
| node scripts/maintenance/db-diagnose-2fa.mjs | Reports accounts whose 2FA columns are internally inconsistent. |
| node scripts/maintenance/db-repair-2fa.mjs | Fixes only the rows db:diagnose-2fa proved corrupt. It cannot unlock a healthy account. |
| node scripts/maintenance/db-rotate-key.mjs | Re-encrypts every value still on PREVIOUS_API_KEY_ENCRYPTION_KEY under the current key, as the last step of a key rotation. Dry run by default; --apply asks you to confirm a fresh backup first. |
| node scripts/maintenance/db-repair-sequences.mjs | Resets the Postgres identity sequences, which is what causes duplicate-key errors on insert after a restore. |
| node scripts/backup-db.mjs | Writes a full dump. Run this before any upgrade or repair. |
| node scripts/restore-db.mjs | Restores a dump written by db:backup. |

**Table: The 10 addresses that moved out of /api/v3**

| Old address | New address | What you change |
|---|---|---|
| /api/v3/health | /api/health/ready | Your own health check, if you wrote one. The image and compose file already use the new one. |
| /api/v3/webhooks/stripe | /api/webhooks/stripe | The endpoint URL in the Stripe dashboard. The signing secret stays the same. |
| /api/v3/account/unsubscribe | /api/account/unsubscribe | Nothing. Mail sent from 4.0.0 on carries the new link, and older mail keeps working until v3 retires. |
| /api/v3/auth/discord/callback | /api/auth/discord/callback | The redirect URI in the Discord developer portal. |
| /api/v3/auth/oauth/:provider/callback | /api/auth/oauth/:provider/callback | The redirect URI in the GitHub OAuth app and the Discord developer portal. |
| /api/v3/auth/staff-oidc/callback | /api/auth/staff-oidc/callback | The redirect URI registered with your staff identity provider. |
| /api/v3/whoami-ip | /api/whoami-ip | NEXT_PUBLIC_IPV4_ECHO_URL, and the proxy on the IPv4-only host if it names the path. |
| /api/v3/avatar/:userId | /api/avatar/:userId | Nothing. Stored avatar addresses are rewritten when 4.0.0 first boots. |
| /api/v3/badge/:token | /api/badge/:token | The badge snippet in your README or page: copy it again from the badge builder. |
| /api/v3/openapi.json | /api/v4/openapi.json | A tool that imported the v3 document by URL: import the v4 document instead. |

### Notes
- VulnRadar ships a backup script: a SQL dump, gzipped, encrypted with AES-256-GCM, written to a local file, with optional pruning and offsite upload. This is the one place that describes taking, scheduling and keeping a backup. A backup made by 4.0.0 or later is a single file: it carries its own IV and auth tag, so restoring it needs that file and the key and nothing else. Only a backup made before 4.0.0 still needs the .json sidecar written beside it.
- The file is named vulnradar-backup-<timestamp>.sql.gz.enc . The Backup button in /admin runs the same script and streams the same log to the panel, and only one backup runs at a time.
- Scheduled backups in the admin panel are off by default. Once you turn them on they run every 24 hours, or every 12 if you pick that in the settings. If you would rather own the schedule, a crontab line does the same job. -T turns off the terminal that cron does not have:
- A backup that stays on the host that failed is not a backup. Set BACKUP_OFFSITE_UPLOAD_URL, or copy the folder out with docker compose cp app:/app/backups ./backups-copy , and test a restore from the copy.
- A dump holds everything the app stores, uploaded avatars and scan screenshots included, because those live in the database. It does not hold your environment file or any edits you made to lib/config/config-values.ts, so keep those somewhere safe as well, and it is useless without the key that wrote it.
- The scripts use pg_dump and psql (from the postgresql-client system package) when they are on PATH, and fall back on their own to a built-in JavaScript dumper and an in-process restore when they are not. Minimal Node images, including the Pterodactyl and Pelican Node eggs , do not ship postgresql-client and give the operator no way to add it, which is exactly why the fallback exists: backups work there with nothing installed. The file it writes is plain SQL in pg_dump's own shape, so it restores with node scripts/restore-db.mjs, psql, pgAdmin, or a managed provider's importer.
- It covers the public schema only. Encryption, gzip, retention and offsite upload are identical on both paths. Force the JavaScript path with node scripts/backup-db.mjs --js, or BACKUP_FORCE_JS=1 when the admin panel is what runs it. Installing postgresql-client is still worth it where you can: pg_dump is the more complete tool. The official Docker image includes it for PostgreSQL 16. pg_dump refuses a server newer than itself, so a newer one is dumped by the JavaScript dumper.
- All optional; set them in .env. Full reference on the Configuration page.
- BACKUP_DIR defaults to ./backups at the app root. The compose files mount a backup_data volume there, so a backup survives docker compose up -d. On a container with no mount, such as a plain docker run or a Kubernetes pod, the directory is ephemeral: mount a persistent volume there (or set BACKUP_DIR to a mounted path), otherwise every backup is wiped on the next rebuild or redeploy. Set BACKUP_OFFSITE_UPLOAD_URL as well so a copy leaves the host entirely.
- Each dump is encrypted with AES-256-GCM. When BACKUP_ENCRYPTION_KEY is unset the script falls back to API_KEY_ENCRYPTION_KEY, so a plaintext backup is never written by accident. A separate BACKUP_ENCRYPTION_KEY is still recommended for defense in depth. An encrypted .enc file made by 4.0.0 or later carries its IV and auth tag inside it and is restored using the same key resolution, so a new backup needs only the file and the key. A backup from before that format keeps them in a .json sidecar, which has to stay next to the file.
- Rehearse a restore against a throwaway database before you rely on it.
- The first start of a new version backs up the database before it changes anything, whether you pulled a new image or new code. The in-app updater takes one itself, before it changes anything. It is a normal backup: same folder, same key, pruned after BACKUP_RETENTION_DAYS. On a start, a backup from the last hour counts and no second one is taken. The app answers once the backup is done, which takes a few minutes on a large database.
- If the backup cannot be written, the new version does not start and the log says why. Fix the cause, or go back to the version you ran before. SKIP_UPDATE_BACKUP=true in the environment updates without one, for when you already hold a backup of your own.
- node scripts/migrate/migrate.mjs writes a dump before it runs any DDL, whenever the plan has steps to run, so you do not have to remember step 1 of the upgrade for the migration itself. It uses the same format and the same key as a normal backup (the built-in dumper when pg_dump is missing), lands in <BACKUP_DIR>/pre-migration, and is pruned after MIGRATION_BACKUP_RETENTION_DAYS rather than BACKUP_RETENTION_DAYS. Because that folder sits inside BACKUP_DIR, the volume you mounted for backups already covers it. The in-app updater runs the same migrator, so it takes the same dump.
- If the dump cannot be written (a full volume, a folder the app cannot write to), the migration stops before it changes anything and says why. node scripts/migrate/migrate.mjs --skip-backup is the explicit way past it, for when you already hold a backup of your own.
- Prefer to manage backups outside the app? A managed Postgres (Neon, Supabase, RDS) with built-in automated backups, or a plain cron job, both work:
- API_KEY_ENCRYPTION_KEY encrypts two-factor seeds, Discord and GitHub tokens, the AI provider keys users save, webhook signing secrets and webhook addresses, the secret admin settings, the stored copy of each data export, and, while BACKUP_ENCRYPTION_KEY is unset, your backups. Swap it for a new value with nothing else in place and every one of those becomes unreadable at once. API keys are not on that list: they are stored as a one-way digest, so a rotation never touches them.
- The runbook below keeps the old key readable while node scripts/maintenance/db-rotate-key.mjs moves every value onto the new one, and then lets you drop the old key for good, which is the point when the old key has leaked.
- Out of .env is not out of use. Every backup taken before the rotation still needs the old key to restore, and a restored database is back on the old key until node scripts/maintenance/db-rotate-key.mjs runs on it again. For that restore, set the old key as BACKUP_ENCRYPTION_KEY, and as PREVIOUS_API_KEY_ENCRYPTION_KEY until the rotation has been run again. Keep a copy of the old key somewhere safe until every backup that needs it has been retired. If the old key leaked, those backups are as exposed as it is: retire them first.
- node scripts/maintenance/db-diagnose.mjs and node scripts/maintenance/db-diagnose-2fa.mjs try both keys, so a value still on the old key is reported as on the previous key, not as broken. What they call broken is a value neither key opens, and in the middle of a rotation that is most often a value under a key you have not set: one from before an earlier rotation, or from a restored backup.
- The repairs for it, node scripts/maintenance/db-repair.mjs and node scripts/maintenance/db-repair-2fa.mjs , clear the value, delete the row, revoke the key, pause the webhook or reset two-factor, which cannot be undone without the backup. Finish the rotation first, rule out an older key, and only then apply a repair.
- Restoring puts a backup into a database. It stops without --yes and prints what it would do, it decrypts the whole file and checks its authentication tag before a single byte reaches the database, and afterwards it prints row counts for the main tables so you have evidence the restore landed. The key that wrote the backup has to be in .env, as BACKUP_ENCRYPTION_KEY or, when that is unset, API_KEY_ENCRYPTION_KEY.
- A restore into a database that still has tables refuses to start unless you pass --replace. Do not reach for --force instead: it only lets the attempt start on a database that already has tables and replaces nothing, so the dump then stops at its first CREATE. Afterwards, if inserts fail with duplicate-key errors, run node scripts/maintenance/db-repair-sequences.mjs , see Database diagnostics and repair .
- A restore path you have never run is not a rollback plan. Point a throwaway database at a copy of your dump and bring the app up against it once, so the first time you run these commands is not during an outage.
- There is no deploy pipeline that does this for you, and no automatic rollback. Upgrading is five steps, in this order, and the first one is not optional. Coming from 3.9? The step-by-step for 4.0, in place or side by side, is Upgrading from 3.9 to 4.0 . Always go to a release tag, never to main. The in-app Updater is disabled in the published image ( VULNRADAR_UPDATER_DISABLED), so an image upgrades with the steps below.
- Take the backup in step 1 and keep it: it is your way back. Four changes in 4.0.0 are one-way. API keys are stored as a digest, so a 3.9.1 binary on the upgraded database accepts no API key. Webhook addresses and the secret admin settings are stored as ciphertext, so 3.9.1 delivers no webhook and loses staff single sign-on and the admin alert webhook. The stored Google sign-in data is deleted, so 3.9.1 on the upgraded database cannot sign an account in with Google. To go back, restore the backup taken just before the upgrade, as in Roll back .
- Everyone is signed out once, because over HTTPS the session cookie is now __Host-vulnradar_session. An install without HTTPS keeps the old name and signs nobody out. Tell your users before you start, and expect to sign in again yourself.
- Google sign-in is gone, and the way back into an account that only ever used it is a password, set from an email link. With no SMTP configured nothing is sent, and forgot-password cannot send either, so an instance whose super admin only signs in with Google would be locked out. Before you upgrade, have every such account, staff first, set a password under Profile, Security. Without SMTP a fresh sign-in is enough to do that. Or configure SMTP first, and each account gets one email with the link.
- On the Source tab, the rebase carries your edits to lib/config/config-values.ts forward, because they live on the local-config branch the install page had you create. If the rebase stops on a conflict, you and the release changed the same lines: resolve it, then continue with git rebase --continue.
- Two things make the ordering matter. instrumentation.ts applies the schema through apply-boot-schema at process boot, which is after the new container is already the running one, so leaving it to boot means there is no moment where the schema is advanced while the old code is still live. And the migrator that knows about the new schema version ships inside the new image, so running docker compose exec app would run the old version's migrator and find nothing to do. docker compose run --rm app gets you the new migrator without giving the new code any traffic.
- Skip step 4 and the new container boots, sees a database older than MIN_SCHEMA_VERSION, prints a SCHEMA VERSION MISMATCH box and exits 1, which is a crash loop, not a rollback.
- Staff single sign-on now trusts an email address only when the ID token says email_verified is true. Microsoft Entra ID sends no such claim unless you configure it, so on an Entra install every staff SSO sign-in is refused after this upgrade. Either add the claim at your provider, or have the super admin turn on STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED in Settings, Advanced. Only the super admin can set it, and a token that says false is still refused with it on. Until then, staff sign in another way, such as with a password.
- The details are in the staff SSO section of the administration docs .
- Stripe and the sign-in providers hold addresses of your server that used to sit under /api/v3. They moved to addresses with no version in them, and the old ones stop answering when API v3 retires. The old ones keep working until then, served by the same code, so nothing breaks on the day you upgrade except a sign-in provider that does not know the new redirect address yet.
- Do these with yourdomain.com replaced by your app URL. The new release sends the new redirect address to GitHub, Discord and your identity provider from its first sign-in, and a provider refuses an address it does not know, so register the new ones before step 5 above and keep the old ones beside them until the upgrade is done. A sign-in started on the old release comes back to the old address and still completes.
- Nothing else needs you. Stored avatar addresses are rewritten when the new release first boots, new mail carries the new unsubscribe link, and the badge builder hands out the new badge address. A badge already pasted somewhere keeps working until v3 retires; copy it again from the badge builder when you can.
- The server tells you what you missed. While an outside system still calls an old address, the server log gets one line an hour for it, for example [old-address] Stripe is still calling /api/v3/webhooks/stripe: change the webhook endpoint URL in the Stripe dashboard to /api/webhooks/stripe before API v3 retires , and the admin Overview shows an Old v3 addresses row for 30 days after the last such call.
- Installs that run from a source checkout can update from the Updater page in the admin panel instead of the steps above: bare Node under systemd or PM2, and the panel eggs that run VulnRadar from its own directory (Pterodactyl, Pelican, unRAID). Only the super admin can apply an update, and it asks for their password again and then for a second factor, whatever the Require 2FA for staff setting says: a code from their authenticator app, or a freshly emailed one.
- It downloads the release tarball, its checksum file and the cosign signature bundle of each from the GitHub release, and refuses a release that is missing any of the four. It verifies the checksum file's signature first, then the tarball's, and only then compares the checksum, so no hash is trusted before its signature is. The signatures must come from the project's release workflow on main or a version tag; anything else aborts the update.
- Without the cosign binary on the host the update stops before downloading anything. On a hosting panel, where you have no root and only the app folder is kept, put the binary at data/bin/cosign in that folder and make it executable; updates leave it alone. Setting VULNRADAR_UPDATER_ALLOW_UNSIGNED=true in the environment lets it continue on the checksum alone; the job is then marked unsigned in the panel and its log. It is an environment variable rather than an admin setting so that a stolen admin session cannot switch it on.
- It also downloads and verifies the release that is running now, to tell your files and edits from the release's. Your edits to lib/config/config-values.ts are backed up to backups/updater and merged into the new release's copy; if you and the release changed the same lines, the update stops before a file is copied and says where the backup is.
- Only files the previous release shipped are removed when the new one drops them, so files you added stay, and public/local (served at /local/...) is never touched: put your own static files there. .env.example is refreshed with each release and .env is left alone. It then puts the new version together in a folder of its own, runs npm ci --include=dev and the build there, then npm run db:migrate, which takes the pre-migration backup first. An install whose running version has no published release cannot use the updater, and it says so before changing anything.
- The update from 3.9 to 4.0.0 still runs the 3.9 updater, which does none of this. Before that one update, back up lib/config/config-values.ts and any files you added under public/, and after it run npm ci --include=dev before npm run build.
- Then the new version takes over. It starts beside the old one, visitors move to it once it answers, and the old one has up to 30 seconds to finish its requests before it stops, so there is nothing to restart. A scan that takes longer has to be started again. If a step before that fails, the version you have keeps running. If it fails after the migration, the database already has the changes of the new version, and the backup from right before it has the state it was in. While it works, the update needs disk space for a second copy of the app and memory for a build next to the running one.
- A game panel's disk limit has to allow for both copies, because the updater only sees the free space of the whole machine.
- Three kinds of install are updated in their own folder instead: one that was not started with npm start or node server.mjs, one without the disk space for a copy, and one with a source folder that is a link, a mount, or not the app's to change. The log says so, and when it is done you run npm run build and restart the process yourself. So does the update to 4.4.0, because the updater before it does that one. A new version of Node.js always needs a restart. The updater refuses to install a release older than the one running.
- The official Docker image sets VULNRADAR_UPDATER_DISABLED=true, so there the panel shows a reason instead of a button: anything the updater wrote into a container would be discarded the next time the container is recreated, so an image updates by being replaced, with the steps above. Vercel gets the same refusal, and so does any install whose app directory the process cannot create files in, since an update that fails part way through leaves the files describing a version that is not installed.
- There are two ways to do it, and the difference is what happens to the database you have now. In place boots 4.0 on the database DATABASE_URL already points at, so that database changes, and the backup you took first is the only way back. Side by side copies it into a new database with db:create and boots 4.0 on the copy, so the old database is never written to and going back is starting the old version again. In place is shorter. Side by side costs a second database and a few minutes of downtime, and is the one to pick when the instance matters more than the time.
- Either way, read the breaking changes first: two of them (the Stripe endpoint and the sign-in redirect addresses) are settings in other people's dashboards that you change by hand.
- This is the in-place path with the risk taken out: 4.0 never runs against the database you have now. The only 4.0 code that touches the old database is the copy, and the copy only reads it.
- To see for yourself that the old database was left alone, snapshot the counters before the copy and compare after. Row counts must match, and the three write counters must not move:
- Run it connected to the old database, once before and once after. Postgres publishes these counters a moment late, so wait several seconds after the copy ends. Reading does not change them, and the old schema's vulnradar_schema_meta row still says what it said.
- The 3.9 updater ends by running npm run db:migrate as a child of the running server, and that child inherits the server's environment. The database scripts read .env.local and .env but never replace a variable the shell already set, so it migrates whatever DATABASE_URL the server started with: the old database, which is the one this path exists to leave alone. Do the steps above by hand.
- What you have to do, checked against the 3.9.6 and 4.0 code. Anything not on this list needs nothing from you.
- The same table is on the versioning page for every address that moved, including the ones that need nothing from you. The steps for each are above, including the order that avoids a failed sign-in.
- The 3.9 image had npm, and the 3.9 docs ran the database commands through it. In 4.0 an npm command in the container fails with "npm: not found", because the image carries only Node. Every db:* script is a plain node scripts/... command:
- Run them as docker compose exec app node ... against the running container, or docker compose run --rm app node ... for a throwaway one. The image also turns the in-app updater off.
- Four secrets decide whether stored data still opens. None of them may change during the upgrade, and changing one afterwards is a rotation with its own steps, see Rotating the encryption key .
- v3 keeps answering on your instance after its sunset date unless you set API_V3_SUNSET_ENFORCE in the environment. It is off by default, so nothing you have calling v3 stops on the day you upgrade, and nothing stops later unless you choose it. Every v3 reply carries Deprecation and Sunset headers. The v4 migration guide has the rest.
- Nothing here needs you, but it is why a 4.0 database cannot be handed back to 3.9 without the backup. Each step is safe to repeat, and each one runs on the first boot of 4.0 against a 3.9 database, whether you got there in place or by copy.
- Billing is controlled by CONFIG_BILLING_ENABLED in lib/config/config-values.ts. The file ships with it true, so a self-hosted instance has plan limits until you set it to false and rebuild (the install page shows the line). With it false:
- With billing on, the plans are the new four, and nothing changes before that date: every account keeps the higher of its old and new limits, no feature moves behind a plan, and no history is deleted. The date, the limits and the retention windows are settings under Admin, Settings, Billing.
- Roll back by restoring the backup you took just before the upgrade, then putting the previous release back. Reverting the image alone is only safe when the new version changed nothing in the database. If it did, the old code will not tolerate the new schema, so the database has to go back too, and an upgrade across 4.0.0 changed data that cannot be converted back: API keys, webhook addresses and the secret settings.
- On a managed database, run docker compose stop app first, then restore into a new empty one and keep the old database until the app is back. If your provider gives you only the one, run DROP DATABASE vulnradar and CREATE DATABASE vulnradar OWNER vulnradar from psql, connected to any other database: Postgres refuses to drop the one you are in, or one the app still holds open. Then point DATABASE_URL at it and restore:
- The migrator does ship reversible transitions (every version file exports both an upgrade and a downgrade plan, and node scripts/migrate/migrate.mjs lets you pick an older target), but a downgrade changes the schema and nothing else, and it drops tables and columns and makes you type yes-delete-data to confirm. It cannot turn a digest back into an API key or ciphertext back into a webhook address. Restoring the backup you took in step 1 is the safer route and is the one to reach for unless you know exactly what the downgrade removes.
- The upgrade steps above run the migrator for you. This is what it does and how to run it by hand. This build requires v3.0.0 , so a database still on v2.0.0 is migrated up with the 2.0.0-to-3.0.0 step . The migrator reads vulnradar_schema_meta to detect the current schema (and fingerprints the tables when there is no row), picks the target version, builds a DDL plan, and applies it in a single transaction. Before it runs any DDL it writes a backup of its own, to <BACKUP_DIR>/pre-migration and pruned after MIGRATION_BACKUP_RETENTION_DAYS (default 90 days).
- Flags accepted by the CLI: --dry-run, --yes (non-interactive, accept every default) and --help. It also goes non-interactive on its own whenever stdin is not a terminal, which is what makes docker compose run --rm app node scripts/migrate/migrate.mjs work in a pipeline. The target version is selected interactively; downgrades require typing yes-delete-data.
- The image has no npm, so npm run db:migrate inside the container fails with "npm: not found". Every db:* script in package.json is a node scripts/... command, and that is what to run there. A source install can use either.
- To create a new database, for example to test an upgrade on a copy of production, use db:create:
- Copying a database from before 4.0 into the current schema converts the values 4.0 replaced, with the same mapping the migration uses: core_supporter and pro_supporter become pro, elite_supporter becomes team (the MRR snapshot buckets are merged), and a domain left at failed becomes pending, or reverify_failed if it was ever verified. Each table that holds such values gets a line saying how many were converted.
- A row the new database still refuses stops the copy with an [ERR] line naming the table, the constraint and the row's key, and the command exits 1. So does a table that comes up short in the final count. Any [ERR] means the new database is incomplete: drop it, fix the cause and run the command again. The source database is never modified. The only rows it skips are ones already orphaned in the source (their parent row does not exist there either), and it lists every one of them.
- VulnRadar compares its installed version against the latest GitHub release once per hour.
- Signed-in staff get this answer, cached for 1 hour upstream of GitHub. Anyone else gets the same keys with current set to the release line, engine and latest null and status unknown, so a script cannot use it to tell whether you are behind. Staff see the same comparison in the admin Updater.
- Every one of these reports before it writes. Run the diagnose command first and read the output; the repair commands only act on what the matching diagnostic flagged.

### Code examples
```bash
# Docker: run it in the app container (it writes to BACKUP_DIR, default ./backups)
docker compose exec app node scripts/backup-db.mjs

# A Node host, from the checkout
node scripts/backup-db.mjs
```

```bash
# crontab -e: every night at 03:00
0 3 * * * cd /opt/vulnradar.dev && docker compose exec -T app node scripts/backup-db.mjs >> /var/log/vulnradar-backup.log 2>&1
```

```bash
# Manual dump/restore straight through docker compose
docker compose exec postgres pg_dump -U vulnradar vulnradar > backup-$(date +%F).sql
cat backup-2026-06-18.sql | docker compose exec -T postgres psql -U vulnradar vulnradar
```

```bash
# Into an empty database: a new host, or one you just dropped and created.
# Stop the app first, so nothing writes while the restore runs.
docker compose stop app
docker compose run --rm app node scripts/restore-db.mjs --file=./backups/vulnradar-backup-<timestamp>.sql.gz.enc --yes
docker compose up -d app

# Over a database that already has tables: --replace drops what is in the
# public schema and loads the backup in the same transaction. A backup that
# does not apply leaves the database as it was.
docker compose stop app
docker compose run --rm app node scripts/restore-db.mjs --file=./backups/vulnradar-backup-<timestamp>.sql.gz.enc --replace --yes
docker compose up -d app
```

```bash
# 1. Back up, and note the tag you are on. This is your way back.
docker compose exec app node scripts/backup-db.mjs
grep 'image: ghcr' docker-compose.yml

# 2. Edit the app service's tag in docker-compose.yml to the new release:
#      image: ghcr.io/vulnradar/vulnradar:v<new>

# 3. Pull the new image. This does NOT swap the running container yet.
docker compose pull app

# 4. Run the NEW image's migrator against the database, with the old
#    container still serving traffic. 'run --rm' starts a throwaway
#    container and never touches the 'app' service.
docker compose run --rm app node scripts/migrate/migrate.mjs --dry-run   # read the plan
docker compose run --rm app node scripts/migrate/migrate.mjs

# 5. Now swap in the new version
docker compose up -d
docker compose logs -f app
```

```bash
cd vulnradar.dev

# 1. Back up, and write down where you are. This is your way back.
docker compose exec app node scripts/backup-db.mjs
git describe --tags

# 2. Move your local-config branch onto the new release tag.
git fetch --tags && git rebase v<new>

# 3. Build the new image. This does NOT swap the running container yet.
docker compose build app

# 4. Run the NEW image's migrator against the database, with the old
#    container still serving traffic. 'run --rm' starts a throwaway
#    container from the image you just built and never touches the
#    'app' service, so the schema advances while the old code is live.
docker compose run --rm app node scripts/migrate/migrate.mjs --dry-run   # read the plan
docker compose run --rm app node scripts/migrate/migrate.mjs

# 5. Now swap in the new version
docker compose up -d
docker compose logs -f app
```

```bash
docker compose exec postgres pg_dump -U vulnradar -Fc vulnradar > before-4.0.dump
docker compose exec app node scripts/backup-db.mjs
```

```text
[VulnRadar] Schema version: v3.0.0 (required: v3.0.0) ✓
[VulnRadar] Staff plan floor: user 1 (super_admin) team -> business
[VulnRadar] Carried 12 verdict(s) and 3 remediation status(es) over to the new finding ids.
```

## Configuration
Route: /docs/config

VulnRadar uses a two-layer config model: non-secret tunables live in TypeScript source, secrets live in your environment. Here's how it all fits together.

### Sections
- **Overview** (`#overview`)
- **Quick Reference** (`#quick-reference`)
- **Architecture** (`#architecture`)
- **Layer 1: Static App Config** (`#layer-1`)
- **Admin Settings Page** (`#admin-settings`)
- **Build-time vs runtime variables** (`#build-time-variables`)
- **Layer 2: Runtime Secrets** (`#layer-2`)
- **AI Providers & Models** (`#ai-models`)
- **Validation** (`#validation`)

### Callouts
> **WARNING: A rebuild does not pick up a saved build-tier value**
> This page used to say build-tier changes "show up after the next build and deploy". That is false and it is worth being blunt about, because it is the kind of thing an operator only finds out after a deploy that changed nothing. No build step reads system_settings: prebuild only compiles the knowledge files, and next build compiles the literals in lib/config/config-values.ts. So a rebuild reads the source constant again and the saved row stays ignored, forever. To change a build-tier value for real, edit config-values.ts (or set the NEXT_PUBLIC_* variable named in that field's help text) and rebuild. APP_URL is the single exception. serverAppUrl() in lib/config/server-app-url.ts reads the saved row live, then the APP_URL and NEXT_PUBLIC_APP_URL environment variables as the running container sees them. It builds the OAuth redirect_uri for the GitHub and Discord sign-in and connect routes and staff SSO, so an edit there takes effect for those with no rebuild. Only the super admin can save it, and only as an https origin with no path, query or credentials (http is accepted for localhost and 127.0.0.1).

> **WARNING: Set the URL in the container's environment**
> The published image is built with NEXT_PUBLIC_APP_URL empty and takes your URL when it starts. No image copies its build value into the running container's environment: if one did, a container started with no URL would quietly use whatever the image was built with. So a pulled image and one you built yourself both need APP_URL or NEXT_PUBLIC_APP_URL set when the container starts. Both compose files pass NEXT_PUBLIC_APP_URL from .env. With a plain docker run or a Kubernetes manifest, set one of them yourself. Without either, the server stops at boot and names the setting.

> **INFO: ~30 second propagation**
> The resolver caches the whole table for 30 seconds so a value read on every request (like a rate limit) does not hit Postgres every time. The admin who makes a change sees it immediately (the write clears that process's cache); every other running instance picks it up the next time its own 30 second cache expires. Build-tier keys have no propagation story at all: they change when you ship a new build.

> **WARNING: Behind a proxy, set NEXT_PUBLIC_APP_URL**
> With nothing saved and the variable unset, the address falls back to the request's own origin, which behind a reverse proxy can be an internal address, or the right host over plain HTTP because that is how the proxy talks to the app. The provider then sees a redirect URI you never registered. Set NEXT_PUBLIC_APP_URL to the public address and the problem goes away. A value saved for APP_URL in the admin panel overrides it, so check there too if the address you registered is not the one the provider reports.

> **WARNING: AI features need real context**
> Verifying findings or summarizing a full scan means loading a lot of scan output into the prompt. As a floor, look for a model with around 300,000 tokens of context. A small local model such as Ollama's default llama3.2 has nowhere near that: it will degrade or break outright as more context gets loaded. See Going to production, AI providers before pointing AI features at a local model.

### Tables
**Table: Where each kind of value lives and how to change it**

| Kind of value | How to change it |
|---|---|
| Build tier: app name, branding, SEO | Edit lib/config/config-values.ts or set the NEXT_PUBLIC_* build arg, then rebuild. |
| Runtime tier: rate limits, feature flags, billing, timeouts | Admin > Settings, or a bare-key env var such as RATE_LIMIT_LOGIN_ATTEMPTS=10. The database value wins. |
| The deployment's own URL | NEXT_PUBLIC_APP_URL or APP_URL in .env, then recreate the container. No rebuild. |
| Secrets: database URL, encryption keys, SMTP, OAuth, Stripe secret key | .env |

**Table: Configuration table 2**

| What you want to change | Where | Needs a source build |
|---|---|---|
| App name, emails, branding, SEO | lib/config/config-values.ts (or the NEXT_PUBLIC_* env var named in the field's help), then rebuild. Saving these in Admin -> Settings records the value but does not change what the app renders. | Yes |
| Your own domain | .env as NEXT_PUBLIC_APP_URL (or APP_URL), then docker compose up -d app, or restart the server. | No |
| Who operates the instance, the DMCA agent, the hosting credit | .env as OPERATOR_NAME and the names beside it, then docker compose up -d app, or restart the server. | No |
| Rate limits, feature flags, billing plans, retention | Admin -> Settings (takes effect within ~30s, no restart). Falls back to lib/config/config-values.ts. | No |
| Database URL, API encryption key, Stripe secret keys | .env (or docker-compose.yml env) | No |
| SMTP credentials, Discord OAuth | .env | No |
| Turnstile | .env as NEXT_PUBLIC_TURNSTILE_SITE_KEY, then docker compose build app or npm run build. | Yes |
| Stripe checkout | .env as NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY, then docker compose build app or npm run build. | Yes |

**Table: Configuration table 3**

| Constant | Default | Toggles |
|---|---|---|
| CONFIG_FEATURE_DEMO_MODE | true | /demo page and /api/v4/demo-scan |
| CONFIG_FEATURE_TEAMS | true | Team creation + membership |
| CONFIG_FEATURE_API_KEYS | true | Bearer-key generation |
| CONFIG_FEATURE_WEBHOOKS | true | Scan-complete webhooks |
| CONFIG_FEATURE_SCHEDULED_SCANS | true | Scheduled /api/internal/schedules |
| CONFIG_FEATURE_BULK_SCANS | true | POST /api/v4/scan/bulk |
| CONFIG_FEATURE_PDF_REPORTS | true | PDF export of findings |
| CONFIG_FEATURE_EMAIL_NOTIFICATIONS | true | Email delivery for scan-complete + notifications |

**Table: The redirect URI each sign-in flow needs registered**

| Flow | Register this URI | Notes |
|---|---|---|
| GitHub: sign-in, sign-up, linking, repository connect | /api/auth/oauth/github/callback | One URI for all four. The repository scanner's connect flow returns through the sign-in callback and is told apart by its signed state. |
| Discord sign-in and sign-up | /api/auth/oauth/discord/callback | Creates an account on first use. |
| Discord, Profile, Connections | /api/auth/discord/callback | Attaches Discord to an account that already exists. Register this one in the same Discord application as the line above; leaving either out breaks just that flow. |
| Staff SSO (OIDC) | /api/auth/staff-oidc/callback | Registered with your own identity provider, not the three above. See Administration, Staff SSO. |

**Table: NEXT_PUBLIC variables, what each sets and what applies a change**

| Variable | What it sets | Needs |
|---|---|---|
| NEXT_PUBLIC_APP_URL | Your own domain in pages, canonical tags, social cards, sitemap.xml, the API document and email links. The server reads it when it starts, and that wins over the value a build had. APP_URL, if set, wins over both. | docker compose up -d app, or a restart of the server. No rebuild, on a pulled image either. |
| NEXT_PUBLIC_SUPPORT_EMAIL | An older name for SUPPORT_EMAIL, still read. Admin > Settings > Support email wins over both, then SUPPORT_EMAIL. | docker compose up -d app, or a restart of the server. No rebuild, on a pulled image either. |
| NEXT_PUBLIC_TURNSTILE_SITE_KEY | Turns on the Turnstile widget. The secret key beside it is an ordinary runtime variable. | docker compose build app, or npm run build |
| NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY | Stripe checkout in the browser. | docker compose build app, or npm run build |
| NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION | Google verification token. A fallback only: set GOOGLE_SITE_VERIFICATION on the running container instead, which needs no rebuild. | npm run build. Not a Docker build arg, so under Docker set GOOGLE_SITE_VERIFICATION on the container instead |
| NEXT_PUBLIC_BING_SITE_VERIFICATION | Bing verification token. A fallback only: set BING_SITE_VERIFICATION on the running container instead, which needs no rebuild. | npm run build. Not a Docker build arg, so under Docker set BING_SITE_VERIFICATION on the container instead |
| NEXT_PUBLIC_IPV4_ECHO_URL | IPv4 capture on dual-stack sign-ins. | npm run build. Not a Docker build arg, so under Docker add it to the Dockerfile and to build.args in docker-compose.yml first |
| NEXT_PUBLIC_DISCORD_INVITE_URL | Discord invite URL | docker compose build app, or npm run build |
| NEXT_PUBLIC_CHROME_WEB_STORE_URL | Chrome Web Store listing URL | docker compose build app, or npm run build |
| NEXT_PUBLIC_FIREFOX_ADDON_URL | Firefox Add-ons listing URL | docker compose build app, or npm run build |
| NEXT_PUBLIC_SOCIAL_YOUTUBE_URL | YouTube channel URL | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SOCIAL_YOUTUBE_URL in lib/config/config-values.ts, then docker compose build app |
| NEXT_PUBLIC_SOCIAL_TIKTOK_URL | TikTok profile URL | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SOCIAL_TIKTOK_URL in lib/config/config-values.ts, then docker compose build app |
| NEXT_PUBLIC_SOCIAL_INSTAGRAM_URL | Instagram profile URL | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SOCIAL_INSTAGRAM_URL in lib/config/config-values.ts, then docker compose build app |
| NEXT_PUBLIC_SOCIAL_X_URL | X (Twitter) profile URL | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SOCIAL_X_URL in lib/config/config-values.ts, then docker compose build app |
| NEXT_PUBLIC_SOCIAL_MASTODON_URL | Mastodon profile URL | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SOCIAL_MASTODON_URL in lib/config/config-values.ts, then docker compose build app |
| NEXT_PUBLIC_SOCIAL_BLUESKY_URL | Bluesky profile URL | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SOCIAL_BLUESKY_URL in lib/config/config-values.ts, then docker compose build app |
| NEXT_PUBLIC_SOCIAL_LINKEDIN_URL | LinkedIn page URL | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SOCIAL_LINKEDIN_URL in lib/config/config-values.ts, then docker compose build app |
| NEXT_PUBLIC_SOCIAL_REDDIT_URL | Reddit community URL | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SOCIAL_REDDIT_URL in lib/config/config-values.ts, then docker compose build app |
| NEXT_PUBLIC_SOCIAL_RSS_URL | RSS feed URL | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SOCIAL_RSS_URL in lib/config/config-values.ts, then docker compose build app |
| NEXT_PUBLIC_SEO_TWITTER_HANDLE | Twitter handle | npm run build. Not a Docker build arg, so under Docker edit CONFIG_SEO_TWITTER_HANDLE in lib/config/config-values.ts, then docker compose build app |

**Table: Context window and max output tokens per AI model, from lib/ai/model-catalog.ts**

| Provider | Model | Context window | Max output tokens | Notes |
|---|---|---|---|---|
| OpenAI | GPT-6.3 Astra | 1,050,000 | 128,000 | Supports extended thinking. |
| OpenAI | GPT-6.2 Sol | 1,050,000 | 128,000 | Supports extended thinking. |
| OpenAI | GPT-6.2 Astra | 1,050,000 | 128,000 | Supports extended thinking. |
| OpenAI | GPT-6.1 Terra | 1,050,000 | 128,000 | Supports extended thinking. |
| OpenAI | GPT-6.1 Sol | 1,050,000 | 128,000 | Supports extended thinking. |
| OpenAI | GPT-6 Luna | 1,050,000 | 128,000 | Supports extended thinking. The cheapest of the GPT-6 line. |
| OpenAI | GPT-5.5 | 1,050,000 | 128,000 | Supports extended thinking. |
| OpenAI | GPT-5.4 | 1,050,000 | 128,000 | Supports extended thinking. |
| OpenAI | GPT-5.4 mini | 400,000 | 128,000 | Supports extended thinking. |
| Anthropic (Claude) | Claude Fable 5.2 | 1,000,000 | 128,000 | Supports extended thinking. Needs 30-day data retention on your Anthropic account. |
| Anthropic (Claude) | Claude Opus 5.6 | 1,000,000 | 128,000 | Supports extended thinking. Needs 30-day data retention on your Anthropic account. |
| Anthropic (Claude) | Claude Sonnet 5.6 | 1,000,000 | 128,000 | Supports extended thinking. |
| Anthropic (Claude) | Claude Haiku 5.5 | 1,000,000 | 128,000 | Supports extended thinking. The fastest and cheapest current Claude. |
| Anthropic (Claude) | Claude Opus 5.5 | 1,000,000 | 128,000 | Supports extended thinking. |
| Anthropic (Claude) | Claude Sonnet 5.5 | 1,000,000 | 128,000 | Supports extended thinking. |
| Anthropic (Claude) | Claude Fable 5.1 | 1,000,000 | 128,000 | Supports extended thinking. |
| Anthropic (Claude) | Claude Opus 5 | 1,000,000 | 128,000 | Supports extended thinking. Elevated safety classifiers may decline requests that look like exploit or malware content, even in a legitimate security-scanning context. |
| Anthropic (Claude) | Claude Sonnet 5 | 1,000,000 | 128,000 | Supports extended thinking. |
| Anthropic (Claude) | Claude Opus 4.8 | 1,000,000 | 128,000 | Supports extended thinking. |
| Anthropic (Claude) | Claude Haiku 4.5 | 200,000 | 64,000 | Supports extended thinking. |
| Google Gemini | Gemini 4 Carbon | 1,048,576 | 65,536 | Supports extended thinking. |
| Google Gemini | Gemini 4 Neon | 1,048,576 | 65,536 | Supports extended thinking. |
| Google Gemini | Gemini Helium | 1,048,576 | 65,536 | Supports extended thinking. |
| Google Gemini | Gemini 4 Hydrogen | 1,048,576 | 65,536 | Supports extended thinking. |
| Google Gemini | Gemini 3.8 Flash | 1,048,576 | 65,536 | Supports extended thinking. |
| Google Gemini | Gemini 3.6 Flash | 1,048,576 | 65,536 | Supports extended thinking. |
| Google Gemini | Gemini 3.5 Flash-Lite | 1,048,576 | 65,536 | Supports extended thinking. |
| Groq | GPT-OSS 120B | 131,072 | 65,536 | Supports extended thinking. |
| Groq | Qwen3.8 27B | 131,072 | 16,384 | Supports extended thinking. A Groq preview model. |
| Groq | GPT-OSS 20B (fast) | 131,072 | 65,536 | Supports extended thinking. |
| Groq | Llama 3.3 70B | 131,072 | 32,768 | Groq serves this to Enterprise accounts only since August 2026. |
| Groq | Llama 3.1 8B | 131,072 | 131,072 | Groq serves this to Enterprise accounts only since August 2026. |
| Mistral | Mistral Large 4 | 1,000,000 | not verified | Supports extended thinking. |
| Mistral | GLM-5.4 (hosted by Mistral) | 1,000,000 | 128,000 | Supports extended thinking. |
| Mistral | Mistral 5 Flash | 1,000,000 | 256,000 | Public preview. |
| Mistral | Mistral 5 Nano | 1,000,000 | 256,000 | Public preview. |
| Mistral | Mistral Small 4 | 256,000 | not verified | - |
| Mistral | Ministral 14B | 256,000 | not verified | - |
| OpenRouter | Claude Opus 5.6 | 1,000,000 | 128,000 | Supports extended thinking. |
| OpenRouter | GPT-6.3 Astra | 1,050,000 | 128,000 | Supports extended thinking. |
| OpenRouter | Gemini 4 Carbon | 1,048,576 | 943,718 | Supports extended thinking. |
| OpenRouter | Grok 4.7 | 500,000 | 450,000 | Supports extended thinking. |
| OpenRouter | Claude Sonnet 5.6 | 1,000,000 | 128,000 | Supports extended thinking. |
| OpenRouter | Mistral Large 4 | 1,048,576 | 262,144 | Supports extended thinking. |
| OpenRouter | MiniMax M4 | 1,048,576 | 943,718 | Supports extended thinking. |
| OpenRouter | GPT-6 Luna | 1,050,000 | 128,000 | Supports extended thinking. |
| OpenRouter | Claude Haiku 5.5 | 1,000,000 | 128,000 | Supports extended thinking. |
| Together AI | Kimi K3.1 Pro | 1,048,576 | not verified | - |
| Together AI | GLM-5.3 | 1,048,575 | not verified | Supports extended thinking. |
| Together AI | DeepSeek V4.1 Flash | 1,000,000 | not verified | - |
| Together AI | MiniMax M3.1 Flash | 1,048,576 | not verified | Supports extended thinking. |
| Together AI | Kimi K3 | 1,048,576 | not verified | Supports extended thinking. |
| Together AI | Qwen3.5 9B (small) | 262,144 | not verified | Supports extended thinking. |
| MiniMax | MiniMax M4 | 1,000,000 | 256,000 | Supports extended thinking. |
| MiniMax | MiniMax M4 Highspeed | 1,000,000 | 256,000 | Supports extended thinking. Pay-as-you-go keys only; not part of MiniMax's subscription plans. |
| MiniMax | MiniMax M3.1 Flash | 1,000,000 | 512,000 | Supports extended thinking. |
| MiniMax | DeepSeek Flash (hosted by MiniMax) | 1,000,000 | 384,000 | Supports extended thinking. |
| DeepSeek | DeepSeek V4 Pro | 1,000,000 | 384,000 | Supports extended thinking. |
| DeepSeek | DeepSeek V4.1 Flash | 1,000,000 | 384,000 | Supports extended thinking. |
| MiniMax (Anthropic API) | MiniMax M4 | 1,000,000 | 256,000 | Supports extended thinking. |
| MiniMax (Anthropic API) | MiniMax M4 Highspeed | 1,000,000 | 256,000 | Supports extended thinking. Pay-as-you-go keys only; not part of MiniMax's subscription plans. |
| MiniMax (Anthropic API) | MiniMax M3.1 Flash | 1,000,000 | 512,000 | Supports extended thinking. |
| MiniMax (Anthropic API) | DeepSeek Flash (hosted by MiniMax) | 1,000,000 | 384,000 | Supports extended thinking. |
| xAI (Grok) | Grok 4.7 | 500,000 | not verified | Supports extended thinking. |
| xAI (Grok) | Grok 4.6 | 500,000 | not verified | Supports extended thinking. |
| xAI (Grok) | Grok 4.5 | 500,000 | not verified | Supports extended thinking. |
| xAI (Grok) | Grok 4.3 | 1,000,000 | not verified | Supports extended thinking. |
| xAI (Grok) | Grok 4.20 (reasoning) | 1,000,000 | not verified | Supports extended thinking. |
| xAI (Grok) | Grok 4.20 (no reasoning) | 1,000,000 | not verified | - |

### Notes
- VulnRadar has a two-layer configuration model designed to keep secrets out of source code while making non-secret deployment settings easy to customize for self-hosters.
- Single source of truth: lib/config/config-values.ts exports raw CONFIG_* constants. registry.ts classifies each one into a runtime or build tier. A runtime key is read through runtime-config.ts on every use, which resolves it as database ?? environment ?? shipped default. A build key is compiled in: the running app reads the CONFIG_* constant (or its NEXT_PUBLIC_* env override) and never looks at the database row at all. Everything else (derived objects, route maps, client-safe subsets) is built from that.
- Edit config-values.ts to change any shipped default; use the admin Settings tab to change a runtime-tier value on a running deployment.
- Edit lib/config/config-values.ts to change the shipped default for any of these. What that edit costs you depends on the setting's tier. General, Social, Branding, and SEO values are build tier: editing the constant (or the NEXT_PUBLIC_* env var named in the field's help text) and rebuilding is the only way to change them. Most of the rest (rate limits, feature flags, billing, scan timeouts, auth windows, and more) are runtime tier and can also be overridden without touching source, from the Admin Settings Page below.
- Both are compiled constants with no admin-panel field and no environment override: edit config-values.ts and rebuild.
- Every limit is a runtime setting. Attempts, windows and defaults are in the generated Rate Limits group further down, so there is no second copy here to go stale. Each shipped default is the key with a CONFIG_ prefix, such as CONFIG_RATE_LIMIT_LOGIN_ATTEMPTS, and every window is in minutes.
- The /demo page lets unauthenticated visitors run scans. Rate-limited per IP.
- Disable demo mode entirely with CONFIG_FEATURE_DEMO_MODE = false.
- Plan catalogs (limits per plan) live in lib/billing/catalog.ts. The values below only configure the upper bounds and the retention window.
- 354 of the values above also have a row in the system_settings database table and a control on /admin 's Settings tab, sign in as an admin to reach it. The tab list there (Operations, General, Social, Branding, SEO, Features, Billing, Referrals, Rate Limits, Scanning, Authentication, AI, Demo, Advanced) and every field on it is generated from the same registry that generates the reference tables below, so the two cannot drift apart. Read the next subsection before you rely on a value you saved there: a control existing on that page does not mean the running app reads it.
- Every setting on the page is one of two tiers:
- This page used to say build-tier changes "show up after the next build and deploy". That is false and it is worth being blunt about, because it is the kind of thing an operator only finds out after a deploy that changed nothing. No build step reads system_settings: prebuild only compiles the knowledge files, and next build compiles the literals in lib/config/config-values.ts. So a rebuild reads the source constant again and the saved row stays ignored, forever.
- To change a build-tier value for real, edit config-values.ts (or set the NEXT_PUBLIC_* variable named in that field's help text) and rebuild.
- APP_URL is the single exception. serverAppUrl() in lib/config/server-app-url.ts reads the saved row live, then the APP_URL and NEXT_PUBLIC_APP_URL environment variables as the running container sees them. It builds the OAuth redirect_uri for the GitHub and Discord sign-in and connect routes and staff SSO, so an edit there takes effect for those with no rebuild. Only the super admin can save it, and only as an https origin with no path, query or credentials (http is accepted for localhost and 127.0.0.1).
- Links that carry a token never read the saved row: the links in password-reset, verification, and signup emails, staff and team invites, and every unsubscribe link. secretLinkAppUrl() builds them from the APP_URL and NEXT_PUBLIC_APP_URL environment variables alone, then CONFIG_APP_URL, so an admin cannot point them at a domain they control.
- Everything else that prints the URL (pages, canonical tags, social cards, sitemap.xml, robots.txt, llms.txt, the OpenAPI document, reports and the links in other emails) uses the same two variables, in the same order, as the server had them when it started. Then come the value the build had and CONFIG_APP_URL. So when the build and the running container disagree, the container wins. A saved row does not reach any of these.
- The published image is built with NEXT_PUBLIC_APP_URL empty and takes your URL when it starts. No image copies its build value into the running container's environment: if one did, a container started with no URL would quietly use whatever the image was built with. So a pulled image and one you built yourself both need APP_URL or NEXT_PUBLIC_APP_URL set when the container starts. Both compose files pass NEXT_PUBLIC_APP_URL from .env. With a plain docker run or a Kubernetes manifest, set one of them yourself. Without either, the server stops at boot and names the setting.
- A build-tier registry entry is therefore a reference record of a compiled value. If a value has to be admin-editable, it needs a getSetting() reader and a runtime tier, not a build-tier row. APP_URL is the one build-tier key the panel still saves, for the OAuth redirects described above, and only the super admin can save it.
- The database wins because that is the layer the admin panel edits. An environment variable of the same name comes next, so a container can pin a value without a database write. The shipped CONFIG_* constant is the last resort, which is why a fresh install with an empty system_settings table behaves exactly as it does today.
- That environment variable is the bare registry key, with no CONFIG_ or NEXT_PUBLIC_ prefix: RATE_LIMIT_LOGIN_ATTEMPTS=10 in .env applies until someone saves a value in Admin > Settings, and from then on the database value wins. Each runtime row in the tables below names its variable.
- This chain does not apply to build-tier keys. Nothing calls the resolver for them, so the first term is inert: they are the compiled constant, or its NEXT_PUBLIC_* environment override (except GOOGLE_SITE_VERIFICATION and BING_SITE_VERIFICATION, which the running server reads on each request, and NEXT_PUBLIC_APP_URL and the OPERATOR_*, DMCA_* and HOSTING_PROVIDER_* names, which it reads when it starts), and nothing else. The one place the chain does run for a build key is serverAppUrl() reading APP_URL for OAuth redirects, described above.
- A field whose saved value differs from the shipped default shows a Customized badge. Saving exactly the default removes the saved value, unless an environment variable sets another one: the saved value then stays, because it is what overrides the variable. Anything saved has a reset control next to it. Reset deletes the database row rather than writing today's default value back into it.
- If a later release ships a different default for that setting, an instance that reset to default picks up the new default automatically on upgrade; an instance that still has an explicit override does not, on purpose.
- Five settings can be saved or reset by the super admin alone. APP_URL decides where every sign-in and connect flow returns to. STAFF_OIDC_ISSUER_URL, STAFF_OIDC_CLIENT_ID and STAFF_OIDC_CLIENT_SECRET decide which identity provider staff SSO trusts, and whoever picks the provider decides which staff account its ID tokens sign into, the super admin's included. STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED decides whether staff SSO trusts an ID token that has no email_verified claim, which Microsoft Entra ID leaves out unless you configure it; a token that says false is refused either way.
- Any other admin who tries gets a 403, and the attempt is written to the audit log like every change.
- The Export button downloads every setting that currently has a database override as JSON, useful for support requests ("what has this instance customized") and for cloning a configuration into a second environment.
- Next.js copies every NEXT_PUBLIC_* value into the compiled code while it builds, so these are the variables where editing .env and recreating the container changes nothing in the browser. Everything else in .env is read when the process starts, and docker compose up -d app picks it up.
- NEXT_PUBLIC_APP_URL and NEXT_PUBLIC_SUPPORT_EMAIL are the exceptions: the server reads them again when it starts and hands the value to the browser with each page, so they need a restart and no build. The published image is built with every one of these empty, so Turnstile and Stripe checkout need a source build from a checkout. A Docker build does not see .env as a file: only the names docker-compose.yml lists under build.args reach it, and the table says which those are.
- All secrets live in .env (or in docker-compose.yml as the environment block). Runtime validation is performed by lib/config/env.ts using Zod and called from instrumentation.ts at server startup. A missing or malformed required variable crashes the process before it accepts any requests.
- Values do not move to the new key on their own. node scripts/maintenance/db-rotate-key.mjs re-encrypts every one still on the old key (a dry run first, then --apply), and says when nothing is left on it. API keys are not affected, because they are stored as a one-way digest rather than encrypted. The order of steps, what to check, and the repair command to avoid are in Backups and upgrades, Rotating the encryption key .
- The mail relay behind password reset, email verification, emailed codes and webhook lifecycle emails. Turning it on changes how sign-up works, so read Going to production, Email before you set it.
- If Stripe keys are unset, billing endpoints return 503. Registering the webhook and the events it needs are in Going to production, Stripe billing .
- For the switch, create one role in your server for each badge you want to show, with the badge's name: Beta Tester, Early Supporter, Contributor, Bug Hunter, Verified, Premium and Referral Partner. The Founder badge uses a role called Founding Member. A badge without a role is left out.
- The bot needs the Create Invite permission to add people and Manage Roles to give roles, and its own role has to sit above the badge roles in the server's list. A role that can manage, moderate, kick, ban or mention everyone is ignored, so a badge never hands out power. The bot only takes off roles it added itself.
- Both providers (GitHub, Discord) sign in through /api/internal/auth/oauth/[provider]; each button appears only when its client id and secret are present.
- GitHub and Discord compare the redirect_uri this app sends with the list you registered, as an exact string. A missing or different one fails on the provider's page with a redirect mismatch, not with an error from this app. Register these, each prefixed with your app URL:
- These paths do not move. They are registered in consoles outside this codebase, so a release that changes how the API is laid out leaves them where they are.
- What "your app URL" is. For every flow above the app builds the address in this order: the APP_URL row in Admin, Settings if one is saved, then the APP_URL or NEXT_PUBLIC_APP_URL environment variable, then the origin of the request it is answering. The shipped CONFIG_APP_URL is not consulted, on purpose: redirecting a misconfigured deployment to a domain it does not own is worse than trusting the request. The result has to match what you registered exactly, scheme, host and port, with no trailing slash.
- With nothing saved and the variable unset, the address falls back to the request's own origin, which behind a reverse proxy can be an internal address, or the right host over plain HTTP because that is how the proxy talks to the app. The provider then sees a redirect URI you never registered. Set NEXT_PUBLIC_APP_URL to the public address and the problem goes away. A value saved for APP_URL in the admin panel overrides it, so check there too if the address you registered is not the one the provider reports.
- Read straight from the environment (not the admin settings) when the pool is constructed, so a change needs a process restart. Sensible defaults ship; override only if you have measured a need:
- Turnstile is auto-enabled when the site key is present. It protects the five write endpoints that verify a token: signup, the contact form, the link check and scam reports, which need no account, and support ticket creation, which does. Password reset is not one of them; that flow is defended by RATE_LIMIT_FORGOT_PASSWORD_* per IP and per email address instead.
- The reputation check and the software-inventory CVE correlation are all optional. Web Risk is skipped when its key is unset, URLhaus is still asked without one and may refuse the request, and no source ever reports a clean result it could not actually verify (a missing key or error reads as unavailable, not clean). The fixed hosts the server calls are listed, with what is sent and what happens when each is blocked, under Self-Hosting, Network egress .
- Optional. When both are set, the "View Page" button on scan results opens a remote BrowserBase session in a popup. Each session is hard-clamped to 360 seconds (6 minutes). The popup auto-ends the session when it closes, so no history is retained server-side. See Scanning, What the result panels show .
- Two independent limits apply on top of the per-session cap: a monthly minute allowance per plan (top-ups are available in Profile > Billing once it runs out), and an account-wide concurrency cap on how many sessions can be open at once across every user combined, matching this deployment's actual BrowserBase plan. A request that arrives at the concurrency cap queues automatically (paid plans admitted ahead of free) instead of failing outright.
- AI features (chat, finding verification, audit summaries) work against any OpenAI-compatible endpoint or Anthropic's native API, resolved in lib/ai/provider.ts. Without any of these set, AI features stay off.
- Set DISABLE_CSP=1 in .env.local to ship the app without any CSP, COOP, CORP, X-Frame-Options, or Permissions-Policy headers. Use this when debugging a third-party embed (BrowserBase, Turnstile, embedded videos, etc.) and you want to confirm whether CSP is the blocker. Never set this in production. With NODE_ENV=production the server refuses to start with it set.
- Environment variables with no admin-panel field, because they have to work when the panel cannot, or because they are about how the process is deployed rather than how it behaves.
- The footer, the legal pages, receipts and the structured data name whoever runs the server. All of these ship empty: the pages then say "the operator of this instance", receipts carry no billed-by line, and the DMCA page names no agent. The server reads them when it starts, so a pulled image needs no rebuild. The legal pages that ship are a starting point; have your own terms.
- All optional. Read by the built-in backup/restore scripts ( node scripts/backup-db.mjs / node scripts/restore-db.mjs) and the /admin Backup button. They use pg_dump when the postgresql-client package is on PATH and a built-in dumper when it is not. See Backups, upgrades and rollback .
- Read by docker-compose.yml; not used by the app itself.
- Under compose, DATABASE_URL and DATABASE_SSL in .env are not used: the compose file builds the URL for its bundled Postgres from the three variables above and sets it on the app service, which takes precedence. To point a compose deployment at a managed database, see Self-Hosting to Using a managed PostgreSQL .
- An older .env may still carry DB_PORT. Nothing reads it: docker-compose.yml publishes no host port for Postgres at all, so the database is reachable only from inside the compose network at postgres:5432.
- Real context-window and max-output-token limits per model, for every provider currently in lib/ai/model-catalog.ts . Numbers come straight from each provider's own published specs. "Not verified" means the provider does not publish that number, not that the model has no limit. The list is a selection: an account can use any other model of the same provider by its ID. Maintainers check it against the providers' live model lists with npm run check:ai-models.
- Verifying findings or summarizing a full scan means loading a lot of scan output into the prompt. As a floor, look for a model with around 300,000 tokens of context. A small local model such as Ollama's default llama3.2 has nowhere near that: it will degrade or break outright as more context gets loaded. See Going to production, AI providers before pointing AI features at a local model.
- The config system has four validation gates, each catching a different class of mistake:

### Code examples
```text
lib/config/
├── config-values.ts        ← SOURCE OF TRUTH (raw CONFIG_* constants)
├── registry.ts             ← SETTINGS_REGISTRY: type, bounds, admin tab, tier
├── runtime-config.ts       ← Resolver for runtime-tier keys:
│                             database ?? environment ?? default
├── constants.ts            ← Re-exports + derived route/error maps
├── client-constants.ts     ← Client-safe subset (no server-only values)
├── env.ts                  ← Zod validation of required env vars at boot
├── brand.ts                ← Logo, colours, and other branding derivations
├── check-stats.generated.ts← Generated check counts (npm run checks:compile)
└── public-paths.ts         ← Middleware public-path allowlist
```

```text
resolve(key) = database value  ??  environment override  ??  shipped default
```

### Settings: Operations
- `MAINTENANCE_MODE` (runtime tier; bool; default false): Maintenance mode. Serves a maintenance page instead of the app to everyone except staff. Staff keep full access, including the login page and the admin panel, so this cannot lock you out. Scans, signups and new logins are refused for the duration. /api/health/ready keeps answering so your orchestrator does not restart the container in a loop. Also settable as the environment variable MAINTENANCE_MODE=true, which is the form to use when the database is down and this panel is unreachable.
- `MAINTENANCE_MESSAGE` (runtime tier; string; default empty; max 500): Maintenance message. Shown on the maintenance page and returned with every refused request. Say what is happening and when you expect to be back. Leave empty for the built-in wording.
- `PAUSE_SIGNUPS` (runtime tier; bool; default false): Pause new signups. Refuses new account creation at the API: the signup endpoint and first-time OAuth sign-in, which would otherwise create an account silently. Existing users are unaffected and can still sign in. Staff invitations still work, since those are an operator action rather than a public signup.
- `PAUSE_SIGNUPS_MESSAGE` (runtime tier; string; default empty; max 500): Paused signups message. Reason shown to someone who tries to register while signups are paused. Leave empty for the built-in wording.
- `PAUSE_LOGINS` (runtime tier; bool; default false): Pause new logins. Stops non-staff accounts starting a new session: password login, the second-factor step, and the GitHub and Discord sign-in callbacks. Staff accounts are exempt, so you can always get back in. Sessions that already exist are NOT revoked and keep working: a pause is meant to be reversible, and signing everyone out is a separate, destructive act. Revoke sessions from the user panel if that is what you actually want.
- `PAUSE_LOGINS_MESSAGE` (runtime tier; string; default empty; max 500): Paused logins message. Reason shown to someone who tries to sign in while logins are paused. Leave empty for the built-in wording.
- `PAUSE_SCANNING` (runtime tier; bool; default false): Pause scanning. Refuses every new scan across all entry points: single, crawl, bulk, authenticated, GitHub repository, the signed-out demo scan, subdomain and crawl discovery, the live port sweep, and the scheduled-scan worker. Scans already running are left to finish rather than aborted, so nothing is left half-written; expect the queue to drain over the next few minutes.
- `PAUSE_SCANNING_MESSAGE` (runtime tier; string; default empty; max 500): Paused scanning message. Reason returned to anyone who submits a scan while scanning is paused. Leave empty for the built-in wording.

### Settings: General
- `APP_NAME` (build tier; string; default "VulnRadar"; min 1; max 64): Application name. Shown in page titles, emails, and the TOTP issuer.
- `APP_SLUG` (build tier; string; default "vulnradar"; min 1; max 64): Application slug. Lowercase identifier used in generated filenames and machine-readable output.
- `APP_DESCRIPTION` (build tier; string; default "Open-source web vulnerability scanner. Paste a URL, get 1,155+ checks: 609 deterministic, 547 heuristic back, each with the response evidence, a stable finding ID, and the config line that fixes it."; min 1; max 500): Application description. Default meta description for pages that do not set their own.
- `TOTAL_CHECKS_LABEL` (build tier; string; default "1,155+"; min 1; max 32): Total checks label. Marketing count of scanner checks, for example "750+". The shipped label is regenerated from the real check count on every build, so it cannot drift.
- `APP_URL` (build tier; url; default "https://vulnradar.dev"; super admin only): Public application URL. Origin used for canonical URLs, social cards, and email links. A value saved here is read live by the GitHub and Discord sign-in and connect redirects, staff SSO, referral links, security.txt and some notification emails. Only the super admin can save it, as an https origin with no path, query or credentials (http only for localhost or 127.0.0.1). The links in password-reset, verification and signup emails, staff and team invites, and every unsubscribe link never use the saved value: they read APP_URL, then NEXT_PUBLIC_APP_URL, from the server's environment at runtime. Everything else (pages, canonical and social tags, sitemap.xml, reports, other emails) reads the same two variables when the server starts, so set one and restart to change it.
- `APP_REPO` (build tier; string; default "VulnRadar/vulnradar.dev"; min 3; max 128): Source repository. GitHub "owner/name" used for the releases feed and the version check.
- `DISCORD_INVITE_URL` (build tier; url; default "https://discord.gg/Y7R6hdGbNe"; env NEXT_PUBLIC_DISCORD_INVITE_URL): Discord invite URL. Community link shown in the footer and support pages.
- `HOSTING_PROVIDER_NAME` (build tier; string; default empty; max 64; env HOSTING_PROVIDER_NAME): Hosting provider. The company whose servers this deployment runs on, credited in the footer as "Hosted by" with a link. Empty hides the credit.
- `HOSTING_PROVIDER_URL` (build tier; string; default empty; max 200; env HOSTING_PROVIDER_URL): Hosting provider URL. Where the footer's hosting credit links to. Must be an absolute https URL or the credit is hidden.
- `OPERATOR_NAME` (build tier; string; default empty; max 120; env OPERATOR_NAME): Operator legal name. The person or company that runs this instance, named in the footer, the legal pages, receipts and the structured data. Empty shows "the operator of this instance".
- `OPERATOR_TRADE_NAME` (build tier; string; default empty; max 120; env OPERATOR_TRADE_NAME): Operator trade name. The name the operator does business as, added after the legal name. Leave empty if there is none.
- `OPERATOR_DESCRIPTION` (build tier; string; default empty; max 200; env OPERATOR_DESCRIPTION): Operator description. What the operator is, as it reads after the name, for example "a Delaware corporation". Shown on the legal pages.
- `OPERATOR_ADDRESS` (build tier; string; default empty; max 300; env OPERATOR_ADDRESS): Operator postal address. Shown on the legal pages only. One line, with " | " between the lines of the address.
- `OPERATOR_GOVERNING_STATE` (build tier; string; default empty; max 60; env OPERATOR_GOVERNING_STATE): Governing law (US state). The US state whose law and courts the terms name. Empty means the terms name no governing law; an operator outside the US leaves it empty.
- `DMCA_AGENT_NAME` (build tier; string; default empty; max 120; env DMCA_AGENT_NAME): DMCA agent name. The designated agent on the DMCA page, shown when an agent email is set too. Empty sends notices to the operator, at the legal email or the contact page.
- `DMCA_AGENT_ADDRESS` (build tier; string; default empty; max 300; env DMCA_AGENT_ADDRESS): DMCA agent address. Shown on the DMCA page only. One line, with " | " between the lines of the address.
- `DMCA_AGENT_PHONE` (build tier; string; default empty; max 40; env DMCA_AGENT_PHONE): DMCA agent phone. Shown on the DMCA page only.
- `DMCA_AGENT_EMAIL` (build tier; string; default empty; max 200; env DMCA_AGENT_EMAIL): DMCA agent email. Where copyright notices go once an agent is named.
- `DMCA_DIRECTORY_NAMES` (build tier; string; default empty; max 200; env DMCA_DIRECTORY_NAMES): DMCA directory names. The alternate names on your agent's listing in the U.S. Copyright Office directory. Set it only after registering: it makes the DMCA page say the agent is listed.
- `CHROME_WEB_STORE_URL` (build tier; url; default "https://chromewebstore.google.com/detail/nbmifpplhhejdfokaglpomdnbaifngfj"; env NEXT_PUBLIC_CHROME_WEB_STORE_URL): Chrome Web Store listing URL. Shown as the install link on the extension docs page once the listing is live. Leave empty to fall back to a packaged-release download.
- `FIREFOX_ADDON_URL` (build tier; url; default "https://addons.mozilla.org/en-US/firefox/addon/vulnradar-website-scanner/"; env NEXT_PUBLIC_FIREFOX_ADDON_URL): Firefox Add-ons listing URL. Shown as the install link on the extension docs page once the listing is live. Leave empty to fall back to a packaged-release download.
- `TERMS_UPDATED_AT` (runtime tier; string; default "2026-08-14"; min 10; max 10): Terms last updated. Date shown on the terms page, in YYYY-MM-DD form. Raising this past a user's stored acceptance date makes them re-accept on their next page load, no rebuild needed. A future date does not delay the prompt: it still applies now, so every current user is asked to re-accept immediately.
- `TERMS_CHANGE_SUMMARY` (runtime tier; string; default "We updated the Privacy Policy to accurately describe how session tokens, API keys, and 2FA codes are stored, disclosed staff account-access support, team data sharing, and GitHub repo AI review, and fixed stale technical details in the Terms and Acceptable Use Policy."; max 300): Terms change summary. Short note shown in the "what changed" callout of the re-accept prompt, alongside Terms last updated. Leave empty to hide that callout.
- `TERMS_REVISED_AT` (runtime tier; string; default "2026-12-23"; min 10; max 10): Terms last revised. Date the Terms and the Acceptable Use Policy show as last updated, in YYYY-MM-DD form. Signed-in users who accepted before it see a one-time notice they can dismiss. It never asks anyone to re-accept and never signs out the browser extension: Terms last updated does both. The pages show whichever of the two dates is later.
- `TERMS_REVISION_SUMMARY` (runtime tier; string; default "We updated the privacy policy and terms. The product, your account, your data and the free plan stay the same."; max 300): Terms revision summary. Short note shown in the one-time notice about the revision on Terms last revised. Leave empty to show the notice without it.
- `SUPPORT_EMAIL` (runtime tier; email; default "support@vulnradar.dev"): Support email. Address shown to users who need help and used as the reply-to on support mail.
- `LEGAL_EMAIL` (runtime tier; email; default "legal@vulnradar.dev"): Legal email. Contact address on the terms and privacy pages.
- `SECURITY_EMAIL` (runtime tier; email; default "security@vulnradar.dev"): Security email. Address published in security.txt for vulnerability reports.
- `NOREPLY_EMAIL` (runtime tier; email; default "noreply@vulnradar.dev"): No-reply email. From address on automated mail. Must be a domain your SMTP relay is allowed to send as.
- `DATA_EXPORT_COOLDOWN_DAYS` (runtime tier; int; default 30; min 1; max 365): Data export cooldown (days). How often a user may request a fresh GDPR data export. Re-downloading an already-generated export is not affected.

### Settings: Branding
- `LOGO_URL` (build tier; string; default "/favicon.svg"; min 1; max 512; env LOGO_URL): Logo URL. Absolute URL or a path relative to the app root. Used in emails and structured data.
- `PRIMARY_COLOR` (build tier; string; default "#60a5fa"; min 4; max 9): Primary colour. Hex colour for the PWA theme and browser UI tint. Keep it in sync with --primary in globals.css.
- `BACKGROUND_COLOR_DARK` (build tier; string; default "#0d1117"; min 4; max 9): Dark background colour. Hex colour reported to the browser for dark mode.

### Settings: Social
- `SOCIAL_YOUTUBE_URL` (build tier; string; default "https://www.youtube.com/@VulnRadar"; max 200; env NEXT_PUBLIC_SOCIAL_YOUTUBE_URL): YouTube channel URL. Your YouTube account, shown as an icon link in the footer and on the landing page and listed in the site's structured data as an account of this organisation. Leave empty to hide it. Must be an absolute https URL, such as https://www.youtube.com/@handle.
- `SOCIAL_TIKTOK_URL` (build tier; string; default "https://www.tiktok.com/@vulnradar"; max 200; env NEXT_PUBLIC_SOCIAL_TIKTOK_URL): TikTok profile URL. Your TikTok account, shown as an icon link in the footer and on the landing page. The shipped VulnRadar account shows as a link only; any other URL is also listed in the site's structured data as an account of this organisation. Leave empty to hide it. Must be an absolute https URL, such as https://www.tiktok.com/@handle.
- `SOCIAL_INSTAGRAM_URL` (build tier; string; default "https://www.instagram.com/vulnradar/"; max 200; env NEXT_PUBLIC_SOCIAL_INSTAGRAM_URL): Instagram profile URL. Your Instagram account, shown as an icon link in the footer and on the landing page. The shipped VulnRadar account shows as a link only; any other URL is also listed in the site's structured data as an account of this organisation. Leave empty to hide it. Must be an absolute https URL, such as https://www.instagram.com/handle/.
- `SOCIAL_X_URL` (build tier; string; default "https://x.com/vulnradardev"; max 200; env NEXT_PUBLIC_SOCIAL_X_URL): X (Twitter) profile URL. Your X account, shown as an icon link in the footer and on the landing page and listed in the site's structured data as an account of this organisation. Leave empty to hide it. Must be an absolute https URL, such as https://x.com/handle.
- `SOCIAL_MASTODON_URL` (build tier; string; default empty; max 200; env NEXT_PUBLIC_SOCIAL_MASTODON_URL): Mastodon profile URL. Your Mastodon account, shown as an icon link in the footer and on the landing page and listed in the site's structured data as an account of this organisation. Leave empty to hide it. Must be an absolute https URL, such as https://infosec.exchange/@handle.
- `SOCIAL_BLUESKY_URL` (build tier; string; default empty; max 200; env NEXT_PUBLIC_SOCIAL_BLUESKY_URL): Bluesky profile URL. Your Bluesky account, shown as an icon link in the footer and on the landing page and listed in the site's structured data as an account of this organisation. Leave empty to hide it. Must be an absolute https URL, such as https://bsky.app/profile/handle.
- `SOCIAL_LINKEDIN_URL` (build tier; string; default empty; max 200; env NEXT_PUBLIC_SOCIAL_LINKEDIN_URL): LinkedIn page URL. Your LinkedIn account, shown as an icon link in the footer and on the landing page and listed in the site's structured data as an account of this organisation. Leave empty to hide it. Must be an absolute https URL, such as https://www.linkedin.com/company/handle.
- `SOCIAL_REDDIT_URL` (build tier; string; default empty; max 200; env NEXT_PUBLIC_SOCIAL_REDDIT_URL): Reddit community URL. Your Reddit account, shown as an icon link in the footer and on the landing page and listed in the site's structured data as an account of this organisation. Leave empty to hide it. Must be an absolute https URL, such as https://www.reddit.com/r/community.
- `SOCIAL_RSS_URL` (build tier; string; default empty; max 200; env NEXT_PUBLIC_SOCIAL_RSS_URL): RSS feed URL. Feed shown alongside the social icons in the footer and on the landing page. This is the one entry that is NOT published in the JSON-LD sameAs array: sameAs asserts identity, and a feed is a document this site publishes rather than an account that is this site. Leave empty to omit it; a value must be an absolute https URL or it is ignored.

### Settings: SEO
- `SEO_TAGLINE` (build tier; string; default "Web Vulnerability Scanner"; min 1; max 200): Tagline. Short pitch used as the default meta description and OpenGraph description.
- `SEO_KEYWORDS` (build tier; string; default "vulnerability scanner, web security scanner, website security check, security headers scanner, SSL TLS scanner, open source security scanner, OWASP scanner, API security testing, self-hosted vulnerability scanner, CI security scanning, vulnerability assessment, vulnerability assessment pricing, vulnerability management pricing, vulnerability scanning service pricing, api scanner online, online vulnerability scanner"; max 1000): Keywords. Comma-separated terms to rank for. Keep them honest: stuffing unrelated terms is penalised.
- `SEO_OG_IMAGE` (build tier; string; default "/og-image.png?v=dc6693c3"; min 1; max 512): Social card image. Path relative to the app root. 1200x630 renders without cropping on every major network.
- `SEO_OG_IMAGE_WIDTH` (build tier; int; default 1200; min 200; max 4096): Social card width. Pixel width declared to social networks. Must match the real image.
- `SEO_OG_IMAGE_HEIGHT` (build tier; int; default 630; min 200; max 4096): Social card height. Pixel height declared to social networks. Must match the real image.
- `SEO_OG_IMAGE_ALT` (build tier; string; default "VulnRadar wordmark and the headline Scan any website for security issues, beside a sample result card for example.com with grade A, the verdict Nothing exploitable found, a findings bar, a risk score of 2 out of 10 and an SSL grade of A+."; min 1; max 420): Social card alt text. One plain sentence saying what the social card image shows, for people who cannot see it. Keep it under 420 characters.
- `SEO_TWITTER_HANDLE` (build tier; string; default empty; max 64; env NEXT_PUBLIC_SEO_TWITTER_HANDLE): Twitter handle. Leave empty to omit the Twitter card attribution tags entirely.
- `SEO_GITHUB_URL` (build tier; url; default "https://github.com/VulnRadar/vulnradar.dev"): GitHub URL. Repository link used in structured data and the footer.
- `SEO_GOOGLE_VERIFICATION` (build tier; string; default empty; max 128; env GOOGLE_SITE_VERIFICATION): Google verification token. Search Console ownership token. Leave empty to skip the meta tag. GOOGLE_SITE_VERIFICATION on the running server is read on each request, so it needs no rebuild; NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION still works when set at build time.
- `SEO_BING_VERIFICATION` (build tier; string; default empty; max 128; env BING_SITE_VERIFICATION): Bing verification token. Bing Webmaster ownership token. Leave empty to skip the meta tag. BING_SITE_VERIFICATION on the running server is read on each request, so it needs no rebuild; NEXT_PUBLIC_BING_SITE_VERIFICATION still works when set at build time.
- `SEO_LOCALE` (build tier; string; default "en_US"; min 2; max 16): OpenGraph locale. Locale the content targets, for example "en_US".
- `SEO_LANGUAGE` (build tier; string; default "en"; min 2; max 16): Content language. The language the site's content is written in, for example "en". It is published as inLanguage and availableLanguage in the structured data. The lang attribute of the html element is separate and follows each reader's language.
- `SEO_ORG_FOUNDING_YEAR` (build tier; string; default "2026"; min 4; max 4): Founding year. Year used in the JSON-LD Organization node.
- `SEO_LICENSE` (build tier; string; default "GPL-3.0"; min 1; max 64): Licence. SPDX identifier published in the structured data.

### Settings: Features
- `FEATURE_DEMO_MODE` (runtime tier; bool; default true): Demo scans. Lets signed-out visitors run a limited number of scans.
- `FEATURE_TEAMS` (runtime tier; bool; default true): Teams. Turning this off hides team pages from users who already belong to a team.
- `FEATURE_API_KEYS` (runtime tier; bool; default true): API keys. Turning this off stops users issuing new keys. Existing integrations break.
- `FEATURE_WEBHOOKS` (runtime tier; bool; default true): Webhooks. Outbound scan-complete notifications to user-supplied endpoints.
- `FEATURE_SCHEDULED_SCANS` (runtime tier; bool; default true): Scheduled scans. Recurring scans on a cron schedule.
- `FEATURE_BULK_SCANS` (runtime tier; bool; default true): Bulk scans. Scanning many URLs in one submission.
- `FEATURE_PDF_REPORTS` (runtime tier; bool; default true): PDF reports. Downloadable PDF export of a scan result.
- `FEATURE_EMAIL_NOTIFICATIONS` (runtime tier; bool; default true): Email notifications. Switches off optional notification mail: scan results, scheduled scans, API key and usage notices, webhook alerts, team and product mail. Security mail is always sent: sign-in, password, two-factor, session and account changes. Each user's own notification preferences still apply on top of this.
- `FEATURE_DOMAIN_VERIFICATION` (runtime tier; bool; default true): Domain verification. DNS TXT-based domain ownership verification. Turning this off also disables active-probes scanning entirely, since that requires a verified domain and there would be no way to become verified.
- `DOMAIN_REVERIFY_ENABLED` (runtime tier; bool; default true): Periodic domain re-verification. Re-checks a verified domain's DNS TXT record periodically and revokes its active-probes permission if it no longer resolves -- closes the gap where a domain that changes hands keeps the original account's scan permission forever. On by default as a safety mechanism.
- `DOMAIN_REVERIFY_INTERVAL_DAYS` (runtime tier; int; default 30; min 1; max 365): Domain re-verify staleness window (days). A verified domain is re-checked once it's been this many days since its last check.
- `DOMAIN_REVERIFY_BATCH_SIZE` (runtime tier; int; default 50; min 1; max 1000): Domain re-verify batch size. Caps how many domains one worker tick re-checks, so a large domains table can't turn a single tick into an unbounded burst of DNS lookups.
- `POSTURE_DIGEST_ENABLED` (runtime tier; bool; default true): Posture digest emails. Weekly cross-site summary email for users who opt in. Turning this off pauses the worker for everyone without changing anyone's individual opt-in.
- `SCHEDULED_BACKUP_ENABLED` (runtime tier; bool; default false): Scheduled database backups. Take an automatic pg_dump backup whenever the newest one in BACKUP_DIR is older than the backup interval, independent of migrations and the admin-triggered manual backup. It looks shortly after the app starts and every few minutes after, so a deployment that restarts often still gets backups. Off by default: enable once BACKUP_DIR (and, for offsite copies, BACKUP_OFFSITE_UPLOAD_URL) are set up the way you want.
- `SCHEDULED_BACKUP_INTERVAL_HOURS` (runtime tier; enum; default "24"; one of 12, 24): Hours between scheduled backups. How old the newest backup may get before the next automatic one: 12 for twice a day, 24 for once a day. Only used while scheduled database backups are on. Twice a day keeps twice as many files for the same BACKUP_RETENTION_DAYS.

### Settings: Billing
- `BILLING_ENABLED` (runtime tier; bool; default true): Billing enabled. Turning this off gives every user the unlimited-mode limit and unlocks the plan-gated scan features. That half is live within the resolver TTL. The UI half is not: the pricing page and its nav link, the auth-page plan panel, the upgrade prompts and the /checkout guards all read the compiled CONFIG_BILLING_ENABLED, so they stay up until you set that to false in lib/config/config-values.ts and rebuild.
- `BILLING_FREE_LIMIT` (runtime tier; int; default 20; min 0; max 100000): Free plan daily scans. Scans per day on the free plan.
- `BILLING_PRO_LIMIT` (runtime tier; int; default 200; min 0; max 100000): Pro plan daily scans. Scans per day on the Pro plan.
- `BILLING_TEAM_LIMIT` (runtime tier; int; default 750; min 0; max 100000): Team plan daily scans. Scans per day on the Team plan.
- `BILLING_BUSINESS_LIMIT` (runtime tier; int; default 2000; min 0; max 100000): Business plan daily scans. Scans per day on the Business plan.
- `BILLING_FREE_RETENTION` (runtime tier; int; default 183; min 1; max 3650): Free plan history retention. Days of scan history kept on the free plan. Older scans are deleted on the next cleanup, but never before the plan-changes date and never while billing is off.
- `BILLING_PRO_RETENTION` (runtime tier; int; default 730; min 1; max 3650): Pro plan history retention. Days of scan history kept on the Pro plan. Older scans are deleted on the next cleanup, but never before the plan-changes date and never while billing is off.
- `BILLING_TEAM_RETENTION` (runtime tier; int; default 1095; min 1; max 3650): Team plan history retention. Days of scan history kept on the Team plan. Older scans are deleted on the next cleanup, but never before the plan-changes date and never while billing is off.
- `BILLING_BUSINESS_RETENTION` (runtime tier; int; default 2555; min 1; max 3650): Business plan history retention. Days of scan history kept on the Business plan. Older scans are deleted on the next cleanup, but never before the plan-changes date and never while billing is off.
- `BILLING_UNLIMITED_MODE_LIMIT` (runtime tier; int; default -1; min -1; max 100000): Unlimited mode daily scans. Daily cap applied to everyone when billing is disabled. Use -1 for no cap.
- `BILLING_VERIFY_CODE_EXPIRY_MINUTES` (runtime tier; int; default 5; min 1; max 60): Billing verification code lifetime (minutes). How long the emailed 6-digit billing verification code stays valid. Keep it at or below the billing verify rate-limit window.
- `GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS` (runtime tier; int; default 24; min 1; max 168): GitHub review free trial window (hours). How often the hidden free-plan GitHub AI code review trial renews. Only consulted for a plan whose GitHub review tokens/window is 0.
- `BILLING_STRIPE_WEBHOOK_LOOKUP_LIMIT` (runtime tier; int; default 100; min 1; max 1000): Stripe webhook lookup limit. How many existing Stripe webhook endpoints ensureStripeWebhook scans when checking whether this deployment's webhook already exists. Raise this if your Stripe account has more endpoints than the default covers.
- `BILLING_FREE_API_KEYS` (runtime tier; int; default 1; min 0; max 1000): Free plan API keys. Active API keys a free-plan user may have at once. Use 0 to disable API keys on this plan.
- `BILLING_PRO_API_KEYS` (runtime tier; int; default 10; min 0; max 1000): Pro plan API keys. Active API keys a Pro-plan user may have at once. Use 0 to disable API keys on this plan.
- `BILLING_TEAM_API_KEYS` (runtime tier; int; default 25; min 0; max 1000): Team plan API keys. Active API keys a Team-plan user may have at once. Use 0 to disable API keys on this plan.
- `BILLING_BUSINESS_API_KEYS` (runtime tier; int; default 100; min 0; max 1000): Business plan API keys. Active API keys a Business-plan user may have at once. Use 0 to disable API keys on this plan.
- `BILLING_FREE_API_REQUESTS_PER_DAY` (runtime tier; int; default 100; min 0; max 10000000): Free plan API requests per day. Daily request quota assigned to a new API key on the free plan.
- `BILLING_PRO_API_REQUESTS_PER_DAY` (runtime tier; int; default 5000; min 0; max 10000000): Pro plan API requests per day. Daily request quota assigned to a new API key on the Pro plan.
- `BILLING_TEAM_API_REQUESTS_PER_DAY` (runtime tier; int; default 20000; min 0; max 10000000): Team plan API requests per day. Daily request quota assigned to a new API key on the Team plan.
- `BILLING_BUSINESS_API_REQUESTS_PER_DAY` (runtime tier; int; default 50000; min 0; max 10000000): Business plan API requests per day. Daily request quota assigned to a new API key on the Business plan.
- `BILLING_FREE_TEAMS` (runtime tier; int; default 0; min 0; max 1000): Free plan teams owned. Teams a free-plan user may own at once. Use 0 to disable teams on this plan.
- `BILLING_PRO_TEAMS` (runtime tier; int; default 0; min 0; max 1000): Pro plan teams owned. Teams a Pro-plan user may own at once. Use 0 to disable teams on this plan.
- `BILLING_TEAM_TEAMS` (runtime tier; int; default 3; min 0; max 1000): Team plan teams owned. Teams a Team-plan user may own at once. Use 0 to disable teams on this plan.
- `BILLING_BUSINESS_TEAMS` (runtime tier; int; default 10; min 0; max 1000): Business plan teams owned. Teams a Business-plan user may own at once. Use 0 to disable teams on this plan.
- `BILLING_FREE_TEAM_MEMBERS` (runtime tier; int; default 1; min 0; max 10000): Free plan team seats. Members plus pending invites allowed on a team owned by a free-plan user. Use 0 to disable teams on this plan.
- `BILLING_PRO_TEAM_MEMBERS` (runtime tier; int; default 1; min 0; max 10000): Pro plan team seats. Members plus pending invites allowed on a team owned by a Pro-plan user. Use 0 to disable teams on this plan.
- `BILLING_TEAM_TEAM_MEMBERS` (runtime tier; int; default 10; min 0; max 10000): Team plan team seats. Members plus pending invites allowed on a team owned by a Team-plan user. Use 0 to disable teams on this plan.
- `BILLING_BUSINESS_TEAM_MEMBERS` (runtime tier; int; default 50; min 0; max 10000): Business plan team seats. Members plus pending invites allowed on a team owned by a Business-plan user. Use 0 to disable teams on this plan.
- `BILLING_FREE_WEBHOOKS` (runtime tier; int; default 1; min 0; max 1000): Free plan webhooks. Webhook endpoints a free-plan user may register. Use 0 to disable webhooks on this plan.
- `BILLING_PRO_WEBHOOKS` (runtime tier; int; default 5; min 0; max 1000): Pro plan webhooks. Webhook endpoints a Pro-plan user may register. Use 0 to disable webhooks on this plan.
- `BILLING_TEAM_WEBHOOKS` (runtime tier; int; default 25; min 0; max 1000): Team plan webhooks. Webhook endpoints a Team-plan user may register. Use 0 to disable webhooks on this plan.
- `BILLING_BUSINESS_WEBHOOKS` (runtime tier; int; default 100; min 0; max 1000): Business plan webhooks. Webhook endpoints a Business-plan user may register. Use 0 to disable webhooks on this plan.
- `BILLING_FREE_SCHEDULED_SCANS` (runtime tier; int; default 2; min 0; max 1000): Free plan scheduled scans. Recurring scan schedules a free-plan user may keep active. Use 0 to disable scheduled scans on this plan.
- `BILLING_PRO_SCHEDULED_SCANS` (runtime tier; int; default 10; min 0; max 1000): Pro plan scheduled scans. Recurring scan schedules a Pro-plan user may keep active. Use 0 to disable scheduled scans on this plan.
- `BILLING_TEAM_SCHEDULED_SCANS` (runtime tier; int; default 30; min 0; max 1000): Team plan scheduled scans. Recurring scan schedules a Team-plan user may keep active. Use 0 to disable scheduled scans on this plan.
- `BILLING_BUSINESS_SCHEDULED_SCANS` (runtime tier; int; default 100; min 0; max 1000): Business plan scheduled scans. Recurring scan schedules a Business-plan user may keep active. Use 0 to disable scheduled scans on this plan.
- `BILLING_FREE_BULK_SCAN_URLS` (runtime tier; int; default 5; min 0; max 100000): Free plan bulk scan URLs. URLs allowed in one bulk scan submission on the free plan. Use 0 to disable bulk scans on this plan.
- `BILLING_PRO_BULK_SCAN_URLS` (runtime tier; int; default 25; min 0; max 100000): Pro plan bulk scan URLs. URLs allowed in one bulk scan submission on the Pro plan. Use 0 to disable bulk scans on this plan.
- `BILLING_TEAM_BULK_SCAN_URLS` (runtime tier; int; default 100; min 0; max 100000): Team plan bulk scan URLs. URLs allowed in one bulk scan submission on the Team plan. Use 0 to disable bulk scans on this plan.
- `BILLING_BUSINESS_BULK_SCAN_URLS` (runtime tier; int; default 250; min 0; max 100000): Business plan bulk scan URLs. URLs allowed in one bulk scan submission on the Business plan. Use 0 to disable bulk scans on this plan.
- `BILLING_FREE_CRAWL_PAGES` (runtime tier; int; default 25; min 1; max 500): Free plan pages per crawl. Pages a free user may select to scan in one crawl. Crawl discovery can surface far more than this; the extras are listed but not selectable.
- `BILLING_PRO_CRAWL_PAGES` (runtime tier; int; default 100; min 1; max 500): Pro plan pages per crawl. Pages a Pro-plan user may select to scan in one crawl.
- `BILLING_TEAM_CRAWL_PAGES` (runtime tier; int; default 250; min 1; max 500): Team plan pages per crawl. Pages a Team-plan user may select to scan in one crawl.
- `BILLING_BUSINESS_CRAWL_PAGES` (runtime tier; int; default 500; min 1; max 500): Business plan pages per crawl. Pages a Business-plan user may select to scan in one crawl. Capped by the deployment-wide crawl scan page ceiling regardless of this value.
- `BILLING_FREE_GITHUB_REVIEW_TOKENS_PER_WINDOW` (runtime tier; int; default 0; min 0; max 100000000): Free plan GitHub review tokens/window. AI tokens (prompt + completion) a free-plan user may spend on GitHub repo AI code review per AI_USAGE_WINDOW_HOURS window, using VulnRadar's own AI. 0 disables the feature on this plan. Never -1 (unlimited): bringing your own AI key bypasses this cap entirely instead.
- `BILLING_PRO_GITHUB_REVIEW_TOKENS_PER_WINDOW` (runtime tier; int; default 1000000; min 0; max 100000000): Pro plan GitHub review tokens/window. AI tokens a Pro-plan user may spend on GitHub repo AI code review per AI_USAGE_WINDOW_HOURS window, using VulnRadar's own AI. Never -1 (unlimited): bringing your own AI key bypasses this cap entirely instead.
- `BILLING_TEAM_GITHUB_REVIEW_TOKENS_PER_WINDOW` (runtime tier; int; default 5000000; min 0; max 100000000): Team plan GitHub review tokens/window. AI tokens a Team-plan user may spend on GitHub repo AI code review per AI_USAGE_WINDOW_HOURS window, using VulnRadar's own AI. Never -1 (unlimited): bringing your own AI key bypasses this cap entirely instead.
- `BILLING_BUSINESS_GITHUB_REVIEW_TOKENS_PER_WINDOW` (runtime tier; int; default 10000000; min 0; max 100000000): Business plan GitHub review tokens/window. AI tokens a Business-plan user may spend on GitHub repo AI code review per AI_USAGE_WINDOW_HOURS window, using VulnRadar's own AI. A real finite cap: VulnRadar's AI usage runs through subsidized provider capacity, not an unlimited budget, so even the top tier is never -1 (unlimited) for this field. Bringing your own AI key bypasses this cap entirely instead.
- `BILLING_FREE_AI_TOKENS_PER_WINDOW` (runtime tier; int; default 80000; min 0; max 100000000): Free plan AI tokens/window. AI tokens (prompt + completion) a free-plan user may spend on AI chat, AI finding verification, and AI scan summaries combined per AI_USAGE_WINDOW_HOURS window, using VulnRadar's own AI. 0 disables these AI features on this plan. Never -1 (unlimited): bringing your own AI key bypasses this cap entirely instead.
- `BILLING_PRO_AI_TOKENS_PER_WINDOW` (runtime tier; int; default 2000000; min 0; max 100000000): Pro plan AI tokens/window. AI tokens a Pro-plan user may spend on AI chat, AI finding verification, and AI scan summaries combined per AI_USAGE_WINDOW_HOURS window, using VulnRadar's own AI. Never -1 (unlimited): bringing your own AI key bypasses this cap entirely instead.
- `BILLING_TEAM_AI_TOKENS_PER_WINDOW` (runtime tier; int; default 8000000; min 0; max 100000000): Team plan AI tokens/window. AI tokens a Team-plan user may spend on AI chat, AI finding verification, and AI scan summaries combined per AI_USAGE_WINDOW_HOURS window, using VulnRadar's own AI. Never -1 (unlimited): bringing your own AI key bypasses this cap entirely instead.
- `BILLING_BUSINESS_AI_TOKENS_PER_WINDOW` (runtime tier; int; default 16000000; min 0; max 100000000): Business plan AI tokens/window. AI tokens a Business-plan user may spend on AI chat, AI finding verification, and AI scan summaries combined per AI_USAGE_WINDOW_HOURS window, using VulnRadar's own AI. A real finite cap: VulnRadar's AI usage runs through subsidized provider capacity, not an unlimited budget, so even the top tier is never -1 (unlimited) for this field. Bringing your own AI key bypasses this cap entirely instead.
- `BILLING_FREE_BROWSERBASE_MINUTES_PER_MONTH` (runtime tier; int; default 10; min 0; max 100000): Free plan Browserbase minutes/month. Live-browser session minutes a free-plan user may use per calendar month (see lib/billing/browserbase-usage.ts). 0 disables the feature on this plan. Never -1 (unlimited): Browserbase is a real paid third-party API.
- `BILLING_PRO_BROWSERBASE_MINUTES_PER_MONTH` (runtime tier; int; default 60; min 0; max 100000): Pro plan Browserbase minutes/month. Live-browser session minutes a Pro-plan user may use per calendar month.
- `BILLING_TEAM_BROWSERBASE_MINUTES_PER_MONTH` (runtime tier; int; default 300; min 0; max 100000): Team plan Browserbase minutes/month. Live-browser session minutes a Team-plan user may use per calendar month.
- `BILLING_BUSINESS_BROWSERBASE_MINUTES_PER_MONTH` (runtime tier; int; default 1000; min 0; max 100000): Business plan Browserbase minutes/month. Live-browser session minutes a Business-plan user may use per calendar month. A real finite cap: Browserbase is a real paid third-party API, not subsidized capacity, so even the top tier is never -1 (unlimited) for this field.
- `BILLING_FREE_CONCURRENT_SCANS` (runtime tier; int; default 1; min 0; max 1000): Free plan concurrent scans. Max scans a free-plan user may have running (status pending/running) at once. VulnRadar runs as one persistent process with no job queue, so this is a real shared-capacity limit.
- `BILLING_PRO_CONCURRENT_SCANS` (runtime tier; int; default 3; min 0; max 1000): Pro plan concurrent scans. Max scans a Pro-plan user may have running at once.
- `BILLING_TEAM_CONCURRENT_SCANS` (runtime tier; int; default 5; min 0; max 1000): Team plan concurrent scans. Max scans a Team-plan user may have running at once.
- `BILLING_BUSINESS_CONCURRENT_SCANS` (runtime tier; int; default 10; min 0; max 1000): Business plan concurrent scans. Max scans a Business-plan user may have running at once. Kept modest even at the top tier -- this shares one process's resources with every other scan currently running, for every user.
- `BILLING_FREE_SCHEDULE_MIN_INTERVAL_HOURS` (runtime tier; int; default 168; min 1; max 720): Free plan fastest schedule (hours). Shortest interval, in hours, between two runs of one of a free-plan user's scheduled scans: 168 is weekly, 24 daily, 6 every six hours, 1 hourly. A faster schedule is slowed to this pace at run time.
- `BILLING_PRO_SCHEDULE_MIN_INTERVAL_HOURS` (runtime tier; int; default 24; min 1; max 720): Pro plan fastest schedule (hours). Shortest interval, in hours, between two runs of one of a Pro-plan user's scheduled scans: 168 is weekly, 24 daily, 6 every six hours, 1 hourly. A faster schedule is slowed to this pace at run time.
- `BILLING_TEAM_SCHEDULE_MIN_INTERVAL_HOURS` (runtime tier; int; default 6; min 1; max 720): Team plan fastest schedule (hours). Shortest interval, in hours, between two runs of one of a Team-plan user's scheduled scans: 168 is weekly, 24 daily, 6 every six hours, 1 hourly. A faster schedule is slowed to this pace at run time.
- `BILLING_BUSINESS_SCHEDULE_MIN_INTERVAL_HOURS` (runtime tier; int; default 1; min 1; max 720): Business plan fastest schedule (hours). Shortest interval, in hours, between two runs of one of a Business-plan user's scheduled scans: 168 is weekly, 24 daily, 6 every six hours, 1 hourly. A faster schedule is slowed to this pace at run time.
- `BILLING_FREE_VERIFIED_DOMAINS` (runtime tier; int; default 3; min 0; max 100000): Free plan verified domains. Domains a free-plan user may have added for ownership verification at once, verified or pending. Domains already added stay when this is lowered; only adding another is refused.
- `BILLING_PRO_VERIFIED_DOMAINS` (runtime tier; int; default 10; min 0; max 100000): Pro plan verified domains. Domains a Pro-plan user may have added for ownership verification at once, verified or pending. Domains already added stay when this is lowered; only adding another is refused.
- `BILLING_TEAM_VERIFIED_DOMAINS` (runtime tier; int; default 50; min 0; max 100000): Team plan verified domains. Domains a Team-plan user may have added for ownership verification at once, verified or pending. Domains already added stay when this is lowered; only adding another is refused.
- `BILLING_BUSINESS_VERIFIED_DOMAINS` (runtime tier; int; default 200; min 0; max 100000): Business plan verified domains. Domains a Business-plan user may have added for ownership verification at once, verified or pending. Domains already added stay when this is lowered; only adding another is refused.
- `BILLING_PLAN_CHANGES_EFFECTIVE_DATE` (runtime tier; string; default "2027-03-02"; min 10; max 10): Plan changes take effect on. The day (YYYY-MM-DD, UTC) the 4.0 plan changes start to apply. Until then every account keeps what its old plan included: the higher of the old and new limits, the old schedule frequencies, the features every plan used to have, and no scan history is deleted. Signed-in users see a notice with a link to export their data. Set it at least 60 days after the release. A value that is not a date is read as not yet.
- `TRIALS_ENABLED` (runtime tier; bool; default false): Free trials. Lets an account that has never paid start a free trial of any paid plan, once per person: an account, email address or card that has had a trial before is refused, deleted accounts included. A card is required up front, and the plan charges at the end of the trial unless it is cancelled. Needs billing on as well. Turning it off stops new trials only; trials already running carry on.
- `TRIAL_DAYS` (runtime tier; int; default 7; min 1; max 28): Free trial length (days). How long a new trial lasts before the first charge, up to 28 days. A change applies to trials started after it, never to one already running.
- `TRIAL_REMINDER_HOURS` (runtime tier; int; default 48; min 24; max 96): Trial ending reminder (hours before). How long before a trial ends the member gets the reminder email and the notice in the app, with a link to cancel. It is billing mail, so it goes out whatever their email preferences say.

### Settings: Referrals
- `REFERRALS_ENABLED` (runtime tier; bool; default false): Referral program. Members can join, share a code, and earn credit when someone they referred pays. Needs billing on as well. Turning it off hides the program and makes referral links go to plain signup. Referrals already recorded still convert, pay out, expire and reverse, and their earned and reversed mail still goes out.
- `REFERRAL_DISCOUNT_PERCENT` (runtime tier; int; default 50; min 0; max 90): Referee discount (%). Taken off the first invoice of the new member's first paid plan, as a percent of that plan's monthly price. A yearly plan gets the same amount off, not the percent of the year, so a yearly signup never costs more than a monthly one. 0 gives no discount.
- `REFERRAL_REWARD_PERCENT` (runtime tier; int; default 50; min 0; max 100): Referrer reward (%). Credit the referrer earns, as a percent of the new member's plan's monthly price, and never more than that member actually paid on the first invoice before tax. Paid as Stripe balance that only reduces the referrer's next subscription invoice. It has no cash value.
- `REFERRAL_HOLD_DAYS` (runtime tier; int; default 30; min 14; max 120): Days before a reward pays out. How long a reward waits after the new member's first payment. A refund or a dispute inside this window cancels the reward before any credit moves.
- `REFERRAL_ATTRIBUTION_DAYS` (runtime tier; int; default 30; min 1; max 90): Referral link cookie (days). How long the cookie a referral link sets is kept. It holds only the code. The first link clicked wins; a later link does not replace it.
- `REFERRAL_DISCOUNT_WINDOW_DAYS` (runtime tier; int; default 90; min 7; max 365): Discount valid for (days after signup). A referred account that has not paid within this many days of signing up loses the discount. The discount only ever applies to an account that has never paid.
- `REFERRAL_MAX_REWARDS_PER_YEAR` (runtime tier; int; default 12; min 0; max 100): Rewards per referrer per year. Most rewards one referrer can earn in any rolling year. A referral over the cap is rejected as cap reached, and the new member keeps the discount. 0 pays no rewards at all.
- `REFERRAL_LIFETIME_CAP_CENTS` (runtime tier; int; default 24000; min 0; max 1000000): Lifetime reward cap (cents). Most credit one referrer can ever earn, in cents. A reward that would go over it is rejected as cap reached.
- `REFERRAL_CREDIT_EXPIRY_DAYS` (runtime tier; int; default 365; min 30; max 1095): Unused credit expires after (days). Credit still unspent this long after payout, with no subscription invoice in between, is removed. Never more than the reward and never more than the balance, so it can't leave a debt. The member's Referrals section shows the date.
- `REFERRAL_SIGNUPS_PER_CODE_PER_DAY` (runtime tier; int; default 20; min 1; max 10000): Sign-ups per code per day before review. More sign-ups than this on one code in a day puts the extra referrals on hold for staff review instead of rejecting them, since a post that goes viral looks the same as a script.

### Settings: Rate Limits
- `RATE_LIMIT_LOGIN_ATTEMPTS` (runtime tier; int; default 5; min 1; max 100): Login attempts per window. Login attempts allowed from one IP before it is locked out for the rest of the window. The lock on a single address is derived from this and its window: a larger allowance over a longer window, shared across every IP and counted for any address typed, registered or not, so two attempts cannot tell whether an account exists.
- `RATE_LIMIT_LOGIN_WINDOW_MINUTES` (runtime tier; int; default 15; min 1; max 1440): Login window (minutes). Length of the login rate-limit bucket.
- `RATE_LIMIT_SIGNUP_ATTEMPTS` (runtime tier; int; default 3; min 1; max 100): Signup attempts per window. Accounts one IP may create per window.
- `RATE_LIMIT_SIGNUP_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Signup window (minutes). Length of the signup rate-limit bucket.
- `RATE_LIMIT_FORGOT_PASSWORD_ATTEMPTS` (runtime tier; int; default 3; min 1; max 100): Password reset requests per window. Reset emails one IP may trigger per window. Also gates verification resends.
- `RATE_LIMIT_FORGOT_PASSWORD_WINDOW_MINUTES` (runtime tier; int; default 10; min 1; max 1440): Password reset window (minutes). Length of the password reset rate-limit bucket.
- `RATE_LIMIT_SIGNUP_EMAIL_ATTEMPTS` (runtime tier; int; default 5; min 1; max 100): Signup attempts per email address. Signups allowed per window for one email address, counted on the normalized address rather than the caller's IP. This is the bucket that survives an attacker rotating IPs through a residential proxy pool, so tighten this one during a signup flood.
- `RATE_LIMIT_SIGNUP_EMAIL_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Signup per-email window (minutes). Length of the per-email signup rate-limit bucket.
- `RATE_LIMIT_FORGOT_PASSWORD_EMAIL_ATTEMPTS` (runtime tier; int; default 3; min 1; max 100): Password reset requests per email address. Reset emails allowed per window for one email address, counted on the normalized address rather than the caller's IP. Stops a NAT or botnet spamming resets for many distinct addresses from one source.
- `RATE_LIMIT_FORGOT_PASSWORD_EMAIL_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Password reset per-email window (minutes). Length of the per-email password reset rate-limit bucket.
- `RATE_LIMIT_DOMAIN_ADD_ATTEMPTS` (runtime tier; int; default 20; min 1; max 1000): Domains added per window. Domains one user may add for verification per window. This number is quoted in the public API docs, so an edit here changes what the docs describe.
- `RATE_LIMIT_DOMAIN_ADD_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Domain add window (minutes). Length of the domain-add rate-limit bucket.
- `RATE_LIMIT_DOMAIN_VERIFY_ATTEMPTS` (runtime tier; int; default 30; min 1; max 1000): Domain verification checks per window. DNS verification checks one user may run per window. Kept above the domain-add cap because a user fixing a typo'd TXT record legitimately retries. Quoted in the public API docs.
- `RATE_LIMIT_DOMAIN_VERIFY_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Domain verification window (minutes). Length of the domain-verification rate-limit bucket.
- `RATE_LIMIT_API_REQUESTS` (runtime tier; int; default 100; min 1; max 100000): API requests per window. General API calls allowed per window per caller.
- `RATE_LIMIT_API_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): API window (minutes). Length of the general API rate-limit bucket.
- `RATE_LIMIT_SCAN_REQUESTS` (runtime tier; int; default 100; min 1; max 100000): Scan requests per window. Single-URL scans allowed per window per user. Separate from the daily plan quota.
- `RATE_LIMIT_SCAN_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Scan window (minutes). Length of the scan rate-limit bucket.
- `RATE_LIMIT_BULK_SCAN_REQUESTS` (runtime tier; int; default 10; min 1; max 10000): Bulk scan requests per window. Bulk submissions allowed per window per user. Each submission may carry many URLs.
- `RATE_LIMIT_BULK_SCAN_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Bulk scan window (minutes). Length of the bulk scan rate-limit bucket.
- `TARGET_ADDRESS_SCANS_PER_HOUR` (runtime tier; int; default 2000; min 100; max 100000): Scans of one server address per hour, all accounts. Total scans per hour that may reach one resolved server address, across every account and demo visitor. Each account also has its own budget of 120 an hour per address. Keep this well above what one shared CDN address sees, or unrelated sites behind it will be refused.
- `DEFAULT_API_KEY_DAILY_LIMIT` (runtime tier; int; default 50; min 1; max 1000000): Default API key daily limit. Requests per day granted to a newly issued API key. Existing keys keep the limit they were created with.
- `RATE_LIMIT_BROWSER_SESSION_ATTEMPTS` (runtime tier; int; default 20; min 1; max 10000): Browser sessions per window. Live BrowserBase sessions one user may create per window. BrowserBase is metered, so this bounds real cost from a compromised session cookie.
- `RATE_LIMIT_BROWSER_SESSION_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Browser session window (minutes). Length of the browser session rate-limit bucket.
- `RATE_LIMIT_AI_CHAT_ATTEMPTS` (runtime tier; int; default 60; min 1; max 10000): AI chat messages per window. Support chat messages one user may send per window. Bounds AI provider cost from a single account.
- `RATE_LIMIT_AI_CHAT_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): AI chat window (minutes). Length of the AI chat rate-limit bucket.
- `RATE_LIMIT_AI_VERIFY_ATTEMPTS` (runtime tier; int; default 20; min 1; max 10000): AI verify requests per window. AI finding-verification requests one user may send per window, shared by /api/v3/scan/verify and /api/v3/scan/verify-batch. Each request fans out into one AI call per finding, so this bounds cost from a single account.
- `RATE_LIMIT_AI_VERIFY_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): AI verify window (minutes). Length of the AI verify rate-limit bucket.
- `RATE_LIMIT_AI_SUMMARY_ATTEMPTS` (runtime tier; int; default 20; min 1; max 10000): AI summary requests per window. AI scan-summary generate/regenerate requests one user may send per window. A cached summary is returned without consuming this limit; only real generation calls count.
- `RATE_LIMIT_AI_SUMMARY_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): AI summary window (minutes). Length of the AI summary rate-limit bucket.
- `RATE_LIMIT_ADMIN_REAUTH_ATTEMPTS` (runtime tier; int; default 10; min 1; max 100): Admin re-auth attempts per window. Wrong passwords allowed at the admin panel's re-auth gate before it locks out for the rest of the window. Only a wrong password counts, and only on actions that ask for one: edits that need no password (a note, a badge, a name) do not spend it.
- `RATE_LIMIT_ADMIN_REAUTH_WINDOW_MINUTES` (runtime tier; int; default 15; min 1; max 1440): Admin re-auth window (minutes). Length of the admin re-auth rate-limit bucket.
- `RATE_LIMIT_BILLING_VERIFY_ATTEMPTS` (runtime tier; int; default 5; min 1; max 100): Billing verify attempts per window. Attempts allowed at the 6-digit billing verification code before lockout. Keep this low: the code space is small enough to brute-force without a tight gate.
- `RATE_LIMIT_BILLING_VERIFY_WINDOW_MINUTES` (runtime tier; int; default 5; min 1; max 1440): Billing verify window (minutes). Length of the billing verification rate-limit bucket. Should stay at or below the code's own validity window.
- `RATE_LIMIT_TEAM_INVITE_ATTEMPTS` (runtime tier; int; default 20; min 1; max 10000): Team invites per window. Invite emails one team owner may send per window. Bounds email spam from a compromised or malicious account.
- `RATE_LIMIT_TEAM_INVITE_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Team invite window (minutes). Length of the team invite rate-limit bucket.
- `RATE_LIMIT_SCAN_TAGS_ATTEMPTS` (runtime tier; int; default 60; min 1; max 10000): Scan tag changes per window. Tag add/remove calls one user may make per window (POST /api/v3/scan/tags).
- `RATE_LIMIT_SCAN_TAGS_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Scan tag change window (minutes). Length of the scan-tag rate-limit bucket.
- `RATE_LIMIT_PUBLIC_SCANS_ATTEMPTS` (runtime tier; int; default 60; min 1; max 10000): Public Scans directory requests per window. Per-IP cap on GET /api/v3/public-scans, the unauthenticated public directory.
- `RATE_LIMIT_PUBLIC_SCANS_WINDOW_MINUTES` (runtime tier; int; default 1; min 1; max 1440): Public Scans directory window (minutes). Length of the Public Scans directory rate-limit bucket.
- `RATE_LIMIT_2FA_VERIFY_ATTEMPTS` (runtime tier; int; default 5; min 1; max 100): 2FA verify attempts per window. 6-digit 2FA/TOTP code guesses allowed per userId before lockout for the rest of the window. Keep this low: the code space is small enough to brute-force without a tight gate.
- `RATE_LIMIT_2FA_VERIFY_WINDOW_MINUTES` (runtime tier; int; default 5; min 1; max 1440): 2FA verify window (minutes). Length of the 2FA verify rate-limit bucket.
- `RATE_LIMIT_SUPPORT_TICKET_CREATE_ATTEMPTS` (runtime tier; int; default 5; min 1; max 1000): Support tickets opened per window. New support tickets one user may open per window. Every new ticket emails staff, so this bounds the support inbox and the staff mailbox together.
- `RATE_LIMIT_SUPPORT_TICKET_CREATE_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Support ticket window (minutes). Length of the support ticket rate-limit bucket.
- `RATE_LIMIT_SUPPORT_TICKET_STATUS_ATTEMPTS` (runtime tier; int; default 20; min 1; max 1000): Ticket close/reopen per window. Times one user may close or reopen their own support tickets per window. A reopen notifies staff, so without this a close and reopen loop is an email loop. Staff status changes are not counted.
- `RATE_LIMIT_SUPPORT_TICKET_STATUS_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Ticket close/reopen window (minutes). Length of the ticket close/reopen rate-limit bucket.
- `RATE_LIMIT_CONTACT_FORM_ATTEMPTS` (runtime tier; int; default 5; min 1; max 1000): Contact form messages per window. Contact form submissions one IP address may send per window. The form needs no account and every submission sends mail, so keep this low.
- `RATE_LIMIT_CONTACT_FORM_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Contact form window (minutes). Length of the contact form rate-limit bucket.
- `RATE_LIMIT_REPUTATION_REQUESTS` (runtime tier; int; default 600; min 1; max 100000): Reputation lookups per window. Host reputation lookups one caller may make per window. The browser extension asks once per site visited, so keep this well above the general API limit.
- `RATE_LIMIT_REPUTATION_WINDOW_MINUTES` (runtime tier; int; default 60; min 1; max 1440): Reputation lookup window (minutes). Length of the reputation lookup rate-limit bucket.
- `RATE_LIMIT_AUTH_ME_REQUESTS` (runtime tier; int; default 60; min 1; max 100000): API key identity checks per window. Calls to /auth/me one API key may make per window. The endpoint does not spend the key's budget, so this is the only cap on it.
- `RATE_LIMIT_AUTH_ME_WINDOW_MINUTES` (runtime tier; int; default 1; min 1; max 1440): API key identity check window (minutes). Length of the /auth/me rate-limit bucket.

### Settings: Scanning
- `MAX_URL_LENGTH` (runtime tier; int; default 2048; min 16; max 8192): Maximum URL length. Characters allowed in a submitted URL before it is rejected.
- `MAX_URLS_BULK` (runtime tier; int; default 250; min 1; max 1000): Maximum URLs per bulk scan. URLs accepted in one bulk submission.
- `SCHEDULE_WORKER_BATCH_CONCURRENCY` (runtime tier; int; default 5; min 1; max 25): Scheduled scan worker concurrency. How many due scheduled scans run at once per polling tick. Keeps a large backlog from launching hundreds of simultaneous scans.
- `SCAN_TIMEOUT_SECONDS` (runtime tier; int; default 300; min 10; max 3600): Scan timeout (seconds). Hard ceiling for a single-URL scan.
- `BULK_SCAN_TIMEOUT_SECONDS` (runtime tier; int; default 1800; min 30; max 21600): Bulk scan timeout (seconds). Hard ceiling for a whole bulk submission.
- `CRAWL_SCAN_TIMEOUT_SECONDS` (runtime tier; int; default 900; min 30; max 21600): Crawl scan timeout (seconds). Hard ceiling for a whole crawl submission (discovery plus every page).
- `SCAN_STATUS_POLL_INTERVAL_MS` (runtime tier; int; default 2000; min 500; max 60000): Scan status poll interval (ms). Suggested interval for a client polling GET /api/v3/scan/status/:id. Not enforced server-side.
- `SCAN_FETCH_TIMEOUT_MS` (runtime tier; int; default 15000; min 1000; max 120000): Scan fetch timeout (ms). How long a scan waits for the target page, redirects included, in the main single-URL pipeline (bulk scans use it too) as well as the demo and authenticated routes. Crawl scans have their own page fetch timeout. Raise this to scan slow or latency-heavy targets instead of getting a "Could not reach the target URL" failure.
- `SCAN_ASYNC_CHECKS_TIMEOUT_MS` (runtime tier; int; default 15000; min 1000; max 120000): Scan async-checks timeout (ms). Ceiling for the whole DNS/TLS/reputation async-checks layer, in every scan route: the main single-URL pipeline as well as the demo, bulk, and authenticated ones. If the layer is still running when this passes, none of its results are used and every async check is reported as incomplete, so the response is not delayed. The value in force is never lower than the async-checks branch timeout plus 2 seconds, so a slow branch cannot discard the findings of branches that had already finished.
- `SCAN_RESPONSE_BODY_MAX_BYTES` (runtime tier; int; default 1048576; min 65536; max 52428800): Scan response body cap (bytes). Bytes read from a scanned page's response body before body-based checks run, on the demo and authenticated scan routes. Raise this for large single-page apps or content-heavy sites. This said 'demo, bulk, and authenticated', and bulk was never one of them: a bulk scan runs through executeScan, which resolves SCANNER_MAX_RESPONSE_BODY_BYTES instead, so raising this to fix truncated findings in a bulk batch changed nothing.
- `SUBDOMAIN_CACHE_TTL_HOURS` (runtime tier; int; default 4; min 1; max 720): Subdomain discovery cache (hours). How long discovered-subdomain results are cached before a fresh crt.sh/hackertarget/subdomain.center/rapiddns lookup runs. Shorten for rapidly changing infrastructure, lengthen to cut third-party API calls.
- `SUBDOMAIN_DISCOVERY_HTTP_CONCURRENCY` (runtime tier; int; default 25; min 1; max 100): Subdomain discovery HTTP concurrency. Simultaneous HEAD-request reachability checks fired per batch during subdomain discovery. Lower this on constrained outbound bandwidth, raise it for faster discovery with more headroom.
- `PORT_SCAN_CONCURRENCY` (runtime tier; int; default 24; min 1; max 100): Port sweep concurrency. Simultaneous TCP connects during the curated port sweep. Lower this if an IDS or firewall in front of your own estate flags the default as a port scan; the sweep just takes longer.
- `PORT_SCAN_CONNECT_TIMEOUT_MS` (runtime tier; int; default 1500; min 100; max 30000): Port sweep connect timeout (ms). How long one port may stay silent before it is recorded as closed. Raise this for targets a continent away, where the default is short enough that a filtered port on a slow path looks closed. Raise the overall deadline with it.
- `PORT_SCAN_BANNER_READ_WINDOW_MS` (runtime tier; int; default 400; min 50; max 10000): Port sweep banner read window (ms). After a port answers, how long to listen for the banner it volunteers before closing the socket. The sweep never writes to the target, so this only decides how much a slow-talking service gets to say.
- `PORT_SCAN_OVERALL_DEADLINE_MS` (runtime tier; int; default 12000; min 1000; max 120000): Port sweep overall deadline (ms). Wall-clock ceiling for a whole sweep. Must stay comfortably above (ports / concurrency) waves of the connect timeout, or the sweep is cut short and reports fewer ports. It never fails a scan.
- `PORT_SCAN_MAX_BANNER_BYTES` (runtime tier; int; default 256; min 32; max 8192): Port sweep banner cap (bytes). Bytes of service banner kept per open port. Bounds what a chatty or hostile service can push into a stored scan result.
- `CRAWL_DISCOVER_MAX_PAGES` (runtime tier; int; default 500; min 1; max 500): Crawl discovery max pages. How many pages the link-following crawl-discovery endpoint (POST /api/v3/scan/crawl/discover) will visit before stopping. Distinct from the crawl scan job's own page cap below.
- `CRAWL_DISCOVER_FETCH_TIMEOUT_MS` (runtime tier; int; default 8000; min 1000; max 60000): Crawl discovery fetch timeout (ms). Per-page fetch abort timeout used while crawling for page discovery.
- `CRAWL_DISCOVER_BODY_MAX_BYTES` (runtime tier; int; default 524288; min 16384; max 10485760): Crawl discovery body cap (bytes). How much HTML is read per page while extracting links during crawl discovery. Raise this for link-heavy markup past the default cap.
- `CRAWL_SCAN_MAX_PAGES` (runtime tier; int; default 500; min 1; max 500): Crawl scan max pages. Hard ceiling on how many pages a single crawl scan (POST /api/v3/scan/crawl) will ever cover.
- `CRAWL_PAGE_FETCH_TIMEOUT_MS` (runtime tier; int; default 8000; min 1000; max 60000): Crawl scan page fetch timeout (ms). Per-page fetch timeout during link discovery for a crawl scan job. Raise this for slower internal or distant targets so pages are not dropped as unreachable.
- `SCANNER_MAX_RESPONSE_BODY_BYTES` (runtime tier; int; default 1048576; min 65536; max 52428800): Scanner response body cap (bytes). Bytes read from a page's response body before content checks run, shared by the single-URL and crawl scan pipelines.
- `SCANNER_ASYNC_BRANCH_TIMEOUT_MS` (runtime tier; int; default 12000; min 1000; max 120000): Async-checks branch timeout (ms). Ceiling for one top-level branch (DNS, TLS, or live-fetch) of the async checks layer. A branch still running past this is reported as incomplete rather than blocking the others. Raising it past the async-checks timeout minus 2 seconds raises that timeout with it. In a crawl, the live-fetch checks that run once for the whole site may take up to 8 times this, but never past the point where the crawl stops taking new pages.
- `CVE_KEV_CACHE_TTL_HOURS` (runtime tier; int; default 12; min 1; max 168): CVE KEV cache (hours). How long the CISA Known Exploited Vulnerabilities catalog is cached before a fresh fetch runs.
- `SCANNER_BUCKET_PROBE_MAX_CANDIDATES` (runtime tier; int; default 5; min 1; max 50): Bucket probe max candidates. Distinct S3/GCS/Azure bucket hostnames actively probed for public listing per scan. Raise this for sites referencing many distinct buckets.
- `SCANNER_THREAT_INTEL_API_TIMEOUT_MS` (runtime tier; int; default 5000; min 1000; max 60000): Threat-intel API timeout (ms). Timeout for outbound calls to the CISA KEV feed, the FIRST.org EPSS API, and the Google Web Risk reputation lookup.
- `SCHEDULE_WORKER_CLAIM_LIMIT` (runtime tier; int; default 200; min 1; max 5000): Scheduled scan worker claim limit. Due schedules claimed per polling tick by the scheduled-scans worker. A backlog larger than this just spreads across additional ticks instead of all being claimed at once.
- `HISTORY_LIST_MAX_ROWS` (runtime tier; int; default 100; min 10; max 10000): History list max rows. Row cap on the main scan-history list endpoint (GET /api/v3/history).
- `BULK_SCAN_CLIENT_URL_LIMIT` (build tier; int; default 10; min 1; max 1000): Bulk scan form URL limit. Client-enforced cap on how many URLs may be pasted into the bulk-scan form. Deliberately independent of the server-enforced maximum URLs per bulk scan above; the form fans out one request per URL.
- `SCAN_AUTH_ENABLED` (runtime tier; bool; default true): Authenticated scanning. Lets a caller supply login material with a single scan request so the scanner can log in first. Fully ephemeral: nothing is ever stored. Turning this off hides the feature from the deployment.
- `SCAN_AUTH_MAX_SECRET_LENGTH` (runtime tier; int; default 4096; min 32; max 65536): Credential secret length. Characters allowed in one secret value (password, header value, cookie value) in a scan request.
- `SCAN_AUTH_MAX_COOKIES` (runtime tier; int; default 20; min 1; max 200): Cookies per authenticated scan. How many cookies a caller may attach to one authenticated scan request.
- `SCAN_AUTH_VERIFY_TIMEOUT_MS` (runtime tier; int; default 10000; min 1000; max 120000): Login verification timeout (ms). How long to wait for the verification fetch that proves the login worked.
- `SCAN_AUTH_MAX_LOGIN_BODY_BYTES` (runtime tier; int; default 524288; min 1024; max 10485760): Login page read limit (bytes). Bytes read from a login or verification page. Only needs to be large enough to reach the CSRF token.
- `SCAN_AUTH_MAX_COOKIE_AGE_SECONDS` (runtime tier; int; default 3600; min 60; max 86400): Maximum cookie lifetime (seconds). Longest lifetime the cookie jar honours, however long the target says its cookie lives.
- `SCAN_AUTH_BASELINE_DIFF_BYTES` (runtime tier; int; default 256; min 1; max 1048576): Login evidence threshold (bytes). Byte difference between the anonymous and authenticated fetch before the login counts as verified.
- `SCAN_AUTH_BROWSER_NAV_TIMEOUT_MS` (runtime tier; int; default 20000; min 1000; max 120000): Browser login navigation timeout (ms). How long to wait for the login page's load event in the browser-driven form login path.
- `SCAN_AUTH_BROWSER_SETTLE_MS` (runtime tier; int; default 1500; min 100; max 30000): Browser login settle window (ms). How long the page must go without a new network request after load before it counts as fully rendered.
- `SCAN_AUTH_BROWSER_MAX_WAIT_MS` (runtime tier; int; default 25000; min 1000; max 180000): Browser login max wait (ms). Hard ceiling on the whole wait-for-load step, load event plus settle window included.
- `SCAN_AUTH_BROWSER_SESSION_TIMEOUT_SECONDS` (runtime tier; int; default 90; min 30; max 600): Browser login session TTL (seconds). BrowserBase session lifetime requested for the login handshake. Short: the browser only needs to render the login page and read its cookies.
- `SCAN_AUTH_BROWSER_MAX_HTML_CHARS` (runtime tier; int; default 500000; min 1024; max 5000000): Browser login HTML capture limit (characters). Characters of rendered HTML read from the browser for form detection and post-submit verification.
- `NEW_ACCOUNT_SCANS_PRIVATE` (runtime tier; bool; default true): New accounts keep scans private. When on, accounts created from now on start with 'Scans are public by default' switched off, so their scans stay off the public /host page until they choose otherwise. Existing accounts are not changed.

### Settings: Authentication
- `SESSION_TIMEOUT_DAYS` (runtime tier; int; default 7; min 1; max 365): Session lifetime (days). How long a session stays valid server-side before the user must sign in again.
- `SESSION_MAX_AGE_DAYS` (runtime tier; int; default 7; min 1; max 365): Session cookie max age (days). Browser-side lifetime of the session cookie. Keep it equal to or below the session lifetime.
- `PASSWORD_MIN_LENGTH` (runtime tier; int; default 12; min 8; max 128): Minimum password length. Shortest password accepted at signup and password reset. Does not affect existing passwords.
- `PASSWORD_RESET_HOURS` (runtime tier; int; default 1; min 1; max 168): Password reset link lifetime (hours). How long a reset link stays usable. Shorter is safer.
- `EMAIL_VERIFICATION_HOURS` (runtime tier; int; default 24; min 1; max 720): Email verification link lifetime (hours). How long a verification link stays usable.
- `DEVICE_TRUST_DAYS` (runtime tier; int; default 30; min 1; max 365): Device trust duration (days). How long a device may skip the second factor after the user ticks Remember this device.
- `DEVICE_TRUST_MAX_AGE_DAYS` (runtime tier; int; default 30; min 1; max 365): Device trust cookie max age (days). Browser-side lifetime of the trusted-device cookie. Keep it equal to the device trust duration.
- `2FA_PENDING_MAX_AGE_SECONDS` (runtime tier; int; default 300; min 60; max 3600): Two-factor challenge window (seconds). How long a half-finished login may sit at the second-factor prompt before it expires.
- `EMAIL_2FA_CODE_EXPIRY_MINUTES` (runtime tier; int; default 10; min 1; max 60): Email 2FA code lifetime (minutes). How long an emailed 6-digit two-factor code stays valid, across the password login, OAuth login, and manual resend flows.
- `EMAIL_2FA_RESEND_COOLDOWN_SECONDS` (runtime tier; int; default 60; min 10; max 600): Email 2FA resend cooldown (seconds). Minimum wait enforced between emailed 2FA code resend requests. Raise this on a slower outbound mail queue so users are not told to retry before the previous code has arrived.
- `SESSION_IP_BINDING_ENABLED` (runtime tier; bool; default false): Bind sessions to their subnet. Ends a session and asks for login again when a request arrives from a different subnet than the one it started on. A switch between IPv4 and IPv6 counts as a different network, so a dual-stack client that changes address family is signed out too. Off by default: mobile networks and wifi-to-cellular handoffs rotate IPs mid-session for real users.
- `SESSION_IP_BINDING_IPV4_PREFIX` (runtime tier; int; default 24; min 8; max 32): Session IPv4 subnet size (prefix bits). How much of the IPv4 address must match to count as the same network. /24 (the default) tolerates a carrier rotating the last octet; raise it toward /32 for a stricter check.
- `SESSION_IP_BINDING_IPV6_PREFIX` (runtime tier; int; default 48; min 16; max 128): Session IPv6 subnet size (prefix bits). IPv6 equivalent of the IPv4 subnet size setting. /48 is the typical residential/ISP allocation boundary.
- `API_KEY_IP_BINDING_ENABLED` (runtime tier; bool; default false): Bind API keys to their subnet. Declines API requests from a subnet other than the one the key was first used from; the key itself is not revoked. Off by default: a key used from GitHub Actions or another shared-runner CI provider does not have a fixed IP.
- `API_KEY_IP_BINDING_IPV4_PREFIX` (runtime tier; int; default 32; min 8; max 32): API key IPv4 subnet size (prefix bits). How much of the IPv4 address must match. Defaults to /32 (exact match) since a deployment turning this on is expected to have a genuinely fixed server IP.
- `API_KEY_IP_BINDING_IPV6_PREFIX` (runtime tier; int; default 128; min 16; max 128): API key IPv6 subnet size (prefix bits). IPv6 equivalent of the IPv4 subnet size setting. Defaults to /128 (exact match).

### Settings: AI
- `AI_MODEL` (runtime tier; string; default empty; max 100): AI model. The model the instance's own AI uses: the support chat, finding checks, summaries, tags, translations and check research. Empty uses AI_MODEL from the environment, then the provider's default. The endpoint has to serve it, so change it when you change provider. The endpoint and its key are set only in the environment, and anyone who set up their own AI in their profile keeps it.
- `AI_CHAT_MAX_TOKENS` (runtime tier; int; default 8192; min 256; max 128000): Chat token budget. Maximum tokens the support chat may generate per reply.
- `AI_CHAT_HISTORY_DAYS` (runtime tier; int; default 90; min 1; max 365): Chat history retention (days). How long chat conversations are kept before cleanup deletes them.
- `AI_CHAT_MAX_INPUT_LENGTH` (runtime tier; int; default 2000; min 50; max 10000): Chat input cap (characters). Longest message a user may send to the support chat.
- `AI_CHAT_TOOLS` (runtime tier; enum; default "auto"; one of auto, on, off): Chat tool use. Whether the support chat lets the model look things up itself (the user's own scans, the check catalogue, their account) or pastes matching knowledge into the prompt instead. auto offers tools and, when the endpoint refuses a request carrying them, answers without them for the next 30 minutes. off never offers them, for a model you know cannot use them. on keeps offering them after a refusal.
- `AI_VERIFY_MAX_TOKENS` (runtime tier; int; default 6000; min 100; max 32000): Deep scan token budget. Tokens allowed per finding. Reasoning models spend up to half of this thinking before they answer, so a finding that needs real cross-referencing can need 4000+ to still leave room for a complete answer.
- `AI_VERIFY_CHUNK_SIZE` (runtime tier; int; default 10; min 1; max 50): Findings verified per AI call. How many findings are sent to the AI in one request. Smaller chunks mean more calls but a lower risk of a long scan running out of tokens before every finding gets a verdict.
- `AI_REASONING_TIMEOUT_MULTIPLIER` (runtime tier; int; default 3; min 1; max 20): Reasoning-model timeout multiplier. Reasoning models spend most of their time before the first token, so every AI timeout below is multiplied by this when the selected model will think. Raise it if verdicts, summaries or tag suggestions started going missing after switching to a thinking model.
- `AI_VERIFY_CALL_TIMEOUT_MS` (runtime tier; int; default 60000; min 1000; max 300000): Deep scan call timeout (ms). How long to wait for the AI provider on a single finding.
- `AI_VERIFY_PROBE_TIMEOUT_MS` (runtime tier; int; default 8000; min 1000; max 120000): Deep scan probe timeout (ms). How long to wait for the initial HTTP probe of the target site.
- `AI_VERIFY_TOTAL_TIMEOUT_MS` (runtime tier; int; default 900000; min 5000; max 900000): Deep scan total timeout (ms). Ceiling for the whole deep-scan batch. Calls that have not settled are reported as timed out. Keep the /api/v3/scan/verify and /api/v3/scan/verify-batch routes' own maxDuration above whatever this is set to.
- `AI_VERIFY_BATCH_MAX_FINDINGS` (runtime tier; int; default 50; min 1; max 500): Verify-batch findings cap. Maximum findings[] length accepted by one POST /api/v3/scan/verify-batch request. Unlike /api/v3/scan/verify, this route takes an arbitrary caller-supplied array, so this cap bounds AI spend from a single request.
- `AI_VERIFY_PROBE_BODY_SNIPPET_CHARS` (runtime tier; int; default 24576; min 1000; max 200000): Deep scan probe body snippet (characters). How much of the live-probed page body is sent to the AI verifier for cross-checking body-content findings. Raise for more accurate verification at higher token cost, lower for cheaper, faster calls.
- `AI_SUMMARY_MAX_TOKENS` (runtime tier; int; default 6000; min 500; max 32000): Scan summary token budget. Tokens allowed for the one-shot 3-5 sentence scan summary. Reasoning models spend up to half of this thinking before they answer, so too small a budget truncates the visible summary itself, not just the reasoning.
- `AI_SUMMARY_CALL_TIMEOUT_MS` (runtime tier; int; default 40000; min 1000; max 120000): Scan summary call timeout (ms). How long to wait for the AI provider on the scan summary call. Raise this if summaries are failing with a timeout after the token budget above was increased.
- `AI_SUMMARY_TOP_FINDINGS_LIMIT` (runtime tier; int; default 6; min 1; max 100): Scan summary top findings limit. Highest-severity findings included in the scan-summary prompt, so a scan with hundreds of findings still produces a small prompt.
- `AI_SUMMARY_MAX_OUTPUT_CHARS` (runtime tier; int; default 4000; min 200; max 50000): Scan summary output cap (characters). Character-length backstop on the cleaned summary text, a second ceiling after the token budget above in case a model ignores the sentence-count instruction. Keep in sync with the token budget above if you raise it further.
- `AI_AUTOTAG_CALL_TIMEOUT_MS` (runtime tier; int; default 12000; min 1000; max 60000): Auto-tag call timeout (ms). HTTP timeout for the fire-and-forget AI auto-tag-suggestion call. Raise this on a slower local/self-hosted model (Ollama, LM Studio) that otherwise silently returns no tags.
- `AI_AUTOTAG_MAX_TOKENS` (runtime tier; int; default 120; min 32; max 8000): Auto-tag token budget. Output token budget for the auto-tag suggestion call. A reasoning model spending tokens on its thinking block before the tag names can exhaust a small budget and return zero usable tags.
- `AI_AUTOTAG_TOP_FINDINGS_LIMIT` (runtime tier; int; default 15; min 1; max 100): Auto-tag top findings limit. Findings included in the auto-tag prompt for a scan that matched none of the built-in tagging rules.
- `AI_AUTOTAG_MAX_SUGGESTIONS` (runtime tier; int; default 2; min 1; max 10): Auto-tag max suggestions. Caps how many AI-suggested tags get saved per scan. Tied to the "1 to 2 tags" instruction in the model's system prompt, so raising this alone only changes the ceiling on what's kept, not model behavior.
- `CHECK_RESEARCH_INTERVAL_HOURS` (runtime tier; int; default 0; min 0; max 720): Check research schedule (hours). How often the server researches new advisories on its own. 0 is off: research runs only when an admin starts it from Check research. Anything from 1 to 5 runs every 6 hours, since the advisory databases change about once a day.
- `CHECK_RESEARCH_DAILY_TOKEN_CAP` (runtime tier; int; default 200000; min 1000; max 10000000): Check research daily token cap. Tokens check research may spend on this server's AI provider in any 24 hours, manual and scheduled runs and AI reviews of drafts together. Drafting stops before the call that would cross it; the advisories left over stay listed for the next run. Counted on the server, never against an account.
- `CHECK_RESEARCH_MAX_ADVISORIES_PER_RUN` (runtime tier; int; default 300; min 1; max 5000): Check research advisories per run. Advisories one research run reads from the sources before it stops. Reading costs no tokens, only requests to the advisory databases.
- `CHECK_RESEARCH_MAX_DRAFTS_PER_RUN` (runtime tier; int; default 10; min 1; max 100): Check research drafts per run. Version checks one run may ask the AI to draft. Each draft is one call, and no scan runs a draft until an admin approves and enables it, or asks AI to review the drafts.
- `AI_USAGE_WINDOW_HOURS` (runtime tier; int; default 5; min 1; max 168): AI usage window (hours). Length of the fixed window the aiTokensPerWindow AND githubReviewTokensPerWindow plan limits both reset on -- shared by AI chat, AI finding verification, AI scan summaries, and GitHub repo AI code review. Windows are fixed-length buckets anchored to the Unix epoch, not a rolling window -- a value that evenly divides 24 (e.g. 1, 2, 4, 6, 8, 12, 24) resets at the same UTC clock time every day; the shipped default of 5 does not evenly divide a day, so its reset time drifts rather than landing on local midnight, but every call still lands in exactly one fixed, deterministic window.
- `GITHUB_REVIEW_MAX_TOKENS_PER_RUN` (runtime tier; int; default 300000; min 10000; max 2000000): GitHub review per-run token ceiling. Hard cap on the input one GitHub repo AI code review run sends, regardless of plan, remaining allowance, or whether the user brings their own AI key. It is a conservative count, one token per UTF-8 byte of the prompt, so the default of 300,000 admits about 300 KB of code per run, though a provider usually bills that much code as far fewer tokens. The AI review stops at the batch that would cross it, skips and lists any file over it on its own, and the result says how many files it covered; the pattern-based secret scan still checks every file. Raise it here to AI-review larger repos in one run, up to 2,000,000.
- `GITHUB_REVIEW_CALL_TIMEOUT_MS` (runtime tier; int; default 60000; min 1000; max 300000): GitHub review call timeout (ms). Per-batch HTTP timeout for each AI code-review call. Raise this if a provider is slow on large file batches.
- `GITHUB_REVIEW_MAX_TOKENS_PER_CALL` (runtime tier; int; default 4000; min 256; max 32000): GitHub review token budget per call. Output token budget for each individual GitHub-review AI call, distinct from the per-run token ceiling above. A reasoning model spending tokens on thinking before its JSON findings array can need this raised.
- `GITHUB_REVIEW_PER_CALL_CHAR_BUDGET` (runtime tier; int; default 40000; min 2000; max 2000000): GitHub review characters per call. How many source-file characters get grouped into one AI review call before starting a new batch. Raise this for a larger-context model to cut the number of calls per repo scan; lower it for a smaller-context model to avoid truncation.
- `GITHUB_REVIEW_MAX_FILES` (runtime tier; int; default 300; min 1; max 5000): GitHub review max files per run. Maximum number of files (after skipping binaries and vendor/build directories) fetched from a repo for one scan run, for both the pattern-based secrets pass and the AI review pass.
- `GITHUB_REVIEW_MAX_TOTAL_BYTES` (runtime tier; int; default 5000000; min 100000; max 200000000): GitHub review max total bytes per run. Total byte budget across every file fetched from a repo for one scan run. Files are skipped once this is exhausted, largest-first pruning is not attempted.
- `GITHUB_REVIEW_MAX_FILE_BYTES` (runtime tier; int; default 300000; min 1000; max 50000000): GitHub review max single file bytes. A single file larger than this is skipped entirely (treated the same as a binary file) rather than fetched and scanned.

### Settings: Demo
- `DEMO_SCAN_LIMIT` (runtime tier; int; default 5; min 1; max 1000): Demo scans per window. Scans a signed-out visitor may run before being asked to sign up.
- `DEMO_WINDOW_HOURS` (runtime tier; int; default 12; min 1; max 168): Demo window (hours). Length of the demo scan bucket.

### Settings: Advanced
- `VERSION_COOKIE_MAX_AGE_DAYS` (runtime tier; int; default 365; min 1; max 3650): Version notice cookie max age (days). How long a dismissed release notice stays dismissed.
- `NOTIFICATION_POLL_INTERVAL_MS` (runtime tier; int; default 30000; min 10000; max 1800000): Notification bell poll interval (ms). How often the header bell polls for new site-wide and per-user notifications (e.g. team invites).
- `NOTIFICATION_DEFAULT_DISMISS_DAYS` (runtime tier; int; default 365; min 1; max 3650): Default notification dismiss duration (days). How long a dismissed bell notification stays dismissed when it does not set its own duration.
- `BROWSERBASE_MAX_TTL_SECONDS` (runtime tier; int; default 360; min 30; max 3600): Browser session hard cap (seconds). Ceiling on a live browser session. BrowserBase is metered, so raising this raises real cost.
- `BROWSERBASE_DEFAULT_TTL_SECONDS` (runtime tier; int; default 360; min 30; max 3600): Browser session default TTL (seconds). Lifetime requested when a session is created. Keep it at or below the hard cap.
- `BROWSERBASE_LOGS_POLL_INTERVAL_MS` (runtime tier; int; default 3000; min 1000; max 60000): Browser session log poll interval (ms). How often the live browser session viewer page polls for new network/console log lines.
- `BROWSERBASE_MAX_CONCURRENT_SESSIONS` (runtime tier; int; default 25; min -1; max 1000): Max concurrent browser sessions. How many live browser sessions this Browserbase account can run at once, across every user combined. Match this to the account's actual plan. -1 disables the cap (no queueing).
- `BROWSERBASE_QUEUE_MAX_WAIT_MS` (runtime tier; int; default 30000; min 1000; max 120000): Browser session queue max wait (ms). How long a session-creation request waits for a free concurrency slot before giving up with a 503.
- `MAX_NAME_LENGTH` (runtime tier; int; default 255; min 8; max 255): Maximum name length. Characters accepted in a display name. The database column is 255.
- `MAX_DESCRIPTION_LENGTH` (runtime tier; int; default 1000; min 32; max 10000): Maximum description length. Characters accepted in free-text description fields.
- `MAX_TEAM_NAME_LENGTH` (runtime tier; int; default 255; min 8; max 255): Maximum team name length. Characters accepted in a team name. The database column is 255.
- `MAX_TAGS_PER_SCAN` (runtime tier; int; default 10; min 1; max 100): Maximum tags per scan. Tags a user may attach to one scan.
- `MAX_TAG_LENGTH` (runtime tier; int; default 30; min 1; max 255): Maximum tag length. Characters accepted in one scan tag. Longer input is truncated, not rejected.
- `TEAM_INVITE_EXPIRY_DAYS` (runtime tier; int; default 7; min 1; max 90): Team invite expiry (days). How long a team invite link stays usable before it must be resent.
- `ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT` (runtime tier; int; default 20; min 1; max 100): Engine feedback noise threshold (%). The Admin Engine Feedback panel flags a check whose false-positive rate, or an auto-tag rule whose dismissal rate, is at or above this percentage -- provided it also clears the minimum sample size below. Reporting only for auto-tag rules; for checks, this same threshold also gates adaptive confidence discounting (see Adaptive confidence scoring below).
- `ENGINE_FEEDBACK_MIN_SAMPLE_SIZE` (runtime tier; int; default 5; min 1; max 10000): Engine feedback minimum sample size. Feedback submissions (per check) or rule firings (per auto-tag rule) required before the Admin Engine Feedback panel will flag it as noisy, so one user's feedback on one scan can't flag a check on its own. Also gates adaptive confidence discounting for checks (see below).
- `ADAPTIVE_CONFIDENCE_ENABLED` (runtime tier; bool; default true): Adaptive confidence scoring. Automatically discounts a finding's confidence when its check is flagged by the two engine-feedback settings above (a real, statistically meaningful false-positive rate from user feedback). Off falls back to each check's static, hand-set confidence forever.
- `PAGINATION_DEFAULT_PAGE_SIZE` (runtime tier; int; default 20; min 1; max 200): Default page size. Rows returned when a request does not ask for a page size.
- `BADGE_CACHE_MAX_AGE_SECONDS` (runtime tier; int; default 300; min 0; max 604800): Badge cache max age (seconds). How long a CDN or browser caches the embeddable SVG scan-status badge before re-fetching. The badge route caps it at 300 seconds, so a badge edit or a new scan shows within five minutes; set it lower for fresher badges on a frequently rescanned target.
- `ADMIN_ALERT_WEBHOOK_URL` (runtime tier; string; default a secret, never shown; max 2048): Admin alert webhook URL. Receives a POST for critical system events (boot-time schema failures, scans orphaned by an unclean shutdown). A Slack webhook URL gets a plain text message, a Discord one gets a message that cannot mention anyone, and any other endpoint (PagerDuty, a SIEM, your own receiver) gets the event as JSON. Write-only, because a Slack or Discord webhook URL is itself the credential: once saved it is not shown again or written to the audit log. Reset it to disable alerts.
- `ADMIN_ALERT_WEBHOOK_SECRET` (runtime tier; string; default a secret, never shown; max 256): Admin alert webhook secret. Optional. When set, each JSON alert is signed the same way customer-facing webhooks are (X-VulnRadar-Signature: sha256=<hmac>), so a receiver you built can verify it actually came from this app. Slack and Discord alerts are not signed: those two authenticate by the secret inside their URL.
- `DISCORD_CHANGELOG_WEBHOOK_URL` (runtime tier; string; default a secret, never shown; max 2048): Discord changelog webhook URL. Optional. When set, the first start after an update posts the release notes to this Discord channel, once per version. If the update skipped versions, theirs are posted too, up to the newest 10. Nothing is posted on a first install or when you go back to an older version, and nobody is mentioned unless you set a ping below. Only a Discord webhook URL is accepted. Write-only, because the URL is itself the credential. Reset it to stop posting.
- `DISCORD_CHANGELOG_PING` (runtime tier; string; default empty; max 20): Discord changelog ping. Optional. Who the changelog post mentions: everyone, here, or the ID of one role (17 to 20 digits). To copy a role's ID, turn on Developer Mode in Discord and right-click the role. An update that needs several messages pings only in the first. Leave empty to mention nobody.
- `ENFORCE_STAFF_2FA` (runtime tier; bool; default true): Require 2FA for staff/admin panel access. On by default for new installs. While it is on, a staff or admin account without two-factor is refused by every /admin page and admin API, and can still reach Profile, Security to turn two-factor on and get back in. An upgrade from before 4.0.0 whose staff included an account without two-factor keeps it off, saved here as an explicit off, and the server log says how many; the Staff page lists them. Turn it on once they have enrolled.
- `STAFF_OIDC_ISSUER_URL` (runtime tier; string; default empty; max 512; super admin only): Staff SSO: OIDC issuer URL. Base URL of your OIDC identity provider (e.g. https://your-org.okta.com, https://login.microsoftonline.com/<tenant>/v2.0). Must serve a standard /.well-known/openid-configuration discovery document. Leave empty to disable staff SSO -- privileged accounts sign in with password/OAuth like everyone else. Only the super admin can change this: whoever chooses the provider decides which staff account an ID token signs into, the super admin's included.
- `STAFF_OIDC_CLIENT_ID` (runtime tier; string; default empty; max 256; super admin only): Staff SSO: OIDC client ID. The client/application ID your IdP issued when you registered this app. Required alongside the issuer URL and client secret for staff SSO to activate. Only the super admin can change this.
- `STAFF_OIDC_CLIENT_SECRET` (runtime tier; string; default a secret, never shown; max 512; super admin only): Staff SSO: OIDC client secret. The client secret your IdP issued alongside the client ID. Register this app's redirect URI with your IdP as: <your app URL>/api/auth/staff-oidc/callback (before 4.0 it was under /api/v3, which retires with API v3). Only the super admin can change this.
- `STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED` (runtime tier; bool; default false; super admin only): Staff SSO: accept a missing email_verified claim. Off by default: staff SSO signs in only when the ID token's email_verified claim is true (or the string "true"). Turn this on only if your provider never sends the claim, which is the case for Microsoft Entra ID unless you configure it; a token without the claim then counts as verified. A token that says false is refused either way. Only the super admin can change this, and every change is written to the audit log.
- `CONTACT_MESSAGE_MAX_LENGTH` (runtime tier; int; default 5000; min 100; max 50000): Contact message max length. Hard cap on contact-form and landing-page-contact message length.
- `DASHBOARD_WIDGET_LIMIT` (runtime tier; int; default 6; min 1; max 50): Dashboard widget row limit. Row cap for both the Recent Scans and Top Vulnerabilities dashboard widgets.
- `MAX_AVATAR_UPLOAD_BYTES` (build tier; int; default 5242880; min 65536; max 20971520): Avatar upload max size (bytes). Largest source image the profile page lets into its crop dialog. The dialog re-encodes it to 256x256, so this does not change the 320 KiB the server accepts for the finished avatar.
- `CLEANUP_API_USAGE_RETENTION_DAYS` (runtime tier; int; default 90; min 1; max 3650): API usage log retention (days). How long API usage log rows are kept before the periodic cleanup pass deletes them.
- `CLEANUP_REVOKED_API_KEYS_RETENTION_DAYS` (runtime tier; int; default 30; min 1; max 3650): Revoked API key retention (days). How long a revoked API key row is kept before cleanup purges it. Raise this for incident/security review on revoked keys.
- `CLEANUP_DATA_REQUESTS_RETENTION_DAYS` (runtime tier; int; default 60; min 1; max 3650): Data request record retention (days). How long GDPR/CCPA-style data-request records are kept before cleanup purges them.
- `CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS` (runtime tier; int; default 365; min 1; max 3650): Admin audit log retention (days). How long staff actions in the audit log are kept before cleanup archives and removes them. System, user and integration events flagged warning or critical are kept this long too, then removed without an archive.
- `CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS` (runtime tier; int; default 90; min 1; max 3650): Routine system event retention (days). How long routine (info) system, user and integration events in the audit log are kept before cleanup removes them. They are never archived.
- `CLEANUP_ADMIN_USER_NOTES_RETENTION_DAYS` (runtime tier; int; default 365; min 1; max 3650): Admin user notes retention (days). How long internal admin notes on a user are kept before cleanup purges them.
- `CLEANUP_SECURITY_ALERTS_RETENTION_DAYS` (runtime tier; int; default 180; min 1; max 3650): Security alert retention (days). How long brute-force/anomaly alert rows are kept before cleanup purges them.
- `CLEANUP_SYSTEM_ERROR_LOGS_RETENTION_DAYS` (runtime tier; int; default 30; min 1; max 3650): System error log retention (days). How long captured console.error rows (Admin > System > Error Logs) are kept before cleanup purges them.
- `CLEANUP_EMAIL_LOG_RETENTION_DAYS` (runtime tier; int; default 30; min 1; max 3650): Email log retention (days). How long the outbound email log (Admin > System > Email Logs) is kept before cleanup purges it.
- `CLEANUP_SCAN_FINDING_FEEDBACK_RETENTION_DAYS` (runtime tier; int; default 90; min 1; max 3650): Scan finding feedback retention (days). How long engine accuracy-feedback rows are kept before cleanup purges them. Two kinds never age out: a user's false-positive verdict, because it is the instruction that keeps that finding hidden, and a row the AI verifier wrote. Both are removed with the account. Raise this on lower scan volume so enough feedback accumulates before the rest is purged.
- `CLEANUP_USER_NOTIFICATIONS_RETENTION_DAYS` (runtime tier; int; default 90; min 1; max 3650): User notification retention (days). How long in-app notification-bell history is kept before cleanup purges it.
- `CLEANUP_GITHUB_REVIEW_USAGE_RETENTION_DAYS` (runtime tier; int; default 180; min 1; max 3650): Usage counter retention (days). How long GitHub repo AI review, AI usage and live-browser usage counters are kept before cleanup purges them. AI and live-browser counters also keep the windows still being read, so a low value cannot cut those short.
- `CLEANUP_KEV_CACHE_RETENTION_DAYS` (runtime tier; int; default 7; min 1; max 365): KEV cache row retention (days). How long dead CISA KEV cache rows accumulate before this housekeeping delete runs. Distinct from the KEV cache freshness window in the AI/Scanning settings above.
- `UPDATER_NPM_CI_TIMEOUT_MS` (runtime tier; int; default 600000; min 30000; max 3600000): Updater npm ci timeout (ms). How long the self-updater waits for `npm ci` to finish before aborting the update. Raise this on a slow-disk or slow-network self-hosted box.
- `UPDATER_ASSET_DOWNLOAD_TIMEOUT_MS` (runtime tier; int; default 120000; min 10000; max 1800000): Updater asset download timeout (ms). How long the self-updater waits when downloading the release tarball, checksums, and cosign bundle from GitHub before aborting.

## Administration
Route: /docs/administration

The operator's side of VulnRadar: who can reach the admin panel, what each tab is for, how a runtime setting resolves, and how the operations you would otherwise reach for a shell to do (backups, blocklists, retention, mass email) work from inside the app.

### Sections
- **Who gets in** (`#who`)
- **Staff roles** (`#roles`)
- **What each tab does** (`#tabs`)
- **The settings registry** (`#settings`)
- **Incident switches** (`#incident-switches`)
- **Audit log** (`#audit`)
- **Impersonation** (`#impersonation`)
- **Staff SSO** (`#staff-sso`)
- **Access rules and blocked data** (`#access-rules`)
- **Backups and restore** (`#backups`)
- **Broadcast email** (`#broadcasts`)
- **Cleanup and retention** (`#cleanup`)

### Callouts
> **WARNING: Staff need two-factor to use the panel**
> ENFORCE_STAFF_2FA is on by default for new installs. It gates every admin-panel page and admin API, not just the login: a staff account without two-factor is refused there until it enrols. It can still reach Profile, Security to turn two-factor on and get back in, so it is a detour rather than a lockout. An upgrade from before 4.0.0 is not switched on underneath your staff. If any active staff account had no two-factor on the first boot of 4.0.0, the server saves the setting as off, logs how many accounts that was (never who), and says so again on every boot while it stays off and a staff account still has none. The Staff page of the admin panel names them. Turn the setting on once they have enrolled. An ENFORCE_STAFF_2FA environment variable, if you set one, is left to decide instead.

> **INFO: An admin cannot act on another admin**
> Every action on a user account requires the target to be strictly lower-ranked than you, with the super admin the only exception and your own account exempt for benign actions. That is what stops one admin disabling, demoting or deleting a peer. It also means two same-rank specialists cannot act on each other, which is intentional.

> **INFO: Some values are deliberately not editable**
> A separate list names the constants that are intentionally never exposed, each with a reason: cookie names, connection-pool sizing, interval timers that are read once when the timer is registered, and security constants where a wrong value is a vulnerability rather than a preference. Several keys were also removed from the registry because nothing read them, on the principle that an editable field that does nothing is worse than no field at all.

> **WARNING: Staff are exempt only from some**
> The login pause and the maintenance page spare staff. The scanning and signup pauses do not, and maintenance turns both on, so during maintenance a staff member can use the panel and the rest of the app but a scan is still refused for them. Pausing logins does not sign anyone out. Revoke sessions from the user panel if that is what you mean.

> **SUCCESS: Staff actions are archived, not just deleted**
> When a staff action passes its retention window, the cleanup copies the about-to-be-deleted rows into an archive table in the same transaction as the delete, a batch at a time. A purge cannot run without the rows landing in the archive first, so the retention setting bounds what is queryable rather than destroying the record.

> **WARNING: SSO skips the two-factor prompt, and ENFORCE_STAFF_2FA still applies**
> Signing in this way does not ask for this app's second factor: your provider's own MFA is the control. But ENFORCE_STAFF_2FA looks at whether the account has two-factor enabled here, not at how it signed in. With it on, which is the default on a new install, a staff member who only ever uses SSO and never enrolled a second factor lands on /admin and is refused until they turn it on under Profile, Security. They can reach that page, so it is a detour rather than a lockout, but have staff enrol before you switch SSO on. One whose account has no password needs an authenticator app rather than email codes to apply an update or impersonate.

> **WARNING: Older backups need their sidecar**
> A backup carries the values needed to decrypt it in a header at the start of the file, so that one file is all a restore needs and the only thing an offsite upload sends. A backup written before the header existed, and a dump node scripts/migrate/migrate.mjs takes before changing the schema, has no header: its values are in a small .json file beside it, and it cannot be restored without that file, so copy the two together.

> **WARNING: Sending happens in-process, not in a durable queue**
> If the process restarts mid-send the broadcast stays a draft and needs re-triggering. Already-delivered recipients are not re-mailed when you do, but the send does not resume on its own. Avoid starting a large broadcast immediately before a deploy.

### Tables
**Table: Every staff role and what it is for**

| Role | Scope |
|---|---|
| support | Read-only. The user directory, scans and subscriptions, plus the support ticket inbox. No audit log and no mutations. |
| billing | Plans, subscriptions and the billing overview. Cannot see sessions, the audit log or error logs. |
| security_analyst | Sessions, 2FA resets, moderation and the audit log. No billing, settings or backups. |
| content_manager | Moderation, announcements and notifications. No sessions and no audit log. |
| ops | System stats, error logs, scans and engine feedback, and the system events in the audit log. Deliberately has no access to the user directory or to staff actions on accounts. |
| moderator | Everything the specialists cover for user management: edit, disable, sessions, 2FA reset, delete any scan, audit log. Not impersonation, not settings, not backups, not deleting users. |
| admin | Everything except the super-admin-only reserve. Settings, backups, broadcasts, invites, impersonation. |
| super_admin | Everything, plus the sole ability to apply an in-place update. Cannot be modified by anyone else. |

**Table: Every admin tab, its group, and what it is for**

| Tab | Group | What it is for |
|---|---|---|
| Overview | Operations | A worst-first health list: scanner queue, failed scans, background workers, backups, logged errors, failed emails, security alerts, tickets and pending staff invites. Each row links to the tab that owns it. |
| Scanner Queue | Operations | Pending and running scans right now, with completed and failed counts over a recent window, and a flag when the queue is backed up. |
| Error Logs | Operations | Every console.error the app emits, with credentials, API keys, tokens and email addresses scrubbed before storage. |
| Email Logs | Operations | Every outbound email attempt, most recent first, with a redacted preview. The status is the mail server's accept or reject, which is not the same as delivered. |
| Backups | Operations | Runs a database backup on demand and lists the recent local backups. Uses pg_dump when it is installed and a built-in dumper when it is not. |
| Updater | Operations | Checks GitHub for a newer release and, for the super admin, installs it over a source checkout: checksum and signature verified, dependencies installed, database migrated. It is built beside the running app, which then switches to it. On the official Docker image and on Vercel it shows why it is unavailable instead of a button. |
| Users | People | The user directory. Search matches name, email and user id, and filters and sorting apply across every account. Open an account for its details and the actions your role allows. |
| Teams | People | Every team on the platform, to view and manage. Needs the permission to view all teams, which only admin and super admin hold. |
| Staff | People | The staff directory, with each member's current activity, and staff invites: send one for an email and a role, see the pending ones, revoke one. |
| Audit Log | People | Every staff action across the platform, filterable. Exporting the whole table as CSV or JSON needs full admin and is itself logged. |
| Tickets | Support | The support inbox: user tickets with their reply thread, and a second view for messages sent through the contact form. |
| AI Chats | Support | Conversations users have had with the AI assistant, for support and moderation. Search and sort apply to the page currently loaded, not the whole table. |
| Security Alerts | Trust & Safety | Alerts raised by suspicious activity: a session or API key used from a new network, repeated failed sign-ins, a sign-in from a new device, a staff invite or staff SSO sign-in refused because the address was never verified. Filter by severity and mark each one resolved. |
| Access Rules | Trust & Safety | Whitelist and blacklist rules for IPs (CIDR ranges work) and URLs, with an optional expiry. They decide what can be scanned. One active whitelist rule switches on allowlist mode. |
| Blocked Data | Trust & Safety | Look up any host or URL and delete the scans stored for it and its subdomains, for data that ended up public and should not have. Also purges the cached public host-reputation row. Admin only. |
| Hosts & Shares | Trust & Safety | The public side of what users scan. Hosts lists every host cached at /host/[hostname], and you can purge one to pull it from the directory. Shares lists every scan that has had a share link: unlist it from the directory, or revoke the link for everyone holding it. Both can be searched. |
| Scam Reports | Trust & Safety | What visitors sent from the scam check: links they call a scam, and warnings they call wrong. Run our own check on a link, then confirm it, clear the site or dismiss the report. A decision covers the whole site, or one page where many people publish on the same host, and shows in every later check until it is withdrawn. A cleared site runs out after 180 days. |
| Broadcast | Messaging | Compose and send email to verified accounts: everyone, a plan, all paid users or one address. Saving stores a draft, sending is immediate, and a resend retries the recipients that failed and reaches anyone who joined the audience since. |
| Notifications | Messaging | Site notifications: the banners, modals, toasts and bell notifications users see, with start and end dates. Create and manage them here, and watch for ones about to lapse. |
| API Versions | Messaging | Every live API key with the API version and client it last called with, owner and last use, keys still on v3 first. Below it, the v3 sunset notice: four stages, each emailed to the key owners in its audience only when an admin sends it. Admin only. |
| Revenue | Billing | Monthly recurring revenue at the amount Stripe bills, what needs attention (failed renewals, open disputes, payments that matched no account), recent payments, upcoming renewals, plan mix and AI spend. Everything comes from what the Stripe webhook already recorded, so there are no live Stripe calls behind the page. |
| Referrals | Billing | The referral program: sign-ups, conversions, credit pending, paid, clawed back and expired, for all time and the last 30 days, and every referral with its referrer, referee, reasons and history. Staff who can grant credits can hold, release, reject or reverse a referral and disable a code, each confirmed first and written to the audit log. |
| Settings | Configuration | Every runtime setting from the registry, grouped by tab, with a Customized badge on what you changed, reset and export. The incident switches live under Operations, and the manual database cleanup is in the same tab. |
| Engine Feedback | Configuration | False-positive rate per check, from the feedback users submit on findings, with the worst checks flagged. Also how often each auto-tag rule is dismissed as wrong, the tags the AI suggested that no rule matched, and the rules you promoted from them. An admin can hide a check or show it as info for everyone until a date, with a reason; nothing does this automatically. |
| Check Research | Configuration | Drafts version checks from public advisories (OSV, NVD, CISA's known exploited list). A draft reaches scans only once it is approved and enabled: by hand, or with Ask AI to review, which turns on the ones the server's AI is sure about and leaves the rest with its reason. Also lists proposals for built-in checks, the advisories and a run log. Admin only. |

**Table: The four incident switches, what each refuses and who it spares**

| Switch | What it refuses | Who it spares |
|---|---|---|
| Pause scanning | Every new scan: single, crawl, bulk, authenticated, GitHub repository, the signed-out demo, subdomain and crawl discovery, the live port sweep and the scheduled-scan worker. Scans already running finish. | Nobody. It is checked before the caller is identified, so staff are refused as well. |
| Pause new signups | New account creation, including a first-time OAuth sign-in that would create one silently. | Existing users, who sign in as usual, and staff invitations, which are an operator action. |
| Pause new logins | Non-staff accounts starting a session: password sign-in, the second-factor step and the GitHub and Discord callbacks. Sessions that already exist keep working. | Staff accounts, so you can always get back in. The check runs after credentials are verified, so the pause does not reveal which emails are staff. |
| Maintenance mode | Shows a maintenance page instead of the app, and turns on the other three. | Staff, who still get the pages and the panel (a scan is still refused for them, see below), and the login page, which stays reachable for everyone. |

**Table: The four kinds of actor an audit row can name**

| Actor | What it means |
|---|---|
| staff | A staff member acting through the admin panel. |
| user | An account acting on its own things: a team, an API key, a domain. |
| system | The app's own workers, schedulers and boot. |
| integration | An outside service whose report the app acted on, such as Stripe or an AI provider. |

**Table: The three severities and how long each is kept**

| Severity | What it means |
|---|---|
| info | Routine. A system, user or integration event at this level is kept 90 days. |
| warning | Something needed attention or was refused. Kept 365 days. |
| critical | Something broke or was attacked. Kept 365 days. |

**Table: How long audit rows are kept, by class**

| Rows | Kept for | Setting | Archived first |
|---|---|---|---|
| Staff actions on accounts | 365 days | CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS | Yes, into the compliance archive |
| System, user and integration events, severity info | 90 days | CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS | No, deleted |
| System, user and integration events, severity warning or critical | 365 days | CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS | No, deleted |

**Table: Setting up staff SSO**

| Step | Detail |
|---|---|
| Register the app | With your provider, add this redirect URI: your app URL followed by /api/auth/staff-oidc/callback. It carries no API version, so releases do not move it. A provider set up before 4.0.0 holds /api/v3/auth/staff-oidc/callback, which retires with API v3: add the new one beside it. The app URL is resolved the way the Configuration page describes for OAuth redirect URIs, so behind a proxy set NEXT_PUBLIC_APP_URL. |
| Enter three settings | In Settings, Advanced: the issuer URL, the client ID and the client secret (STAFF_OIDC_ISSUER_URL, STAFF_OIDC_CLIENT_ID, STAFF_OIDC_CLIENT_SECRET). All three are needed, and any empty one leaves SSO off. Only the super admin can save them. The secret is write-only, so it is not shown again once saved. The app asks for the openid, email and profile scopes. |
| Check the email_verified claim | Sign-in needs the ID token to say email_verified: true (the string "true" also counts). Microsoft Entra ID leaves the claim out unless you configure it, and without it every SSO sign-in is refused. Add the claim at your provider, or have the super admin turn on STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED in the same tab, which lets a token without the claim count as verified. A token that says false is refused either way. |
| Sign in | The login page offers the SSO link. A successful sign-in lands on /admin. |

**Table: Backup environment variables**

| Variable | What it does |
|---|---|
| BACKUP_DIR | Where backups are written. Defaults to ./backups. |
| BACKUP_RETENTION_DAYS | How long to keep files. Default 14. Set 0 to keep everything. |
| BACKUP_ENCRYPTION_KEY | 64 hex characters. Falls back to the API key encryption key so backups are never silently plaintext. A separate key is recommended: the fallback also locks the saved off-site target passwords, so one leaked key would open both. Deliberately env-only: storing the key that decrypts the database's backups inside that database solves nothing. |
| BACKUP_OFFSITE_UPLOAD_URL | A pre-signed PUT endpoint. Works with any S3-compatible or plain HTTP receiver. |

### Notes
- The very first account created on a fresh instance becomes the super admin. That role cannot be granted through the panel afterwards, which is what stops an escalation path existing at all: there is exactly one way to become super admin, and it is being first. The one safety net is on boot: if no account holds the role at all, the server promotes the lowest-id account that is verified and not disabled, and records it in the audit log as a critical system event. That row is kept for the critical window below and is not archived, so it is not a permanent record.
- That is how a first account demoted by mistake comes back, and it means a restart, not a screen, is what restores the role.
- Everyone else is invited. An admin sends a staff invite for a specific email and a specific role; the link expires in seven days, the token is stored hashed rather than in plain text, and a pending invite can be revoked by deleting it. Sending an invite requires re-entering your password, as do the other 23 destructive admin actions.
- ENFORCE_STAFF_2FA is on by default for new installs. It gates every admin-panel page and admin API, not just the login: a staff account without two-factor is refused there until it enrols. It can still reach Profile, Security to turn two-factor on and get back in, so it is a detour rather than a lockout.
- An upgrade from before 4.0.0 is not switched on underneath your staff. If any active staff account had no two-factor on the first boot of 4.0.0, the server saves the setting as off, logs how many accounts that was (never who), and says so again on every boot while it stays off and a staff account still has none. The Staff page of the admin panel names them. Turn the setting on once they have enrolled. An ENFORCE_STAFF_2FA environment variable, if you set one, is left to decide instead.
- Two actions ask for a second factor whatever this setting says, because they reach furthest: applying an update, which runs code on the host, and starting an impersonation, which signs you in as a customer. After the password, an account with an authenticator app enters a current code from it (backup codes are not accepted here), and an account that uses email codes confirms with a freshly emailed one, on a server that can send mail. An account with no password needs an authenticator app for these two, since its mailbox would otherwise be both factors.
- Roles are not a single ladder. Four of them sit at the same rank as each other and differ only in what they are for, so you can give someone billing access without giving them session and 2FA controls.
- Every action on a user account requires the target to be strictly lower-ranked than you, with the super admin the only exception and your own account exempt for benign actions. That is what stops one admin disabling, demoting or deleting a peer. It also means two same-rank specialists cannot act on each other, which is intentional.
- The panel has 25 destinations in 7 groups, and each one is filtered by your role, so what you see depends on what you hold. Groups are the question an operator is trying to answer, not the kind of row the data is, and they are ordered by how often that question gets asked. The Overview tab is the one to check first: it is a worst-first health list covering the scanner queue, failed scans in the last day, when the last backup ran, errors logged in the last hour, failed emails, unresolved security alerts, tickets waiting on staff, and pending staff invites.
- Two are worth knowing about before you need them. Error Logs captures every console.error the application emits, with credentials, API keys, tokens and email addresses scrubbed before storage, so you can diagnose a production failure without shell access. Email Logs records every outbound send attempt with a redacted preview that never contains a working link or code; its status is the mail server's accept or reject, which is not the same as delivered.
- Almost everything configurable is a typed entry in one registry rather than an environment variable you have to redeploy to change. Each entry declares its type, its bounds, the group it belongs to, and help text, and its default is the same constant the code ships with, so the form cannot drift from what the application actually does.
- Database value, then environment variable, then the shipped default. The database wins because that is the layer the admin panel edits. Values are cached for 30 seconds, and saving invalidates the cache for the process handling the save, so you see your own change immediately while other processes converge within the window.
- If a read of the table fails, the process keeps the values it last loaded and tries again a few seconds later, so a database blip does not switch off a setting an admin turned on. A process that has not managed to read the table at all fails open: every key falls back to its environment or shipped value rather than everything reading as off.
- Most settings take effect within the cache window. A minority are build-tier, meaning the running application uses the value compiled into the build and never reads the saved row. The panel shows those read-only, names the constant (and the environment variable, where there is one) to change, and the admin API refuses to save them. Changing one means editing lib/config/config-values.ts and rebuilding. APP_URL is the one exception: it is saved, and used live when the app builds an OAuth redirect URI.
- Only the super admin can save or reset it, and links that carry a token, such as password resets and invites, never use the saved value.
- Resetting a setting deletes its row rather than writing the current default back into it. That matters on upgrade: a reset key keeps following the shipped default, while a key you explicitly set stays pinned to your value across releases.
- A separate list names the constants that are intentionally never exposed, each with a reason: cookie names, connection-pool sizing, interval timers that are read once when the timer is registered, and security constants where a wrong value is a vulnerability rather than a preference. Several keys were also removed from the registry because nothing read them, on the principle that an editable field that does nothing is worse than no field at all.
- Four switches under Settings, Operations answer one question: is the service open right now. They are enforced where a request arrives, not by greying out a button, and each flip is written to the audit log as a settings change. Each has a companion message that is shown, or returned with the refusal, in place of the built-in wording. A refused request is a 503 with a Retry-After of five minutes, not a 403, so a client knows to come back.
- In the order you would reach for them, least disruptive first:
- The login pause and the maintenance page spare staff. The scanning and signup pauses do not, and maintenance turns both on, so during maintenance a staff member can use the panel and the rest of the app but a scan is still refused for them. Pausing logins does not sign anyone out. Revoke sessions from the user panel if that is what you mean.
- The panel is unreachable then, so no switch can be flipped. Set MAINTENANCE_MODE=true in the environment and restart. The middleware answers 503 on every path except /api/health/ready (so an orchestrator does not restart the container in a loop for as long as it lasts), security.txt, robots.txt, the web manifest, /login, /admin, the auth and admin APIs, and the static files those pages are built from. That is a way back in for staff, and nothing more: this form cannot tell staff from anyone else, so every other page stays a 503 for them too.
- Only the exact value true counts, so the two ways of turning it on agree. Remove the variable and restart to end it.
- Every row records who or what acted, on what, from which address when there is one, and when. Staff actions are the part everyone expects: settings changes and resets, user actions, broadcasts, blocked-data operations, backups, staff invites and revocations, impersonation start and stop, and exporting the audit log itself. The log also records what the platform did on its own, so a worker that stopped, a payment that failed, a lockout or an API key that changed has a row too. A healthy worker pass writes nothing: rows record changes of state and decisions, not ticks.
- Each row also carries an area, which is what the Area filter in the panel lists: Roles, Security, Staff, Status, Badges, Billing, Notifications, Broadcasts, System, Account data, Logs & data, Boot, Workers, Scans, Retention, Domains, Backups, Updates, API keys, AI, Email, Browser, Alerts, Audit. An event can raise its severity when it happens and never lower it.
- Email addresses in the free-text detail are masked before the row is written, so a log kept for a year does not become a store of addresses belonging to deleted accounts. Reading the whole log needs the audit permission, which the security analyst and moderator roles have. Exporting the whole table as CSV or JSON requires full admin, and the export is itself logged.
- The ops role reads the system, user and integration events (workers, boot, payments, key and domain changes) because it runs the servers. It does not read staff actions on accounts, and it still has no access to the user directory: an account those rows name shows as a masked address with no name, and its search does not match an address or a name. Every role that reads the whole audit log reads the system events too.
- Staff actions and system events are not kept the same way. The windows are runtime settings in Settings, under Advanced; the defaults below are the shipped ones.
- The cleanup deletes the second and third class in batches and never copies them anywhere: some of them hold the address of whoever tripped a rate limit or sent a forged webhook, which is not a record worth keeping indefinitely. The first class is the one the Privacy Policy promises a lasting record of.
- When a staff action passes its retention window, the cleanup copies the about-to-be-deleted rows into an archive table in the same transaction as the delete, a batch at a time. A purge cannot run without the rows landing in the archive first, so the retention setting bounds what is queryable rather than destroying the record.
- What that person did as staff stays, because it is the record of what was done to other people's accounts. Their rows are relabelled Former staff member, with no name, address or id. What they did as an ordinary user (a team invite, a key change of their own) is their own data and is deleted with the account, as it always was.
- An admin or super admin can sign in as a user to reproduce a problem. It is deliberately narrow: only plain user accounts can be targeted, never staff; it requires re-entering your password; the impersonated session is capped at one hour regardless of your normal session length; and a banner is visible across the whole application for the entire time.
- Your own session is held in a separate cookie and restored when you stop. Both the start and the stop are written to the audit log, and the stop is attributed to you rather than to the account you were inside. If your original session expired while you were impersonating, stopping ends the impersonated session anyway and asks you to log in again, so you cannot get stranded inside someone else's account.
- Staff can sign in through your own OpenID Connect provider instead of, or as well as, a password. Any provider that serves a standard /.well-known/openid-configuration document works: Okta, Microsoft Entra, Keycloak and the like. Nothing is vendor-specific, and the sign-in link on the login page appears only once SSO is configured.
- What a sign-in can do is deliberately narrow. It signs into an account that already exists with the email the provider returned, only if that account already holds a staff role of support or above, only if the provider says the email is verified, only if the account has verified that same address here too, and not if the account is disabled. The provider counts as saying so only when the ID token's email_verified claim is true; a missing claim is a no unless STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED is on, and a false one is a no whatever that setting says.
- It never creates an account and never changes a role, so a misconfigured or compromised provider can at worst authenticate as an account you already provisioned. An unknown email, an account that is not staff and a staff account that has not verified its address here all get the same generic refusal, so the sign-in cannot be used to find out which addresses are staff. The last of those also files a high-severity security alert against the account: either someone set that address on it without owning it, or its owner never verified it.
- An address the provider does not vouch for gets its own refusal, the same for every account, and files the same alert when the address belongs to staff: either someone holds a staff member's address at the provider without having proved it, or the provider does not send the claim. An account has one open alert of this kind at a time.
- Only the super admin can change the four staff SSO settings, the three connection settings and STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED, and each change is written to the audit log, as is an attempt by anyone else. Whoever chooses the provider decides which staff account its ID tokens sign into, so an admin who could set the issuer could sign in as the super admin.
- Signing in this way does not ask for this app's second factor: your provider's own MFA is the control. But ENFORCE_STAFF_2FA looks at whether the account has two-factor enabled here, not at how it signed in. With it on, which is the default on a new install, a staff member who only ever uses SSO and never enrolled a second factor lands on /admin and is refused until they turn it on under Profile, Security. They can reach that page, so it is a detour rather than a lockout, but have staff enrol before you switch SSO on.
- One whose account has no password needs an authenticator app rather than email codes to apply an update or impersonate.
- Each SSO sign-in writes an audit row, shown as Staff SSO Sign-in( staff_oidc_login), recording who signed in, the address they came from and the hostname of your provider. If the token carried no email_verified claim and STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED allowed it, the row says so.
- Access rules control what can be scanned, not who can use the site. A rule is a blacklist or whitelist entry for either an IP (CIDR ranges work) or a URL, optionally with an expiry. URL rules match the host and all of its subdomains.
- Blocked Data is the cleanup half, and it is admin-only because it deletes across every user's account. It finds scans for a domain and its subdomains, deletes them in bulk, and purges the cached public host-reputation row for a host. That last one is the takedown escape hatch: normal retention and user-initiated deletion never touch that table.
- The Backups tab runs the same script you would run by hand, so a scheduled run and a button press show up in one history. Only one backup runs at a time; a second request while one is in progress is refused rather than queued. Taking, scheduling, restoring and rolling back are described once, in Backups, upgrades and rollback .
- A backup is a full logical dump of the database, gzipped and then encrypted by default with AES-256-GCM. Old files are pruned past the retention window, and an optional pre-signed upload URL sends each one offsite without the application ever holding long-lived cloud credentials.
- A backup carries the values needed to decrypt it in a header at the start of the file, so that one file is all a restore needs and the only thing an offsite upload sends. A backup written before the header existed, and a dump node scripts/migrate/migrate.mjs takes before changing the schema, has no header: its values are in a small .json file beside it, and it cannot be restored without that file, so copy the two together.
- Restore is a command-line operation and it is destructive, so it refuses to do anything without an explicit confirmation flag and refuses to restore into a database that already has tables unless you force it. An encrypted file is fully decrypted and its authentication tag verified before a single byte reaches the database. Afterwards it prints row counts for the main tables so you have evidence the restore actually landed rather than a silent zero-row success. The command and its flags are under Restore a backup .
- Scheduled backups are off by default and run every 24 or 12 hours when enabled, whichever you pick. A dump holds everything the app stores, uploaded avatars and scan screenshots included, because those live in the database. It does not hold your environment file or any edits you made to lib/config/config-values.ts, so keep those somewhere safe as well. The same goes for the encryption key: an encrypted backup is useless without the key that wrote it.
- Migrations take their own dump before they change the schema, into a pre-migration folder under the backup directory, and prune those on a separate clock ( MIGRATION_BACKUP_RETENTION_DAYS, 90 days by default). Rotating the encryption key is its own procedure; see Backups, upgrades and rollback, Rotating the encryption key .
- Broadcasts go to verified accounts only, never to unverified ones, and never to a disabled account, even one named as the single address. You can target everyone, a specific plan, all paid users, or a single address. Each broadcast also has a category, and only people who have that notification preference switched on receive it. General announcement uses Product Updates, so unsubscribing from one announcement stops the next. The one exception is a single address sent as a General announcement, which reaches that person whatever their preferences.
- Delivery walks the user list in pages with a small number of sends in flight at a time, and each recipient is claimed atomically before their email is sent. A double-click on Send, or a resend racing an in-flight send, cannot deliver twice. Failed recipients are recorded as failed so a later resend picks up exactly those.
- If the process restarts mid-send the broadcast stays a draft and needs re-triggering. Already-delivered recipients are not re-mailed when you do, but the send does not resume on its own. Avoid starting a large broadcast immediately before a deploy.
- A cleanup job runs automatically every few minutes, pruning expired sessions, spent tokens, expired invites and each table past its retention window. Retention is a setting per table: API usage, revoked API keys, data requests, audit log, security alerts, error logs, email logs, finding feedback, notifications and cache tables each have their own.
- The Settings tab also has a manual trigger behind a confirmation dialog. It is admin-only and it is not undoable: it permanently deletes scan history, audit rows, sessions and tokens that are past their windows. Use it when you have just lowered a retention value and want the effect now rather than at the next tick.
- For the deployment side of running an instance, see Self-Hosting , and for the values themselves, Configuration .

## Contributing
Route: /docs/contributing

Run VulnRadar from source with a throwaway database, then learn the scripts, the two test tiers and the checks a pull request has to pass.

### Sections
- **Before you start** (`#before`)
- **Run it from source** (`#run-from-source`)
- **Working in the codebase** (`#development`)
- **Before you push, and what CI runs** (`#ci`)
- **Commit conventions** (`#commits`)
- **Pull request process** (`#pull-requests`)
- **Project structure** (`#structure`)
- **Adding a new API route** (`#adding-an-api-route`)
- **Adding a check** (`#adding-a-check`)
- **Adding a docs page** (`#adding-a-docs-page`)
- **Common pitfalls** (`#pitfalls`)
- **Debugging** (`#debugging`)
- **Open source** (`#open-source`)
- **Next** (`#next`)

### Callouts
> **WARNING: Node 22 is required, not just recommended**
> The engines field in package.json is { "node": ">=22.0.0 <23.0.0" }. There is no fallback to Node 20 and no jump to 24 either: the Dockerfile builds and runs on node:22.24.0-alpine, and CI runs the full lint, typecheck, test, and build matrix on Node 22 only. Match that locally. Building from source also needs a platform Next.js ships a native compiler for: Linux on x64 or arm64 (glibc or musl), macOS, or Windows on x64 or arm64. Anywhere else the build stops with an error that names the --webpack flag.

> **INFO: Active probes are a different kind**
> Everything above is passive: it reads responses the scan already has, or a path from the pack probe list fetched with GET or HEAD. An active probe sends its own payload to the target (a canary in a form field, a crafted parameter), so it is opt-in, files its findings under the active-probes category and runs only when a scan asks for it by name, on a target whose domain the user has verified. A pack check can never use that category. A new probe goes in lib/scanner/active-probes/, follows the contract at the top of its shared.ts, is listed in lib/scanner/active-probe-catalog.ts and is proposed in an issue before it is written, because it is the only kind of check that puts a request on somebody else's site that the user did not make.

### Tables
**Table: Every npm script and what it does**

| Script | What it does |
|---|---|
| npm run dev | Start Next.js dev server (HMR) on port 3000 |
| npm run build | Production build (next build) |
| npm start | Run the production build through server.mjs, the same process the image runs |
| npm run lint | Oxlint, then ESLint over the repo (no --fix) |
| npm run lint:fix | The same two with --fix (auto-fixes where safe) |
| npm run typecheck | tsc --noEmit, the hard CI gate |
| npm run format | Prettier --write on every supported file type |
| npm run format:check | Prettier --check (no writes) |
| npm test | Vitest single run over tests/, mirrors the source tree |
| npm run test:watch | Vitest in watch mode |
| npm run test:coverage | Vitest with v8 coverage (per-file thresholds) |
| npm run db:migrate | Run scripts/migrate/migrate.mjs (interactive) |
| npm run db:migrate:dry-run | Same, but only prints the plan |
| npm run db:create | Run scripts/create-fresh-db/create-fresh-db.mjs (side-by-side DB clone) |
| npm run db:create:dry-run | Same, but only prints the plan |
| npm run db:diagnose | Introspect the live schema and report data corruption: FK orphans, columns that will not decrypt, bad enum values, impossible timestamps. Read-only |
| npm run db:repair | Apply the fixes db:diagnose found. Dry run by default; real writes need --apply --admin-id=<id> and are logged to admin_audit_log |
| npm run db:diagnose-2fa | Report accounts whose 2FA columns are internally inconsistent. Read-only |
| npm run db:repair-2fa | Fix only the rows db:diagnose-2fa proved corrupt. It cannot unlock a healthy account |
| npm run db:repair-sequences | Reset the Postgres identity sequences, which is what causes duplicate-key errors on insert after a restore |
| npm run db:rotate-key | Re-encrypt every value still on PREVIOUS_API_KEY_ENCRYPTION_KEY under the current key. Dry run by default, --apply writes |
| npm run db:privatize-extension-scans | Optional one-off: make public scans started with an API key before a cutoff private. A dry run unless you pass --apply |
| npm run db:mask-saved-secrets | One-off: blank the passwords and tokens that findings saved before 4.2.8 still quote. A dry run that prints counts only, unless you pass --apply |
| npm run db:backup | Write a full dump. Run this before any upgrade or repair |
| npm run db:restore | Restore a dump written by db:backup |
| npm run build:knowledge | Regenerate every AI knowledge file. CI fails the PR if the committed output does not match, so run this after editing docs, changelog, checks, or legal pages |
| npm run docs:compile | Regenerate lib/ai/docs-knowledge.md only |
| npm run docs:last-modified | Rewrite the last-updated dates the docs pages show, from git history. Needs a full clone, and is run after a page lands, not as part of the build |
| npm run changelog:compile | Regenerate the changelog knowledge file only |
| npm run checks:compile | Regenerate the checks knowledge file and lib/config/check-stats.generated.ts |
| npm run legal:compile | Regenerate the legal knowledge file only |
| npm run features:compile | Regenerate the inventory of user-facing pages the assistant reads |
| npm run knowledge:index | Rebuild the search index over the knowledge files, lib/ai/knowledge-index.json |
| npm run i18n:catalog | Rewrite the static list of translation files, lib/i18n/messages/catalog.ts. CI checks it is current |
| npm run corpus:report | Run the scanner over the saved example pages and print what each check found, right and wrong |
| npm run eval:verify | Run the AI verification eval against the endpoint in .env.local. It spends real tokens, one call per case |
| npm run check:ai-models | Compare the AI model list with what each provider serves now. OpenRouter needs no key, the others are checked when their key is in the environment |
| npm run audit:new | Start a new entry in audits/. The other audit:* scripts (add-finding, list, show, close) work the same record |

**Table: The jobs of .github/workflows/ci.yml and what each one checks**

| Job | What it checks |
|---|---|
| Lint | Oxlint, then ESLint, then a Prettier check, and a guard that the lockfile still carries every platform's native bindings. |
| Typecheck | tsc --noEmit, an npm audit at high, that CI's Node matches the published image, and that the generated knowledge files are up to date. |
| Test | The unit tier under vitest, with the coverage thresholds. |
| Integration | The integration tier against a real PostgreSQL, and a real psql importing the JavaScript dump. |
| Build | next build, that the middleware still compiles for the Edge runtime, and that no server secret reached the client bundle. |
| Self-host smoke test | Builds the image, boots the documented compose quick start on an empty database, and self-scans every published route. |
| Golden replay (3.9.1 against this commit) | Manual runs only: 3.9.1 and this commit answer the same requests through the v3 aliases, and every field a 3.9.1 client reads must still be there. |
| Scan gate action | The GitHub Action on Linux, macOS and Windows against a stand-in API on loopback. |
| Dependency review | Pull requests only: a dependency the change adds with a high or critical advisory. |
| Secret scan | gitleaks over the commits the change adds, with the matches redacted. |
| Workflow and Dockerfile lint | actionlint with shellcheck, zizmor and hadolint. |

**Table: Conventional Commits type prefixes and what each is used for**

| Type | Used for |
|---|---|
| feat | New user-facing feature |
| fix | Bug fix |
| chore | Maintenance, deps, tooling, no production change |
| refactor | Code change with no behavior change |
| docs | Documentation only |
| style | Formatting only (no logic change) |
| test | Adding or updating tests |
| perf | Performance improvement |
| ci | CI/CD changes |

**Table: Where a new route goes**

| Who calls it | Folder | Registry |
|---|---|---|
| An integrator, the CLI, the extension or a CI job | app/api/v4/<resource>/route.ts | A V4_ROUTES row, and each method's name in OP_NAMES. A promise: it is documented, versioned and kept. |
| Only our own pages | app/api/internal/<resource>/route.ts | Nothing, unless it must work without a session (INTERNAL_ANONYMOUS) or during maintenance (INTERNAL_MAINTENANCE). Not documented as an API, and free to change. |
| Somebody else's configuration holds the URL | app/api/<path>/route.ts, never under /api/v3 or another version | A PERMALINKS row and a FROZEN entry. It never moves, so this needs the owner's say before it is written. |

**Table: The four evidence classes in lib/scanner/evidence-class.ts**

| Class | Use it when the scanner |
|---|---|
| proof | retrieved the problem itself: a Git ref file, a credential in a provider's own prefixed format, a redirect to its own canary. |
| observed | read a fact straight off the response or a record: a header, a cookie attribute, a TLS parameter, a DNS record. |
| inferred | matched a pattern that usually means the problem but can match harmless code, such as a regular expression over HTML or script. |
| heuristic | has a weak signal. Prefer not to ship these. |

**Table: Symptoms of a local run, what causes them and what to do**

| Symptom | Likely cause | Fix |
|---|---|---|
| ECONNREFUSED 127.0.0.1:5432 | Postgres is not running | docker ps should list vulnradar-dev-db. A system install: sudo systemctl start postgresql. |
| password authentication failed for user "vulnradar" | The password in DATABASE_URL is not the one the database was created with | Use the password from step 3, or set it again with ALTER USER vulnradar WITH PASSWORD '<a-password>'. A container's POSTGRES_PASSWORD is read only when its volume is first created. |
| EADDRINUSE: address already in use :::3000 | Something else holds port 3000 | Find it with lsof -i :3000, or start on another port with npm run dev -- -p 3001. |
| Cannot find module 'next' | A stale or half-finished install | rm -rf node_modules .next, then npm ci. |
| SCHEMA VERSION MISMATCH at startup | The database is older than this checkout requires | npm run db:migrate:dry-run to read the plan, then npm run db:migrate. An empty database needs neither. |
| API_KEY_ENCRYPTION_KEY must be a 64-character hex string | The key is unset, or not 64 hex characters | openssl rand -hex 32, paste the output into .env, then start it again. |

### Notes
- The engines field in package.json is { "node": ">=22.0.0 <23.0.0" }. There is no fallback to Node 20 and no jump to 24 either: the Dockerfile builds and runs on node:22.24.0-alpine, and CI runs the full lint, typecheck, test, and build matrix on Node 22 only. Match that locally. Building from source also needs a platform Next.js ships a native compiler for: Linux on x64 or arm64 (glibc or musl), macOS, or Windows on x64 or arm64. Anywhere else the build stops with an error that names the --webpack flag.
- VulnRadar targets Node.js 22 LTS exclusively. vitest@5, the test runner, additionally enforces ^22.12.0 || ^24.0.0 || >=26.0.0 in its own engines field, which is why an odd-numbered release like 21 or 23 fails before a single test runs rather than failing with a confusing error partway through. Note that its floor is higher than this repo's own: a Node 22 older than 22.12.0 satisfies package.json and still fails vitest, which is the one gap worth knowing about before you spend time on it. The .nvmrc at the repo root pins 22.24.0, the same patch the Dockerfile and CI pin.
- Bug reports filed against Node 20 or earlier get closed with a request to reproduce on 22 before we look further. If a real bug exists, it reproduces on 22 too, so open it there directly and save a round trip.
- The folder vulnradar.dev now holds the code at the tip of main.
- .npmrc sets engine-strict=true, so an install under a Node outside engines fails instead of warning. Use npm, not pnpm or yarn: this repo's node_modules layout and lockfile assume npm. It holds no install-script allow-list: npm has no such mechanism, and the Docker build installs with --ignore-scripts because nothing in the production tree needs one (sharp and the Next SWC binaries ship prebuilt as optional dependencies).
- The user is vulnradar and it owns the database vulnradar, which is what step 4 points at. Already run PostgreSQL 14 or newer? Skip the container and make the user the database's owner rather than granting it privileges on the database. Since PostgreSQL 15 nobody but the owner may create tables in the public schema, and GRANT ALL PRIVILEGES ON DATABASE does not change that, so VulnRadar would stop at its first CREATE TABLE with "permission denied for schema public".
- The appended lines override the placeholders from .env.example, since the last value of a key is the one that counts. The key is generated by the shell here: a .env file does not run $(...) itself. Next.js also loads .env.local, with higher precedence than .env, for overrides that should stay on your machine. Both are git-ignored; never commit either. Every other variable is in Configuration .
- The app is at http://localhost:3000. The first run creates the schema through instrumentation.ts: look for Database schema verified successfully in the output. Nothing to migrate by hand on an empty database. To run the whole stack in containers instead, docker compose -f docker-compose.dev.yml up -d --build builds the image from your checkout. That is a production build with no hot reload, and it needs POSTGRES_PASSWORD in .env as well.
- npm run build then npm start runs the production build the way the image does, and listens on port 3000 by default. With no TLS in front of it, set ALLOW_INSECURE_HTTP=1 in .env: otherwise every request redirects to an https port nothing listens on. Trusted networks only, since traffic and the session cookie are unencrypted while it is set.
- Open http://localhost:3000 and sign up at /signup. The first account on a fresh instance becomes super_admin, so you already have full access. Then make a key at Profile > Developer > API keys: type a name, keep the scan scopes ticked, click Create key. The key is shown once.
- Repeat the poll until the response says status: completed. The result comes back in the same response. The health check answers without a login: curl -i http://localhost:3000/api/health/ready is 200 when the database answered and its schema is current, and the fields are described under Self-Hosting, Health check .
- The first account is already super_admin, so there is nothing to run for it. This statement promotes a later account to admin, one level lower. Run against the first account it demotes it, and no screen in the product can grant super_admin back. Put that later account's address where the placeholder is.
- Every npm script and what it does, defined in package.json. Not listed: predev and prebuild, which npm runs for you and which both do the same work as npm run build:knowledge.
- There are two tiers. The unit tier is npm test: it fakes pg, needs no database, and is where almost everything you write goes. Anything that depends on what Postgres actually does goes in the integration tier, tests/integration, which npm test never touches and which needs a real database of its own:
- Point it at a throwaway database: the bootstrap drops and rebuilds the public schema. The rest of the rules are in tests/README.md .
- npm run lint runs Oxlint ( .oxlintrc.json) and then ESLint 10 with flat config (eslint.config.mjs). Oxlint runs the rules its config turns on, and the last block of the ESLint config switches those same rules off again, so a rule runs in exactly one of them. ESLint runs the rest, including what Oxlint cannot do yet: the type-aware promise rules on the auth and billing code, the React Compiler readiness rules, and the selector that flags a hardcoded /api/v<n> path passed to fetch. The config wraps next/core-web-vitals for React, Next and TypeScript rules.
- CI runs npm run lint and fails on errors.
- tsc --noEmit is a hard gate in CI. The build also fails on TypeScript errors via Next.js ( next.config.mjs has typescript.ignoreBuildErrors unset). All merged code must type-check cleanly.
- Run what CI runs on every push, in this order, before you push:
- The last two lines are the generated-knowledge check: the assistant answers from the docs, the changelog and the check catalogue, so a change to any of them has to arrive with the regenerated files. The jobs below are all of CI. Node comes from .nvmrc in every job that needs it, the same patch the published image is built on.
- Besides CI, version tags publish the image to GHCR, pull requests get labels, Dependabot pull requests auto-merge patch only, and a stale bot and a registry cleanup run on a schedule. All of it is under .github/workflows/.
- Deeper tour: see the Architecture page. Adding a detection check? The steps are in Adding a check , and how a check is registered and run is under Architecture, Scanner Engine .
- Every route lives in one of three places, and the first question is who will call it. The Architecture page explains the spaces; this is the part you do.
- A passive check reads what a scan already fetched and says what it proves. It is declared in one file, with its metadata beside its detection, and it does not merge without a case that fires it and a case that must leave it quiet.
- Choose the class by what the evidence is, not by how sure you feel. A check cannot set a confidence outside its class's range, and a check that can only guess from a body pattern is inferred however clean the pattern looks. The class also decides how the finding is presented, so claiming proof for a guess is the mistake a reviewer looks for first.
- The first runs every check over every stored case, and the second is the coverage rule. When a case is missing, it prints one line per check:
- It names only the half that is missing. Do not add your id to legacy-uncovered.json: that list holds the checks that predate the rule, and it only shrinks. If your check fires on a look-alike you wrote, fix the check. Only an existing check with a false positive goes in known-fp.json (or known-fp-probes.json for a check that sends requests), with a note saying why the finding is wrong, and an entry that stops firing fails until it is removed.
- Everything above is passive: it reads responses the scan already has, or a path from the pack probe list fetched with GET or HEAD. An active probe sends its own payload to the target (a canary in a form field, a crafted parameter), so it is opt-in, files its findings under the active-probes category and runs only when a scan asks for it by name, on a target whose domain the user has verified. A pack check can never use that category.
- A new probe goes in lib/scanner/active-probes/, follows the contract at the top of its shared.ts, is listed in lib/scanner/active-probe-catalog.ts and is proposed in an issue before it is written, because it is the only kind of check that puts a request on somebody else's site that the user did not make.
- VulnRadar is GPL-3.0 open source and welcomes contributions: bug fixes, new checks, documentation, SDKs, and translations .

### Code examples
```bash
# nvm / fnm / volta / asdf will all auto-pick this from the repo root
nvm use          # reads .nvmrc

# or install + use explicitly
nvm install 22
nvm use 22
node --version  # should print v22.x.x
```

```bash
git clone https://github.com/VulnRadar/vulnradar.dev.git
cd vulnradar.dev
```

```bash
npm ci
```

```bash
# A throwaway Postgres: stopping it deletes its data.
docker run --rm -d --name vulnradar-dev-db -p 127.0.0.1:5432:5432 -e POSTGRES_USER=vulnradar -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=vulnradar postgres:16-alpine
```

```sql
CREATE USER vulnradar WITH PASSWORD '<a-password>';
CREATE DATABASE vulnradar OWNER vulnradar;
```

```bash
cp .env.example .env
cat >> .env <<EOF
DATABASE_URL=postgresql://vulnradar:dev@localhost:5432/vulnradar
DATABASE_SSL=false
NEXT_PUBLIC_APP_URL=http://localhost:3000
API_KEY_ENCRYPTION_KEY=$(openssl rand -hex 32)
EOF
```

```bash
npm run dev
```

```bash
# Your own instance: http://localhost:3000, or your NEXT_PUBLIC_APP_URL.
curl -X POST "http://localhost:3000/api/v4/scan" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com"}'

# Answers 202 with { "id": "...", "status": "pending", "quota": {...} }. Poll it, using that 32 character id:
curl "http://localhost:3000/api/v4/scan/status/SCAN_ID" \
  -H "Authorization: Bearer YOUR_API_KEY"
```

## Architecture
Route: /docs/architecture

A tour of the VulnRadar codebase: how the pieces fit together, where config lives, and how a request flows from browser to database.

### Sections
- **Overview** (`#overview`)
- **Where things live** (`#layout`)
- **Key Subsystems** (`#subsystems`)
- **Request Lifecycle** (`#lifecycle`)
- **CI/CD** (`#cicd`)

### Callouts
> **INFO: Single source of truth**
> Almost every tunable lives in lib/config/config-values.ts. The rest of the config system is built from those constants. Edit there, not in random files.

> **WARNING: Shape only**
> The marker never decides who may do something. No authorisation, scope, quota, terms or rate-limit check may read it, because a gate that depends on the version is a gate one version does not have. tests/repo/api-registry-invariants.test.ts enforces that by file.

### Tables
**Table: Top-level directories**

| Directory | What is in it | Written up in |
|---|---|---|
| .github/ | CI workflows, the scan-gate Action, issue and PR templates, CODEOWNERS and Dependabot. | /docs/architecture#cicd |
| app/ | Next.js App Router: every page, layout and API route. | /docs/architecture#api |
| audits/ | Past audit runs, one folder each, with the findings behind them. | audits/README.md |
| components/ | React components, one folder per product surface. Listed below. | /docs/architecture#layout-components |
| hooks/ | The subscription verification hook. The other shared hooks are in lib/hooks. | /docs/billing |
| lib/ | Everything that is not a component: scanner, auth, billing, database, config. Listed below. | /docs/architecture#layout-lib |
| public/ | Static files served as they are: icons, Open Graph images, extension screenshots. | /docs/architecture |
| scripts/ | Database migrations, repair tools, backups and the knowledge compilers. | scripts/README.md |
| tests/ | Mirrors the source tree, see tests/README.md. | tests/README.md |

**Table: Directories under lib**

| Directory | What is in it | Written up in |
|---|---|---|
| lib/account/ | Per-account state the web app keeps: which tours are done and the getting-started list. | /docs/architecture |
| lib/admin/ | Admin panel data: audit queries, usage reports, staff gates, the alert webhook. | /docs/administration |
| lib/ai/ | The chat, AI verification and summaries, and the generated knowledge files. | /docs/ai |
| lib/api/ | Request helpers: API key auth, parseBody, Validate, ApiResponse. | /docs/architecture#api |
| lib/audit/ | The framework behind the audits folder and scripts/audit. | audits/README.md |
| lib/auth/ | Sessions, two-step verification, password hashing, device trust, staff checks. | /docs/architecture#auth |
| lib/backup/ | Database backup jobs and the scheduled worker. | /docs/administration |
| lib/badge/ | The embeddable badge: its saved options, the SVG renderer and the lookup behind the badge image. | /docs/sharing |
| lib/billing/ | Stripe, the plan catalog, credits and usage. | /docs/architecture#billing |
| lib/brand/ | The brand kit data behind /brand. | /docs/architecture |
| lib/browserbase/ | Browser sessions: the client, the concurrency queue, the log poller. | /docs/scanning |
| lib/changelog/ | The release notes /changelog renders. | /docs/architecture |
| lib/check-research/ | Server-added version checks: their storage, the boot pass, the scan-time pass, and the advisory readers and matcher. | /docs/scanning |
| lib/config/ | Every tunable: config-values.ts, the settings registry, env validation. | /docs/architecture#config |
| lib/database/ | The connection pool, query helpers, boot steps and schema files. | /docs/architecture#database |
| lib/discord/ | Discord sign-in, profile and badge role helpers. | /docs/account-security |
| lib/docs/ | The docs site's redirects, moved anchors and typed click paths. | /docs/architecture |
| lib/domains/ | Domain ownership checks, scope rules and the re-verify worker. | /docs/scanning |
| lib/email/ | Transactional email: sending, layouts and campaigns. | /docs/config |
| lib/github/ | GitHub OAuth, saved connections and API calls. | /docs/github |
| lib/history/ | Scan history: list filters, rescans and scan ids. | /docs/triage |
| lib/hooks/ | Shared React hooks. | /docs/architecture |
| lib/i18n/ | Locales, the message catalog and the translation guide. | lib/i18n/README.md |
| lib/jobs/ | The one-at-a-time job record that backups and updates share. | /docs/self-hosting |
| lib/logging/ | Logging, path and value redaction, request errors. | /docs/troubleshooting |
| lib/net/ | Small network helpers: host matching and Discord webhook URLs. | /docs/webhooks |
| lib/notifications/ | In-app notifications and the posture digest. | /docs/account-security |
| lib/rate-limiting/ | Rate limit buckets, daily quotas and concurrent-scan slots. | /docs/rate-limits |
| lib/referrals/ | The referral program: codes, the ledger, payouts and its mail. | /docs/billing#referrals |
| lib/reports/ | SARIF, Markdown, CSV, PDF and compliance reports. | /docs/reports |
| lib/runtime/ | Process-wide state that every bundled copy of a server module shares. | /docs/architecture |
| lib/scanner/ | The detection engine: checks, check data, active probes, protocol scanners. | /docs/architecture#scanner |
| lib/security/ | The security response times the contact mail and pages quote. | /docs/architecture |
| lib/seo/ | Page metadata and the content of the /checks pages. | /docs/architecture |
| lib/server/ | The front server's helpers: who may set X-Forwarded-For, and local plain HTTP. | /docs/config#proxy |
| lib/shared/ | Share links and badges: which scan a token is allowed to publish. | /docs/sharing |
| lib/support/ | Support tickets and contact submissions. | /docs/administration |
| lib/tags/ | Scan tags and the rules that apply them automatically. | /docs/triage |
| lib/teams/ | Team helpers: the plan gate, scan sharing, team audit rows. | /docs/teams |
| lib/tour/ | The page tours: their steps, which page each belongs to, and what the account remembers about them. | /docs/architecture |
| lib/ui/ | Client helpers: animation tokens, dates, plurals, clipboard. | /docs/architecture |
| lib/updater/ | In-app updates: release lookup, checksum and signature checks, apply. | /docs/self-hosting |
| lib/uploads/ | Avatar validation and storage. | /docs/account-security |
| lib/utils/ | Escaping for LIKE patterns and regular expressions. | /docs/architecture |
| lib/webhooks/ | Webhook delivery, signing and scan notifications. | /docs/webhooks |

**Table: Directories under components**

| Directory | What is in it | Written up in |
|---|---|---|
| components/admin/ | The admin panel. | /docs/administration |
| components/ai-chat/ | The floating support chat. | /docs/ai |
| components/assets/ | The /assets list of discovered hosts. | /docs/scanning |
| components/auth/ | Sign-in, sign-up and password reset forms. | /docs/account-security |
| components/badge/ | The badge builder at /badge. | /docs/sharing |
| components/billing/ | Checkout screens and credit purchases. | /docs/billing |
| components/brand/ | The /brand page. | /docs/architecture |
| components/browser/ | Pieces of the live browser session viewer. | /docs/scanning |
| components/changelog/ | The /changelog page. | /docs/architecture |
| components/compare/ | Comparing two scans. | /docs/sharing |
| components/contact/ | The contact form, and the Support Ticket category that opens the new-ticket dialog. | /docs/troubleshooting |
| components/dashboard/ | The dashboard's loading state. | /docs/scanning |
| components/demo/ | The public demo scan. | /docs/scanning |
| components/docs/ | This documentation site: shell, navigation, tables, code blocks. | /docs/architecture |
| components/domains/ | The domain control panel at /domains. | /docs/scanning |
| components/history/ | Scan history lists and detail headers. | /docs/triage |
| components/host/ | The per-host page: danger score trend, takedown line. | /docs/scanning |
| components/landing/ | The marketing landing page. | /docs/architecture |
| components/legal/ | Shared layout for the legal pages. | /docs/architecture |
| components/modals/ | Dialogs used across surfaces: profile cards, image crop, terms. | /docs/architecture |
| components/notifications/ | The /notifications page and the bell's shared feed. | /docs/account-security#notifications |
| components/pricing/ | The /pricing page. | /docs/billing |
| components/profile/ | Profile tabs and their dialogs. | /docs/account-security |
| components/providers/ | The auth and theme React providers. | /docs/architecture#auth |
| components/public-scans/ | The public scans directory. | /docs/sharing |
| components/referrals/ | The Referrals section in account settings and its entry lines. | /docs/billing#referrals |
| components/repos/ | GitHub repository scans at /repos. | /docs/github |
| components/roadmap/ | What the /roadmap page and the home page list. | /docs/architecture |
| components/scanner/ | The scan form and the results view. | /docs/scanning |
| components/seo/ | Structured data and the scan call-to-action on SEO pages. | /docs/architecture |
| components/shared/ | Components more than one surface uses: dialogs, alerts, copy feedback, the tour. | /docs/architecture |
| components/shares/ | The /shares list of shared scans. | /docs/sharing |
| components/support/ | The /support page: your tickets, each thread, the new-ticket and share dialogs, and message translation. | /docs/support |
| components/teams/ | Team management screens. | /docs/teams |
| components/tools/ | The Link Checker page's box that checks a pasted link for signs of a scam. | /docs/architecture |
| components/ui/ | shadcn/ui primitives. | /docs/architecture |

**Table: The four URL spaces under /api**

| Space | Files | What it promises | Credential |
|---|---|---|---|
| /api/v4 | app/api/v4/ | The public contract: the operations an integrator, the CLI, the extension or a CI job may depend on. A change that breaks a caller needs a new version. | An API key as a Bearer token, or the session cookie. |
| /api/internal | app/api/internal/ | The web app's own routes. Internal, unsupported: they can change or disappear in any release, and nothing outside this repository should call them. | The session cookie only. The Authorization header is removed before the handler runs. |
| Permanent URLs | one file at each URL | Addresses that other people hold. They never move, whatever the API version is. | Whatever the route needs, as before. |
| /api/v3 | no files of its own | The previous public version. Each old URL is an alias that the middleware rewrites to its v4 or internal route and answers in the v3 shape, with Deprecation, Sunset and Link headers once the retirement date is set. An instance that sets API_V3_SUNSET_ENFORCE answers 410 after the Sunset date; without it nothing is ever switched off. | Same as the route it points at. |

**Table: URLs that never move, and who holds each**

| URL | Who holds it |
|---|---|
| /api/health/ready | Load balancers, container health checks and compose files, which probe it every few seconds. |
| /api/webhooks/stripe | The webhook endpoint registered in the Stripe dashboard. |
| /api/account/unsubscribe | The unsubscribe link in the footer of every email already delivered. |
| /api/auth/discord/callback | The redirect URI registered in the Discord developer portal. |
| /api/auth/oauth/:provider/callback | The redirect URIs registered with GitHub and Discord for sign-in. |
| /api/auth/staff-oidc/callback | The redirect URI registered with the staff single sign-on provider. |
| /api/whoami-ip | A hostname with only an IPv4 address, which the browser asks for its IPv4. |
| /api/avatar/:userId | Avatar URLs saved in the database and in mail already sent. |
| /api/badge/:token | Badge images pasted into READMEs and sites we do not control. |
| /api/version | Clients and monitors that read the running release. |
| /api/security-txt | The file next.config.mjs serves at /security.txt and /.well-known/security.txt. |
| /api/health | Installed clients, which call it before they know which API version to use. |

### Notes
- VulnRadar is a Next.js 16 App Router application with a single-process deployment. The runtime stack is deliberately small: one Next.js process + one PostgreSQL database. No Redis, no message broker, no separate API server. Everything you need to understand lives in this repository.
- The top-level directories, then the folders inside lib/ and components/ , each with the page or file that covers it. At the root, instrumentation.ts is the Next.js startup hook that applies the schema, middleware.ts runs in front of every request except static files, and docker-compose.dev.yml builds the image from your checkout where docker-compose.yml pulls the published one.
- See the Configuration page for full details. Flow:
- The detection engine is split across per-category files:
- Categories (lib/scanner/types.ts): the Category union has 18 members. 17 of them are in ALL_CATEGORIES and run by default: headers , ssl , tls , content , cookies , configuration , information-disclosure , dns , email , api , code , secrets-extended , vibe-code , client-side , supply-chain , host-validation , reputation . The remaining one, active-probes, is deliberately left out of that list because it writes to the target, so it runs only when a request names it explicitly. Severities: info, low, medium, high, critical.
- The port and service sweep ( lib/scanner/port-scan.ts) probes a curated set of well-known ports on the target host with bounded concurrency, a short per-port connect timeout, and an overall deadline, never a full 65535 sweep. Each open port is reported with the service usually found there and whatever banner it volunteered; lib/scanner/protocols/banner.ts holds the per-protocol greetings and port allowlists used to read those banners and report version disclosure. It is opt-in per scan with "portScan": true and gated on the same verified-domain check as active probing.
- The earlier per-service "probes": ["ssh:2222"] array no longer exists: it was collapsed into that single boolean.
- Everything under /api belongs to one of four URL spaces, and the space decides who may depend on the route, what credential it takes and how long it has to keep its shape. The route registry (lib/api/route-registry.ts) is the one list of which path is in which space; the middleware reads it and nothing else keeps a copy.
- The first two spaces are the ones you write code in. A new route that a third party should call goes under app/api/v4/ and gets a row in V4_ROUTES; a route that only our own pages call goes under app/api/internal/ and needs no row. The developer guide has the full checklist.
- 12 URLs are registered, saved or printed somewhere this repository cannot reach, so each stays a file at exactly its address, and none carries an API version, so no version's retirement can take one away. Until 4.0.0 most of them sat under /api/v3; those v3 addresses are now thin files that call the same handler, listed in V3_PERMALINKS, and they retire with v3. Their paths are spelled once in lib/api/frozen-paths.ts, and a new one needs an owner decision, because it is a promise.
- Nine roles, defined as STAFF_ROLE_HIERARCHY in lib/config/client-constants.ts. The numbers below are read from that table, not typed out here:
- The gaps of 10 leave room to insert a role without renumbering, and every comparison goes through a named key rather than a literal. Two things the shape does not show on its own:
- Step 5 sets x-vr-api-version on every API request, overwriting whatever the client sent, and deletes it on every page request. Its value is v4 for a direct public call, v3 for a v3 alias of a public operation, internal for the app's own routes and permalink for the URLs that never move. A handler reads it through apiVersionOf() to choose the shape of its answer, which is how one handler serves both the v4 URL and the v3 alias of it. With no marker it falls back to the URL and fails closed: anything under /api/v4 projects as v4.
- CI runs on every push to main and every pull request, and a version tag publishes the Docker image. The jobs, what each one checks, and what to run before you push are in Contributing, Before you push, and what CI runs . Every job that needs Node reads the version from .nvmrc, the same patch the published image is built on, and the workflows are in .github/workflows/.

### Code examples
```text
<value> 0
<value> 10
<value> 20
<value> 20
<value> 20
<value> 20
<value> 30
<value> 40
<value> 50
```

```text
Browser / client
  │
  ▼
middleware.ts (the order matters: each step can answer and stop)
  1. Mint a request id, expire a stale unprefixed session cookie
  2. Classify the path with lib/api/route-registry.ts:
     page, /api/v4, /api/internal, permalink, v3 alias,
     unsupported version. An alias is judged as the route it points at
  3. Refuse an API path hidden behind escaped slashes (404)
  4. Plain HTTP behind a proxy: redirect a page, answer 403 to an API write
  5. Set the trusted request headers (nonce, request id, pathname, and the
     API marker below); drop Authorization outside the public space
  6. Maintenance mode, then the request-body size cap (413)
  7. Redirects for retired URLs
  8. v3 retirement: 410 only where API_V3_SUNSET_ENFORCE is "true"
  9. CSRF: Origin and Sec-Fetch-Site check on every API write
  10. Pages: public path passes, otherwise a session cookie or /login.
      API: an anonymous route passes, so does a Bearer key in the public
      space or a session cookie; anything else is 401
  11. Pass through (a v3 alias is rewritten to its target, and gets its
      Deprecation, Sunset and Link headers), plus the security headers
  │
  ▼
Route handler (app/api/<space>/<resource>/route.ts)
  1. withErrorHandling wrapper
  2. Auth check (getSession OR validateApiKey)
  3. Rate limit check (lib/rate-limiting/rate-limit.ts)
  4. Daily quota check (lib/rate-limiting/daily-limits.ts, API-key + session)
  5. Input parsing and validation (parseBody + Validate)
  6. Authorization (requireStaff / requireAdmin / verifyOwnership)
  7. Business logic
  8. Database query (lib/database/db.ts)
  9. ApiResponse.success(...) / ApiResponse.error(...)
  │
  ▼
instrumentation.ts (server startup only)
  - Validate env, install error-log capture
  - Read vulnradar_schema_meta; refuse to start if version < required
  - Take a boot advisory lock, then, inside it:
      apply-boot-schema applies lib/database/schema/ -> backfills
      -> cleanup + workers -> safety nets. A failure in any of them
      exits rather than serving traffic against a half-built database.
```

## What VulnRadar checks
Route: /docs/checks

VulnRadar runs the same set of checks on every plan. Here is the set by category, with a count for each. The page for every individual check, with its fix steps, is in the catalogue.

### Sections
- **The categories** (`#categories`)
- **Deterministic and heuristic checks** (`#deterministic-heuristic`)
- **The port sweep** (`#port-sweep`)
- **The software inventory** (`#software-inventory`)

### Tables
**Table: Every check category, the id used in a scan request, what it covers, and how many checks it holds**

| Category | Id | What it covers | Checks |
|---|---|---|---|
| Headers | headers | CSP, HSTS, X-Frame-Options, referrer policy, permissions policy. | 156 |
| SSL | ssl | Certificate chain, signature algorithm, issuer, expiry date. | 14 |
| TLS | tls | Protocol version, cipher suite, ALPN negotiation, OCSP stapling. | 31 |
| Content | content | XSS sinks, reflected parameters, open redirects, mixed content. | 153 |
| Cookies | cookies | Secure, HttpOnly, SameSite, scope, __Host- and __Secure- prefixes. | 42 |
| Config | configuration | Server banner, framework fingerprint, exposed debug endpoints. | 55 |
| Info disclosure | information-disclosure | Source maps, .env files, .git exposure, stack traces in errors. | 137 |
| DNS | dns | DNSSEC, CAA records, dangling CNAMEs, open zone transfers. | 50 |
| Email | email | MX records, SMTP TLS, SPF alignment, spoofing surface area. | 43 |
| API | api | CORS policy, rate-limit headers, GraphQL introspection, OpenAPI. | 97 |
| Code | code | Inline JS patterns, vulnerable library versions, leaked tokens. | 118 |
| Secrets | secrets-extended | AWS keys, Stripe, GitHub, OpenAI, generic high-entropy strings. | 104 |
| AI code | vibe-code | Placeholder auth, disabled TLS verification, weak crypto: the gaps generated code ships with. | 36 |
| Client-side | client-side | DOM XSS sinks, postMessage origin checks, unsafe-inline CSP, prototype pollution. | 31 |
| Supply chain | supply-chain | Exposed lock files, dependency manifests, build artifacts, source maps. | 63 |
| Host validation | host-validation | Open redirects, SSRF through the Host header, subdomain takeover markers. | 13 |
| Reputation | reputation | Google Web Risk lookup for known malware, phishing, and unwanted-software listings. | 3 |
| Active probing | active-probes | Opt-in only: submits real values in discovered forms and page parameters and flags XSS, SQL and template injection, path traversal, open redirects and CORS from the responses themselves. No time-based or out-of-band detection. | 10 |

### Notes
- Every check has a stable id, so a finding you triage today keeps the same id on the next scan and in the API response. The id in the second column is also the name you pass in the scanners list of a scan request to run only that category.
- The counts are every check the engine runs. The page behind a category lists the checks that have a catalogue entry, which can be a few fewer. The detection files themselves are described under the scanner engine , and the full catalogue is served, without authentication, by the finding types endpoint for anyone building an SDK.
- Of the 1,155+ checks, 609 are deterministic and 547 are heuristic. The split is counted from the check definitions on every build, so it cannot drift from the code.
- A deterministic check stands on a fact the response, a record or a handshake gives directly: a header that is missing, a cookie flag, a certificate parameter, a DNS record, a file that came back, a canary that reflected. Its evidence class is proof or observed. A heuristic check matches a pattern that usually means the problem but that harmless content can match too, such as a regular expression over the page or a version mapped to an advisory. Its evidence class is inferred or heuristic, and its finding carries a lower confidence to say so.
- The class is read in this order: what the check declares, then the per-check table in lib/scanner/evidence-class.ts, then the default for its detection method. A check whose class can change from one finding to the next is counted as heuristic, so the deterministic number is never inflated.
- The opt-in active probes number 17: reflected XSS, error-based SQL injection, template injection, command injection, open redirect, GraphQL introspection, CORS reflection, dangerous HTTP methods, X-Forwarded-Host, path traversal, blind SQL injection (by comparison and by timing), header injection, XSS in page parameters, injection in JSON requests, and for API scans the API methods check (one OPTIONS and one TRACE request) and GraphQL query depth. They need a verified domain and judge only the responses to their own requests.
- Path traversal, blind SQL injection, header injection and XSS in page parameters send only GET requests, to parameters the page itself shows, at most 300 in one scan; a scan that reaches the limit is marked not complete. The bare active-probes selector never starts them: name each one. What a scan does not test is listed on Scanning a site .
- Contact and comment forms really get submitted: up to 6 test messages per form in each scan.
- The JSON requests test reads the site's own scripts and sends test text through the requests they make: up to 5 test messages per request in each scan, for at most 10 requests a page. It only finds a request whose address and field names are written out in the script, and it never sends a password field. Real records can be created, so run it on a test copy where you can.
- The port sweep is separate from the categories and opt-in, behind the single portScan option. It opens a bounded TCP connection to each of 145 curated well-known ports, reads whatever greeting comes back, and reports which services answered and any version they gave away. It does not depend on the URL scheme: SSH is probed the same way whether you entered an https:// address or a bare host. It needs a verified domain and runs on Quick and Deep scans; the options are on Scanning a site .
- Beyond the catalogue, every scan fingerprints the software the host runs: server, framework, CMS, control panel, CDN, analytics and client-side libraries. A confident detection with an exact version is matched against known CVEs through OSV.dev and the NVD, enriched with CISA KEV and FIRST.org EPSS. A version that names only a major or minor release is listed but not looked up. A vulnerable version raises one aggregated finding that lists its CVE ids. The lookup covers 66 products.
- Python, Ruby and Perl versions are listed only, because an operating system fixes them without changing the number.

## Rate Limits
Route: /docs/rate-limits

VulnRadar limits how much you can scan in a day, how fast you can call any one action, how many scans run at once, and how often one site can be scanned. Each limit has its own 429 and its own wait.

### Sections
- **Overview** (`#overview`)
- **Daily Quotas by Plan** (`#limits-by-plan`)
- **Concurrent Scans** (`#concurrency`)
- **Named Rate Limits** (`#ip-rate-limits`)
- **The Per-Target Limit** (`#per-target`)
- **Rate Limit Headers** (`#headers`)
- **Handling 429 Responses** (`#handling`)
- **Best Practices** (`#best-practices`)

### Callouts
> **INFO: Where the numbers come from**
> The quotas are one entry per plan in lib/billing/catalog.ts. A new key's request budget is your plan's apiRequestsPerDay, not a separate default, and every key is checked against your live plan on each call, so a change of plan applies to keys you already hold with nothing to rotate.

> **INFO: Staff accounts scan on a plan**
> A user whose role is one of admin , moderator , support , billing , security_analyst , content_manager or ops is resolved to the staff plan tag, which carries the same daily allowance as Pro, unless a paid or gifted plan on the account ranks higher, in which case that plan applies. That is a plan, not an exemption: staff still spend against a quota and can still run out. Only running VulnRadar with billing turned off makes a daily limit unlimited.

> **WARNING: Read every number as up to double**
> Because the window is fixed, a caller who spends the whole allowance in the last moments of one window and the whole allowance again in the first moments of the next gets two allowances close together: ten sign-in attempts in a few minutes on a limit of five per 15. Do not size a client to burst against the edge. The Retry-After on a refusal is the time to the next boundary.

> **INFO: The two-factor email resend is a cooldown**
> Sending another two-factor code by email is not a named limit. It waits for the cooldown in EMAIL_2FA_RESEND_COOLDOWN_SECONDS (60 seconds by default, editable) and answers 429 if a code for that user was made inside it. It is keyed on the user from the pending sign-in, not the IP.

> **SUCCESS: What a crawl costs**
> A crawl spends one daily scan for each page it scans, with a session or with a key, so ten pages is ten. A Bearer crawl also spends one request from the key's budget for the call. Discovering URLs first (/api/v4/scan/crawl/discover) spends no daily scans and no key requests: it fetches and reads links, it does not scan. It is still held to the scan burst limit above.

> **INFO: Not the same as IP session binding**
> These are frequency limits. A separate, optional setting can also bind a session or API key to the subnet it started on and end it on a mismatch. That is an identity check, off by default, documented on the Configuration page, not a rate limit.

### Tables
**Table: Each plan's daily scans, per-key request budget, concurrent scans and API key allowance**

| Plan | Scans per day (account) | API requests per day (each key) | Scans at once | API keys |
|---|---|---|---|---|
| Free | 20 | 100 | 1 | 1 |
| Pro | 200 | 5,000 | 3 | 10 |
| Team | 750 | 20,000 | 5 | 25 |
| Business | 2,000 | 50,000 | 10 | 100 |

**Table: What each call takes from the account's daily scans and from the key's request budget**

| Call | Daily scans | Key requests (Bearer) |
|---|---|---|
| POST /api/v4/scan | 1 | 1 |
| POST /api/v4/scan/crawl | 1 per page scanned | 1 |
| POST /api/v4/scan/authenticated | 1 | 1 |
| POST /api/v4/scan/bulk | 1 per URL | 1 per URL |
| GET /api/v4/history, GET, PATCH and DELETE /api/v4/history/{id}, GET /api/v4/history/{id}/report | 0 | 1 |
| GET and DELETE /api/v4/scan/status/{id} | 0 | 0 |
| Discovery, AI verify, AI summary, reputation, finding types | 0 | 0 |

**Table: Every named rate limit, its shipped default, and what it counts against**

| Action | Max attempts | Window (min) | Keyed on |
|---|---|---|---|
| Sign in | 5 | 15 | IP |
| Sign up | 3 | 60 | IP |
| Sign up, per email address | 5 | 60 | Email address |
| Forgot password, reset password, resend the verification email | 3 | 10 | IP |
| Forgot password, per email address | 3 | 60 | Email address |
| Check a two-factor code | 5 | 5 | User and IP, and the user alone |
| Change a password or email, set up or turn off two-factor, regenerate backup codes, link a sign-in provider, delete the account, create an API key | 5 | 15 | User and IP, one bucket per action |
| Re-enter the admin password before a sensitive admin change | 10 | 15 | User and IP |
| Confirm a billing verification code | 5 | 5 | User |
| Send or accept a team invite | 20 | 60 | User |
| Add a domain | 20 | 60 | User |
| Verify a domain | 30 | 60 | User |
| Open a support ticket | 5 | 60 | User |
| Close or reopen a support ticket | 20 | 60 | User |
| Send the contact form (no account needed) | 5 | 60 | IP |
| Start a browser session | 20 | 60 | User |
| Add or remove a scan tag | 60 | 60 | User |
| Start a scan from the web app, crawl, authenticated scan, discover URLs or subdomains, refresh DNS, ports or a screenshot | 100 | 60 | User, one bucket per action |
| POST /api/v4/scan/bulk | 10 | 60 | User |
| GET /api/v4/scan/reputation | 600 | 60 | User |
| POST /api/v4/scan/verify and /api/v4/scan/verify-batch (one shared bucket) | 20 | 60 | User |
| POST /api/v4/history/{id}/summary, and translating a support ticket | 20 | 60 | User |
| AI chat, its conversations and feedback | 60 | 60 | User, or IP when signed out |
| GET /api/v4/auth/me with an API key | 60 | 1 | API key |
| The public directory, a host report and a host trend | 60 | 1 | IP |
| GET /api/v4/finding-types and GET /api/v4/billing/plan-limits | 60 | 1 | IP, each in a bucket of its own |
| Export a report, list assets, reply to a support ticket, update a profile | 100 | 60 | User, one bucket per action |

### Headings
- Retry that honours Retry-After (TypeScript)
- Python

### Notes
- The account's daily scans are used up A new scan was refused because the plan's scans for the day are spent. Sessions and keys both see it. `HTTP/1.1 429 Too Many Requests Content-Type: application/json Retry-After: 43200 X-RateLimit-Limit: 25 X-RateLimit-Remaining: 0 X-RateLimit-Used: 25 X-RateLimit-Reset: 2026-12-07T00:00:00.000Z X-RateLimit-Policy: daily {"error":"Daily scan limit reached. Upgrade your plan or wait until midnight UTC for the limit to reset.","limit":25,"used":25,"remaining":0,"resets_at":"2026-12-07T00:00:00.000Z","code":"DAILY_LIMIT"}`
- The key's request budget is used up A Bearer call was refused because that key spent its requests in the last 24 hours. `HTTP/1.1 429 Too Many Requests Content-Type: application/json Retry-After: 3511 X-RateLimit-Limit: 100 X-RateLimit-Remaining: 0 X-RateLimit-Used: 100 X-RateLimit-Reset: 2026-12-07T00:00:00.000Z X-RateLimit-Policy: daily {"error":"Rate limit exceeded. 100 requests per 24 hours. Resets at 2026-12-07T00:00:00.000Z","limit":100,"used":100,"remaining":0,"resets_at":"2026-12-07T00:00:00.000Z","code":"API_QUOTA_EXCEEDED"}`
- A named limit Too many calls to one action inside its window. Only Retry-After comes with it. `HTTP/1.1 429 Too Many Requests Content-Type: application/json Retry-After: 1840 {"error":"Scan rate limit reached. Please wait before scanning again.","code":"RATE_LIMITED"}`
- The bulk limit The same, for bulk submissions, with its own code. `HTTP/1.1 429 Too Many Requests Content-Type: application/json Retry-After: 1840 {"error":"Bulk scan rate limit reached. Try again in 31 minute(s).","code":"BULK_RATE_LIMIT","statusCode":"BULK_RATE_LIMIT"}`
- Too many scans running The plan's concurrent scans are all busy. The wait is a fixed ten seconds, because nothing knows when a running scan will finish. `HTTP/1.1 429 Too Many Requests Content-Type: application/json Retry-After: 10 {"error":"You already have 1 scan(s) running. Wait for one to finish, or upgrade for more concurrent scans.","statusCode":"CONCURRENT_SCAN_LIMIT","code":"CONCURRENT_SCAN_LIMIT"}`
- The target was scanned too often Someone, not necessarily you, scanned this domain more than the per-target limit in the last hour. `HTTP/1.1 429 Too Many Requests Content-Type: application/json Retry-After: 2210 {"error":"This target has been scanned too many times in the last hour. example.com is temporarily rate limited to protect it from scan volume. Verify ownership of the domain on the Attack surface page (/attack-surface) to scan it without this limit, or try again later.","statusCode":"TARGET_RATE_LIMIT"}`
- Four separate limits can answer a request with a 429. They are enforced in different places, count different things, and tell you to wait different lengths of time, so read the body before you decide how long to back off.
- Some actions below are listed by what they do rather than by URL. Those belong to the web app. They appear here because they are rate limited, not because they are a supported API.
- Scans per day belongs to your account and is spent by every way of starting a scan, whether the call is made from the web app or with a key. API requests per day belongs to each key and is spent only by calls that carry that key. A scan started with a key takes one of each.
- Scans per day reset at 00:00 UTC, for every account and every kind of caller. The request budget of a key is a rolling 24 hours: a request frees its slot 24 hours after it was made. Both report the moment they next free up as an ISO 8601 timestamp in X-RateLimit-Reset, and a 429 from either one carries it.
- The key budget is charged when a call is accepted for processing, before the body is checked. A scan is charged to the account only once it is accepted, so a URL that is refused as invalid, blocked or unsafe never costs one. Polling GET /scan/status/{id} and cancelling a scan cost nothing from either counter, so a client can wait on a long crawl as often as it needs to.
- The quotas are one entry per plan in lib/billing/catalog.ts. A new key's request budget is your plan's apiRequestsPerDay, not a separate default, and every key is checked against your live plan on each call, so a change of plan applies to keys you already hold with nothing to rotate.
- A user whose role is one of admin , moderator , support , billing , security_analyst , content_manager or ops is resolved to the staff plan tag, which carries the same daily allowance as Pro, unless a paid or gifted plan on the account ranks higher, in which case that plan applies. That is a plan, not an exemption: staff still spend against a quota and can still run out. Only running VulnRadar with billing turned off makes a daily limit unlimited.
- VulnRadar runs scans in one process with no queue, so the number of scans running at once is capped by plan: Free 1, Pro 3, Team 5, Business 10 . A single scan and a crawl each hold one slot while they run, and a crawl's individual pages do not hold one of their own. A bulk batch is admitted as one unit and runs its URLs one at a time, so it needs one free slot however many URLs it holds, and keeps the account's slots taken until it drains.
- Over the cap you get a 429 with CONCURRENT_SCAN_LIMIT and a fixed Retry-After: 10. Nothing knows when a running scan will end, so the number is a polling interval, not a promise. Poll the scans you started, and start the next one when a slot frees.
- Each limit below counts calls to one action inside a fixed window. Windows are aligned to the clock, not to your first call: a 60 minute limit rolls over on the hour and a 15 minute one on the quarter hour, and the count goes back to zero all at once.
- Because the window is fixed, a caller who spends the whole allowance in the last moments of one window and the whole allowance again in the first moments of the next gets two allowances close together: ten sign-in attempts in a few minutes on a limit of five per 15. Do not size a client to burst against the edge. The Retry-After on a refusal is the time to the next boundary.
- Every number in the table is a shipped default. An operator can change any of them in the admin settings (the RATE_LIMIT_* pair for each), so a self-hosted instance may differ. The Keyed on column is what the count follows: a limit keyed on the user is not reset by changing IP, and one keyed on the IP is shared by everyone behind the same NAT or proxy.
- Sending another two-factor code by email is not a named limit. It waits for the cooldown in EMAIL_2FA_RESEND_COOLDOWN_SECONDS (60 seconds by default, editable) and answers 429 if a code for that user was made inside it. It is keyed on the user from the pending sign-in, not the IP.
- A crawl spends one daily scan for each page it scans, with a session or with a key, so ten pages is ten. A Bearer crawl also spends one request from the key's budget for the call. Discovering URLs first (/api/v4/scan/crawl/discover) spends no daily scans and no key requests: it fetches and reads links, it does not scan. It is still held to the scan burst limit above.
- These are frequency limits. A separate, optional setting can also bind a session or API key to the subnet it started on and end it on a mismatch. That is an identity check, off by default, documented on the Configuration page, not a rate limit.
- One scan sends a few dozen requests to the site it scans, and a crawl many times that. So there is a limit on the site as well as on you: 120 scans per 60 minutes for one registrable domain , counted across every account together. It is not your allowance: other people scanning the same domain use it up, and you will be refused with TARGET_RATE_LIMIT through no fault of your own.
- The two daily counters report themselves in X-RateLimit-* headers. A 429 from either one carries all five and a Retry-After. The named, per-target and concurrency limits send only Retry-After: there is no counter to report. The exceptions are GET /api/v4/finding-types and GET /api/v4/billing/plan-limits, which need no key: every answer carries the limit per address in RateLimit-Policy and what is left of it in RateLimit, the fields of the IETF draft.
- Coverage here is narrower than you might expect, so track your own count rather than wait for a header that will not arrive.
- A 429 body says which limit you hit. Branch on the code where there is one, and always on Retry-After. These are the bodies the server sends, one per limit.
- A wait of hours means a daily counter is spent. Stop the batch and resume after the reset: retrying every few seconds against a spent quota only makes noise. The samples below wait out a short Retry-After, never less than it says, and give up on a long one.
- 01 Check Remaining proactively. Where a response sends X-RateLimit-Remaining, read it after every call and pause early instead of waiting for a 429.
- 02 Poll status as often as you need. Reading or cancelling a scan costs nothing from either counter, so a short polling interval does not eat your day.
- 03 Cache results locally. Do not re-scan a target that has not changed. Finding type ids are stable.
- 04 Spread requests. Distribute scans across the day rather than bursting. A fixed window lets a burst at a boundary through twice, and it is easier to recover from one 429 than from a run of them.
- 05 Use multiple keys, but know what they split. How many active keys you can hold is per plan: Free 1, Pro 10, Team 25, Business 100. Going over is a 400 from the key-creation call. Each key has its own request budget, so splitting a workload across keys buys separate request budgets. It does not multiply your scans: the daily scans, the named limits and the concurrent scans belong to the account, and a second key shares them.
- 06 Use the demo endpoint for testing. /api/v4/demo-scan needs no account and is limited per IP to 5 scans per 12 hours.

### Code examples
```http
HTTP/1.1 429 Too Many Requests
Retry-After: 43200
X-RateLimit-Limit: 25
X-RateLimit-Remaining: 0
X-RateLimit-Used: 25
X-RateLimit-Policy: daily
X-RateLimit-Reset: 2026-12-07T00:00:00.000Z
```

```typescript
const MAX_WAIT_SECONDS = 120;

async function scanWithRetry(url: string, maxRetries = 3) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch('https://app-url.invalid/api/v4/scan', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer YOUR_API_KEY',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url }),
    });

    if (res.ok) return res.json();
    if (res.status !== 429 && res.status !== 503) {
      throw new Error(`HTTP ${res.status}: ${await res.text()}`);
    }
    if (attempt === maxRetries) break;

    // Wait at least what the server says, plus a little jitter.
    const header = Number(res.headers.get('Retry-After'));
    const seconds = Number.isFinite(header) && header > 0 ? header : 2 ** attempt;
    if (seconds > MAX_WAIT_SECONDS) {
      throw new Error(`Limit reached. Try again in ${seconds}s.`);
    }
    await new Promise((r) => setTimeout(r, (seconds + Math.random()) * 1000));
  }
  throw new Error('Rate limit retries exceeded');
}
```

```python
import random
import time

import requests

MAX_WAIT_SECONDS = 120

def scan_with_retry(url, max_retries=3):
    for attempt in range(max_retries + 1):
        res = requests.post(
            'https://app-url.invalid/api/v4/scan',
            headers={'Authorization': 'Bearer YOUR_API_KEY'},
            json={'url': url},
        )
        if res.ok:
            return res.json()
        if res.status_code not in (429, 503):
            res.raise_for_status()
        if attempt == max_retries:
            break

        # Wait at least what the server says, plus a little jitter.
        try:
            seconds = int(res.headers['Retry-After'])
        except (KeyError, ValueError):
            seconds = 2 ** attempt
        if seconds > MAX_WAIT_SECONDS:
            raise RuntimeError(f'Limit reached. Try again in {seconds}s.')
        time.sleep(seconds + random.random())
    raise RuntimeError('Rate limit retries exceeded')
```

## Plans and Billing
Route: /docs/billing

What each plan raises, how to change plan, how the three credit balances work, and exactly what happens when you cancel or a payment fails. Every number below is read from VulnRadar's own plan catalog at build time, so this page cannot drift from what the app enforces.

### Sections
- **Overview** (`#overview`)
- **What each plan includes** (`#plans`)
- **The 4.0 plan changes** (`#plan-changes`)
- **Upgrading and downgrading** (`#upgrading`)
- **Free trial** (`#free-trial`)
- **Credits** (`#credits`)
- **Cancelling and reactivating** (`#cancelling`)
- **Failed payments and lapses** (`#lapses`)
- **Refunds** (`#refunds`)
- **Referrals** (`#referrals`)
- **Self-hosted instances** (`#self-hosted`)
- **See also** (`#see-also`)

### Callouts
> **INFO: Dropping a plan does not delete your keys, webhooks or schedules**
> Moving to a lower plan stops you creating new keys, webhooks or schedules past the lower plan's limit. The over-limit check runs at creation time, not as a sweep over what exists. Scan history is the one thing with a time limit, covered under The 4.0 plan changes .

> **INFO: An operator can change these numbers**
> On a self-hosted instance every limit above is an admin setting, not a hard-coded constant. The values shown here are the shipped defaults; the running instance reads its own settings, so a self-hosted deployment can raise or lower any of them without touching the code. See the Administration page.

> **INFO: Nothing changes until 2027-03-02**
> Until that date every account keeps the higher of its old and new limits, every feature that moves behind a plan stays on for everyone, and no scan history is deleted or hidden. The date is ten weeks after the 4.0 release, and signed-in users see a notice with it and a link to their data export under Profile > Data. On a self-hosted instance with billing off, none of this ever applies.

> **INFO: One trial per person, across all plans**
> You get one trial, ever. Whichever plan you trial, you cannot trial it again or trial a different one. It is checked against the account, its email address (normalised, so plus-addressing and dots do not make a new one) and the card, and an earlier trial on an account that was later deleted still counts. A refunded or disputed first charge does not make you eligible again. A trial is for an account that has never paid for VulnRadar: verified, not disabled, not staff, with no gifted plan, and not on a disposable email address. Someone who has paid before, then cancelled, does not get a trial on the way back.

> **WARNING: A refunded or disputed purchase is reversed**
> If a credit purchase is fully refunded or charged back, the credits it bought are removed from the balance, floored at zero so a spent balance cannot go negative. A partial refund is recorded but does not remove credits. A refund that arrives before the credits do stops them from being granted, and a dispute decided in your favour gives back exactly the credits it took.

> **INFO: Cancelling never deletes anything**
> Your scans, findings, API keys, webhooks, schedules and team memberships all survive a cancellation. You return to free-tier limits, which means you cannot create more of the things the free tier caps, but nothing you already have is removed. To delete your data, use the account deletion and data-export controls described on the Account and sign-in page.

> **INFO: Where the policy lives**
> The refund position is stated on the pricing page. Payment processing, card handling and what billing data is retained are covered in the privacy policy .

> **WARNING: Turning it off has a runtime half and a build-time half**
> The admin toggle takes effect for limit enforcement within the settings cache window, with no redeploy. The user-interface half (the pricing page, the nav link, upgrade prompts, the checkout guards) and the Stripe client itself read the value compiled into the build, so a deployment that should never show billing at all wants CONFIG_BILLING_ENABLED=false set before the build, not just the admin toggle flipped afterwards.

### Tables
**Table: Where each pre-4.0 plan went**

| Before 4.0 | Now |
|---|---|
| Core Supporter | Pro |
| Pro Supporter | Pro |
| Elite Supporter | Team |

**Table: The three credit balances, what each one pays for, and when it is spent**

| Credit | Pays for | Included allowance |
|---|---|---|
| AI credits | AI finding verification, once the window allowance is gone. Chat and scan summaries do not spend credits. | Per fixed window, by plan |
| GitHub review credits | Whole-repository AI code review on a connected GitHub repo. Metered separately because one review is far larger than one chat message. | Per fixed window, by plan |
| Live-browser minutes | Interactive browser sessions used for authenticated scanning. Billed in minutes of session time. | Per calendar month, by plan |

**Table: Credit top-up tiers currently sold**

| Credit | Tier | Price |
|---|---|---|
| AI credits | 1,000,000 tokens | $10 |
| AI credits | 3,000,000 tokens | $25 |
| AI credits | 8,000,000 tokens | $50 |
| AI credits | 20,000,000 tokens | $100 |
| GitHub review credits | 1,000,000 tokens | $10 |
| GitHub review credits | 3,000,000 tokens | $25 |
| GitHub review credits | 8,000,000 tokens | $50 |
| GitHub review credits | 20,000,000 tokens | $100 |
| Live-browser minutes | 30 minutes | $5 |
| Live-browser minutes | 100 minutes | $15 |
| Live-browser minutes | 220 minutes | $30 |
| Live-browser minutes | 500 minutes | $60 |

**Table: The two cancellation options and what each one does**

| Option | What happens |
|---|---|
| Cancel at period end | Stripe stops renewing, and you keep every paid limit until the current period runs out. The account shows as canceling until then, and the plan drops to free when the period ends. This is the reversible one. |
| Cancel immediately | The subscription ends now, the plan drops to free immediately, and the remainder of the period is not refunded unless you are inside the 14-day first-purchase refund window. Not reversible: starting again means a new subscription. |

**Table: Every per-plan limit the application enforces**

| Limit | Free | Pro | Team | Business |
|---|---|---|---|---|
| Scans per day | 20 | 200 | 750 | 2,000 |
| Scans running at once | 1 | 3 | 5 | 10 |
| URLs per bulk scan | 5 | 25 | 100 | 250 |
| Pages one crawl may scan | 25 | 100 | 250 | 500 |
| Monitored sites (scheduled scans) | 2, weekly | 10, daily | 30, every 6 hours | 100, hourly |
| Verified domains | 3 | 10 | 50 | 200 |
| Scan history kept | 6 months | 2 years | 3 years | 7 years |
| API keys | 1 | 10 | 25 | 100 |
| API requests per day | 100 | 5,000 | 20,000 | 50,000 |
| Webhooks | 1 | 5 | 25 | 100 |
| Teams | Not included | Not included | 3 | 10 |
| Members per team | 1 | 1 | 10 | 50 |
| AI tokens per window | 80,000 | 2,000,000 | 8,000,000 | 16,000,000 |
| Repo-review tokens per window | One trial review per 24 hours | 1,000,000 | 5,000,000 | 10,000,000 |
| Live-browser minutes per month | 10 | 60 | 300 | 1,000 |

### Notes
- The detection engine is identical on every plan, down to the check IDs. Paying does not unlock checks or a better scanner; it raises volume limits and unlocks a short list of features: chat alerts, badge options, GitHub issues and teams. Every export, diffing, the CLI, the GitHub Action, the basic badge and email alerts stay free. That is deliberate, and it is why the free tier is worth using on its own.
- Two things are billed separately from your plan. Your plan is a monthly or yearly subscription. Credits are one-off purchases that top up three specific metered features (AI, repo review, live browser sessions) once that plan's included allowance for the period is spent. You never need credits to scan.
- Moving to a lower plan stops you creating new keys, webhooks or schedules past the lower plan's limit. The over-limit check runs at creation time, not as a sweep over what exists. Scan history is the one thing with a time limit, covered under The 4.0 plan changes .
- Free Free Every check, and two sites watched every week.
- Pro $9 /month Ten sites checked daily, with alerts where you already talk.
- Team $29 /month Thirty sites every six hours, shared with up to ten people.
- Business $79 /month A hundred sites checked hourly, for teams of up to fifty.
- Nothing in that table is unlimited, on any plan. "Not included" is 0. The AI, repo-review and live-browser rows run on metered third-party capacity rather than our own compute, so no tier is an unbounded budget. Bringing your own AI key bypasses the two token caps entirely instead of raising them, which is covered on the AI Features page.
- Every paid plan is sold on both intervals: 6 purchasable products in total. Yearly costs ten monthly payments instead of twelve, so two months are free. The limits are identical either way; the interval only changes when you are charged.
- On a self-hosted instance every limit above is an admin setting, not a hard-coded constant. The values shown here are the shipped defaults; the running instance reads its own settings, so a self-hosted deployment can raise or lower any of them without touching the code. See the Administration page.
- Before 4.0 the plans were Free, Core Supporter ($5), Pro Supporter ($10) and Elite Supporter ($20). They are now Free, Pro, Team and Business, and several limits that used to be unlimited have a number. An account on a pre-4.0 plan moves like this:
- Until that date every account keeps the higher of its old and new limits, every feature that moves behind a plan stays on for everyone, and no scan history is deleted or hidden. The date is ten weeks after the 4.0 release, and signed-in users see a notice with it and a link to their data export under Profile > Data. On a self-hosted instance with billing off, none of this ever applies.
- From that date these move behind a plan. Existing things keep working; only creating or switching to them is refused.
- Pick a plan on /pricing and choose monthly or yearly. That takes you to a checkout page which collects payment through Stripe; card details are entered in Stripe's own hosted fields and never reach our servers. The new limits apply as soon as Stripe confirms the payment.
- Moving between paid plans switches the subscription you already have, on the card already on file. A higher plan, or a different billing period, charges the prorated difference to that card straight away, and the new plan starts once that charge goes through; if it is declined, you stay on the plan you had. A lower plan on the same billing period charges nothing at the time: the unused part of the period comes off your next invoice. Invoices, receipts, and your saved payment method live in the Stripe billing portal, reachable from Profile > Billing under "Manage billing".
- Where free trials are switched on, any paid plan can be tried first, monthly or yearly. A card is required before the trial starts: it is collected and checked through the same Stripe fields as a purchase, and nothing is switched on until that check has passed. The trial runs for the TRIAL_DAYS setting, 7 days as it ships, with the full limits of the plan you picked. When it ends, the subscription charges that plan's price to the card by itself. You get an email and an in-app notice shortly before that happens, whatever your marketing preferences say.
- You get one trial, ever. Whichever plan you trial, you cannot trial it again or trial a different one. It is checked against the account, its email address (normalised, so plus-addressing and dots do not make a new one) and the card, and an earlier trial on an account that was later deleted still counts. A refunded or disputed first charge does not make you eligible again.
- A trial is for an account that has never paid for VulnRadar: verified, not disabled, not staff, with no gifted plan, and not on a disposable email address. Someone who has paid before, then cancelled, does not get a trial on the way back.
- A referral discount and a trial can go together. The discount does not get spent on the free trial: it comes off the first paid invoice once the trial ends, as the referral program terms say.
- For operators, TRIALS_ENABLED turns trials on and TRIAL_DAYS sets the length. Trials ship off, and they do nothing unless billing is on as well: with billing off there is nothing to trial and no trial controls render. The free tier needs no card and is not time-limited, so it works as a trial of the scanner whether or not paid trials are on.
- Three features meter usage because each one costs real money per call to a third party. Each has an allowance included with your plan, and each has a matching credit balance you can top up. Credits are spent only after the included allowance for that period is gone, they are a one-off purchase rather than a subscription, and they do not expire with the billing period.
- All three are bought from Profile > Billing, which shows the current balance beside each buy button. A purchase is credited once and only once: if the confirmation and the Stripe webhook both arrive, the second one is ignored rather than doubling your balance.
- If a credit purchase is fully refunded or charged back, the credits it bought are removed from the balance, floored at zero so a spent balance cannot go negative. A partial refund is recorded but does not remove credits. A refund that arrives before the credits do stops them from being granted, and a dispute decided in your favour gives back exactly the credits it took.
- Cancel from Profile > Billing. There are two options and they behave differently, so pick deliberately.
- While a subscription is in the canceling state a Reactivate button appears in the same place. Reactivating clears the scheduled cancellation and keeps the existing subscription, so there is no new charge and no gap: you are simply billed as normal at the next renewal.
- Your scans, findings, API keys, webhooks, schedules and team memberships all survive a cancellation. You return to free-tier limits, which means you cannot create more of the things the free tier caps, but nothing you already have is removed. To delete your data, use the account deletion and data-export controls described on the Account and sign-in page.
- A failed renewal does not immediately drop you to free. The account is marked past due and you get an email, but paid limits stay in place while Stripe retries the charge, because a card that expired on a Friday should not cost you your scheduled scans over the weekend.
- The first failed renewal email says the card will be retried. If the retry fails too, the subscription is cancelled at once, the plan drops to free, and an email explains how to resubscribe from the pricing page. Staff accounts and gifted plans are never cancelled this way. If a retry succeeds instead, the account goes straight back to active and a receipt is recorded in your billing history. Update the card in the Stripe billing portal from Profile > Billing to end the retry cycle early.
- Your first purchase of a paid plan is fully refundable for 14 days, no questions asked. Renewals are not refundable, but you can cancel anytime and keep access to the end of the period. Unused credit packs are refundable within the same 14 days; used credits are not. The full terms are in the Refund Policy . If something has gone wrong with a charge, open a support ticket rather than a chargeback: a dispute automatically claws back any credits the payment bought, which is worse for you than a conversation.
- The refund position is stated on the pricing page. Payment processing, card handling and what billing data is retained are covered in the privacy policy .
- A member can share a referral code. The person who signs up with it gets a discount on their first paid plan, and the member gets billing credit once that payment has stood for a while without being refunded or disputed. The credit comes off the member's next subscription invoice, has no cash value, and never pays for the one-time credit purchases above. The amounts, the limits and what does not qualify are in the referral program terms , which carry their own version and date.
- For operators, every number is a setting in the Referrals group , and REFERRALS_ENABLED turns the program on. Admin, Referrals lists everyone who joined and can swap a member's code for one you choose. Members wear a Referral Partner badge while their code works. It ships off, and it does nothing unless billing is on as well: with billing off, no referral page renders and a referral link goes to plain sign-up.
- Billing is a feature of the hosted service, not a requirement of the software. It is enabled on this deployment. When billing is turned off, every account resolves to unlimited plan limits, the pricing and checkout pages say there is nothing to buy, and upgrade prompts disappear. To turn billing on for your own instance, with your own Stripe account, follow Stripe in the production guide .
- The admin toggle takes effect for limit enforcement within the settings cache window, with no redeploy. The user-interface half (the pricing page, the nav link, upgrade prompts, the checkout guards) and the Stripe client itself read the value compiled into the build, so a deployment that should never show billing at all wants CONFIG_BILLING_ENABLED=false set before the build, not just the admin toggle flipped afterwards.

## Troubleshooting Scans
Route: /docs/troubleshooting

A scan that failed, timed out, was refused, or came back with nothing. What each outcome actually means, which of them are the target's behaviour rather than a bug, and what to do next.

### Sections
- **What each scan status means** (`#statuses`)
- **Failure messages, and what to do** (`#errors`)
- **Timeouts** (`#timeouts`)
- **Targets we refuse to scan** (`#blocked`)
- **Recognising scanner traffic** (`#recognising-traffic`)
- **A scan with no findings** (`#zero-findings`)
- **Partial results** (`#incomplete`)
- **robots.txt and crawling** (`#robots`)
- **Does a failed scan cost quota** (`#quota`)
- **Still stuck** (`#still-stuck`)

### Callouts
> **INFO: A scan interrupted by a restart**
> If the server restarts mid-scan, the scan cannot resume: nothing was saved yet. On the next boot, any scan left in progress past a grace period is marked failed with Scan interrupted by a server restart. Please run it again. A scan that goes quiet while the server stays up is closed the same way by a sweep that runs every few minutes, and says The scan stopped responding and was closed. Please run it again. instead, because no restart happened. Running it again is the fix for both, and neither is a sign of a problem with the target.

> **INFO: A page that cannot be fetched**
> If the page itself will not load (the connection is refused, the request times out, the certificate is rejected, or the site redirects to another host) the scan still completes. DNS, the TLS handshake and reputation never read the page, so they run and report. The result lists the page as not checked and drops the engine confidence figure, so a short report here means the page was out of reach and not that it was clean.

> **INFO: Retrying**
> The scanning screen's Try again keeps every option you chose (mode, check families, screenshot, port scan) and re-runs the same scan. Rescanning from your history is a plain rescan of the URL with default options, so if you need the same configuration, start it from the scan form instead.

> **WARNING: A whole-scan timeout usually means the target is slow, not that the scan was too big**
> The checks run in parallel, so a quick scan of one page typically finishes in seconds. Deep crawls and active probes take longer. Hitting a five-minute ceiling almost always means individual requests to the target are each taking many seconds, which is worth knowing about the site in its own right. Try a Quick scan first to confirm the host responds at all.

> **WARNING: A User-Agent proves nothing**
> Anyone can send this string, so use it to filter logs or let scans through, never as proof a request came from VulnRadar. The hosted service does not publish its scan IP addresses, so there is no IP allowlist to add; a self-hosted instance scans from your own address. The port sweep opens raw TCP connections and sends no User-Agent at all, which is one reason it needs a verified domain.

> **WARNING: A WAF can make a site look clean**
> If a firewall or bot-protection layer answers instead of your application, the scan completes successfully against the block page, not your site. The tell is a very short report with an unexpected status code or a tiny response body. Let the scanner's User-Agent through, or scan from a self-hosted instance inside your perimeter.

> **INFO: A crawl that finds nothing at all**
> If discovery turns up no scannable pages, the crawl stops with a message saying so: the site may block automated crawling or have no internal links to follow. A single-page app that renders its navigation only in JavaScript is the most common case. Scan the individual URLs instead.

### Tables
**Table: The four scan statuses and what each one means**

| Status | Meaning |
|---|---|
| pending | Accepted and queued, no work started yet. A bulk batch reserves a row for every URL up front, so the last URL in a large batch can sit here for a while. |
| running | Checks are executing. Progress counts up as categories finish. |
| completed | The scan finished. This does not mean findings were found, and it does not mean every check ran: see partial results below. |
| failed | The scan stopped without a result. The reason is stored on the scan and shown on the scanning screen. Failed covers more than a crash: you cancelling, a limit turning the scan away before it ran, and a bulk URL the batch never reached all end here, each with its own reason. |

**Table: Every scan failure message and its usual cause**

| What you see | What it usually is |
|---|---|
| The target's hostname could not be resolved. | DNS returned nothing for the hostname. Check for a typo, a domain that has not propagated yet, or a host that only resolves inside a private network. |
| The target did not respond in time. | The connection opened but the response never arrived inside the timeout. Common on very slow origins and on hosts that silently drop non-browser traffic. |
| The target refused the connection or closed it early. | Connection refused or reset. Nothing is listening on that port, or a firewall dropped us. Confirm the URL scheme and port are the ones the site actually serves. |
| The target's TLS certificate could not be validated. | Self-signed, expired, wrong hostname, or an incomplete chain. This is a real finding about the site, not a scanner fault: check it in a browser. |
| The target could not be reached: the hostname did not resolve, or the connection was refused or closed early. | Seen on older scans. A page that simply will not answer no longer fails a single-URL scan: see below. |
| The target redirected to a different host, which the scanner does not follow. Scan the address it redirects to instead. | Seen on older scans. Today a redirect from example.com to app.example.com still completes the scan: the original host's DNS, TLS and reputation checks run, and the result records the host it pointed at. |
| The target resolves to an address the scanner is not allowed to reach. | The hostname points at a private or internal address. See the section on targets we refuse to scan. |
| Cancelled | You stopped the scan. Nothing was recorded. |
| Cancelled by an administrator. | An operator stopped it from the scanner queue, usually because it was stuck. Run it again. |
| Daily scan limit reached. Upgrade your plan or wait until midnight UTC for the limit to reset. | Your daily scan allowance ran out before a crawl started or part-way through a batch, and the URLs after that point were turned away. It resets at 00:00 UTC: run the rest then, or upgrade. |
| API key daily limit reached mid-batch. | The API key's own daily request limit ran out part-way through a batch, which is separate from the account's scans per day. Run the rest after the reset, or use a key with a higher limit. |
| The bulk scan batch this URL belonged to stopped before it ran. | The batch ended early for a reason other than its time limit, so this URL never started. Submit the URLs it did not reach again. |
| Bulk scan batch exceeded its 1800s time limit before this URL ran. | A bulk batch works through its URLs one at a time and has a time limit for the whole batch. URLs it had not reached by then never started. Submit them again in a smaller batch. |
| Scan failed to start. | The scan was accepted but its job could not be started. Run it again; if it repeats, open a support ticket with the URL and roughly when you ran it. |
| An unexpected error occurred during the scan. | The scanner broke while the scan was running, which is not about your site. Retry once; if it repeats on the same URL, open a support ticket. |
| An unexpected error occurred during the crawl scan. | The same failure during a crawl. Retry once; if it repeats on the same site, open a support ticket. |
| The scan ran past its time limit and was stopped. | The watchdog fired and the scan did not record which limit it hit. See timeouts below. |
| This scan did not run because a daily scan limit was reached. Nothing was scanned. | Seen on older scans. The same cause as the daily scan limit rows above. |
| This scan did not run: the batch it belonged to stopped before reaching it. | Seen on older scans. The same cause as the bulk batch rows above. |
| Scan exceeded the 300s time limit. | The watchdog fired. A crawl reports the same thing as 'Crawl scan exceeded the ...s time limit.' against its own, larger budget. See timeouts below. |
| The scan could not be completed because of an internal error. Please try again. | The catch-all. Retry once; if it repeats on the same URL, open a support ticket with the URL and roughly when you ran it, and the error log will have the detail. |

**Table: The whole-scan time limits, by scan type**

| Scan type | Default ceiling |
|---|---|
| Single URL | 300 seconds |
| Crawl | 900 seconds |
| Bulk batch | 1800 seconds for the whole batch |

**Table: The User-Agent sent to the target, by kind of request**

| Request | User-Agent |
|---|---|
| Page fetch of a URL, crawl, bulk or demo scan, and the checks after it: TLS, robots.txt, exposed files, CORS and methods | Mozilla/5.0 (compatible; VulnRadar/1.0; +https://app-url.invalid) |
| The live probe of AI finding verification, which re-fetches the page the scan graded | Mozilla/5.0 (compatible; VulnRadar/1.0; +https://app-url.invalid) |
| Crawl discovery | VulnRadar/1.0 (Crawler) |
| Login of an authenticated scan | VulnRadar/1.0 (Security Scanner; Authenticated) |
| Active probes | VulnRadar/1.0 (Security Scanner; Active Probe; +https://app-url.invalid) |

**Table: Whether each outcome consumes daily scan quota**

| Outcome | Quota |
|---|---|
| Refused as an invalid or blocked URL | Not charged |
| Refused for an unverified domain | Not charged |
| Refused by the concurrency or burst limit | Not charged |
| Started, then failed or timed out | Charged |
| A bulk URL its batch never reached before the time limit | Charged |
| Cancelled by you after it started | Charged |
| Completed | Charged |

**Table: Symptoms of a self-hosted install and the page that fixes each**

| Symptom | Where the fix is |
|---|---|
| Too many redirects | Going to production, Troubleshooting |
| Everyone is rate limited together | Going to production, Troubleshooting |
| Cannot log in: Please verify your email | Going to production, Troubleshooting |
| The container restarts, or the schema does not match | Self-Hosting, Troubleshooting |
| password authentication failed for user "vulnradar" | Contributing, When it will not start |

### Notes
- Every scan is a row with one of four statuses. Two are in progress and two are final, and a scan that has reached a final status never moves again: if a scan is marked failed by the timeout watchdog and the work later finishes anyway, it stays failed.
- If the server restarts mid-scan, the scan cannot resume: nothing was saved yet. On the next boot, any scan left in progress past a grace period is marked failed with Scan interrupted by a server restart. Please run it again. A scan that goes quiet while the server stays up is closed the same way by a sweep that runs every few minutes, and says The scan stopped responding and was closed. Please run it again. instead, because no restart happened. Running it again is the fix for both, and neither is a sign of a problem with the target.
- Failure reasons are deliberately normalised before you see them: the raw error can contain internal detail, so it is classified into one of a small set of messages. Each failed scan also records a kind (you cancelled it, a limit refused it, the target was the problem, the scanner broke), and the message follows the kind, so a database fault is never reported as your site timing out. Scans recorded before the kind existed may show an older wording for the same cause.
- If the page itself will not load (the connection is refused, the request times out, the certificate is rejected, or the site redirects to another host) the scan still completes. DNS, the TLS handshake and reputation never read the page, so they run and report. The result lists the page as not checked and drops the engine confidence figure, so a short report here means the page was out of reach and not that it was clean.
- The scanning screen's Try again keeps every option you chose (mode, check families, screenshot, port scan) and re-runs the same scan. Rescanning from your history is a plain rescan of the URL with default options, so if you need the same configuration, start it from the scan form instead.
- A watchdog gives every scan a hard ceiling, so a target that stalls cannot hold a slot open indefinitely. When it fires, in-flight requests are aborted and the scan is marked failed. The ceilings below are shipped defaults; on a self-hosted instance they are admin settings.
- Separately, each individual request has its own much shorter timeout. The defaults are 15 seconds for a page fetch and 8 seconds for a crawled page, and both are admin settings: an instance can raise them, up to 120 and 60 seconds, for slow targets. A request hitting the limit does not fail the scan: the affected group of checks is reported as incomplete and the rest of the scan continues. That includes the page fetch itself, which is then reported as not checked while the checks that never read a page run.
- The checks run in parallel, so a quick scan of one page typically finishes in seconds. Deep crawls and active probes take longer. Hitting a five-minute ceiling almost always means individual requests to the target are each taking many seconds, which is worth knowing about the site in its own right. Try a Quick scan first to confirm the host responds at all.
- Some URLs are rejected before a scan starts. These come back immediately rather than after a wait, and they cost no daily quota.
- VulnRadar will not scan anything that resolves inside a private network. That covers literal private and loopback addresses, localhost and anything under .local, .internal or .lan, cloud metadata ranges, and any public hostname whose DNS answer points at a private address. The check is re-run on every redirect hop, so a public URL cannot redirect the scanner onto an internal one.
- This is not configurable, and it is the correct behaviour for a hosted scanner: without it, anyone could use the service to probe our own infrastructure. To scan an internal application, run a self-hosted instance inside that network.
- Both kinds of block give the same response: This target cannot be scanned, with a note that the domain has been restricted for security, privacy or compliance reasons . Retrying will not clear either one. What clears it depends on who put it there:
- Active probes send real payloads at a target, and portScan opens connections to its ports, so both only run against a domain you have proved you own. Asking for either on an unverified domain is refused outright rather than silently downgraded to a passive scan. Verify the domain first, or run the scan without them.
- Contact and comment forms really get submitted: up to 6 test messages per form in each scan.
- Each plan caps how many scans you may have running simultaneously, separately from the daily total. Hitting it returns a message naming how many you already have running. Wait for one to finish. See Rate Limits .
- Every HTTP request the VulnRadar scanner sends to a scan target carries a User-Agent containing VulnRadar/1.0, so one contains-match rule covers the page fetch and every check that follows it. The rest of the string says what the request is doing. The exception is the two steps that run in a hosted browser, the optional page screenshot and opening the login page of a form login: those send that browser's own User-Agent, so the rule does not match them.
- Anyone can send this string, so use it to filter logs or let scans through, never as proof a request came from VulnRadar. The hosted service does not publish its scan IP addresses, so there is no IP allowlist to add; a self-hosted instance scans from your own address. The port sweep opens raw TCP connections and sends no User-Agent at all, which is one reason it needs a verified domain.
- Zero findings is a valid result, and the report says so explicitly rather than looking broken. It usually means exactly what it says. There are a few cases where it means fewer checks ran than you might expect, and all of them are visible on the report:
- If a firewall or bot-protection layer answers instead of your application, the scan completes successfully against the block page, not your site. The tell is a very short report with an unexpected status code or a tiny response body. Let the scanner's User-Agent through, or scan from a self-hosted instance inside your perimeter.
- When one group of checks cannot complete, the scan is not failed and the rest is not thrown away. The report names which group was incomplete: DNS records, TLS and certificate checks , or Live page fetch. The engine confidence figure on the report drops accordingly, which is the honest way to say the result is thinner than usual rather than pretending the missing checks passed.
- A repeated incomplete group on the same target is usually a slow or rate-limiting authoritative DNS server, or a TLS handshake the target drops for non-browser clients. Rerunning often clears a one-off.
- A single-URL scan does not ask robots.txt for permission: you supplied the URL. Crawl discovery does read it, and honours Disallow rules from a group naming VulnRadar as the user agent. A blanket User-agent: * group is deliberately ignored, because a generic bot policy should not stop you from scanning your own site.
- So if a crawl came back with fewer pages than you expected, check for a User-agent: VulnRadar group in the target's robots.txt. Disallowed paths are skipped silently: they are not listed and not fetched. Selecting pages by hand bypasses discovery, so a path excluded that way can still be scanned deliberately.
- If discovery turns up no scannable pages, the crawl stops with a message saying so: the site may block automated crawling or have no internal links to follow. A single-page app that renders its navigation only in JavaScript is the most common case. Scan the individual URLs instead.
- It depends on where it stopped, and the rule is deliberate: your daily count is charged after validation, not before.
- A crawl charges per page as it goes rather than up front, so a crawl that stops early only costs the pages it actually scanned. If your remaining quota is smaller than the page count you asked for, the crawl scans what it can and reports the rest as skipped instead of failing.
- The scanning screen shows the sanitized failure reason with a copy button under "Scanner output". Include that string, the URL, and roughly when you ran it in a support ticket and an operator can match it against the server-side error log, which carries the detail the public message deliberately omits.
- Running your own instance? The same failures are visible under Admin -> Operations -> Error Logs with the underlying exception, and Scanner Queue shows anything stuck in progress. Both are covered on the Administration page.
- These are failures of the install, not of a scan. Each one is answered, with the command to run, on the page that sets the thing up.

## Glossary
Route: /docs/glossary

One line for each term these docs use about VulnRadar, in alphabetical order. Each links to the page that explains it properly.

### Sections
- **Terms** (`#terms`)
- **See also** (`#see-also`)

### Notes
- Active probes Checks that send real requests which write to the target. Off by default, and they need a verified domain. Contact and comment forms really get submitted: up to 6 test messages per form in each scan. Scanning a Site
- AI credits A credit balance you buy once your plan's allowance is spent. AI verification: the pass that reads a finding and tells you whether it is real before you go and fix it. Plans and Billing
- Allowance What your plan lets you use of a metered feature before credits are spent. Plans and Billing
- Badge An image that shows a site's current grade, for a README or a footer. Sharing and public pages
- Bulk scan A list of URLs, one per line, each scanned separately with its own history entry. Scanning a Site
- Category A group of related checks, such as headers, DNS or cookies. A scan request can name the ones to run. What VulnRadar checks
- Check One detection with a stable id. A scan runs many of them and each reports zero or more findings. What VulnRadar checks
- Confidence How sure the scanner is that a finding is real, from 1 to 99, with the reasons on the finding. A less sure finding weighs less in the grade and is never hidden. How a scan is scored
- Crawl Discovering the pages of a site before a Deep scan, so you can pick which ones to scan. Scanning a Site
- Danger score A whole number from 0 to 10 for one scan, held inside the band its verdict allows. How a scan is scored
- Deep scan Crawls the site first, then scans the pages you pick. Scanning a Site
- Exploitable A finding that is evidence the site can be attacked, as opposed to a missing precaution. How a scan is scored
- False positive A finding you mark as wrong. It leaves your score and views, and stays in the list with its mark. Fixing and tracking findings
- Finding One thing a check reported on one scan, with a severity, evidence and a fix. How a scan is scored
- GitHub review credits A credit balance you buy once your plan's allowance is spent. AI code review on a connected repository, which reads the source itself rather than the deployed site. Plans and Billing
- Grade The danger score as a letter, A+ to F. How a scan is scored
- Host report The public page for one hostname, built from its latest public scan. Sharing and public pages
- Live-browser minutes A credit balance you buy once your plan's allowance is spent. A real Chrome session driven against a target: login flows, JavaScript-rendered pages, anything a plain fetch cannot reach. Plans and Billing
- Quick scan The one page you enter, with every check family you left on. The default. Scanning a Site
- Severity How bad one finding is if it is real: critical, high, medium, low or info. How a scan is scored
- Share link A URL that shows one scan to people without an account, with the sensitive parts left out. Sharing and public pages
- Support ticket A tracked two-way thread with the team, as opposed to a message sent to an inbox. Getting help
- Verdict The headline of a scan: clean, caution or exploitable, worked out from the exploitable findings. How a scan is scored
- Verified domain A domain you proved you control. It unlocks active probes and the port sweep, and owner controls on its public pages. Sharing and public pages
- Window A fixed stretch of time a counter covers. When it ends, the counter starts again from zero. Rate Limits

## Getting help
Route: /docs/support

Send a message from the contact form when you have one thing to say, and open a ticket when you want a thread with the VulnRadar team. Bugs and wrong docs pages go to GitHub.

### Sections
- **Contact form or ticket** (`#choose`)
- **Tickets** (`#tickets`)
- **Limits** (`#limits`)
- **Bugs and wrong docs pages** (`#bugs`)
- **Next** (`#next`)

### Callouts
> **INFO: The cap counts recent tickets too**
> The 20-ticket cap is on tickets in flight, not on how many you have ever opened. An account that gets answers and closes its tickets never meets it.

### Tables
**Table: The contact form compared with a support ticket**

| Detail | Contact form | Support ticket |
|---|---|---|
| What it is | One message into the team's inbox. | A tracked, two-way thread you can come back to. |
| Account | None needed. | You sign in. Every plan can open one, including free. |
| Use it for | Bug Report, Feature Request, Security Issue, General Help, Billing Issue, Enterprise, Apply for Staff, Feedback | Anything where you expect a back and forth: a scan that keeps failing, a billing question, an account problem. |

**Table: Ticket statuses, whose turn each one means, and what you can do**

| Status | Whose turn | What you can do |
|---|---|---|
| Open | The team's. Nobody has replied yet. | Add to it, or Mark resolved if you no longer need help. |
| Awaiting staff | The team's. You or a shared teammate replied last. | Wait for the reply, or Mark resolved. |
| Awaiting your reply | Yours. The team replied last. | Reply, or Mark resolved. |
| Resolved | Nobody's. You or the team marked it done. | Press Reopen, or reply, and it goes back to the team. |
| Closed | Nobody's. It takes no more replies. | Open a new ticket to continue. Close ticket asks first, because you cannot undo it. |

**Table: Support ticket limits and what happens when you hit one**

| Limit | Value | What happens |
|---|---|---|
| Tickets in flight per account | 20 | Open ticket is refused until one frees up. A resolved or closed ticket keeps its slot for 24 hours, so opening and closing tickets in a loop cannot get round it. |
| Subject length | 200 characters | The field stops accepting text. |
| Message length | 5000 characters | The field stops accepting text. |

### Notes
- Both start on the Contact page , under "What is this about?", and a ticket also opens from Support . The difference is what comes back.
- A security vulnerability goes through the Security Issue option on the contact form, never into a public issue.
- Go to Support . Your tickets are listed there under Open, Resolved and closed, and Shared with me. Choosing Support Ticket on the Contact page opens the same new ticket form.
- Fill in a subject, one of the categories below, and your first message. Open ticket stays disabled until the subject and message are filled in and the captcha, when one is shown, is done.
- Your ticket appears in the list with the status Open. A reply comes back to the thread, by email and in your notifications.
- Put the URL you scanned and roughly when you ran it in the first message. It saves the question we would otherwise ask first.
- You choose one category when you open the ticket: Billing, Scanning, Account, Other. The status then says whose turn it is.
- You can resolve or close your own ticket. Staff can move it to any status. In a thread your own messages read as You and the team's as Support: a staff member's name is not shown to you, and your identity is shown only to staff.
- Only the person who opened a ticket sees Share. The dialog lists the people who share a team with you and do not have access yet.
- Press Add beside their name and save. If nobody is listed, you have no teammates yet: add people to a team first.
- The teammate sees it under Shared with me on their Support page, labelled with who shared it. They can read the thread and reply. They cannot resolve, close, reopen or manage sharing: those stay with you and staff.
- You can remove a teammate at any time, and they can no longer see or reply to that ticket. There is no share-with-everyone option and no way to share with someone who is not on a team with you.
- A reply from the team reaches you twice: in your notifications and by email. Both are about a ticket you opened, so they are sent whatever your marketing preferences say, and both link straight back to the thread. In the other direction, a new ticket or a reply from you emails the support inbox.
- Each reply emails the other side, so replies are rate limited per account. Hit it and the reply is refused with a 429 that says how long to wait.
- The 20-ticket cap is on tickets in flight, not on how many you have ever opened. An account that gets answers and closes its tickets never meets it.
- A scanner bug, a false result you can reproduce, or a mistake in these docs belongs in the GitHub issue tracker , where anyone can see whether it is already known. Something about your own account goes through the contact form or a ticket instead.
- Every docs page ends with "Report a problem with this page". It opens a new issue that already names the page and the section you were reading.

