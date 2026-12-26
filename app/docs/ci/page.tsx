import Link from "next/link";

import {
  APP_NAME,
  APP_REPO,
  APP_VERSION,
  SCANNING,
} from "@/lib/config/constants";
import CLIENT_VERSIONS from "@/lib/api/client-versions.json";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsPrerequisites,
  DocsRelated,
  DocsSection,
  DocsSubSection,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/** The template as it was at this release, so a pipeline does not change under you. */
const PINNED_TEMPLATE = `https://raw.githubusercontent.com/${APP_REPO}/v${APP_VERSION}/public/gitlab/vulnradar-scan.gitlab-ci.yml`;

const CLI_PIN = `vulnradar@${CLIENT_VERSIONS.cli.latest}`;

const CHOOSER_ROWS = [
  {
    where: "GitHub Actions",
    use: (
      <>
        The <InlineCode>scan-gate</InlineCode> Action, pinned to this release.{" "}
        <a href="#github" className={LINK}>
          Set it up
        </a>
      </>
    ),
    why: "No install, and it writes the SARIF file for you.",
  },
  {
    where: "GitLab CI",
    use: (
      <>
        A job copied into your <InlineCode>.gitlab-ci.yml</InlineCode>, or the
        template at a pinned address.{" "}
        <a href="#gitlab" className={LINK}>
          Set it up
        </a>
      </>
    ),
    why: "A plain shell job on an Alpine image. Read it before you run it.",
  },
  {
    where: "Anything else",
    use: (
      <>
        The CLI with <InlineCode>npx</InlineCode>, or the shell loop from the
        template.{" "}
        <a href="#anything-else" className={LINK}>
          Set it up
        </a>
      </>
    ),
    why: "Jenkins, CircleCI, a Makefile or your laptop: if it can run Node or sh, it works.",
  },
];

const ACTION_INPUTS = [
  { input: "url", default: "required", what: "The URL to scan." },
  {
    input: "api-key",
    default: "required",
    what: "Your API key, from a repository secret.",
  },
  {
    input: "api-base-url",
    default: "the hosted service's API",
    what: "Where the gate sends its calls. Self-hosting? Set it to your own instance's API base, written the way the default is.",
  },
  {
    input: "crawl",
    default: "false",
    what: "Crawl several pages instead of one URL, up to your plan's crawl page limit.",
  },
  {
    input: "max-critical",
    default: "0",
    what: "Fail when criticals are more than this.",
  },
  {
    input: "max-high",
    default: "0",
    what: "Fail when highs are more than this.",
  },
  {
    input: "max-medium",
    default: "-1",
    what: "Fail when mediums are more than this. -1 turns the check off.",
  },
  {
    input: "include-suppressed",
    default: "false",
    what: "Count findings you marked a false positive. Off matches the dashboard and the reports.",
  },
  {
    input: "min-confidence",
    default: "0",
    what: "Count only findings the scanner is at least this sure of, 0 to 99. See Limits and gotchas.",
  },
  {
    input: "fail-on-incomplete",
    default: "blocking",
    what: "blocking, any or never. See Limits and gotchas.",
  },
  {
    input: "timeout-seconds",
    default: "follows the scan",
    what: `Give up waiting after this long. Empty means ${SCANNING.TIMEOUT_SECONDS} seconds, or ${SCANNING.CRAWL_TIMEOUT_SECONDS} with crawl.`,
  },
  {
    input: "poll-interval-seconds",
    default: "5",
    what: "Seconds between status checks.",
  },
  {
    input: "sarif-file",
    default: "vulnradar.sarif",
    what: "Where to write the SARIF report. Empty skips the download.",
  },
];

const ACTION_OUTPUTS = [
  {
    output: "scan-id",
    value: "The scan's id, for a link or a later API call.",
  },
  {
    output: "critical, high, medium, low, total",
    value: "The finding counts the gate judged.",
  },
  {
    output: "sarif-file",
    value: "The path of the SARIF file, empty when it was skipped or failed.",
  },
  {
    output: "incomplete",
    value:
      "Comma separated areas the scan did not check, such as bot-challenge or dns. Empty when it checked everything.",
  },
];

