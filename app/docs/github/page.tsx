import Link from "next/link";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsRelated,
  DocsSection,
  DocsStep,
  DocsSteps,
  DocsSubSection,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";
import { APP_NAME } from "@/lib/config/constants";
import { InternalOnlyNote } from "../internal-only-note";
import { GITHUB_CREDIT_TIERS } from "@/lib/billing/github-credit-catalog";
import {
  CONFIG_AI_USAGE_WINDOW_HOURS,
  CONFIG_BILLING_BUSINESS_GITHUB_REVIEW_TOKENS_PER_WINDOW,
  CONFIG_BILLING_FREE_GITHUB_REVIEW_TOKENS_PER_WINDOW,
  CONFIG_BILLING_PRO_GITHUB_REVIEW_TOKENS_PER_WINDOW,
  CONFIG_BILLING_TEAM_GITHUB_REVIEW_TOKENS_PER_WINDOW,
  CONFIG_GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS,
  CONFIG_GITHUB_REVIEW_MAX_FILES,
  CONFIG_GITHUB_REVIEW_MAX_FILE_BYTES,
  CONFIG_GITHUB_REVIEW_MAX_TOKENS_PER_RUN,
  CONFIG_GITHUB_REVIEW_MAX_TOTAL_BYTES,
} from "@/lib/config/config-values";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const MEGABYTE = 1_000_000;

