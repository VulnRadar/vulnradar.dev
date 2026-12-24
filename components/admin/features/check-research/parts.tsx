import { Check, X } from "lucide-react";
import { StatusPill } from "@/components/admin/shared";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { InfoHint } from "@/components/shared/info-hint";
import { safeHref } from "@/lib/ui/utils";
import {
  SEVERITY_TONE,
  SEVERITY_WORD,
  STATUS_TONE,
  STATUS_WORD,
  gateSummary,
} from "./format";
import type {
  CheckView,
  GateResult,
  InstanceCheckStatus,
  Severity,
} from "./types";

export function SeverityChip({ severity }: { severity: Severity }) {
  return (
    <StatusPill tone={SEVERITY_TONE[severity]}>
      {SEVERITY_WORD[severity]}
    </StatusPill>
  );
}

export function KevChip({ dateAdded }: { dateAdded?: string }) {
  return (
    <StatusPill tone="crit">
      {dateAdded ? `Known exploited since ${dateAdded}` : "Known exploited"}
    </StatusPill>
  );
}

export function StatusChip({ status }: { status: InstanceCheckStatus }) {
  return (
    <StatusPill tone={STATUS_TONE[status]}>{STATUS_WORD[status]}</StatusPill>
  );
}

export function GateChip({ check }: { check: CheckView }) {
  const summary = gateSummary(check.gate, check.gateCurrent);
  return <StatusPill tone={summary.tone}>{summary.label}</StatusPill>;
}

/** Why a word like "Known exploited" or "Gate passed" is on a row. */
export function SeverityHint() {
  return (
    <InfoHint label="About severity and known exploited" size="lg">
      Severity is worked out in code from the advisory&apos;s CVSS score, or the
      database&apos;s own rating when it has no score. A listing in CISA&apos;s
      Known Exploited Vulnerabilities catalog raises it to at least high. The AI
      never sets either.
    </InfoHint>
  );
}

export function GateHint() {
  return (
    <InfoHint label="About the gate" size="lg">
      Before a draft can run, it is held against made-up inventories: versions
      inside the range must fire, versions outside it and look-alike products
      must stay quiet. A check that fires on a look-alike is refused here, not
      after it has reported something false on a real scan.
    </InfoHint>
  );
}

/** Pass or fail per gate case, in words as well as an icon. */
export function GateCases({ gate }: { gate: GateResult | null }) {
  const cases = gate?.cases ?? [];
  if (cases.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {gate
          ? "The gate recorded no individual cases."
          : "The gate has not run for this draft."}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border/50 rounded-lg border border-border/50">
      {cases.map((c) => (
        <li key={c.name} className="flex items-start gap-2.5 px-3 py-2 text-sm">
          <LeadingIcon
            icon={c.passed ? Check : X}
            className={
              c.passed ? "text-[hsl(var(--success))]" : "text-destructive"
            }
          />
          <span className="min-w-0 flex-1">
            <span className="break-words">{c.name}</span>
            <span className="sr-only">
              {c.passed ? ": passed" : ": failed"}
            </span>
            {c.detail && (
              <span className="block text-xs text-muted-foreground break-words">
                {c.detail}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Reference URLs from an advisory or a definition, as links only when they are
 * https. Anything else prints as text: it is somebody else's writing.
 */
export function ReferenceList({ urls }: { urls: readonly string[] }) {
  if (urls.length === 0) {
    return <p className="text-sm text-muted-foreground">No references.</p>;
  }
  return (
    <ul className="space-y-1">
      {urls.map((url) => {
        const href = safeHref(url, "");
        const isHttps = href.startsWith("https://");
        return (
          <li key={url} className="min-w-0 text-sm">
            {isHttps ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="-my-1 block rounded-sm py-1 wrap-anywhere text-[hsl(var(--primary-text))] underline underline-offset-2 hover:text-foreground"
              >
                {url}
              </a>
            ) : (
              <span className="wrap-anywhere text-muted-foreground">{url}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
