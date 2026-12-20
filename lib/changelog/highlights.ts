import { GENERATED_CHECKS_LABEL } from "@/lib/config/check-stats.generated";
import { PREFIX } from "@/lib/api/route-registry";
import { CONFIG_API_V3_SUNSET } from "@/lib/config/config-values";
import { formatDate } from "@/lib/ui/format-date";

export interface HighlightItem {
  title: string;
  body: string;
  /** The page where the person sees the change. Anchors are allowed. */
  href: string;
}

export interface ReleaseHighlights {
  lead: string;
  /** The changes people notice, 10 to 15 of them. */
  items: HighlightItem[];
  breaking: HighlightItem[];
  apiMigration: {
    intro: string;
    /** At most six: the full list lives on the migration page. */
    steps: string[];
    href: string;
  };
}

/** "Jun 20, 2027" once the release commit has set the Sunset, else nothing. */
function sunsetDate(): string | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(CONFIG_API_V3_SUNSET)) return null;
  // Noon UTC so a viewer west of Greenwich does not read the day before.
  return formatDate(`${CONFIG_API_V3_SUNSET.slice(0, 10)}T12:00:00Z`);
}

function release4(): ReleaseHighlights {
  const sunset = sunsetDate();
  return {
    lead: "4.0.0 is the largest release since 3.0, and the full list below is long. This is the short version: the changes you will notice the first time you sign in, what can break when you upgrade, and what to change if you call the API.",
    items: [
      {
        title: "A result that leads with the verdict",
        body: "A scan now opens on one card: the grade, a sentence on what was found, and a Fix first line naming the worst open findings. Host details, headers and notes sit beside the findings on wide screens and behind tabs on a phone.",
        href: "/dashboard",
      },
      {
        title: "Every finding has a confidence score",
        body: "Each finding carries one score from 1 to 99 with the reasons behind it: what kind of evidence the check found, how people have judged that check, and the AI verifier's verdict once it has run.",
        href: "/docs/results#confidence",
      },
      {
        title: "A grade that trusts what the scanner is sure of",
        body: "How sure the scanner is of a finding now decides how much it counts toward the grade, so one pattern match it is unsure of cannot make a site unsafe on its own. Each scan records which grade curve scored it, and comparisons only use scans scored the same way.",
        href: "/docs/results#grade",
      },
      {
        title: "Where your grade stands",
        body: "Results show how the grade moved since your previous scan and, once enough sites have been scanned here, how it compares with them. Every score has an (i) that gives its scale and what moves it.",
        href: "/history",
      },
      {
        title: `${GENERATED_CHECKS_LABEL} checks, with fewer false alarms`,
        body: "Ten duplicate checks were retired into the ones that cover them, and their pages redirect. Several checks that flagged ordinary pages now read what was actually loaded, so there is less noise to triage.",
        href: "/checks",
      },
      {
        title: "A bottom bar on phones",
        body: "Signed-in pages on a phone get Scan, History, Teams and More. The More sheet reaches everything else: repos, compare, badge, schedules, alerts, profile, docs, language, theme and log out.",
        href: "/dashboard",
      },
      {
        title: "Six languages",
        body: "Pick English, Spanish, French, German, Brazilian Portuguese or Japanese from the account menu. The choice follows your account to any browser, and emails and the AI assistant answer in it.",
        href: "/profile",
      },
      {
        title: "Watch a site in one click",
        body: "A finished scan offers to watch the site: a private weekly rescan, set up in one step. A watched site only emails you for a new critical or high finding, or when its certificate is close to expiring.",
        href: "/schedules",
      },
      {
        title: "Alerts to Slack, Discord and Teams",
        body: "The Alerts and webhooks page has one button per service. Each says where to get the URL, only accepts that service's address, and sends a test message before it finishes. Microsoft Teams is new.",
        href: "/alerts",
      },
      {
        title: "Re-check one finding",
        body: "Fixed something? Press Re-check this finding and only that check runs again. It does not use your daily scan allowance, and a finding that is gone is marked Fixed with the date.",
        href: "/docs/triage",
      },
      {
        title: "Short page tours",
        body: "The long first-sign-in walkthrough is gone. You get a short tour of the dashboard once, and an optional tour of at most six steps on every other main page, replayable from Profile.",
        href: "/profile",
      },
      {
        title: "Off-site backups for self-hosters",
        body: "Admin > Backup can copy every encrypted backup to up to three targets: S3-compatible storage, Azure Blob Storage, SFTP or WebDAV. Test a target before saving it, and credentials are never shown again.",
        href: "/docs/self-hosting/upgrades#backups",
      },
      {
        title: "API v4",
        body: `One hex scan id, one error shape with a code, camelCase keys and 202 on scan creation, all described by the OpenAPI document at ${PREFIX.V4}/openapi.json. The extension, CLI, Action and GitLab template already use it.`,
        href: "/docs/api/versioning",
      },
    ],
    breaking: [
      {
        title: "Everyone signs in again once",
        body: "Over HTTPS the old session cookie name is no longer read, so upgrading signs every user out once. A sign-in that was halfway through has to be started again.",
        href: "/docs/self-hosting/upgrades#upgrade",
      },
      {
        title: "Rolling back needs the backup taken before the upgrade",
        body: "API keys, webhook addresses and some secret settings are stored in a form 3.9.1 cannot read. Take a backup first, and restore it if you go back. Upgrade every instance that shares a database at the same time.",
        href: "/docs/self-hosting/upgrades#rollback",
      },
      {
        title: "API v3 is on its way out",
        body: sunset
          ? `v3 keeps answering until ${sunset}, with Deprecation and Sunset headers on every reply.`
          : "v3 keeps answering for six months after the release, with Deprecation and Sunset headers on every reply. An instance only answers 410 afterwards if its admin turns enforcement on.",
        href: "/docs/api/versioning",
      },
      {
        title: "The CLI exits differently",
        body: "A failed security gate and a failed run (an expired key, a network error) now exit with different codes. A pipeline that only checks for non-zero is unaffected; one that matches a specific number needs updating.",
        href: "/docs/cli",
      },
      {
        title: "Webhook type is validated",
        body: "The webhook type must be one of the valid options, or left out so it is worked out from the address. A misspelled type such as Discord instead of discord used to send plain data and report success.",
        href: "/docs/webhooks",
      },
    ],
    apiMigration: {
      intro: sunset
        ? `v3 keeps answering until ${sunset}, so nothing breaks on release day. Six changes cover most clients.`
        : "v3 keeps answering for six months, so nothing breaks on release day. Six changes cover most clients.",
      steps: [
        "Using the extension, CLI, Action or GitLab template? Update it. It already speaks v4.",
        `Change ${PREFIX.V3} to ${PREFIX.V4} in your base URL, once.`,
        "Read id where you read scanId. It is a string of 32 hex characters, and a number is refused with INVALID_ID.",
        "Accept any 2xx when you create a scan. It answers 202, and the Location header names the status URL.",
        "Branch on the error's code, and read details as an object.",
        "Rename findings_count, scanned_at and error_message to camelCase, and treat null as unlimited in a quota.",
      ],
      href: "/docs/api/migrate-v4",
    },
  };
}

const HIGHLIGHTS: Record<string, () => ReleaseHighlights> = {
  "4.0.0": release4,
};

export function highlightsFor(version: string): ReleaseHighlights | null {
  return HIGHLIGHTS[version]?.() ?? null;
}