const GITLAB_VARIABLES = [
  {
    variable: "VULNRADAR_TOKEN",
    default: "required",
    what: "Your API key, as a masked CI/CD variable.",
  },
  { variable: "VR_URL", default: "required", what: "The URL to scan." },
  {
    variable: "VR_API_BASE",
    default: "the hosted service's API",
    what: "Self-hosting? Your own instance's API base.",
  },
  {
    variable: "VR_CRAWL",
    default: "false",
    what: "true crawls several pages.",
  },
  {
    variable: "VR_MAX_CRITICAL",
    default: "0",
    what: "Fail when criticals are more than this.",
  },
  {
    variable: "VR_MAX_HIGH",
    default: "0",
    what: "Fail when highs are more than this.",
  },
  {
    variable: "VR_MAX_MEDIUM",
    default: "-1",
    what: "Fail when mediums are more than this. A negative number turns it off.",
  },
  {
    variable: "VR_INCLUDE_SUPPRESSED",
    default: "false",
    what: "true counts findings you marked a false positive.",
  },
  {
    variable: "VR_MIN_CONFIDENCE",
    default: "0",
    what: "Count only findings the scanner is at least this sure of, 0 to 99. See Limits and gotchas.",
  },
  {
    variable: "VR_FAIL_ON_INCOMPLETE",
    default: "never",
    what: "blocking, any or never. See Limits and gotchas.",
  },
  {
    variable: "VR_TIMEOUT",
    default: "follows the scan",
    what: `Seconds to wait. Empty means ${SCANNING.TIMEOUT_SECONDS}, or ${SCANNING.CRAWL_TIMEOUT_SECONDS} with VR_CRAWL.`,
  },
  {
    variable: "VR_POLL_INTERVAL",
    default: "5",
    what: "Seconds between status checks.",
  },
];

const EXIT_ROWS = [
  {
    code: "0",
    meaning: "Every count is at or under its limit.",
    action: "Nothing. The build goes on.",
  },
  {
    code: "1",
    meaning: "The scan ran and a limit was exceeded.",
    action:
      "Fix the findings, or raise the limit on purpose. Running it again does not help.",
  },
  {
    code: "2",
    meaning:
      "The scan could not run: a missing or wrong key, a network or API error, a failed scan, or a timeout.",
    action: "Check the key and the URL. This is the only code worth retrying.",
  },
  {
    code: "3",
    meaning:
      "The scan ran but never read the site: a bot challenge, or the page could not be fetched.",
    action:
      "Allow the scanner through, or fix the address. Running it again will not help.",
  },
];

const LIMIT_ROWS = [
  {
    limit: "fail-on-incomplete",
    value: "blocking, any, never",
    happens: (
      <>
        <InlineCode>blocking</InlineCode> exits 3 when a bot challenge or an
        unreachable page meant the site was never read, because a scan that saw
        nothing proves nothing. <InlineCode>any</InlineCode> also exits 3 when
        any other area was skipped, such as DNS or TLS.{" "}
        <InlineCode>never</InlineCode> only reports what was skipped. The Action
        and the CLI start on blocking. The GitLab template starts on never for
        this release, so including it does not make a passing pipeline start
        failing: set <InlineCode>VR_FAIL_ON_INCOMPLETE</InlineCode> to{" "}
        <InlineCode>blocking</InlineCode> to opt in.
      </>
    ),
  },
  {
    limit: "Suppressed findings",
    value: "Left out",
    happens: (
      <>
        Findings you marked a false positive are not counted, as on the
        dashboard, and the gate prints how many it left out. Accepted-risk and
        won&apos;t-fix findings are always counted. Set{" "}
        <InlineCode>include-suppressed</InlineCode> (the CLI flag is{" "}
        <InlineCode>--include-suppressed</InlineCode>) to count them too. A
        check an admin of the instance has hidden or set to info is left out, or
        counted as info, before the gate counts anything, and the gate prints no
        count for it. <InlineCode>include-suppressed</InlineCode> does not bring
        it back.
      </>
    ),
  },
  {
    limit: "Confidence",
    value: "Every finding counts",
    happens: (
      <>
        Set <InlineCode>min-confidence</InlineCode> (
        <InlineCode>VR_MIN_CONFIDENCE</InlineCode> in the template) to count
        only findings the scanner is at least that sure of. It reads the
        confidence the grade uses, the same score that sets a finding&apos;s
        weight in the{" "}
        <Link href="/docs/results#confidence" className={LINK}>
          grade
        </Link>
        , so the AI verdict and a re-check never move a finding across it. The
        gate prints how many findings it left out, and the SARIF report leaves
        them out too. The report endpoint takes the same figure as{" "}
        <InlineCode>minConfidence</InlineCode>. The default, 0, counts every
        finding.
      </>
    ),
  },
  {
    limit: "What was not checked",
    value: "Always printed",
    happens:
      "Every gate prints the areas it could not check, on stderr in the CLI and the template and as the incomplete output of the Action. Zero findings next to a list there means unknown, not clean.",
  },
  {
    limit: "How long it waits",
    value: `${SCANNING.TIMEOUT_SECONDS} seconds, ${SCANNING.CRAWL_TIMEOUT_SECONDS} with a crawl`,
    happens:
      "The gate gives up with exit 2 and leaves the scan running, so it still lands in your history.",
  },
  {
    limit: "Scans per day",
    value: "Your plan's daily scans",
    happens:
      "Each run is one scan from the same allowance as the app. A pipeline that runs on every push can spend a day's scans before lunch, so scan on merge to main or on a schedule. A spent allowance is a 429 and the gate exits 2.",
  },
];

