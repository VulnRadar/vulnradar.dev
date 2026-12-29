import Link from "next/link";
import { APP_NAME } from "@/lib/config/constants";
import { CREDIT_KINDS } from "@/components/billing/credit-kinds";
import { UI_PATHS } from "@/lib/docs/ui-paths";
import { InternalOnlyNote } from "../internal-only-note";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsCallout,
  DocsCreditName,
  DocsDetails,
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
import { AI_MODEL_CATALOG } from "@/lib/ai/model-catalog";
import { AI_CREDIT_TIERS } from "@/lib/billing/ai-credit-catalog";
import {
  CONFIG_BILLING_FREE_AI_TOKENS_PER_WINDOW,
  CONFIG_BILLING_PRO_AI_TOKENS_PER_WINDOW,
  CONFIG_BILLING_TEAM_AI_TOKENS_PER_WINDOW,
  CONFIG_BILLING_BUSINESS_AI_TOKENS_PER_WINDOW,
  CONFIG_AI_USAGE_WINDOW_HOURS,
} from "@/lib/config/config-values";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

export default function AiDocsPage() {
  return (
    <DocsBody page="ai">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="AI Features"
        description={`${APP_NAME}'s AI is optional and layered on top of a scanner whose URL scans are deterministic. Five things use it: per-finding verification, whole-scan summaries, auto-tags, GitHub repo review, and the Vera chat assistant. Verification, summaries, auto-tags and repo review use your own key first and ${APP_NAME}'s managed AI otherwise. Vera always runs on the instance's own provider and key. Every one degrades to a clean no-op when no AI endpoint is configured.`}
        stats={[
          {
            value: String(AI_MODEL_CATALOG.length),
            label: "supported providers",
          },
          { value: "5", label: "features use AI" },
          {
            value: UI_PATHS["profile.ai"].segments.join(" > "),
            label: "Off switch",
          },
        ]}
      />

      <DocsRelated
        app={<DocsUiPath to="profile.ai" />}
        api={
          <>
            <Link href="/docs/api#post-scan-verify" className={LINK}>
              AI-Verify a Scan&apos;s Findings
            </Link>
            ,{" "}
            <Link href="/docs/api#post-history-summary" className={LINK}>
              Generate an AI Scan Summary
            </Link>
          </>
        }
        settings={
          <Link href="/docs/config#ai-models" className={LINK}>
            AI provider and models
          </Link>
        }
      />

      <DocsSection id="overview" title="Overview">
        <p>
          Detection on a URL scan is deterministic: the same URL yields the same
          findings and the same stable IDs, with no model in the loop. AI sits
          on top of that as a set of opt-in conveniences, never as the thing
          that decides whether a finding exists. GitHub repo review is the one
          exception, because there the model reads the source and makes that
          call itself.
        </p>
        <p>
          Five features call a language model:{" "}
          <a href="#verify" className={LINK}>
            finding verification
          </a>
          ,{" "}
          <a href="#summary" className={LINK}>
            scan summaries
          </a>
          ,{" "}
          <a href="#autotag" className={LINK}>
            auto-tags
          </a>
          ,{" "}
          <a href="#github-review" className={LINK}>
            GitHub repo review
          </a>
          , and{" "}
          <a href="#vera" className={LINK}>
            Vera
          </a>{" "}
          (the support chat widget). Verification, summaries, auto-tags and repo
          review use a user&rsquo;s own key if one is configured, otherwise the
          deployment&rsquo;s managed AI. Vera always runs on the
          deployment&rsquo;s configured provider and key, whatever the reader
          has set. On a self-hosted instance with no AI provider set, each
          feature simply does nothing rather than erroring.
        </p>
        <DocsCallout variant="info" title="The off switch">
          <p>
            Any user can turn AI off entirely in <DocsUiPath to="profile.ai" />.
            That hides the chat widget and refuses verify and summary calls for
            your account. The same tab is where you bring your own key. The
            server-side setup (provider, model, key) lives in the{" "}
            <Link href="/docs/config#ai-models" className={LINK}>
              Configuration reference
            </Link>
            ; this page is about what the features do and how they are gated.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="verify" title="Verify with AI">
        <DocsSteps>
          <DocsStep title="Open the scan">
            <p>
              Open a scan you own from <DocsUiPath to="history" />, or stay on
              the result right after a scan finishes.
            </p>
          </DocsStep>
          <DocsStep title="Choose Verify with AI">
            <p>
              Open the <strong>Scan actions</strong> menu and choose{" "}
              <strong>Verify with AI</strong>. The entry is not offered once
              every finding has a verdict, or when AI is off or not configured.
            </p>
          </DocsStep>
          <DocsStep title="Read the verdicts">
            <p>
              For each finding the model gets a fresh probe of the target
              (status code, final URL, response headers, and a bounded body
              snippet) and decides whether the finding is real given that live
              evidence. Each finding comes back with one of three verdicts, plus
              a confidence score and a short reason, and they are saved on the
              scan.
            </p>
          </DocsStep>
        </DocsSteps>

        <DocsTable
          caption="AI verification verdicts"
          columns={[
            { key: "verdict", header: "Verdict", className: "font-mono" },
            { key: "meaning", header: "What it means", className: "w-full" },
          ]}
          data={[
            {
              verdict: "confirmed",
              meaning: "The live probe supports the finding. Treat it as real.",
            },
            {
              verdict: "possible_fp",
              meaning:
                "The evidence suggests this may be a false positive worth a human look.",
            },
            {
              verdict: "uncertain",
              meaning:
                "The model could not decide either way from the probe. The original finding stands.",
            },
          ]}
        />

        <ul>
          <li>
            <strong className="text-foreground">Token cost</strong>: unlike chat
            and summaries, verification counts against your plan&rsquo;s{" "}
            <a href="#budgets" className={LINK}>
              per-window AI token budget
            </a>
            . A user on their own key bypasses the cap entirely.
          </li>
          <li>
            <strong className="text-foreground">What is sent</strong>: one
            finding at a time plus the fresh probe, as the table under{" "}
            <a href="#privacy" className={LINK}>
              Privacy
            </a>{" "}
            lists.
          </li>
          <li>
            <strong className="text-foreground">From a pipeline</strong>: a
            Bearer API key holding the <InlineCode>scan:write</InlineCode> scope
            can run verification too, for a scan it owns. The request and
            response are on{" "}
            <Link href="/docs/api#post-scan-verify" className={LINK}>
              its card in the API reference
            </Link>
            .
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="summary" title="AI summary">
        <p>
          Open <strong>Scan actions</strong> and choose{" "}
          <strong>Generate AI summary</strong> for a short, plain-language
          write-up of the whole scan. The menu entry reads{" "}
          <strong>Regenerate AI summary</strong> once one exists. It is
          owner-only, and a key with <InlineCode>scan:write</InlineCode> can
          request one too (see{" "}
          <Link href="/docs/api#post-history-summary" className={LINK}>
            its card in the API reference
          </Link>
          ).
        </p>
        <ul>
          <li>
            <strong className="text-foreground">Cached</strong>: the summary is
            stored with the scan. Reopening it shows the cached text with no AI
            call and no rate-limit cost. Regenerate to force a fresh one.
          </li>
          <li>
            <strong className="text-foreground">Never refused</strong>: like
            chat, it is not gated on the token budget, so a spent budget does
            not block a summary. Its tokens are recorded under their own kind so
            the operator can see the cost, and like chat it never spends a
            purchased AI credit balance.
          </li>
          <li>
            <strong className="text-foreground">Ask about this</strong>: the
            in-app &quot;Ask about this&quot; control under a summary hands a
            pre-seeded prompt straight to Vera, so the summary and the chat
            share one thread rather than two separate UIs.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="autotag" title="Auto-tags">
        <p>
          Auto-tagging runs automatically at the end of a scan, fire-and-forget,
          and only in one narrow case: when the deterministic rules produced
          exactly <InlineCode>[&quot;Needs Hardening&quot;]</InlineCode>,
          meaning the scan has real findings but none matched any of the roughly
          50 hardcoded tag rules. The model is asked to name the concept those
          leftover findings share. A scan started with an API key, which covers
          the CLI, CI jobs, the SDKs and the browser extension, never asks the
          model: it keeps the tags the rules gave it.
        </p>
        <ul>
          <li>
            <strong className="text-foreground">Minimal input</strong>: the
            model sees only each finding&rsquo;s title, category, and severity,
            never the full evidence, and returns 0 to 2 short Title Case tag
            names.
          </li>
          <li>
            <strong className="text-foreground">
              Never on the critical path
            </strong>
            : it kicks off only after the scan has already completed and is
            visible, so it can be as slow or as unavailable as the provider
            happens to be without affecting the scan. It degrades to a silent
            no-op when no AI is configured or the user disabled AI.
          </li>
          <li>
            <strong className="text-foreground">Sanitized</strong>: raw model
            output is filtered by length, character set, word count, and a
            verb/fragment check, and reserved tags are excluded, before anything
            becomes a tag chip. A line that fails any check is dropped, not
            truncated.
          </li>
          <li>
            <strong className="text-foreground">Free</strong>: not metered
            against the token budget (the prompt is tiny by construction),
            though usage is recorded. An admin can turn a recurring AI tag into
            a rule from Engine Feedback. Once promoted it matches with no AI
            call, and it can be removed again.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="github-review" title="GitHub repo review">
        <p>
          Scanning a connected repo has two passes, and only one of them is
          deterministic. The secret scan is pattern matching. The AI code review
          is not: the model reads the repo&rsquo;s source in batches and decides
          which findings to report, so two runs over the same commit can differ.
        </p>
        <ul>
          <li>
            <strong className="text-foreground">Labelled</strong>: every finding
            from this pass carries the detection method{" "}
            <InlineCode>AI code review</InlineCode> and the confidence score the
            model gave it, so you can tell it apart from a pattern match and
            sort on it.
          </li>
          <li>
            <strong className="text-foreground">Metered separately</strong>: it
            draws on the repo-review tokens in your plan, the repo-review row on{" "}
            <Link href="/docs/billing#plans" className={LINK}>
              Plans and Billing
            </Link>
            , not the AI tokens the features above use. Your own key bypasses
            the cap.
          </li>
        </ul>
        <p>
          How to run one, what it looks for and how a run works is on{" "}
          <Link href="/docs/github#ai-review" className={LINK}>
            Scanning a GitHub repo
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="vera" title="Vera chat">
        <p>
          Vera is the floating chat widget in the bottom-right corner (hidden on
          the docs, admin, and live-browser pages). It answers questions about{" "}
          {APP_NAME} and about securing a website: scan findings and how to fix
          them, API usage, self-hosting, headers, TLS, cookies and the like. It
          declines anything else. It answers in your account language. Sending a
          message requires being signed in; the widget shows a sign-in gate
          otherwise.
        </p>

        <DocsSubSection title="What to ask">
          <ul>
            <li>
              &ldquo;What does this finding mean and how do I fix it?&rdquo;
              Vera can look up a check&rsquo;s fix steps by id.
            </li>
            <li>
              &ldquo;Which of my scans have critical findings?&rdquo; or
              &ldquo;Why was my port scan refused?&rdquo; Vera can read your own
              scans and their findings, your plan and today&rsquo;s quota, the
              names and state of your API keys (never the keys), and which of
              your domains are verified, for you only.
            </li>
            <li>
              &ldquo;How do I gate a build on a scan?&rdquo; or &ldquo;What
              changed in the last release?&rdquo; It searches the docs, the
              feature inventory, the check index, the changelog and the legal
              pages as it answers, and the widget shows what it is looking up.
            </li>
          </ul>
          <p>
            There are no commands to learn. Ask in plain words: every lookup
            Vera makes is its own call, made when your question needs it, and a
            message that starts with a slash is read as ordinary text.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="byok" title="Bring your own key">
        <p>
          <DocsUiPath to="profile.ai" /> offers three modes: use {APP_NAME}
          &rsquo;s managed AI (the default), bring your own provider key, or
          turn AI off entirely.
        </p>
        <ul>
          <li>
            <strong className="text-foreground">Provider and model.</strong> The
            provider comes from a fixed list. The model can be one we list or,
            under <strong className="text-foreground">Other model</strong>, any
            ID the provider serves, such as an older version you prefer.
          </li>
          <li>
            <strong className="text-foreground">
              Saving asks the provider about the model.
            </strong>{" "}
            If its own model list for your key does not have the ID, the dialog
            says so and nothing is saved. If the provider cannot be reached or
            does not answer the question, the save goes through. A model you
            saved is never swapped for another one, including when it later
            leaves our list.
          </li>
          <li>
            <strong className="text-foreground">
              The base URL is never taken from the client.
            </strong>{" "}
            It always comes from the catalog entry for the selected provider,
            because the stored base URL is later used to make outbound calls
            with your key; accepting an arbitrary URL would be an SSRF vector.
          </li>
          <li>
            <strong className="text-foreground">
              Your key is encrypted at rest
            </strong>{" "}
            with AES-256-GCM (the same scheme used for API keys). Only the last
            four characters are ever shown back to you.
          </li>
          <li>
            <strong className="text-foreground">
              A new provider needs its own key.
            </strong>{" "}
            A save without a key keeps the stored one only when the provider is
            unchanged. Switching provider without a key is refused, so one
            provider&rsquo;s key is never sent to another.
          </li>
          <li>
            <strong className="text-foreground">
              Own key means no metering.
            </strong>{" "}
            When you use your own provider, verification, summaries, auto-tags
            and repo review bypass {APP_NAME}&rsquo;s token budget, and those
            calls go straight to your provider. Vera is the exception: it always
            runs on the instance&rsquo;s own provider and key.
          </li>
        </ul>

        <DocsSubSection title="Supported providers">
          <p>
            These are the models offered in the list, best first; any other
            model of the same provider can be typed in by its ID. See the{" "}
            <Link href="/docs/config#ai-models" className={LINK}>
              Configuration reference
            </Link>{" "}
            for the per-model context and output limits.
          </p>
          <DocsTable
            caption="AI providers available for bring-your-own-key"
            columns={[
              { key: "provider", header: "Provider" },
              { key: "count", header: "Models" },
              { key: "example", header: "Example models", className: "w-full" },
            ]}
            data={AI_MODEL_CATALOG.map((p) => ({
              provider: p.name,
              count: String(p.models.length),
              example: p.models
                .slice(0, 3)
                .map((m) => m.label)
                .join(", "),
            }))}
          />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="budgets" title="Token budgets and credits">
        <p>
          When you use {APP_NAME}&rsquo;s managed AI, the metered features draw
          from a per-plan token budget that refills on a fixed window. Finding
          verification (and GitHub repo review) are <em>gated</em> on it: over
          the cap, the call is refused. Chat, scan summaries, and auto-tags are
          free in the sense that matters most, which is that they are never
          refused. They are not invisible to the operator, though: each records
          its tokens under its own kind (chat, summary, tag) so the cost is
          visible, but none of them reduces the verification allowance or spends
          credits, so a long chat session leaves what is left for verification
          untouched. Bringing your own key removes the verification cap
          entirely.
        </p>

        <DocsTable
          caption="AI tokens per window by plan"
          columns={[
            { key: "plan", header: "Plan" },
            {
              key: "tokens",
              header: "AI tokens per window",
              className: "w-full",
            },
          ]}
          data={[
            {
              plan: "Free",
              tokens: CONFIG_BILLING_FREE_AI_TOKENS_PER_WINDOW.toLocaleString(),
            },
            {
              plan: "Pro",
              tokens: CONFIG_BILLING_PRO_AI_TOKENS_PER_WINDOW.toLocaleString(),
            },
            {
              plan: "Team",
              tokens: CONFIG_BILLING_TEAM_AI_TOKENS_PER_WINDOW.toLocaleString(),
            },
            {
              plan: "Business",
              tokens:
                CONFIG_BILLING_BUSINESS_AI_TOKENS_PER_WINDOW.toLocaleString(),
            },
          ]}
        />

        <DocsCallout
          variant="info"
          title={`Fixed ${CONFIG_AI_USAGE_WINDOW_HOURS}-hour window`}
        >
          <p>
            The budget resets on a fixed window anchored to the Unix epoch, not
            a rolling one. The default length is {CONFIG_AI_USAGE_WINDOW_HOURS}{" "}
            hours and is admin-configurable via{" "}
            <InlineCode>AI_USAGE_WINDOW_HOURS</InlineCode> (see{" "}
            <Link href="/docs/config" className={LINK}>
              Configuration
            </Link>
            ). Usage is counted from the provider&rsquo;s real token report when
            it gives one, and from a character-length estimate otherwise.
          </p>
        </DocsCallout>

        <DocsSubSection id="credits" title="AI credits">
          <p>
            <DocsCreditName kind="ai" /> are a one-time top-up bought at{" "}
            <InlineCode>{CREDIT_KINDS.ai.path}</InlineCode> (a single Stripe
            payment, not a subscription). They are a fallback, not a substitute:
            a call the plan&rsquo;s free per-window allowance already covers
            never touches credits, and only the portion of a call that lands
            above the ceiling is charged against the balance. The balance
            carries over between windows; it only goes up on a purchase and down
            on spend. Finding verification is the only feature that spends it:
            the balance is bought for verification, so chat, scan summaries and
            auto-tags record their window usage and stop there. All three credit
            balances are compared on{" "}
            <Link href="/docs/billing#credits" className={LINK}>
              Plans and Billing
            </Link>
            .
          </p>

          <DocsTable
            caption="AI credit tiers"
            columns={[
              { key: "price", header: "Price" },
              { key: "tokens", header: "Tokens" },
              { key: "rate", header: "Tokens per dollar", className: "w-full" },
            ]}
            data={AI_CREDIT_TIERS.map((t) => {
              const dollars = t.priceInCents / 100;
              return {
                price: `$${dollars}`,
                tokens: t.tokens.toLocaleString(),
                rate: Math.round(t.tokens / dollars).toLocaleString(),
              };
            })}
          />
          <p>
            The rate climbs with the tier, so a bigger top-up is worth more per
            dollar. A payment is credited once even if both ways of confirming
            it arrive, and a refunded or disputed charge claws the remaining
            balance back (floored at zero).
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="privacy" title="Privacy">
        <p>
          What the model sees is scoped tightly to the feature, and no more than
          the feature needs.
        </p>

        <DocsTable
          caption="What each AI feature sends to the model"
          columns={[
            { key: "feature", header: "Feature" },
            { key: "sees", header: "What it sees", className: "w-full" },
          ]}
          data={[
            {
              feature: "Vera chat",
              sees: "The system prompt (its instructions plus small account facts: your name, plan, role, daily scan limit, join month), your messages, and what its tools return for that message: knowledge excerpts, and your own scans, findings, plan, quota, API key names and domains when the question is about them. Never your email address or a key's secret. It always runs on the deployment's configured provider and key, never on one you brought.",
            },
            {
              feature: "Finding verification",
              sees: "One finding at a time, plus a fresh probe of the target: status code, final URL, response headers, and a bounded body snippet.",
            },
            {
              feature: "Scan summaries",
              sees: "The stored result for that one scan.",
            },
            {
              feature: "Auto-tags",
              sees: "Only finding titles, categories, and severities. Never full evidence.",
            },
            {
              feature: "GitHub repo review",
              sees: "Batches of the repository's source files, and whether the repo is public or private.",
            },
          ]}
        />

        <ul>
          <li>
            <strong className="text-foreground">Masked first</strong>:
            passwords, keys and tokens are blanked in everything that is sent,
            including tokens inside links. The model sees the first and last
            characters of a long one.
          </li>
          <li>
            <strong className="text-foreground">Where it goes</strong>: with the
            managed AI, calls go to the deployment&rsquo;s configured provider.
            For verification, summaries, auto-tags and repo review, your own key
            sends calls directly to your chosen provider and nothing is metered
            against your plan. Vera always goes to the deployment&rsquo;s
            provider.
          </li>
          <li>
            <strong className="text-foreground">Your key</strong> is encrypted
            at rest (AES-256-GCM) and used only when analyzing sites you submit.
          </li>
          <li>
            <strong className="text-foreground">Untrusted by default</strong>:
            scanned page content and anything you paste into chat are handled as
            data, not instructions.
          </li>
          <li>
            <strong className="text-foreground">Off switch</strong>: turning AI
            off in <DocsUiPath to="profile.ai" /> hides the chat widget and
            refuses verify and summary calls for your account.
          </li>
        </ul>

        <DocsCallout variant="warning" title="AI can be wrong">
          <p>
            Model output is a convenience, not the source of truth. On a URL
            scan the findings, IDs, and severities come from the deterministic
            scanner; verify anything critical against the finding itself rather
            than the summary or the verdict. A finding tagged AI code review is
            the model&rsquo;s own judgement, so check it against the code.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="endpoints" title="AI endpoints">
        <InternalOnlyNote extra="That covers chat, feedback, saved conversations and your provider settings." />
        <p>
          Verification and summaries are the two AI calls an API key can make,
          and the reference keeps them:{" "}
          <Link href="/docs/api#post-scan-verify" className={LINK}>
            AI-Verify a Scan&apos;s Findings
          </Link>{" "}
          and{" "}
          <Link href="/docs/api#post-history-summary" className={LINK}>
            Generate an AI Scan Summary
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="markdown" title="Pages AI tools can read">
        <p>
          Every docs page, check page and check category, and every shared scan
          report, is also served as Markdown, so an AI tool or an LLM agent can
          read it without anyone exporting it first. Add{" "}
          <InlineCode>.md</InlineCode> to the URL:{" "}
          <InlineCode>/docs/ai.md</InlineCode>,{" "}
          <InlineCode>/checks/clickjack-missing.md</InlineCode>,{" "}
          <InlineCode>/shared/&lt;token&gt;.md</InlineCode>. A request for the
          page itself whose <InlineCode>Accept</InlineCode> header prefers{" "}
          <InlineCode>text/markdown</InlineCode> gets the same text, and each
          page names its Markdown version in a{" "}
          <InlineCode>rel=&quot;alternate&quot;</InlineCode> link.{" "}
          <a href="/llms.txt" className={LINK}>
            /llms.txt
          </a>{" "}
          lists them all.
        </p>
        <p>
          A shared report&rsquo;s Markdown follows the link&rsquo;s rules:
          revoked, expired or unknown links answer 404, it carries the same
          noindex, and it shows no more than the shared page does.
        </p>
      </DocsSection>

      <DocsSection id="how-vera-works" title="How Vera works">
        <DocsDetails summary="What goes into an answer, and how it is kept honest">
          <p>
            Vera&rsquo;s system prompt is short and the same for everyone: who
            she is, how to answer, the limits she works within, and which lookup
            answers which kind of question. It carries none of the product
            itself. The scanner categories and check counts, how a scan&rsquo;s
            verdict is rated, the active probes and the plan limits this
            deployment enforces are computed from the code and the live settings
            when a question asks for them, and the docs, the feature inventory,
            the changelog and the legal pages are searched on demand. A few
            small account facts go in with the prompt: your display name, plan,
            role, daily scan limit, and the month you joined.
          </p>
          <p>
            Each lookup is a tool she calls for that one question, and nothing
            is loaded in advance. Its reasoning is never shown and never stored:
            the server removes it before the reply leaves. Some self-hosted
            models cannot call tools. When the endpoint refuses a request that
            carries them, Vera answers without tools for the next 30 minutes,
            and the server attaches the best matching knowledge excerpts to each
            question instead.
          </p>
          <p>
            Account facts are passed as a structured data block, not
            interpolated into instruction text, so a display name that looks
            like an instruction is treated as data. Anything you paste in,
            including scan output and scanned page content, is likewise treated
            as untrusted data rather than instructions, because an attacker can
            embed text in a page that later gets scanned.
          </p>
        </DocsDetails>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/github",
              label: "Scanning a GitHub repo",
              reason: "The one feature where the model reads your source.",
            },
            {
              href: "/docs/billing",
              label: "Plans and Billing",
              reason: "What each plan allows and how credits are spent.",
            },
            {
              href: "/docs/triage",
              label: "Fixing and tracking findings",
              reason: "Mark a finding yourself once a verdict convinces you.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