export default function GithubScanningPage() {
  return (
    <DocsBody page="github">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Scanning a GitHub repo"
        description={`Point ${APP_NAME} at a repo you have connected instead of a live URL. It reads the repo's files over the GitHub API, runs the same pattern-based secret detectors the URL scanner uses, then sends the source through an AI code review for the flaws a regex never catches. You can push the findings straight back to the repo as a GitHub issue.`}
        stats={[
          { value: "2", label: "Passes: secrets + AI review" },
          {
            value: String(CONFIG_GITHUB_REVIEW_MAX_FILES),
            label: "Files max per scan",
          },
          {
            value: `${CONFIG_GITHUB_REVIEW_MAX_TOTAL_BYTES / MEGABYTE} MB`,
            label: "Repo content cap",
          },
        ]}
      />

      <DocsRelated
        app={<DocsUiPath to="repos" />}
        api="Manage this in the app. There is no public API for it yet."
        settings={
          <Link href="/docs/config#admin-settings" className={LINK}>
            Admin settings (AI group)
          </Link>
        }
      />

      <DocsSection id="running" title="Scan a repo">
        <DocsSteps>
          <DocsStep title="Connect your GitHub account">
            <p>
              Open <DocsUiPath to="repos" />. If repo access has not been
              granted yet, <strong>Go to Social settings</strong> takes you to{" "}
              <strong>Grant repo access</strong> (also at{" "}
              <DocsUiPath to="profile.developer.github" />
              ), and GitHub asks you to approve the{" "}
              <InlineCode>repo</InlineCode> scope. Why that scope is needed is
              under{" "}
              <a href="#connect" className={LINK}>
                Connecting GitHub
              </a>
              .
            </p>
          </DocsStep>
          <DocsStep title="Choose the repos to keep">
            <p>
              Back on Repos, use <strong>Select repositories</strong> to pick
              the ones you want to keep visible. Taking a repo off the list
              deletes its past scans too, after asking you.
            </p>
          </DocsStep>
          <DocsStep title="Scan one">
            <p>
              Press <strong>Scan</strong> on a repo to scan its default branch.
              To scan a branch, tag or commit SHA, open the repo and type it in
              the <strong>Ref</strong> field beside <strong>Rescan</strong>. The
              result opens when the scan finishes and says which ref it read.
              The AI review spends{" "}
              <a href="#budgets" className={LINK}>
                repo-review tokens
              </a>
              , and the pattern scan costs nothing.
            </p>
          </DocsStep>
          <DocsStep title="Open a finding">
            <p>
              Open the repo later for its timeline of scans. Each finding names
              the file it came from. Findings from the AI pass are labelled{" "}
              <InlineCode>AI code review</InlineCode> and carry the confidence
              the model gave them; to have a second opinion on one, use{" "}
              <Link href="/docs/ai#verify" className={LINK}>
                Verify with AI
              </Link>
              .
            </p>
          </DocsStep>
          <DocsStep title="File it as a GitHub issue">
            <p>
              Press <strong>File as GitHub issue</strong> above the findings,
              check the repo, and press <strong>Create issue</strong>. What the
              issue holds is under{" "}
              <a href="#filing-issues" className={LINK}>
                Filing findings as an issue
              </a>
              .
            </p>
          </DocsStep>
        </DocsSteps>
      </DocsSection>

      <DocsSection id="overview" title="What it scans">
        <p>
          The GitHub scanner is a separate scanning mode from the live-URL
          scanner. Instead of fetching a website and inspecting its HTTP
          responses, it authenticates as your connected GitHub account, lists a
          repo&apos;s files, fetches the text ones, and reviews the source
          itself. Two passes run over that source: a deterministic secret scan
          that reuses the URL scanner&apos;s credential detectors verbatim, and
          an AI pass that reads whole files looking for injection, weak crypto,
          auth logic mistakes, and secrets the patterns missed. All of it
          happens on the Repos page, <InlineCode>/repos</InlineCode>.
        </p>
      </DocsSection>

      <DocsSection id="how-it-works" title="How a scan runs">
        <p>
          A scan runs in order and stops at the first gate that fails. An empty
          repo, or one with no scannable files, is rejected before any AI token
          is spent. An oversized repo is not rejected: every file that fits the
          file caps below is pattern-scanned, the AI review covers as much as
          the per-run ceiling and your allowance admit, and the result says how
          much.
        </p>
        <ol>
          <li>
            Your connection is checked. With no GitHub connection the scan asks
            you to connect your account first.
          </li>
          <li>
            Your plan is checked before any GitHub call. A plan with no GitHub
            review of its own, once its free trial is used and no credits are
            left, is refused here and spends nothing. A plan whose window is
            used up goes on: the pattern scan still runs, and the AI review does
            not.
          </li>
          <li>
            If AI is switched off in <DocsUiPath to="profile.ai" />, the AI
            review is not started or charged and no file is sent to a model. A
            paid plan still gets the pattern scan. On the free plan the repo
            scan is its AI review, so it is refused instead.
          </li>
          <li>
            The repo&apos;s default branch is resolved (a ref you type overrides
            it) and its file tree is read, filtered to scannable files and
            capped.
          </li>
          <li>
            The files&apos; sizes plan the AI review&apos;s batches up to the
            per-run ceiling, and the worst case is reserved from your allowance.
            Nothing is refused for size: a file over the ceiling on its own is
            skipped and listed, and the AI review stops at the batch that would
            cross the ceiling or the allowance, and the result says how far it
            got. The one exception is the free plan: when no file in the repo
            fits one batch there is nothing for its trial or its credits to pay
            for, so the scan is refused with nothing spent.
          </li>
          <li>
            File contents are fetched, the secret scan and AI review run, CVSS
            scores are attached, and the combined result is saved to history
            (private).
          </li>
        </ol>

        <DocsSubSection id="file-selection" title="File selection">
          <p>
            Filtering happens on the file list alone, before any content is
            fetched. Directories like <InlineCode>node_modules</InlineCode>,{" "}
            <InlineCode>vendor</InlineCode>, <InlineCode>dist</InlineCode>,{" "}
            <InlineCode>build</InlineCode>, <InlineCode>.next</InlineCode>,{" "}
            <InlineCode>target</InlineCode>, and <InlineCode>venv</InlineCode>{" "}
            are skipped, as are binary-looking extensions (images, fonts,
            archives, compiled artifacts) and, deliberately,{" "}
            <InlineCode>.lock</InlineCode> and <InlineCode>.map</InlineCode>{" "}
            files and the lockfiles <InlineCode>package-lock.json</InlineCode>,{" "}
            <InlineCode>pnpm-lock.yaml</InlineCode> and{" "}
            <InlineCode>npm-shrinkwrap.json</InlineCode>. A monorepo&apos;s{" "}
            <InlineCode>packages/</InlineCode> directory is reviewed; a NuGet
            package restored into it, found by its{" "}
            <InlineCode>.nupkg</InlineCode>, is skipped like vendored code.
            Anything not recognized as binary is fetched and only then
            size-checked, so an unusual-but-valid text extension is not silently
            dropped.
          </p>
          <p>
            Three caps bound cost and abuse. An admin can retune them in
            settings; they ship at:
          </p>
          <DocsTable
            caption="GitHub repo scan file caps"
            columns={[
              { key: "cap", header: "Cap" },
              { key: "value", header: "Default" },
            ]}
            data={[
              {
                cap: "Files per scan",
                value: CONFIG_GITHUB_REVIEW_MAX_FILES.toLocaleString(),
              },
              {
                cap: "Total content bytes",
                value: CONFIG_GITHUB_REVIEW_MAX_TOTAL_BYTES.toLocaleString(),
              },
              {
                cap: "Per-file bytes",
                value: CONFIG_GITHUB_REVIEW_MAX_FILE_BYTES.toLocaleString(),
              },
            ]}
          />
          <p>
            When a cap cuts the list short, the scan still runs on what fit and
            the result counts the files left out. It counts separately the ones
            the directory, lockfile and extension rules dropped, and it says so
            when GitHub listed only part of the repo, so files past that point
            were never seen.
          </p>
        </DocsSubSection>

        <DocsSubSection id="secret-scanning" title="Secret scanning">
          <p>
            The secret pass runs every detector from the URL scanner&apos;s
            secrets-extended check set against each file&apos;s raw text. Those
            detectors already ignore the URL and headers and only read the body,
            so they run unmodified against source. Findings come back with
            confidence <InlineCode>70</InlineCode>, detection method{" "}
            <InlineCode>Source file pattern matching</InlineCode>, and a file
            name instead of a URL.
          </p>
          <DocsCallout variant="info" title=".env files are not auto-cleared">
            <p>
              A committed <InlineCode>.env</InlineCode> or{" "}
              <InlineCode>.env.example</InlineCode> is not skipped by filename.
              Instead, obvious placeholder values on{" "}
              <InlineCode>KEY=VALUE</InlineCode> lines (
              <InlineCode>your_key_here</InlineCode>,{" "}
              <InlineCode>changeme</InlineCode>,{" "}
              <InlineCode>postgres://user:password@localhost/db</InlineCode>,
              and similar) are redacted before the detectors see them. A
              real-looking value on the same line still fires. Detection follows
              the shape of the value, not the filename.
            </p>
          </DocsCallout>
          <p>
            Line numbers are not populated on secret findings: the shared
            detectors return an evidence string, not a match position.
          </p>
        </DocsSubSection>

        <DocsSubSection id="ai-review" title="AI code review">
          <p>
            The AI pass batches file contents and prompts a model to find{" "}
            <em>new</em> issues the pattern scan would miss: hardcoded secrets,
            injection (SQL, command, path traversal, XSS, SSRF), insecure
            cryptography, authentication/authorization logic flaws, and unsafe
            deserialization. The prompt tells the model this can be any kind of
            project, so it does not report missing HTTP headers or cookie flags
            that only make sense for a live web server.
          </p>
          <p>
            Whether the repo is public or private is part of the prompt: a
            hardcoded secret in a public repo is treated as already compromised
            and needing rotation now, while the same secret in a private repo is
            a real risk that is not yet publicly disclosed. Findings come back
            with category <InlineCode>code</InlineCode>, detection method{" "}
            <InlineCode>AI code review</InlineCode>, and the confidence the
            model reported for that specific finding, from 0 to 100. Anything
            under <InlineCode>60</InlineCode> is dropped rather than shown, so
            what you see is 60 to 100 and worth sorting on.{" "}
            <InlineCode>60</InlineCode> is also what a finding scores when the
            model omits the field. Only findings naming a file the scan actually
            sent are kept.
          </p>
          <p>
            It is the model&apos;s own judgement, so two runs over the same
            commit can differ. Check a finding against the code, or run{" "}
            <Link href="/docs/ai#verify" className={LINK}>
              Verify with AI
            </Link>{" "}
            on it for a second look. How AI features are gated and switched off
            is on{" "}
            <Link href="/docs/ai" className={LINK}>
              AI Features
            </Link>
            .
          </p>
          <DocsCallout variant="warning" title="No AI endpoint, no AI findings">
            <p>
              If no AI provider is resolved (the server has none configured and
              you have not connected your own key), the AI pass is skipped
              cleanly: the secret findings still return and the result says the
              AI review was skipped. AI calls resolve your own configured
              endpoint first and fall back to {APP_NAME}
              &apos;s server endpoint.
            </p>
          </DocsCallout>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="connect" title="Connecting GitHub">
        <p>
          In the app this is <strong>Grant repo access</strong> on{" "}
          <DocsUiPath to="profile.developer.github" />. It starts an OAuth flow
          for an already-logged-in user. There is no sign-in variant: this
          always connects an account to an existing session.
        </p>
        <DocsSubSection title="OAuth scope">
          <p>
            The connect flow requests the <InlineCode>repo</InlineCode> scope
            (read and write to public and private repositories). Classic GitHub
            OAuth Apps have no scope that grants read-only access to private
            repository contents, and <InlineCode>public_repo</InlineCode> would
            silently exclude private repos from listing and scanning entirely.
            The scan itself only ever reads. The one write the token is used for
            is filing an issue, and only when you explicitly ask for it.
          </p>
        </DocsSubSection>
        <DocsSubSection title="Token storage">
          <p>
            The access token is encrypted at rest with the same AES-256-GCM
            scheme used for API keys and Discord tokens, and never shown again
            by the app. Reconnecting rotates the token and records whatever
            scope GitHub actually granted. On a self-hosted instance the
            operator has to configure the GitHub OAuth app first, or connecting
            fails; that setup is under{" "}
            <Link href="/docs/config#google-github" className={LINK}>
              GitHub sign-in
            </Link>
            .
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="budgets" title="Credits and token budgets">
        <p>
          The AI review pass costs real tokens, so it is metered per plan. The
          budget is measured in AI tokens, not a run count, because one large
          repo can burn as many tokens as hundreds of small ones. Usage resets
          on a fixed {CONFIG_AI_USAGE_WINDOW_HOURS}-hour window, like the rest
          of {APP_NAME}&apos;s AI features, and is tracked separately from AI
          chat and finding verification. The plans side by side are on{" "}
          <Link href="/docs/billing#plans" className={LINK}>
            Plans and Billing
          </Link>
          .
        </p>
        <DocsTable
          caption="Repo-review tokens per window, by plan"
          columns={[
            { key: "plan", header: "Plan" },
            {
              key: "budget",
              header: `Tokens per ${CONFIG_AI_USAGE_WINDOW_HOURS}h window`,
            },
            { key: "notes", header: "Notes", className: "w-full" },
          ]}
          data={[
            {
              plan: "Free",
              budget:
                CONFIG_BILLING_FREE_GITHUB_REVIEW_TOKENS_PER_WINDOW.toLocaleString(),
              notes: `No standing budget, but one trial review every ${CONFIG_GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS} hours so you can see the feature.`,
            },
            {
              plan: "Pro",
              budget:
                CONFIG_BILLING_PRO_GITHUB_REVIEW_TOKENS_PER_WINDOW.toLocaleString(),
              notes:
                "Enough for a few small-to-medium repos per window. Staff callers resolve to this cap.",
            },
            {
              plan: "Team",
              budget:
                CONFIG_BILLING_TEAM_GITHUB_REVIEW_TOKENS_PER_WINDOW.toLocaleString(),
              notes: "Room for large repos, or several in one window.",
            },
            {
              plan: "Business",
              budget:
                CONFIG_BILLING_BUSINESS_GITHUB_REVIEW_TOKENS_PER_WINDOW.toLocaleString(),
              notes:
                "Never unlimited: AI runs on subsidized provider capacity.",
            },
          ]}
        />
        <DocsCallout variant="info" title="Bring your own AI key">
          <p>
            Connect your own AI provider key in <DocsUiPath to="profile.ai" />{" "}
            and the per-window cap is bypassed entirely, because those calls
            cost {APP_NAME} nothing. The per-run ceiling below still applies.
          </p>
        </DocsCallout>
        <DocsSubSection title="Per-run ceiling">
          <p>
            Independent of plan and of whose AI key is used, a ceiling of{" "}
            {CONFIG_GITHUB_REVIEW_MAX_TOKENS_PER_RUN.toLocaleString()} tokens
            (the default) bounds the input one run sends. The count is
            conservative on purpose: one token per byte of the prompt sent, line
            numbers and file headers included, so the default admits about{" "}
            {Math.round(CONFIG_GITHUB_REVIEW_MAX_TOKENS_PER_RUN / 1000)} KB of
            code per run, though a provider usually bills that much code as far
            fewer tokens. The AI review stops at the batch that would cross it
            and the result says how far it got. A file over the ceiling on its
            own is skipped and listed while the review carries on with the rest.
            The pattern-based secret scan still checks every file, and the
            coverage is saved with the scan, so reopening it from the
            repo&apos;s history shows the same notice.
          </p>
          <p>
            To AI-review more of a large repo in one run, an admin raises the
            GitHub review per-run token ceiling in{" "}
            <DocsUiPath to="admin.settings" /> (the AI group). It is a runtime
            setting, so the next scan uses it without a redeploy.
          </p>
        </DocsSubSection>
        <DocsSubSection title="Buying credits">
          <p>
            When billing is on, a one-time top-up at{" "}
            <InlineCode>/github-credits</InlineCode> adds to a purchased balance
            that never expires and is spent only after the window allowance runs
            out. Credits and the plan window are separate balances. How credits
            work across all three kinds is on{" "}
            <Link href="/docs/billing#credits" className={LINK}>
              Plans and Billing
            </Link>
            . Tiers:
          </p>
          <DocsTable
            caption="One-time GitHub review credit tiers"
            columns={[
              { key: "price", header: "Price" },
              { key: "tokens", header: "Tokens" },
              { key: "rate", header: "Tokens per dollar" },
            ]}
            data={GITHUB_CREDIT_TIERS.map((tier) => {
              const dollars = tier.priceInCents / 100;
              return {
                price: `$${dollars.toFixed(0)}`,
                tokens: tier.tokens.toLocaleString(),
                rate: Math.round(tier.tokens / dollars).toLocaleString(),
              };
            })}
          />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="filing-issues" title="Filing findings as an issue">
        <p>
          In the app, open a saved URL scan, choose{" "}
          <strong>File as GitHub issue</strong> from its actions menu, enter the
          repo and press <strong>Create issue</strong>. The menu item appears
          once GitHub is connected. A repo scan has the same{" "}
          <strong>File as GitHub issue</strong> button above its findings on the
          repo&apos;s page, with the scanned repo filled in.
        </p>
        <p>
          Filing is owner-initiated only: you must own the scan (a teammate who
          can view it cannot file it), and you must have a GitHub connection.
          The scan can be any scan you own, a URL scan as much as a repo scan,
          so this doubles as a way to open a tracked issue from any {APP_NAME}{" "}
          result. If you track fixes in {APP_NAME} instead, see{" "}
          <Link href="/docs/triage" className={LINK}>
            Fixing and tracking findings
          </Link>
          .
        </p>
        <p>
          Filing an issue is a Pro feature. It stays on for every plan until the
          plan-changes date on{" "}
          <Link href="/docs/billing#plan-changes" className={LINK}>
            Plans and Billing
          </Link>
          , and is never gated on a self-hosted instance with billing off.
        </p>
        <DocsSubSection title="What the issue contains">
          <ul>
            <li>
              Title:{" "}
              <InlineCode>
                [{APP_NAME}] Security findings for &lt;host&gt; (&lt;count&gt;)
              </InlineCode>
              .
            </li>
            <li>
              A one-line summary, a severity breakdown (critical, high, medium,
              low, info), and the findings listed by severity, up to 50, each as{" "}
              <InlineCode>[SEVERITY] title</InlineCode>. Beyond 50 it appends an{" "}
              &ldquo;and N more&rdquo; line.
            </li>
            <li>
              A footer crediting {APP_NAME} and, for public URL scans, a link to
              the host report. Repo scans and private scans carry no report
              link.
            </li>
            <li>
              Labels <InlineCode>security</InlineCode> and{" "}
              <InlineCode>vulnradar</InlineCode>.
            </li>
          </ul>
          <p>
            On success you get the created issue&apos;s link. If the token lacks
            write access or the repo has issues disabled, the app says so and
            points at those two causes. If GitHub does not answer in time, the
            issue may still have been created, so check the repo before filing
            again.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="privacy" title="Privacy and limits">
        <ul>
          <li>
            <strong className="text-foreground">
              Repo scans save private.
            </strong>{" "}
            A repo scan is saved private, unlike a URL scan, which defaults to
            public. Findings here can quote actual lines of private source,
            including the secrets the scan exists to find, so a share link is
            never one click away by default. Who can see what elsewhere is on{" "}
            <Link href="/docs/sharing#who-can-see" className={LINK}>
              Sharing and public pages
            </Link>
            .
          </li>
          <li>
            <strong className="text-foreground">
              Separate history from URL scans.
            </strong>{" "}
            Repo scans are listed on the repo&apos;s page under Repos, not in
            History. Both respect your plan&apos;s retention window.
          </li>
          <li>
            <strong className="text-foreground">Token never exposed.</strong>{" "}
            The stored token is encrypted at rest and shown nowhere.
          </li>
          <li>
            <strong className="text-foreground">
              GitHub calls target a fixed host.
            </strong>{" "}
            Every request goes to <InlineCode>api.github.com</InlineCode>, never
            a user-supplied host, so these calls are not routed through the
            scanner&apos;s SSRF guard, which exists to stop a user pointing the
            scanner at an internal address.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="endpoints" title="API endpoints">
        <InternalOnlyNote />
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/triage",
              label: "Fixing and tracking findings",
              reason: "Track each finding from open to fixed.",
            },
            {
              href: "/docs/ai",
              label: "AI Features",
              reason: "Verify a finding with AI, and what the AI features see.",
            },
            {
              href: "/docs/billing",
              label: "Plans and Billing",
              reason: "Plan limits and how credits are spent.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
