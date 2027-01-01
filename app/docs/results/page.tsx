import Link from "next/link";

import { APP_NAME, ROUTES } from "@/lib/config/constants";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsSection,
  DocsSubSection,
  DocsTable,
  InlineCode,
} from "@/components/docs";
import {
  EXPLOITABLE_EXAMPLE,
  FIXED_EXAMPLE,
  HARDENING_EXAMPLE,
  SEVERITY_ROWS,
  VERDICT_ORDER,
  VERDICT_THRESHOLDS,
  VERDICT_TONE,
  VERDICT_WORD,
  WORKED_EXAMPLE,
  gradeRuleRows,
  scenarioRows,
  scoreOf,
} from "./results-data";
import {
  FACTOR_NUMBERS,
  LABEL_ORDER,
  SCORE_RANGE,
  UNSURE_CONFIDENCE,
  UNSURE_EXAMPLE,
  evidenceRows,
  labelRange,
  labelWeight,
} from "./confidence-data";
import { targetTypeRows } from "./target-type-data";
import { apiLetterRows, apiQualityRows } from "./api-quality-data";
import {
  CAPPED_GRADE,
  MIN_CHECKED_ITEMS,
} from "@/lib/scanner/api-quality/grade";
import {
  MAX_MATCHED_OPERATIONS,
  OPENAPI_WELL_KNOWN_PATHS,
} from "@/lib/scanner/api-quality/openapi-match";
import { LEGACY_UMBRELLA_PROBE_IDS } from "@/lib/scanner/active-probe-catalog";
import { CLEARED_DAYS, YOUNG_DAYS } from "@/lib/scanner/scam/verdict";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/** A verdict as it is painted: its colour as a dot, then the word. */
function Verdict({ rating }: { rating: (typeof VERDICT_ORDER)[number] }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span
        aria-hidden="true"
        className={`h-2.5 w-2.5 rounded-full ${VERDICT_TONE[rating].dot}`}
      />
      {VERDICT_WORD[rating]}
    </span>
  );
}

const SEVERITY_MEANING: Record<string, { meaning: string; fixBy: string }> = {
  critical: {
    meaning: "An attacker can use this now, and the damage is large.",
    fixBy: "Before anything else.",
  },
  high: {
    meaning: "A serious weakness, or a likely route to a critical one.",
    fixBy: "This week.",
  },
  medium: {
    meaning: "Real but bounded: it needs a second condition to hurt you.",
    fixBy: "In the next round of normal work.",
  },
  low: {
    meaning: "A small gap or a missing precaution.",
    fixBy: "When you are next in that code or config.",
  },
  info: {
    meaning: "Something worth knowing about the site, not a fault.",
    fixBy: "No deadline.",
  },
};

