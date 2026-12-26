import Link from "next/link";
import { InternalOnlyNote } from "../internal-only-note";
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
import {
  REMEDIATION_STATUSES,
  REMEDIATION_LABELS,
  type RemediationStatus,
} from "@/lib/scanner/remediation";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/** Per-status prose for the remediation table, matching the list-badge and
 *  dimming behaviour in components/scanner/results-list.tsx. */
const STATUS_NOTES: Record<RemediationStatus, string> = {
  open: "No badge. Open is the default, so setting a finding back to Open clears everything you saved on it.",
  in_progress:
    "Brand-coloured badge. Counts as active work, so the row keeps full opacity in the list.",
  fixed:
    "Success-coloured badge. The row dims slightly so still-open findings stand out.",
  accepted_risk:
    "Muted badge (shown as Accepted). Dims in the list like Fixed.",
  wont_fix: "Muted badge. Dims in the list like Fixed.",
};

export default function TriageDocsPage() {
  return (
    <DocsBody page="triage">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Fixing and tracking findings"
        description="A scan tells you what is wrong. This is what happens next: give each finding a status, an assignee and a due date, and see what changed between two scans. Your decisions carry over to the next rescan of the same target."
      />

      <DocsRelated
        app={
          <>
            Open a finding in the scanner or from <DocsUiPath to="history" />,
            then <DocsUiPath to="compare" /> to diff two scans
          </>
        }
        api="Manage this in the app. There is no public API for it yet."
      />

      <DocsSection id="overview" title="Overview">
        <p>
          After a scan, the useful question is what you decided about each
          finding, and whether that decision is still there on the next scan.
          That is{" "}
          <strong className="text-foreground">remediation tracking</strong>. It
          is private to you: it is per-user and never appears on a shared or
          public view of a scan.
        </p>
        <p>
          Remediation tracking is separate from the accuracy feedback on a
          finding (confirmed, false positive, not applicable). That feedback
          tunes the global detection confidence model; remediation records what{" "}
          <em>you</em> have done about the finding and nothing else. The two
          controls sit next to each other on an open finding but never touch the
          same data. What each verdict changes is under{" "}
          <a href="#false-positives" className={LINK}>
            False positives
          </a>
          .
        </p>
        <p>
          Asking us for help is on{" "}
          <Link href="/docs/support" className={LINK}>
            Getting help
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="remediation" title="Track a finding to fixed">
        <DocsSteps>
          <DocsStep title="Open a finding on your own scan">
            <p>
              Any finding on a scan you ran has a{" "}
              <strong className="text-foreground">Remediation tracking</strong>{" "}
              control beside its evidence. A shared or public view shows none of
              it unless you publish the note.
            </p>
          </DocsStep>
          <DocsStep title="Pick a status">
            <p>
              Start at In progress when you begin work, and move it to Fixed
              when the change is live. The row in the list takes the badge.
            </p>
          </DocsStep>
          <DocsStep title="Add the details, if they help">
            <p>
              Press Add details for a note, an assignee and a due date. All
              three are optional.
            </p>
            <p>
              Switch on Show on shared pages to let your team and anyone with
              the share link read the status and the note, for example why you
              accepted a risk. It is off until you do, and the assignee and due
              date are never shown.
            </p>
          </DocsStep>
          <DocsStep title="Rescan and check it stuck">
            <p>
              Scan the same target again. A finding you marked Fixed still reads
              Fixed. If it is back in the list, the fix did not hold.
            </p>
          </DocsStep>
        </DocsSteps>

        <DocsSubSection id="statuses" title="Statuses">
          <p>
            Five states, in the order they appear in the control. Open is the
            default; the other four are saved.
          </p>
          <DocsTable
            caption="The five remediation statuses and how each shows in the list"
            columns={[
              { key: "label", header: "Control label" },
              { key: "note", header: "In the list", className: "w-full" },
            ]}
            data={REMEDIATION_STATUSES.map((s) => ({
              label: REMEDIATION_LABELS[s],
              note: STATUS_NOTES[s],
            }))}
          />
        </DocsSubSection>

        <DocsSubSection
          id="tracking-fields"
          title="Assignee, note, and due date"
        >
          <p>
            Once a finding is anything other than Open, the control offers{" "}
            <strong className="text-foreground">Add details</strong>, or{" "}
            <strong className="text-foreground">Edit details</strong> once
            something is saved. It opens a dialog with three optional fields:
          </p>
          <ul>
            <li>
              <strong className="text-foreground">Note</strong> (max 2000
              characters): free text, for a release number or an internal ticket
              reference.
            </li>
            <li>
              <strong className="text-foreground">Assignee</strong> (max 120
              characters): a free-text field that suggests people you share a
              team with. Solo users just type a name; the field never forces a
              real account.
            </li>
            <li>
              <strong className="text-foreground">Due date</strong>: a target or
              SLA date. When it is in the past{" "}
              <em>and the finding is still open work</em> (not Fixed, Accepted
              risk, or Won&apos;t fix), the finding shows an{" "}
              <InlineCode>Overdue</InlineCode> badge. A due date on a finding
              you have already closed out never nags.
            </li>
          </ul>
          <DocsCallout
            variant="warning"
            title="Remediation is a personal checklist, not a team task board"
          >
            Status, notes and assignees are visible only to you, and whoever you
            name as assignee is not notified. To hand a finding to someone,
            share the scan with the team and put their name in the scan&apos;s
            note, or use a support ticket or a webhook.
          </DocsCallout>
        </DocsSubSection>

        <DocsSubSection id="rescans" title="Surviving rescans">
          <p>
            This is the part that makes tracking worth doing. What you saved is
            attached to the finding, not to the scan that surfaced it. A finding
            id is <InlineCode>&lt;check id&gt;--&lt;hash&gt;</InlineCode>, for
            example <InlineCode>hsts-missing--9f2c1a</InlineCode>: the same
            check firing against the same URL always gives the same id, which is
            the identity that compare and the regression alerts already use.
          </p>
          <p>
            So a finding you marked <InlineCode>fixed</InlineCode> on Monday
            still reads <InlineCode>fixed</InlineCode> when you rescan the same
            host on Friday, even though that is a new scan. Shared links and
            host pages never show it, so your private tracking cannot leak onto
            a link you hand out.
          </p>
        </DocsSubSection>

        <DocsSubSection id="bulk" title="Bulk actions">
          <p>
            Setting one finding at a time is fine for a couple of them, but a
            fresh scan can surface dozens. The findings list on your own scan
            has an opt-in <strong className="text-foreground">Select</strong>{" "}
            mode: the list stays clean (no checkboxes) until you turn it on, and
            only then do row checkboxes and a sticky bulk bar appear. The bar
            holds the count,{" "}
            <strong className="text-foreground">Set status</strong> and Cancel.
            Set status opens a dialog: pick a status, optionally an assignee and
            a due date, and apply it to everything you selected, up to 200
            findings at a time.
          </p>
          <DocsCallout
            variant="warning"
            title="Bulk is deliberately conservative"
          >
            <p>
              Status is always applied. Assignee and due date are applied only
              when you actually set them in the dialog, so a bulk &quot;mark
              fixed&quot; does not wipe assignees or dates you set on individual
              findings. The per-finding note is never touched by a bulk action.
              Setting the bulk status to Open clears each selected row, exactly
              like the single-finding control.
            </p>
          </DocsCallout>
        </DocsSubSection>

        <DocsSubSection id="remediation-api" title="Remediation API">
          <InternalOnlyNote />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="false-positives" title="False positives">
        <p>
          An open finding on your own scan offers three verdicts about whether
          the scanner got it right. Read what the check actually looks for
          first: every check has a page in the{" "}
          <Link href="/checks" className={LINK}>
            check catalogue
          </Link>
          .
        </p>
        <DocsTable
          caption="The three verdicts and what each one changes"
          columns={[
            { key: "verdict", header: "Verdict" },
            { key: "views", header: "Your views and exports" },
            { key: "score", header: "Scan score" },
            { key: "alerts", header: "Regression alerts" },
            { key: "accuracy", header: "Global accuracy" },
          ]}
          data={[
            {
              verdict: "False positive",
              views: "Hidden",
              score: "Recomputed without it",
              alerts: "Excluded",
              accuracy: "Counts against the check",
            },
            {
              verdict: "Confirmed",
              views: "Stays",
              score: "Unchanged",
              alerts: "Still counted",
              accuracy: "Counts for the check",
            },
            {
              verdict: "Not applicable",
              views: "Stays",
              score: "Unchanged",
              alerts: "Still counted",
              accuracy: "Counts in the check's total",
            },
          ]}
        />
        <p>
          <InlineCode>Accepted risk</InlineCode> and{" "}
          <InlineCode>Won&apos;t fix</InlineCode> are different in kind: they
          are remediation statuses, and they say the finding is real and you
          have decided not to act on it. The finding stays in your views, your
          exports and your score, the check&apos;s accuracy figure is not
          touched, and it only becomes a SARIF suppression if you ask for one
          with <InlineCode>applyTriage=true</InlineCode>. Use false positive
          when the scanner was wrong, not when the fix is not worth doing.
        </p>
        <p>
          Only a verdict you give yourself does any of this. When AI
          verification doubts a finding, the buttons stay unpressed with a line
          saying what it suggested, and the finding stays visible, still counts
          in the score and still fails the CI gate until you mark it.
        </p>
        <p>
          A low confidence score is not a verdict. A finding the scanner is less
          sure of stays in the score and only weighs less, and nothing but your
          own false-positive mark takes it out. How the score works is under{" "}
          <Link href="/docs/results#confidence" className={LINK}>
            Confidence
          </Link>
          .
        </p>
        <p>
          The verdict buttons call <InlineCode>POST /scan/feedback</InlineCode>,
          which takes a signed-in session only, with no API key equivalent.
        </p>
      </DocsSection>

      <DocsSection id="compare" title="Comparing two scans">
        <DocsSteps>
          <DocsStep title="Open Compare">
            <p>
              Go to <DocsUiPath to="compare" />. It lists the hosts you have at
              least two finished scans of, since a diff needs a before and an
              after.
            </p>
          </DocsStep>
          <DocsStep title="Pick the host, then the two scans">
            <p>
              With exactly two scans it runs the diff at once. With more, you
              pick the pair, and the older one becomes the base. A scan that is
              still running or failed is not offered.
            </p>
          </DocsStep>
          <DocsStep title="Read the four counts">
            <p>
              The summary at the top counts what moved between the two runs; the
              findings underneath are grouped the same way.
            </p>
          </DocsStep>
        </DocsSteps>
        <DocsTable
          caption="The four groups a compare produces"
          columns={[
            { key: "group", header: "Group" },
            { key: "meaning", header: "What it means", className: "w-full" },
          ]}
          data={[
            {
              group: "New",
              meaning:
                "In the newer scan but not the older one: findings that appeared.",
            },
            {
              group: "Fixed",
              meaning:
                "In the older scan but not the newer one: findings that were fixed or are gone.",
            },
            {
              group: "Severity changed",
              meaning:
                "In both scans, at a different severity. Shown only when there is one.",
            },
            {
              group: "Unchanged",
              meaning:
                "In both scans at the same severity: findings that have been there the whole time.",
            },
          ]}
        />
        <p>
          Findings are matched by their id, not by their title, so two findings
          that share a title on different pages of a crawl are not merged. Both
          scans have to be yours: a scan on another account is not found. The
          choice lives in the address (<InlineCode>?a=&amp;b=</InlineCode>), so
          a comparison is a link you can keep or send to a teammate who can see
          both scans.
        </p>
      </DocsSection>

      <DocsSection id="limits" title="Limits and gotchas">
        <DocsTable
          caption="Triage limits and what happens when you reach one"
          columns={[
            { key: "limit", header: "Limit" },
            { key: "value", header: "Value" },
            { key: "happens", header: "What happens", className: "w-[50%]" },
          ]}
          data={[
            {
              limit: "Findings per bulk update",
              value: "200",
              happens: "Select fewer. A bigger selection is refused.",
            },
            {
              limit: "Note",
              value: "2000 characters",
              happens: "A longer note is not saved.",
            },
            {
              limit: "Assignee",
              value: "120 characters",
              happens: "A longer name is not saved.",
            },
            {
              limit: "Who sees your tracking",
              value: "Only you",
              happens:
                "Teammates, share links and host pages never show a status, note or assignee, and an assignee is not notified.",
            },
            {
              limit: "Scans a compare can use",
              value: "Finished scans of your own",
              happens: "A running, failed or someone else's scan is not found.",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/scheduled-scans",
              label: "Scheduled Scans",
              reason: "Rescan on a schedule, so a regression finds you.",
            },
            {
              href: "/docs/reports",
              label: "Reports and exports",
              reason: "Export the triaged result as SARIF, PDF or Markdown.",
            },
            {
              href: "/docs/support",
              label: "Getting help",
              reason: "When a verdict looks wrong and you want a second look.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
