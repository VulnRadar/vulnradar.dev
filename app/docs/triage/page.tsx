import Link from "next/link";
import { APP_URL } from "@/lib/config/constants";
import type { TocItem } from "@/components/docs/docs-types";
import { DocsTocSpy } from "../docs-toc-spy";
import {
  DocsHero,
  DocsSection,
  DocsSubSection,
  DocsCallout,
  DocsTable,
  EndpointCard,
  CodeBlock,
  InlineCode,
  type Endpoint,
} from "@/components/docs";
import {
  REMEDIATION_STATUSES,
  REMEDIATION_LABELS,
  type RemediationStatus,
} from "@/lib/scanner/remediation";

/** Per-status prose for the remediation table, matching the list-badge and
 *  dimming behaviour in components/scanner/results-list.tsx. */
const STATUS_NOTES: Record<RemediationStatus, string> = {
  open: "No badge. Open is the implicit default, so no row is stored: setting a finding back to Open deletes any row it had.",
  in_progress:
    "Brand-coloured badge. Counts as active work, so the row keeps full opacity in the list.",
  fixed:
    "Success-coloured badge. The row dims slightly so still-open findings stand out.",
  accepted_risk:
    "Muted badge (shown as Accepted). Dims in the list like Fixed.",
  wont_fix: "Muted badge. Dims in the list like Fixed.",
};

const remediationEndpoint: Endpoint = {
  id: "remediation-post",
  method: "POST",
  path: "/scan/remediation",
  title: "Set a finding's remediation status",
  description:
    "Record what you have done about one finding: its status, plus an optional note, assignee, and due date. Upserts on (user_id, finding_id, finding_url), so calling it again for the same finding updates the row rather than duplicating it. This is the owner's private tracking, separate from the accuracy feedback that feeds the global confidence model.",
  requestBody: `{
  "findingId": "hsts-missing--9f2c1a",
  "findingUrl": "https://example.com",
  "status": "in_progress",
  "note": "patched in release 4.2, ticket VR-118",
  "assignee": "alex",
  "dueAt": "2026-09-01"
}`,
  responseExample: `{
  "ok": true,
  "remediation": {
    "status": "in_progress",
    "note": "patched in release 4.2, ticket VR-118",
    "assignee": "alex",
    "due_at": "2026-09-01",
    "updated_at": "2026-08-24T12:00:00.000Z"
  }
}`,
  notes: [
    "Session-gated on the signed-in user's cookie. There is no Bearer-key equivalent: this is a UI-facing owner action, not part of the public API surface.",
    "Owner-scoped by construction. Every row is keyed on (user_id, finding_id, finding_url) and every query filters on your own user id, so you can only ever read or write your own remediation state.",
    'status "open" is special: it deletes the row instead of storing one, because Open is the absence of a record. DELETE /scan/remediation?url=...&findingId=... does the same thing.',
    "note (max 2000), assignee (max 120), and dueAt are all optional. A field you leave out keeps its stored value; send null to clear it. dueAt takes a date-input value like 2026-09-01 or a full ISO datetime; an unparseable value is stored as null rather than erroring.",
  ],
  errors: [
    { code: 400, description: "Invalid JSON, or a body that fails validation" },
    { code: 401, description: "No session cookie" },
    {
      code: 503,
      description:
        "finding_remediation table not migrated yet (run the migration)",
    },
  ],
};

const tocItems: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "remediation", label: "Remediation tracking" },
  { id: "statuses", label: "Statuses", level: 2 },
  { id: "tracking-fields", label: "Assignee, note, due date", level: 2 },
  { id: "rescans", label: "Surviving rescans", level: 2 },
  { id: "bulk", label: "Bulk actions", level: 2 },
  { id: "remediation-api", label: "Remediation API", level: 2 },
  { id: "false-positives", label: "False positives" },
];