export default function ResultsDocsPage() {
  const worked = scoreOf(WORKED_EXAMPLE);
  const fixed = scoreOf(FIXED_EXAMPLE);
  const unsure = scoreOf(UNSURE_EXAMPLE);

  return (
    <DocsBody page="results">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="How a scan is scored"
        description={`Every finding has a severity. ${APP_NAME} turns the whole set into a verdict (${VERDICT_ORDER.map((r) => VERDICT_WORD[r]).join(", ")}), a danger score from 0 to 10, and a letter grade from A+ to F.`}
      />

      <DocsSection id="model" title="The pieces">
        <DocsTable
          caption="Each number on a scan result, the question it answers, and what it is computed from"
          columns={[
            { key: "piece", header: "Piece" },
            { key: "question", header: "Question it answers" },
            { key: "from", header: "Computed from", className: "w-[40%]" },
          ]}
          data={[
            {
              piece: "Severity",
              question: "How bad is this one finding, if it is real?",
              from: "The check's catalogue entry. Fixed per check, never per scan.",
            },
            {
              piece: "Verdict",
              question: "Is there evidence the site can be attacked right now?",
              from: "Only the exploitable findings, plus a few hardening gaps in bulk.",
            },
            {
              piece: "Danger score",
              question: "How far into that verdict is this scan?",
              from: "The verdict, then every finding's severity and kind.",
            },
            {
              piece: "Grade",
              question: "The danger score as one letter.",
              from: "The danger score, which weighs each finding by confidence.",
            },
            {
              piece: "Confidence",
              question: "How sure is the scanner that this finding is real?",
              from: "What the finding stands on, and what people's verdicts on the check say.",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="severity" title="Severity">
        <p>
          Five levels, worst first. The level comes from the check&rsquo;s
          catalogue entry, so the same check reports the same severity on every
          site; what changes between sites is which checks fire. The fix-by
          column is a rule of thumb for planning, not something the scanner
          enforces.
        </p>
        <DocsTable
          caption="The five severity levels, what each means, and a rule of thumb for when to fix it"
          columns={[
            { key: "level", header: "Level" },
            { key: "meaning", header: "Meaning", className: "w-[45%]" },
            { key: "fixBy", header: "Fix it" },
          ]}
          data={SEVERITY_ROWS.map(({ severity, label }) => ({
            level: label,
            meaning: SEVERITY_MEANING[severity].meaning,
            fixBy: SEVERITY_MEANING[severity].fixBy,
          }))}
        />
        <p>
          Each finding also carries a CVSS 3.1 score. It is a representative
          score for that kind of finding, worked out from its severity, its
          category and how it was detected, and it always lands in the same band
          NVD uses for the severity. It is not a measurement of your
          site&rsquo;s exact configuration, so use it to sort, not to quote.
        </p>
      </DocsSection>

      <DocsSection id="exploitable" title="Exploitable and hardening">
        <p>
          The scanner sorts findings into two kinds by what they are, and
          severity does not decide it. An <strong>exploitable</strong> finding
          is evidence the site can be attacked: a{" "}
          <InlineCode>{EXPLOITABLE_EXAMPLE}</InlineCode>, credentials in a URL,
          a SQL injection. A <strong>hardening</strong> finding is a missing
          precaution: a <InlineCode>{HARDENING_EXAMPLE}</InlineCode> finding can
          be High and is still hardening.
        </p>
        <p>
          Only exploitable findings can make a site Exploitable. A finding that
          matches neither list counts as exploitable when it is Critical and as
          hardening when it is High, and is left out of the verdict otherwise.
          Info findings never count towards it.
        </p>
      </DocsSection>

      <DocsSection id="verdict" title="Verdict">
        <p>
          The verdict is the headline of a scan. It is read from the counts of
          exploitable and hardening findings against four bars. The bars are
          build-time constants, not admin settings: the scan page, the badge and
          the public lists all work the verdict out in the browser and on the
          server, and a bar that only one side knew would make them disagree.
        </p>
        <DocsTable
          caption="The three verdicts, the condition for each, and how each is shown"
          columns={[
            { key: "verdict", header: "Verdict" },
            { key: "when", header: "When", className: "w-[55%]" },
            { key: "colour", header: "Colour" },
          ]}
          data={[
            {
              verdict: <Verdict rating="unsafe" />,
              when: (
                <>
                  Critical exploitable findings reach{" "}
                  <InlineCode>
                    CONFIG_SAFETY_UNSAFE_CRITICAL_EXPLOIT_WEIGHT
                  </InlineCode>{" "}
                  ({VERDICT_THRESHOLDS.unsafeCritical}), or high exploitable
                  findings reach{" "}
                  <InlineCode>
                    CONFIG_SAFETY_UNSAFE_HIGH_EXPLOIT_WEIGHT
                  </InlineCode>{" "}
                  ({VERDICT_THRESHOLDS.unsafeHigh}).
                </>
              ),
              colour: VERDICT_TONE.unsafe.name,
            },
            {
              verdict: <Verdict rating="caution" />,
              when: (
                <>
                  Not Exploitable, and any of: a critical exploitable finding
                  below the Exploitable bar, a single high exploitable finding,
                  medium exploitable findings reaching{" "}
                  <InlineCode>
                    CONFIG_SAFETY_CAUTION_MEDIUM_EXPLOIT_WEIGHT
                  </InlineCode>{" "}
                  ({VERDICT_THRESHOLDS.cautionMedium}), or high or critical
                  hardening findings reaching{" "}
                  <InlineCode>
                    CONFIG_SAFETY_CAUTION_HIGH_HARDENING_WEIGHT
                  </InlineCode>{" "}
                  ({VERDICT_THRESHOLDS.cautionHighHardening}).
                </>
              ),
              colour: VERDICT_TONE.caution.name,
            },
            {
              verdict: <Verdict rating="safe" />,
              when: "Everything else, including a scan with many hardening gaps and nothing exploitable.",
              colour: VERDICT_TONE.safe.name,
            },
          ]}
        />
        <p>
          Lists and badges print the word in the first column; the stored value
          is <InlineCode>safe</InlineCode>, <InlineCode>caution</InlineCode> or{" "}
          <InlineCode>unsafe</InlineCode>. A scan with no findings at all reads
          &ldquo;Nothing found&rdquo; on the scan page rather than a verdict,
          and a scan that did not finish says so instead of calling the host
          clean.
        </p>
      </DocsSection>

      <DocsSection id="danger-score" title="Danger score">
        <p>
          The danger score runs from 0 to 10 and is always a whole number. The
          verdict picks a band and the findings pick the place inside it:
          exploitable findings count most, hardening gaps a fraction, everything
          else almost nothing, and each is weighed by how sure the scanner is of
          it (see Confidence below). That is why a Clean site with a long list
          of hardening gaps never reads 10 out of 10, and why an Exploitable one
          never reads as low as a clean one.
        </p>
        <p>
          The curve changed in 4.0, and again in 4.1, which stopped giving an A
          to a site with a high-severity finding the scanner is sure of, or to
          one that sends none of the four main security headers (CSP, HSTS,
          clickjacking protection and nosniff). A scan from before 4.0 keeps the
          score it was given on the old curve until it is scanned or recomputed
          again, and so does a 4.0 scan, so do not read scores from different
          curves against each other as if the site had changed. Since 4.3 the
          letter no longer comes from this score: rules decide it, as the next
          section sets out.
        </p>
        <DocsTable
          caption="Scans of different shapes and the verdict, score and grade each one produces"
          columns={[
            { key: "scan", header: "Scan" },
            { key: "verdict", header: "Verdict" },
            { key: "score", header: "Score" },
            { key: "grade", header: "Grade" },
          ]}
          data={scenarioRows().map((row) => ({
            scan: row.label,
            verdict: <Verdict rating={row.verdict} />,
            score: String(row.score),
            grade: row.grade,
          }))}
        />
        <p>
          Marking a finding as a false positive recomputes the score, the grade
          and the verdict without it, on your own copy of the scan. The finding
          stays in the list with its mark. What each mark changes is on{" "}
          <Link href="/docs/triage#false-positives" className={LINK}>
            Triage and remediation
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="grade" title="Grade">
        <p>
          Rules decide the grade, not the danger score. A site starts at F and
          climbs one grade each time every rule of the next grade holds, so the
          easiest rule it breaks sets the letter and the report names the rules
          that hold it back.
        </p>
        <DocsTable
          caption="Each rule, and the grade that needs it"
          columns={[
            { key: "grade", header: "Needed for" },
            { key: "rule", header: "Rule", className: "w-[30%]" },
            { key: "text", header: "What has to hold", className: "w-[55%]" },
          ]}
          data={gradeRuleRows()}
        />
        <p>
          Only a finding with high confidence breaks a rule. A scan that left
          out something that could change the letter, or that ran chosen
          categories only, gets no grade: a letter would claim more than was
          tested. The danger score beside it still counts everything that was
          found.
        </p>
      </DocsSection>

      <DocsSection id="confidence" title="Confidence">
        <p>
          Every finding carries a confidence score from {SCORE_RANGE.min} to{" "}
          {SCORE_RANGE.max}: how sure the scanner is that the finding is real.
          It is not how bad the finding is, which is its severity. The score
          starts from what the finding stands on, which is one of four kinds of
          evidence.
        </p>
        <DocsTable
          caption="The four kinds of evidence, where each starts, and one real example of each"
          columns={[
            { key: "kind", header: "Evidence" },
            { key: "start", header: "Starts at" },
            { key: "what", header: "What it is", className: "w-[35%]" },
            { key: "example", header: "Example" },
          ]}
          data={evidenceRows().map((row) => ({
            kind: row.evidenceClass,
            start: String(row.start),
            what: row.what,
            example: row.example,
          }))}
        />
        <p>
          A check can sit a little off its kind&rsquo;s start when it is
          stronger or weaker than the rest of its kind. The reasons are on the
          finding: each step is listed with what it added or took away, from up
          to five sources.
        </p>
        <DocsTable
          caption="The five sources of a finding's confidence and what each does to the number"
          columns={[
            { key: "source", header: "Source" },
            { key: "what", header: "What it does", className: "w-[60%]" },
            { key: "grade", header: "Read by the grade" },
          ]}
          data={[
            {
              source: "Evidence",
              what: "Where the finding starts, from the table above.",
              grade: "Yes",
            },
            {
              source: "History",
              what: `What people's verdicts on the check say across sites. A check people keep marking as a false positive is pulled down, never below ${FACTOR_NUMBERS.floor}, and one they keep confirming gains ${FACTOR_NUMBERS.historyRaise}.`,
              grade: "Yes",
            },
            {
              source: "Re-check",
              what: `A re-check that saw the finding again adds ${FACTOR_NUMBERS.recheck}.`,
              grade: "No",
            },
            {
              source: "AI",
              what: `Verify with AI adds up to ${FACTOR_NUMBERS.aiUp} when it confirms a finding and takes off up to ${FACTOR_NUMBERS.aiDown} when it thinks one is a false positive.`,
              grade: "No",
            },
            {
              source: "You",
              what: "Your own false-positive mark. It does not change the number, because it takes the finding out of the score altogether.",
              grade: "Not applicable",
            },
          ]}
        />
        <p>
          The score maps to three labels, and the label is what the grade reads.
        </p>
        <DocsTable
          caption="The three confidence labels, their scores, and how much each finding counts toward the danger score"
          columns={[
            { key: "label", header: "Label" },
            { key: "range", header: "Score" },
            { key: "weight", header: "Weight in the danger score" },
            { key: "verdict", header: "In the verdict", className: "w-[35%]" },
          ]}
          data={LABEL_ORDER.map((label) => ({
            label,
            range: labelRange(label),
            weight: labelWeight(label),
            verdict:
              label === "high"
                ? "Counts as what it is."
                : label === "medium"
                  ? "An exploitable finding counts as hardening."
                  : "Does not count.",
          }))}
        />
        <p>
          So a critical the scanner proved can make a site Exploitable, and a
          pattern that only looks like one cannot. A low-confidence finding is
          never hidden: it stays in the list and the exports and still weighs a
          little. Only your own false-positive mark takes a finding out of the
          score.
        </p>
        <p>
          The AI verdict and a re-check change the score shown on the finding
          and never the grade. The page the verifier reads, and the answer a
          re-check gets, are written by the site being scanned, so neither is
          allowed to lower that site&rsquo;s own rating. Other people&rsquo;s
          false-positive marks can lower the shown score too, but never the
          grade, so a few accounts cannot lift a site&rsquo;s rating. The grade
          reads the evidence source only.
        </p>
        <p>
          The scan as a whole has its own figure, returned as{" "}
          <InlineCode>engineConfidence</InlineCode>. It is the grade&rsquo;s
          confidence averaged across the findings, weighted by severity, and it
          drops when part of the scan could not finish (DNS records, the TLS and
          certificate checks, or the live page fetch), because a missing group
          of checks is not the same as a clean one. A low figure with a named
          incomplete group is usually a slow target, and running the scan again
          often clears it. See{" "}
          <Link href="/docs/troubleshooting#incomplete" className={LINK}>
            Partial results
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="ai" title="What Verify with AI changes">
        <p>
          Verify with AI re-reads a finding against live evidence and attaches a
          verdict (confirmed, possible false positive, or uncertain) with a
          reason. That is a suggestion shown on the finding. It does not change
          the severity, and it does not move the verdict, the danger score or
          the grade: the page the verifier reads was written by the site being
          scanned, so its opinion cannot be allowed to lower that site&rsquo;s
          own rating. Only a mark you give a finding yourself changes what
          counts. How to run it, and what it costs, is on{" "}
          <Link href="/docs/ai#verify" className={LINK}>
            AI features
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="feedback" title="What marking a false positive does">
        <p>
          Marking a finding as a false positive on your own scan hides it from
          your views and exports, recomputes the score, grade and verdict
          without it, and counts against that check&rsquo;s accuracy. Confirmed
          and Not applicable change nothing about the score. The full table is
          on{" "}
          <Link href="/docs/triage#false-positives" className={LINK}>
            Triage and remediation
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="scam-check" title="Scam check">
        <p>
          A scan also looks for signs that the site is a scam, such as a page
          that asks to be paid with gift cards. To check one link without a scan
          or an account, paste it into the{" "}
          <Link href="/tools/link-checker" className={LINK}>
            Link Checker
          </Link>
          . The scam check has its own answer and does not change the score, the
          grade or the verdict. Shared and public pages leave it out.
        </p>
        <DocsTable
          caption="Each answer the scam check can give, and what leads to it"
          columns={[
            { key: "answer", header: "Answer", className: "w-[30%]" },
            { key: "why", header: "What leads to it" },
          ]}
          data={[
            {
              answer: "On a list, or confirmed as a scam",
              why: "A warning list names the link or its site, or staff confirmed a report about it.",
            },
            {
              answer: "High risk",
              why: "The page asks for something scams ask for, and something else about the site is wrong too. For example, it wants card details, names no company, and its domain is a few days old.",
            },
            {
              answer: "Be careful",
              why: "One strong sign, such as an address that imitates a known brand, or two weak ones, such as a new domain and no contact details.",
            },
            {
              answer: "No warning signs found",
              why: "We read the page and saw none of the signs above. That is no proof: a new scam often shows no signs yet.",
            },
            {
              answer: "Could not check",
              why: "We could not read the page, and nothing else about the link stood out.",
            },
          ]}
        />
        <p>
          Every answer lists what we saw and what we did not check. We read one
          page, and we do not run its scripts, submit a form or sign in. A
          domain counts as new for its first {YOUNG_DAYS} days.
        </p>
        <p>
          If a warning is wrong, choose This isn&rsquo;t a scam under it. If the
          Link Checker missed one, choose Report as a scam. Staff look at every
          report, and nothing changes until they have. When they clear a site,
          our own signs about it are set aside for {CLEARED_DAYS} days. The
          warning lists still count.
        </p>
      </DocsSection>

      <DocsSection id="target-type" title="Target type">
        <p>
          Before anything is checked, the scanner reads the first answer it got
          and decides what kind of target it is. A JSON API is never rendered by
          a browser, so a missing Content-Security-Policy or framing header on
          it is not a weakness, and grading it as one made every API look worse
          than it is. The type decides what runs and which findings mean nothing
          for that target.
        </p>
        <DocsTable
          caption="Each target type, what the scanner saw to decide it, what a sure or chosen type runs, and what it sets aside"
          columns={[
            { key: "name", header: "Type" },
            { key: "id", header: "API value" },
            { key: "signal", header: "What it saw", className: "w-[35%]" },
            { key: "runs", header: "What runs" },
            { key: "notApplicable", header: "Not applicable" },
          ]}
          data={targetTypeRows()}
        />
        <p>
          Only a detection the scanner is sure of, at high{" "}
          <a href="#confidence" className={LINK}>
            confidence
          </a>
          , or a type you chose changes anything. A medium or low one runs every
          category, counts every finding, and is shown on the result as a
          suggestion. If you picked the check families yourself, exactly those
          run, and the type only sets findings aside.
        </p>
        <p>
          A finding the type sets aside moves to a Not applicable list under the
          findings, with the reason. It never counts: not in the grade, the
          verdict, the totals, the filters, the badge or the alerts. It is never
          deleted either, so changing the type brings it back.
        </p>
        <DocsSubSection id="choosing-target-type" title="Choosing the type">
          <p>
            Before a scan, pick it under Target type on the scan form, or send{" "}
            <InlineCode>targetType</InlineCode> with{" "}
            <Link href="/docs/api#post-scan" className={LINK}>
              Start a scan
            </Link>{" "}
            or{" "}
            <Link href="/docs/api#post-scan-crawl" className={LINK}>
              Start a crawl
            </Link>{" "}
            in the API. Auto-detect is the default. The form does not offer it
            for Bulk, where each address is read on its own, or for a Quick scan
            that signs in first, which cannot take one. On a Deep scan it covers
            the start page, and every other page is read from its own answer.
          </p>
          <p>
            After a scan, Change type on the result grades the same findings
            again under the new type, with no new scan and no quota. Categories
            the first type skipped never ran, so nothing can be graded for them:
            the result names them and offers to scan again as the new type. The
            scanner&rsquo;s own answer stays on the result beside yours.
          </p>
          <p>
            A scan whose type you chose, or whose check families you picked,
            stays your own view. The public host report, the browser
            extension&rsquo;s verdict and a badge that follows anyone&rsquo;s
            scans keep using the last scan that graded the whole site.
          </p>
        </DocsSubSection>
        <DocsCallout variant="info" title="Can a site use this to look safer?">
          <p>
            Not beyond what it already could. The type is read from the same
            answer every check reads, so a site that shows the scanner something
            other than what browsers get can already hide anything from any
            check. The type only moves findings into a list you can see, never
            deletes them, and you can change it.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="api-quality" title="API quality">
        <p>
          A scan of an API gets a second grade beside the security grade: API
          quality, from A to F. The security grade says how exposed the API is.
          This one says how well it is built: whether it asks for a credential,
          tells clients their limits, answers errors in one shape and matches
          its own description. It appears only when the target type is REST API,
          GraphQL API, API with an OpenAPI description or gRPC-web API, detected
          at high confidence or chosen by you (see{" "}
          <a href="#target-type" className={LINK}>
            Target type
          </a>
          ).
        </p>
        <DocsSubSection id="api-quality-runs" title="What an API scan runs">
          <p>
            An API type skips the categories that read a page&rsquo;s HTML and
            scripts, which an API never serves, and sets the browser-only header
            checks aside, as the table above shows. The API category runs in
            full, with the API exposure and API security packs. Then the quality
            pass reads the answers the scan already has and asks for a few more,
            all GET, through the same request budget and stops as every other
            probe: a path that cannot exist, the OpenAPI document (where the
            API&rsquo;s Link header points, else at most{" "}
            {OPENAPI_WELL_KNOWN_PATHS.length} usual paths such as{" "}
            <InlineCode>{OPENAPI_WELL_KNOWN_PATHS[0]}</InlineCode>), and at most{" "}
            {MAX_MATCHED_OPERATIONS} of the document&rsquo;s operations that
            need no input and no credential. It never sends a body, a write
            method or a credential.
          </p>
          <p>
            An API that wants a credential answers the scanner with 401 or 403.
            The page checks skip that answer, as they skip any refusal, but the
            quality pass reads it: it is exactly what the authentication item
            grades.
          </p>
        </DocsSubSection>
        <DocsTable
          caption="Each API quality item, what it reads, what passes, and its weight in the score"
          columns={[
            { key: "name", header: "Item" },
            { key: "looksAt", header: "What it reads", className: "w-[32%]" },
            { key: "passes", header: "What passes", className: "w-[38%]" },
            { key: "weight", header: "Weight" },
          ]}
          data={apiQualityRows()}
        />
        <DocsSubSection
          id="api-quality-grade"
          title="How the grade is worked out"
        >
          <p>
            Each item passes, warns or fails, or is left out because it was not
            checked or does not apply. A pass earns the item&rsquo;s weight, a
            warning half of it and a fail nothing. The score is what the checked
            items earned out of what they could have, from 0 to 100, and the
            letter is the highest one whose lowest score it reaches. An item
            left out costs nothing and earns nothing.
          </p>
          <DocsTable
            caption="Each API quality letter and the lowest score that earns it"
            columns={[
              { key: "grade", header: "Letter" },
              { key: "from", header: "From score" },
            ]}
            data={apiLetterRows()}
          />
          <p>
            A fail on Authentication, CORS policy, HTTPS only or Verbose errors
            caps the grade at {CAPPED_GRADE}, however well the rest scored: an
            API anyone can read, or one that hands its stack traces out, is not
            well built. Fewer than {MIN_CHECKED_ITEMS} checked items give no
            grade, and the result says Not enough to grade instead of a letter
            built on a handful of answers.
          </p>
          <p>
            The report never changes the security grade. It is kept apart as{" "}
            <InlineCode>apiQuality</InlineCode>, and the grade, the verdict, the
            danger score, the badge, the benchmark, alerts and a CI gate all
            read the security findings only. Change the scan&rsquo;s type to
            anything but an API and the report is hidden, not deleted: change it
            back and it returns.
          </p>
        </DocsSubSection>
        <DocsSubSection
          id="api-quality-active"
          title="Items that need active probes"
        >
          <p>
            Allowed methods (<InlineCode>active-probes:api-methods</InlineCode>
            ), GraphQL query depth limit (
            <InlineCode>active-probes:graphql-depth</InlineCode>) and GraphQL
            introspection (<InlineCode>active-probes:graphql</InlineCode>) send
            requests that go further than a GET, so like every active probe they
            run only on a domain you have{" "}
            <Link href={ROUTES.ATTACK_SURFACE} className={LINK}>
              verified
            </Link>{" "}
            whose server also serves your{" "}
            <Link href="/docs/sharing#server-token" className={LINK}>
              token file
            </Link>
            , only at the address that served it, and only when the scan names
            their probe. Without that the item is Not checked and left out of
            the score.
          </p>
          <p>
            The bare <InlineCode>active-probes</InlineCode> selector runs the
            original {LEGACY_UMBRELLA_PROBE_IDS.length} probes, the
            introspection one among them, but not the ones added since, Allowed
            methods and GraphQL query depth limit included: a schedule saved
            before those existed does not start sending them. On the result, a
            Not checked row opens the scan form with its probe already named;
            through the API, add the selector to{" "}
            <InlineCode>scanners</InlineCode>.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="example" title="A worked example">
        <p>
          A scan finds one high <InlineCode>{EXPLOITABLE_EXAMPLE}</InlineCode>{" "}
          and four medium <InlineCode>{HARDENING_EXAMPLE}</InlineCode>-style
          hardening gaps, and the scanner is sure of all five. The redirect is
          exploitable, so a single one is enough for{" "}
          <Verdict rating={worked.verdict} />, and a sure high exploitable
          finding holds the score at {worked.score}, grade {worked.grade}. Fix
          the redirect and the same scan becomes{" "}
          <Verdict rating={fixed.verdict} />, score {fixed.score}, grade{" "}
          {fixed.grade}, because what is left is hardening only.
        </p>
        <p>
          Now suppose the scanner is only fairly sure of the redirect, at{" "}
          {UNSURE_CONFIDENCE}. It then counts as a hardening gap in the verdict
          and at half weight in the score, and the scan reads{" "}
          <Verdict rating={unsure.verdict} />, score {unsure.score}, grade{" "}
          {unsure.grade}. The finding is still on the list, with its reasons.
        </p>
        <DocsCallout variant="info" title="Same engine, every plan">
          <p>
            Scoring is identical for every account and on a self-hosted
            instance. Plans change how much you can scan, not how a result is
            read.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="for-you" title="What this means for you">
        <dl className="space-y-3 text-[15px] leading-relaxed text-foreground/85">
          <div>
            <dt className="font-medium text-foreground">In the app</dt>
            <dd>
              Read the verdict first, then work the list worst-first. A Clean
              verdict with findings means hardening work, not an incident.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-foreground">In the API</dt>
            <dd>
              A scan result carries <InlineCode>dangerScore</InlineCode>,{" "}
              <InlineCode>engineConfidence</InlineCode> and{" "}
              <InlineCode>incomplete</InlineCode>. Each finding carries{" "}
              <InlineCode>severity</InlineCode>, and{" "}
              <InlineCode>aiVerdict</InlineCode> and{" "}
              <InlineCode>aiConfidence</InlineCode> when it was verified.{" "}
              <InlineCode>siteGrade</InlineCode> is on shared and host results.
            </dd>
          </div>
          <div>
            <dt className="font-medium text-foreground">
              On your own instance
            </dt>
            <dd>
              The four verdict bars are the{" "}
              <InlineCode>CONFIG_SAFETY_*</InlineCode> constants in{" "}
              <InlineCode>lib/config/config-values.ts</InlineCode>. Raise the
              hardening bar if a few missing headers are normal across your
              fleet, then rebuild.
            </dd>
          </div>
        </dl>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/scanning",
              label: "Scanning a site",
              reason: "Quick, Deep and Bulk, and the options on the scan form.",
            },
            {
              href: "/docs/triage",
              label: "Fixing and tracking findings",
              reason:
                "Move each finding from open to fixed, and mark false positives.",
            },
            {
              href: ROUTES.CHECKS,
              label: "Browse every check",
              reason: "See what each check looks for and how to fix it.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
