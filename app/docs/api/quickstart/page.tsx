import Link from "next/link";

import { APP_URL, SCANNING } from "@/lib/config/constants";
import { apiPath } from "@/lib/api/api-path";
import { PLANS } from "@/lib/billing/catalog";
import { DocsTocSpy } from "../../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  CodeBlock,
  DocsCallout,
  DocsCodeTabs,
  DocsHero,
  DocsNextSteps,
  DocsPlanValue,
  DocsPrerequisites,
  DocsRelated,
  DocsSection,
  DocsStep,
  DocsSteps,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const FREE = PLANS.find((plan) => plan.id === "free")!.limits;

/** The id is 32 characters, never a number: a client that parses one breaks. */
const SCAN_ID = "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f";

const BASE = `${APP_URL}${apiPath("")}`;

const START_CURL = `curl -X POST "${BASE}/scan" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "example.com"}'`;

const START_RESPONSE = `{
  "id": "${SCAN_ID}",
  "status": "pending",
  "quota": {
    "scans": {
      "limit": ${FREE.dailyScans},
      "used": 1,
      "remaining": ${FREE.dailyScans - 1},
      "resetsAt": "2026-12-08T00:00:00.000Z"
    },
    "requests": { "limit": ${FREE.apiRequestsPerDay}, "used": 1, "remaining": ${FREE.apiRequestsPerDay - 1}, "resetsAt": "2026-12-08T09:30:00.000Z" }
  }
}`;

const CURL_SCRIPT = `BASE="${BASE}"
AUTH="Authorization: Bearer YOUR_API_KEY"

started=$(curl -sS --fail-with-body --max-time 30 -X POST "$BASE/scan" -H "$AUTH" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "example.com"}') || { echo "$started" >&2; exit 1; }
SCAN_ID=$(jq -r .id <<<"$started")

# Poll every 3 seconds, and give up at the ${SCANNING.TIMEOUT_SECONDS} second scan timeout.
# GET /scan/status/<id> costs nothing from your daily scans.
deadline=$((SECONDS + ${SCANNING.TIMEOUT_SECONDS}))
status=""
until [ "$status" = completed ] || [ "$status" = failed ]; do
  [ "$SECONDS" -lt "$deadline" ] || { echo "scan timed out" >&2; exit 1; }
  sleep 3
  # --retry waits out a 429 or 503 for as long as its Retry-After header says.
  job=$(curl -sS --fail-with-body --retry 5 --max-time 30 "$BASE/scan/status/$SCAN_ID" -H "$AUTH") || { echo "$job" >&2; exit 1; }
  status=$(jq -r .status <<<"$job")
done
[ "$status" = completed ] || { jq -r .errorMessage <<<"$job" >&2; exit 1; }

jq '.result.findings | map({id, severity, title})' <<<"$job"`;

const JS_SCRIPT = `const BASE = "${BASE}";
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
// Stop at the ${SCANNING.TIMEOUT_SECONDS} second scan timeout, after which the server fails the scan itself.
const deadline = Date.now() + ${SCANNING.TIMEOUT_SECONDS * 1000};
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
throw new Error("Scan did not finish before the deadline");`;

const PYTHON_SCRIPT = `import time
import requests

BASE = "${BASE}"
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
# Stop at the ${SCANNING.TIMEOUT_SECONDS} second scan timeout, after which the server fails the scan itself.
deadline = time.monotonic() + ${SCANNING.TIMEOUT_SECONDS}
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
    print(finding["severity"], finding["id"], finding["title"])`;

const COMPLETED_RESPONSE = `{
  "id": "${SCAN_ID}",
  "status": "completed",
  "outcome": "complete",
  "result": {
    "id": "${SCAN_ID}",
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
}`;

const UNAUTHORIZED_RESPONSE = `HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer realm="VulnRadar"

{
  "error": "Invalid API key.",
  "code": "INVALID_API_KEY",
  "requestId": "7f3c9a1e2b4d"
}`;