export default function TriageDocsPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
      <DocsTocSpy items={tocItems} />
      <DocsHero
        id="top"
        badge="Workflow"
        title="Triage & Remediation"
        description={`A scan tells you what is wrong. This is what happens next: you triage each finding. Remediation tracking gives every finding a status, an assignee, and a due date that carry over to the next rescan of the same target.`}
        stats={[
          { value: "5", label: "Remediation statuses" },
          { value: "200", label: "Findings per bulk update" },
        ]}
      />

      <DocsSection id="overview" title="Overview">
        <div className="max-w-[68ch] space-y-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
          <p>
            After a scan, the useful question is what you decided about each
            finding, and whether that decision is still there on the next scan.
            That is{" "}
            <strong className="text-foreground">remediation tracking</strong>.
            It is private to you: it is per-user and never appears on a shared
            or public view of a scan.
          </p>
          <p>
            Remediation tracking is separate from the accuracy feedback on a
            finding (confirmed, false positive, not applicable). That feedback
            tunes the global detection confidence model; remediation records
            what <em>you</em> have done about the finding and nothing else. The
            two controls sit next to each other on an open finding but never
            touch the same data. What each verdict changes is under{" "}
            <a
              href="#false-positives"
              className="text-primary underline-offset-2 hover:underline"
            >
              False positives
            </a>
            .
          </p>
          <p>
            The HTTP endpoints below live under{" "}
            <InlineCode>{APP_URL}/api/v3/</InlineCode>, the same base as the
            rest of the app. Asking us for help is on{" "}
            <Link
              href="/docs/support"
              className="text-primary underline-offset-2 hover:underline"
            >
              Getting help
            </Link>
            .
          </p>
        </div>
      </DocsSection>

      <DocsSection id="remediation" title="Remediation tracking">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Open any finding on your own scan and you get a{" "}
          <strong className="text-foreground">Your remediation tracking</strong>{" "}
          control: a status, and once the status leaves Open, a note, an
          assignee, and a due date. It is stored per finding, per user, and it
          is remembered the next time you scan the same target.
        </p>

        <DocsSubSection id="statuses" title="Statuses">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Five states, in the order they appear in the control. Open is the
            default and is never stored as a row; the other four persist.
          </p>
          <DocsTable
            caption="Remediation statuses, from lib/scanner/remediation.ts"
            columns={[
              { key: "value", header: "Stored value", className: "font-mono" },
              { key: "label", header: "Control label" },
              { key: "note", header: "In the list", className: "w-full" },
            ]}
            data={REMEDIATION_STATUSES.map((s) => ({
              value: s,
              label: REMEDIATION_LABELS[s],
              note: STATUS_NOTES[s],
            }))}
          />
        </DocsSubSection>

        <DocsSubSection
          id="tracking-fields"
          title="Assignee, note, and due date"
        >
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            Once a finding is anything other than Open, the control offers{" "}
            <strong className="text-foreground">Add details</strong>, or{" "}
            <strong className="text-foreground">Edit details</strong> once
            something is saved. It opens a dialog with three optional fields:
          </p>
          <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">Note</strong> (max 2000
              chars): free text, for a release number or an internal ticket
              reference.
            </li>
            <li>
              <strong className="text-foreground">Assignee</strong> (max 120
              chars): a free-text field with a datalist that suggests people you
              share a team with. Solo users just type a name; the field never
              forces a real account.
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
          <DocsCallout variant="info" title="The freshest value wins">
            <p>
              The control seeds from the status the server attached to the
              finding, then re-confirms against the API on open, so a change
              made in another tab or session shows up rather than being silently
              overwritten.
            </p>
          </DocsCallout>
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
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            This is the part that makes tracking worth doing. A remediation row
            is keyed on the finding, not on the scan that surfaced it. The
            finding id is deterministic: the same check firing against the same
            URL always produces the same id, which is the same identity the
            compare, diff, and regression-alert features already rely on.
          </p>
          <CodeBlock
            language="text"
            code={`finding_id = <checkId>--<fnvHash(scannedUrl)>

// Deterministic: the same check against the same URL always
// yields the same id, so a remediation row is keyed on the
// finding, not on the scan_history row that surfaced it.
remediation key = (user_id, finding_id, finding_url)`}
          />
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            So a finding you marked <InlineCode>fixed</InlineCode> on Monday
            still reads <InlineCode>fixed</InlineCode> when you rescan the same
            host on Friday, even though that is a brand new scan row. The status
            is attached only on the owner&apos;s own result-load paths (scan
            status and history); the public{" "}
            <InlineCode>/shared/[token]</InlineCode> and{" "}
            <InlineCode>/host/[hostname]</InlineCode> views never read it, so
            your private tracking never leaks onto a link you share. If the
            underlying table has not been migrated yet, the read fails soft to
            an empty map and the result page still loads.
          </p>
        </DocsSubSection>

        <DocsSubSection id="bulk" title="Bulk actions">
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            Setting one finding at a time is fine for a couple of them, but a
            fresh scan can surface dozens. The findings list on your own scan
            has an opt-in <strong className="text-foreground">Select</strong>{" "}
            mode: the list stays clean (no checkboxes) until you turn it on, and
            only then do row checkboxes and a sticky bulk bar appear. The bar
            holds the count,{" "}
            <strong className="text-foreground">Set status</strong> and Cancel.
            Set status opens a dialog: pick a status, optionally an assignee and
            a due date, and apply it to everything you selected, up to 200
            findings per request.
          </p>
          <CodeBlock
            language="json"
            code={`// POST /api/v3/scan/remediation/bulk
{
  "items": [
    { "findingId": "hsts-missing--9f2c1a", "findingUrl": "https://example.com" },
    { "findingId": "csp-missing--9f2c1a",  "findingUrl": "https://example.com" }
  ],
  "status": "in_progress",
  "assignee": "alex"
}`}
          />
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
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            One route handles the single-finding lifecycle, plus a bulk variant.
            All of it is session-gated and owner-scoped: there is no way to read
            or write another user&apos;s remediation state.
          </p>
          <DocsTable
            caption="Remediation endpoints under /api/v3"
            columns={[
              { key: "method", header: "Method", className: "font-mono" },
              { key: "endpoint", header: "Endpoint", className: "font-mono" },
              { key: "what", header: "What it does", className: "w-full" },
            ]}
            data={[
              {
                method: "POST",
                endpoint: "/scan/remediation",
                what: 'Set or update one finding\'s status, note, assignee, and due date. status "open" clears the row.',
              },
              {
                method: "GET",
                endpoint: "/scan/remediation",
                what: "List your remediation rows, optionally filtered by ?url= and/or ?findingId=. Up to 500, newest first.",
              },
              {
                method: "DELETE",
                endpoint: "/scan/remediation",
                what: "Clear one finding's remediation (back to Open). Requires ?url= and ?findingId=.",
              },
              {
                method: "POST",
                endpoint: "/scan/remediation/bulk",
                what: "Apply one status, plus an optional assignee and due date, to up to 200 findings at once.",
              },
            ]}
          />
          <EndpointCard {...remediationEndpoint} />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="false-positives" title="False positives">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          An open finding on your own scan offers three verdicts about whether
          the scanner got it right. Read what the check actually looks for
          first: every check has a page in the{" "}
          <Link
            href="/checks"
            className="text-primary underline-offset-2 hover:underline"
          >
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
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          <InlineCode>Accepted risk</InlineCode> and{" "}
          <InlineCode>Won&apos;t fix</InlineCode> are different in kind: they
          are remediation statuses, and they say the finding is real and you
          have decided not to act on it. The finding stays in your views, your
          exports and your score, the check&apos;s accuracy figure is not
          touched, and it only becomes a SARIF suppression if you ask for one
          with <InlineCode>applyTriage=true</InlineCode>. Use false positive
          when the scanner was wrong, not when the fix is not worth doing.
        </p>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Only a verdict you give yourself does any of this. When AI
          verification doubts a finding, the buttons stay unpressed with a line
          saying what it suggested, and the finding stays visible, still counts
          in the score and still fails the CI gate until you mark it.
        </p>
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          The verdict buttons call <InlineCode>POST /scan/feedback</InlineCode>,
          which takes a signed-in session only, with no API key equivalent.
        </p>
      </DocsSection>
    </div>
  );
}
