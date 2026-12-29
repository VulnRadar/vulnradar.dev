import {
  CREDIT_KINDS,
  type CreditKindId,
} from "@/components/billing/credit-kinds";
import { CONFIDENCE_MAX, CONFIDENCE_MIN } from "@/lib/scanner/confidence";
import { slugifyHeading } from "@/components/docs/docs-prose";

export interface GlossaryEntry {
  term: string;
  /** One line. */
  meaning: string;
  /** The page, with the section when there is one, that explains it. */
  href: string;
}

const CREDIT_ENTRY_IDS: readonly CreditKindId[] = ["ai", "github", "browser"];

/**
 * Each credit kind is named by CREDIT_KINDS, so a rename there is a rename
 * here. The sentence about what it buys is the one the top-up page shows.
 */
const creditEntries: GlossaryEntry[] = CREDIT_ENTRY_IDS.map((id) => ({
  term: CREDIT_KINDS[id].name,
  meaning: `A credit balance you buy once your plan's allowance is spent. ${CREDIT_KINDS[id].buys}`,
  href: "/docs/billing#credits",
}));

const WRITTEN: GlossaryEntry[] = [
  {
    term: "Active probes",
    meaning:
      "Checks that send real requests which write to the target. Off by default, and they need a verified domain. Contact and comment forms really get submitted: up to 6 test messages per form in each scan.",
    href: "/docs/scanning#options",
  },
  {
    term: "Allowance",
    meaning:
      "What your plan lets you use of a metered feature before credits are spent.",
    href: "/docs/billing#credits",
  },
  {
    term: "Badge",
    meaning:
      "An image that shows a site's current grade, for a README or a footer.",
    href: "/docs/sharing#badges",
  },
  {
    term: "Bulk scan",
    meaning:
      "A list of URLs, one per line, each scanned separately with its own history entry.",
    href: "/docs/scanning#modes",
  },
  {
    term: "Category",
    meaning:
      "A group of related checks, such as headers, DNS or cookies. A scan request can name the ones to run.",
    href: "/docs/checks#categories",
  },
  {
    term: "Check",
    meaning:
      "One detection with a stable id. A scan runs many of them and each reports zero or more findings.",
    href: "/docs/checks",
  },
  {
    term: "Confidence",
    meaning: `How sure the scanner is that a finding is real, from ${CONFIDENCE_MIN} to ${CONFIDENCE_MAX}, with the reasons on the finding. A less sure finding weighs less in the grade and is never hidden.`,
    href: "/docs/results#confidence",
  },
  {
    term: "Crawl",
    meaning:
      "Discovering the pages of a site before a Deep scan, so you can pick which ones to scan.",
    href: "/docs/scanning#modes",
  },
  {
    term: "Danger score",
    meaning:
      "A whole number from 0 to 10 for one scan, held inside the band its verdict allows.",
    href: "/docs/results#danger-score",
  },
  {
    term: "Deep scan",
    meaning: "Crawls the site first, then scans the pages you pick.",
    href: "/docs/scanning#modes",
  },
  {
    term: "Exploitable",
    meaning:
      "A finding that is evidence the site can be attacked, as opposed to a missing precaution.",
    href: "/docs/results#exploitable",
  },
  {
    term: "False positive",
    meaning:
      "A finding you mark as wrong. It leaves your score and views, and stays in the list with its mark.",
    href: "/docs/triage#false-positives",
  },
  {
    term: "Finding",
    meaning:
      "One thing a check reported on one scan, with a severity, evidence and a fix.",
    href: "/docs/results#severity",
  },
  {
    term: "Grade",
    meaning: "The danger score as a letter, A+ to F.",
    href: "/docs/results#grade",
  },
  {
    term: "Host report",
    meaning:
      "The public page for one hostname, built from its latest public scan.",
    href: "/docs/sharing#host-reports",
  },
  {
    term: "Quick scan",
    meaning:
      "The one page you enter, with every check family you left on. The default.",
    href: "/docs/scanning#modes",
  },
  {
    term: "Severity",
    meaning:
      "How bad one finding is if it is real: critical, high, medium, low or info.",
    href: "/docs/results#severity",
  },
  {
    term: "Share link",
    meaning:
      "A URL that shows one scan to people without an account, with the sensitive parts left out.",
    href: "/docs/sharing#share-links",
  },
  {
    term: "Support ticket",
    meaning:
      "A tracked two-way thread with the team, as opposed to a message sent to an inbox.",
    href: "/docs/support#tickets",
  },
  {
    term: "Verdict",
    meaning:
      "The headline of a scan: clean, caution or exploitable, worked out from the exploitable findings.",
    href: "/docs/results#verdict",
  },
  {
    term: "Verified domain",
    meaning:
      "A domain you proved you control. It unlocks active probes and the port sweep, and owner controls on its public pages.",
    href: "/docs/sharing#domain-owner-controls",
  },
  {
    term: "Window",
    meaning:
      "A fixed stretch of time a counter covers. When it ends, the counter starts again from zero.",
    href: "/docs/rate-limits#resets",
  },
];

export const GLOSSARY: (GlossaryEntry & { id: string })[] = [
  ...WRITTEN,
  ...creditEntries,
]
  .sort((a, b) => a.term.localeCompare(b.term))
  .map((entry) => ({ ...entry, id: slugifyHeading(entry.term) }));