const GITHUB_WORKFLOW = `jobs:
  vulnradar:
    runs-on: ubuntu-latest
    # A scan finishes in minutes; this stops a stuck one holding a runner.
    timeout-minutes: 15
    # The gate reads nothing from the repository and writes nothing to it.
    permissions:
      contents: read
    steps:
      - uses: ${APP_REPO}/.github/actions/scan-gate@v${APP_VERSION} # pinned to this release
        with:
          url: https://staging.example.com
          api-key: \${{ secrets.VULNRADAR_TOKEN }}
          max-critical: 0
          max-high: 0`;

const GITHUB_SHA_PIN = `git ls-remote https://github.com/${APP_REPO} "refs/tags/v${APP_VERSION}^{}"
# then:
- uses: ${APP_REPO}/.github/actions/scan-gate@<that 40-character sha> # v${APP_VERSION}`;

const GITLAB_JOB = `include:
  - remote: "${PINNED_TEMPLATE}"

vulnradar_scan:
  variables:
    VR_URL: "https://staging.example.com"
    VR_MAX_CRITICAL: "0"
    VR_MAX_HIGH: "0"`;

const GITLAB_ALLOW = `vulnradar_scan:
  allow_failure:
    exit_codes: [2]`;

const CLI_RUN = `# VULNRADAR_TOKEN comes from your CI's secret store
npx --yes ${CLI_PIN} scan https://staging.example.com --max-critical 0 --max-high 0`;

const SARIF_ACTION = `jobs:
  vulnradar:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
      security-events: write # only for the upload step
    steps:
      - name: Scan with ${APP_NAME}
        id: gate
        uses: ${APP_REPO}/.github/actions/scan-gate@v${APP_VERSION} # pinned to this release
        with:
          url: https://staging.example.com
          api-key: \${{ secrets.VULNRADAR_TOKEN }}

      - name: Upload to code scanning
        # always(), so the findings still arrive when the gate fails the job.
        if: \${{ always() && steps.gate.outputs.sarif-file != '' }}
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: \${{ steps.gate.outputs.sarif-file }}`;

const SARIF_CLI = `- name: Scan with ${APP_NAME}
  env:
    VULNRADAR_TOKEN: \${{ secrets.VULNRADAR_TOKEN }}
  run: npx --yes ${CLI_PIN} scan https://staging.example.com --report sarif --out results.sarif
- name: Upload to code scanning
  if: always()
  uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: results.sarif`;