const PROBLEM_ROWS = [
  {
    symptom: "401, code INVALID_API_KEY",
    fix: (
      <>
        The key is mistyped, revoked, or used from an address it is not bound
        to. Create a new key at <DocsUiPath to="profile.developer.apiKeys" />{" "}
        and check the header reads{" "}
        <InlineCode>Authorization: Bearer &lt;key&gt;</InlineCode> with no
        quotes in the value. A missing header is a 401 with the code{" "}
        <InlineCode>UNAUTHENTICATED</InlineCode> instead.
      </>
    ),
  },
  {
    symptom: "429, with a Retry-After header",
    fix: (
      <>
        A limit is used up. Wait the number of seconds in{" "}
        <InlineCode>Retry-After</InlineCode> and send the request again. The
        code says which limit it was, and{" "}
        <Link href="/docs/rate-limits" className={LINK}>
          Rate Limits
        </Link>{" "}
        has the numbers. A spent daily allowance resets at 00:00 UTC, so a loop
        that retries every few seconds only adds noise.
      </>
    ),
  },
  {
    symptom: "404, code SCAN_NOT_FOUND",
    fix: (
      <>
        No scan with that id belongs to the key&apos;s account. Use the{" "}
        <InlineCode>id</InlineCode> from the create response unchanged: it is 32
        hex characters, and a malformed one is a 400 with{" "}
        <InlineCode>INVALID_ID</InlineCode>. A scan another account started is a
        404 too, on purpose.
      </>
    ),
  },
];

const SHIP_ROWS = [
  {
    practice: "Keep the key out of the repo",
    detail: (
      <>
        Read it from an environment variable or a secrets store, never a
        literal. If one leaks, rotate it at{" "}
        <DocsUiPath to="profile.developer.apiKeys" />: the old secret stops
        working at once and the key keeps its name and scopes.
      </>
    ),
  },
  {
    practice: "Read X-RateLimit-Remaining, not the 429",
    detail:
      "Slowing down while some are left costs nothing. Finding the limit by hitting it costs the request and a Retry-After wait. The header is on scan responses made with a key, so a call made with a session cookie has nothing to read.",
  },
  {
    practice: "Check the target before you send it",
    detail:
      "The server refuses localhost and private addresses. A check on your side turns that round trip into a local error.",
  },
  {
    practice: "Retry 500 and 503, wait out 429",
    detail:
      "Back off on a growing delay for a 500. A 429 or a 503 carries a Retry-After: wait exactly that, because backing off faster does not help.",
  },
  {
    practice: "Cache and join by the check id",
    detail: (
      <>
        A finding id is <InlineCode>&lt;checkId&gt;--&lt;hash&gt;</InlineCode>.
        Join on the part before <InlineCode>--</InlineCode>, which is stable
        across scans and releases, and look it up in the catalogue from{" "}
        <Link href="/docs/sdk#finding-types" className={LINK}>
          Building an SDK
        </Link>
        . The whole id is stable for one check on one URL.
      </>
    ),
  },
  {
    practice: "Poll the scan, use webhooks for alerts",
    detail: (
      <>
        Polling the status costs nothing, every 2 to 5 seconds, until the scan
        timeout. Use a{" "}
        <Link href="/docs/webhooks" className={LINK}>
          webhook
        </Link>{" "}
        to be told a scan finished. Webhooks do not fire for failed, cancelled
        or timed-out scans, so a missing delivery is not proof the site is fine.
      </>
    ),
  },
];

