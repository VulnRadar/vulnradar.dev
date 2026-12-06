import Link from "next/link";

import { APP_NAME, ROUTES } from "@/lib/config/constants";
import { DocsTocSpy } from "../docs-toc-spy";
import {
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsSection,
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
  gradeRows,
  scenarioRows,
  scoreOf,
} from "./results-data";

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

  return (
    <div className="space-y-12 sm:space-y-16">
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
              from: "The danger score and nothing else.",
            },
            {
              piece: "Confidence",
              question: "How much of the scan could be trusted to have run?",
              from: "Whether every part of the scan finished, and how each finding was detected.",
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
          is evidence the site can be attacked: an{" "}
          <InlineCode>{EXPLOITABLE_EXAMPLE}</InlineCode>, credentials in a URL,
          a SQL injection. A <strong>hardening</strong> finding is a missing
          precaution: a missing <InlineCode>{HARDENING_EXAMPLE}</InlineCode>{" "}
          header can be High and is still hardening.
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
          The danger score runs from 0 to 10 and is always a whole number. It
          starts from the verdict, adds each finding by severity (exploitable
          findings count most, hardening gaps a fraction, everything else almost
          nothing), rounds, and is then held inside the verdict&rsquo;s band.
          That is why a Clean site with a long list of hardening gaps never
          reads 10 out of 10, and why an Exploitable one never reads as low as a
          clean one.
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
          The grade is the danger score as a letter, from one table and nothing
          else, so a grade can never disagree with the score beside it.
        </p>
        <DocsTable
          caption="Each grade, the danger scores it covers, and what it means"
          columns={[
            { key: "grade", header: "Grade" },
            { key: "range", header: "Score" },
            { key: "meaning", header: "Meaning", className: "w-[60%]" },
          ]}
          data={gradeRows()}
        />
        <p>
          Because the score is held inside the verdict&rsquo;s band, a Clean
          site can only grade A+, A or B. A Caution site lands in C or D, and an
          Exploitable one in D or F.
        </p>
      </DocsSection>

      <DocsSection id="confidence" title="Confidence">
        <p>
          Engine confidence is a percentage shown on the scan summary and
          returned as <InlineCode>engineConfidence</InlineCode>. It says how far
          to trust the result, and it is not a measure of how safe the site is.
          It drops when part of the scan could not finish (DNS records, the TLS
          and certificate checks, or the live page fetch), because a missing
          group of checks is not the same as a clean one. It also reflects how
          each finding was detected: a header that is plainly absent is more
          certain than a pattern found in page text.
        </p>
        <p>
          A low figure with a named incomplete group is usually a slow target,
          and running the scan again often clears it. See{" "}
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

      <DocsSection id="example" title="A worked example">
        <p>
          A scan finds one high <InlineCode>{EXPLOITABLE_EXAMPLE}</InlineCode>{" "}
          and four medium <InlineCode>{HARDENING_EXAMPLE}</InlineCode>-style
          hardening gaps. The redirect is exploitable, so a single one is enough
          for <Verdict rating={worked.verdict} />. Its full weight plus a
          fraction for each of the four gaps takes the score to the top of that
          band: {worked.score}, grade {worked.grade}. Fix the redirect and the
          same scan becomes <Verdict rating={fixed.verdict} />, score{" "}
          {fixed.score}, grade {fixed.grade}, because what is left is hardening
          only.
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
    </div>
  );
}