export default function CiDocsPage() {
  return (
    <DocsBody page="ci">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Fail a build on findings"
        description={`Scan a staging URL from your pipeline and fail the build when it has more critical or high findings than you allow. GitHub has an Action, GitLab a job to copy in, and anything else runs the CLI.`}
      />

      <DocsRelated
        app={<DocsUiPath to="profile.developer.apiKeys" />}
        api={
          <>
            <Link href="/docs/api/quickstart" className={LINK}>
              API quickstart
            </Link>{" "}
            for the calls underneath, and{" "}
            <Link href="/docs/cli" className={LINK}>
              the CLI
            </Link>{" "}
            for every flag.
          </>
        }
      />

      <DocsSection id="before" title="Before you start">
        <DocsPrerequisites
          time="About fifteen minutes."
          need={
            <>
              An API key, made at <DocsUiPath to="profile.developer.apiKeys" />,
              and a URL you are allowed to scan. Store the key in your CI as a
              secret named <InlineCode>VULNRADAR_TOKEN</InlineCode>, never in
              the file.
            </>
          }
          costs="One scan from your daily allowance per run, the same as a scan in the app."
        />
      </DocsSection>

      <DocsSection id="choose" title="Pick your CI">
        <DocsTable
          caption="Which way to run the gate on each kind of CI"
          columns={[
            { key: "where", header: "Where it runs", className: "w-[22%]" },
            { key: "use", header: "What to use" },
            { key: "why", header: "Good to know", className: "w-[34%]" },
          ]}
          data={CHOOSER_ROWS}
        />
      </DocsSection>

      <DocsSection id="github" title="GitHub Actions">
        <p>
          The Action starts the scan, waits for it, counts the findings and
          fails the job when a count is over its limit. Add it as a step and
          pass the key from your secrets:
        </p>
        <CodeBlock
          code={GITHUB_WORKFLOW}
          language="yaml"
          title="Workflow job"
        />
        <DocsCallout variant="warning" title="Pin the ref, do not use @main">
          <p>
            This is a composite action: its steps run inside your job, with your
            job&apos;s full secret set and <InlineCode>GITHUB_TOKEN</InlineCode>{" "}
            in the environment. Pinning to <InlineCode>@main</InlineCode> means
            every push to the default branch of the {APP_NAME} repository runs
            in your pipeline at once, unreviewed by you. Pin the release tag as
            shown, or a full 40 character commit sha, which is stronger because
            a tag can be moved:
          </p>
          <CodeBlock code={GITHUB_SHA_PIN} language="yaml" />
        </DocsCallout>
        <DocsTable
          caption="The inputs of the scan gate Action, their defaults and what each does"
          columns={[
            { key: "input", header: "Input", className: "w-[26%]" },
            { key: "default", header: "Default", className: "w-[18%]" },
            { key: "what", header: "What it does" },
          ]}
          data={ACTION_INPUTS}
        />
        <DocsTable
          caption="The outputs of the scan gate Action"
          columns={[
            { key: "output", header: "Output", className: "w-[34%]" },
            { key: "value", header: "Value" },
          ]}
          data={ACTION_OUTPUTS}
        />
      </DocsSection>

      <DocsSection id="gitlab" title="GitLab CI">
        <p>
          Add <InlineCode>VULNRADAR_TOKEN</InlineCode> as a masked CI/CD
          variable, then use the job from the template. There are two ways in,
          and neither follows a moving file:
        </p>
        <DocsSubSection title="Copy the job in" id="gitlab-copy">
          <p>
            Open{" "}
            <a
              href={PINNED_TEMPLATE}
              target="_blank"
              rel="noopener noreferrer"
              className={LINK}
            >
              the template at this release
            </a>
            , copy the <InlineCode>vulnradar_scan</InlineCode> job into your own{" "}
            <InlineCode>.gitlab-ci.yml</InlineCode>, and read it. It is a shell
            script that runs on an Alpine image, and a copy changes only when
            you change it.
          </p>
        </DocsSubSection>
        <DocsSubSection
          title="Include it at a pinned address"
          id="gitlab-include"
        >
          <p>
            Or include the file at this release&apos;s tag and set the URL. The
            address names a version, so the file under it does not change.
          </p>
          <CodeBlock code={GITLAB_JOB} language="yaml" title=".gitlab-ci.yml" />
        </DocsSubSection>
        <DocsCallout
          variant="warning"
          title="This runs in your job, with your secrets"
        >
          <p>
            Whichever way you include it, the job runs in your pipeline with
            every CI/CD variable that job can see, your key among them. Read the
            version you pin before you trust it, and move the pin on purpose
            when you upgrade. The copy served from {APP_NAME} itself always
            follows the latest release, which is the reverse of a pin.
          </p>
        </DocsCallout>
        <DocsTable
          caption="The variables of the GitLab template, their defaults and what each does"
          columns={[
            { key: "variable", header: "Variable", className: "w-[30%]" },
            { key: "default", header: "Default", className: "w-[18%]" },
            { key: "what", header: "What it does" },
          ]}
          data={GITLAB_VARIABLES}
        />
        <p>
          The job exits the way the CLI does. To let a failure of the tooling
          through while findings still block, allow exit 2 on the job:
        </p>
        <CodeBlock code={GITLAB_ALLOW} language="yaml" />
      </DocsSection>

      <DocsSection id="anything-else" title="Any other CI">
        <p>
          The CLI is one command with no install, so it runs wherever Node 22.12
          or newer does. Pin its version: <InlineCode>npx</InlineCode> downloads
          and runs the package with your key in its environment, so name the
          release you reviewed.
        </p>
        <CodeBlock code={CLI_RUN} language="bash" />
        <p>
          No Node on the runner? The job in{" "}
          <a
            href={PINNED_TEMPLATE}
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
          >
            the GitLab template
          </a>{" "}
          is plain <InlineCode>sh</InlineCode> with{" "}
          <InlineCode>curl</InlineCode> and <InlineCode>jq</InlineCode>, and the
          loop in it works in any CI. Every flag and the JSON output are on the{" "}
          <Link href="/docs/cli" className={LINK}>
            CLI page
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="sarif" title="Upload findings to code scanning">
        <p>
          The Action writes a SARIF file as well as judging the counts, and
          names it in its <InlineCode>sarif-file</InlineCode> output. Hand that
          to GitHub&apos;s upload step and the findings show on the Security
          tab. The job needs the <InlineCode>security-events: write</InlineCode>{" "}
          permission for the upload only.
        </p>
        <CodeBlock code={SARIF_ACTION} language="yaml" />
        <p>
          With the CLI, ask for the report instead. It is downloaded before the
          limits are judged, so the run that fails the build still leaves the
          file for the step after it:
        </p>
        <CodeBlock code={SARIF_CLI} language="yaml" />
        <DocsCallout
          variant="info"
          title="Filter by check with the ruleId prefix"
        >
          <p>
            A result&apos;s <InlineCode>ruleId</InlineCode> is the finding id:
            the check id, two dashes and a short hash. To act on one check
            across every URL, match the prefix, for example{" "}
            <InlineCode>hsts-missing--</InlineCode>. The format, the severity
            mapping and the other places to send the file are on{" "}
            <Link href="/docs/reports#sarif" className={LINK}>
              Reports and exports
            </Link>
            .
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="limits" title="Limits and gotchas">
        <DocsTable
          caption="Exit codes shared by the Action, the template and the CLI"
          columns={[
            { key: "code", header: "Exit code", className: "w-[14%]" },
            { key: "meaning", header: "Meaning" },
            { key: "action", header: "What to do", className: "w-[34%]" },
          ]}
          data={EXIT_ROWS}
        />
        <p>
          The CLI adds 130 and 143 for an interrupted run, and cancels the scan
          it started. A script that retries on failure should retry on 2 only.
        </p>
        <DocsTable
          caption="Limits of a scan in CI and what happens at each"
          columns={[
            { key: "limit", header: "Limit", className: "w-[20%]" },
            { key: "value", header: "Value", className: "w-[22%]" },
            { key: "happens", header: "What happens" },
          ]}
          data={LIMIT_ROWS}
        />
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/cli",
              label: "Command-line interface (CLI)",
              reason: "Every flag, the JSON output and the exit codes.",
            },
            {
              href: "/docs/reports",
              label: "Reports and exports",
              reason: "What is in the SARIF file and where else it can go.",
            },
            {
              href: "/docs/triage",
              label: "Fixing and tracking findings",
              reason:
                "Mark a finding a false positive so the gate stops counting it.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