export default function ApiQuickstartPage() {
  return (
    <DocsBody page="api-quickstart">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="API quickstart"
        description="By the end you will have started a scan from your own code, waited for it, and printed its findings. It takes one API key and one script."
      />

      <DocsRelated
        app={<DocsUiPath to="profile.developer.apiKeys" />}
        api={
          <Link href="/docs/api" className={LINK}>
            API reference
          </Link>
        }
      />

      <DocsSection id="before" title="Before you start">
        <DocsPrerequisites
          time="About ten minutes."
          need="An account, a site you are allowed to scan, and curl with jq, Node 18 or newer (save the script as a .mjs file), or Python with requests."
          costs={
            <>
              One scan from your day&apos;s allowance (
              <DocsPlanValue plan="free" limit="dailyScans" /> a day on Free,
              resetting at 00:00 UTC) and one request from the key&apos;s
              budget. Reading the status costs neither.
            </>
          }
        />
      </DocsSection>

      <DocsSection id="steps" title="Steps">
        <DocsSteps>
          <DocsStep title="Create a key">
            <p>
              Open <DocsUiPath to="profile.developer.apiKeys" />, name the key
              after where it will live, and press Create key. It is shown once,
              so copy it now. Each plan holds a set number of active keys:{" "}
              <DocsPlanValue plan="free" limit="apiKeys" /> on Free. Check: the
              new key is listed under its name.
            </p>
          </DocsStep>
          <DocsStep title="Start the scan">
            <p>
              POST the target to <InlineCode>{apiPath("/scan")}</InlineCode>{" "}
              with the key as a Bearer token. A bare hostname works. The answer
              is a 202 that comes straight back, with the scan carrying on in
              the background. Check: the response holds a 32 character{" "}
              <InlineCode>id</InlineCode> and the status{" "}
              <InlineCode>pending</InlineCode>. The{" "}
              <InlineCode>Location</InlineCode> header is the URL to poll.
            </p>
            <CodeBlock code={START_CURL} language="bash" title="Request" />
            <CodeBlock code={START_RESPONSE} title="Response, 202 Accepted" />
          </DocsStep>
          <DocsStep title="Wait for it to finish">
            <p>
              GET <InlineCode>{apiPath("/scan/status/<id>")}</InlineCode> with
              the same key every 2 to 5 seconds, until{" "}
              <InlineCode>status</InlineCode> is{" "}
              <InlineCode>completed</InlineCode> or{" "}
              <InlineCode>failed</InlineCode>. Polling costs nothing from your
              daily scans or the key&apos;s request budget. This is the whole
              flow in one script, with a deadline and a pause on a 429. Swap in
              your key and run it. Check: it prints one line per finding.
            </p>
            <DocsCodeTabs
              group="lang"
              tabs={[
                {
                  id: "curl",
                  label: "curl",
                  language: "bash",
                  code: CURL_SCRIPT,
                },
                {
                  id: "javascript",
                  label: "JavaScript",
                  language: "javascript",
                  code: JS_SCRIPT,
                },
                {
                  id: "python",
                  label: "Python",
                  language: "python",
                  code: PYTHON_SCRIPT,
                },
              ]}
            />
            <p>
              The curl script needs bash and <InlineCode>jq</InlineCode>. The
              Python one uses plain <InlineCode>requests</InlineCode>. The{" "}
              <Link href="/docs/sdk#python" className={LINK}>
                vulnradar package
              </Link>{" "}
              does the same in fewer lines.
            </p>
          </DocsStep>
          <DocsStep title="Read the findings">
            <p>
              A completed status carries <InlineCode>result</InlineCode>. Each
              entry in <InlineCode>result.findings</InlineCode> has an id, a
              severity, the evidence the scanner saw, and fix steps.
            </p>
          </DocsStep>
        </DocsSteps>
      </DocsSection>

      <DocsSection id="check" title="Check it worked">
        <p>
          A finished scan answers the status call with{" "}
          <InlineCode>completed</InlineCode> and the findings under{" "}
          <InlineCode>result</InlineCode>. An empty list means the checks that
          ran found nothing, and the <InlineCode>outcome</InlineCode> field says
          whether they all ran. A scan that could not run is not an error
          response: it is a 200 whose status is <InlineCode>failed</InlineCode>,
          with the reason in <InlineCode>errorMessage</InlineCode>.
        </p>
        <CodeBlock code={COMPLETED_RESPONSE} title="Response (trimmed)" />
      </DocsSection>

      <DocsSection id="problems" title="If it did not work">
        <DocsTable
          caption="The three likeliest first-call failures and what to do about each"
          columns={[
            { key: "symptom", header: "What you see", className: "w-[34%]" },
            { key: "fix", header: "What to do" },
          ]}
          data={PROBLEM_ROWS}
        />
        <CodeBlock code={UNAUTHORIZED_RESPONSE} title="A 401 in full" />
        <p>
          Every error has the same body shape, and the codes are a closed list:{" "}
          <Link href="/docs/api/errors" className={LINK}>
            API Errors
          </Link>
          . Branch on the code, not on the message.
        </p>
      </DocsSection>

      <DocsSection id="before-you-ship" title="Before you ship this">
        <DocsTable
          caption="Habits to have before a script like this runs unattended"
          columns={[
            { key: "practice", header: "Do this", className: "w-[34%]" },
            { key: "detail", header: "Why" },
          ]}
          data={SHIP_ROWS}
        />
        <DocsCallout variant="info" title="A scan is two calls">
          <p>
            Creating a scan does not return findings: it returns an id, and the
            findings arrive on the status call. A script that reads{" "}
            <InlineCode>summary</InlineCode> off the create response is reading
            a field that is not there yet.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/ci",
              label: "Fail a build on findings",
              reason:
                "Put the same scan in a pipeline and block a merge on a new critical.",
            },
            {
              href: "/docs/api",
              label: "API Reference",
              reason: "Every endpoint, its parameters and its responses.",
            },
            {
              href: "/docs/webhooks",
              label: "Webhooks",
              reason: "Be told when a scan finishes instead of polling.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
