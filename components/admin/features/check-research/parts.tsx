import { Check, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { StatusPill } from "@/components/admin/shared";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { InfoHint } from "@/components/shared/info-hint";
import { safeHref } from "@/lib/ui/utils";
import { SEVERITY_TONE, STATUS_TONE, gateSummary } from "./format";
import type {
  CheckView,
  GateResult,
  InstanceCheckStatus,
  Severity,
} from "./types";

export function SeverityChip({ severity }: { severity: Severity }) {
  const t = useTranslations("adminContent.research");
  return (
    <StatusPill tone={SEVERITY_TONE[severity]}>
      {t(`severity.${severity}`)}
    </StatusPill>
  );
}

export function KevChip({ dateAdded }: { dateAdded?: string }) {
  const t = useTranslations("adminContent.research");
  return (
    <StatusPill tone="crit">
      {dateAdded ? t("kevSince", { date: dateAdded }) : t("field.kev")}
    </StatusPill>
  );
}

export function StatusChip({ status }: { status: InstanceCheckStatus }) {
  const t = useTranslations("adminContent.research");
  return (
    <StatusPill tone={STATUS_TONE[status]}>
      {t(`checkStatus.${status}`)}
    </StatusPill>
  );
}

export function GateChip({ check }: { check: CheckView }) {
  const t = useTranslations("adminContent.research");
  const summary = gateSummary(check.gate, check.gateCurrent, t);
  return <StatusPill tone={summary.tone}>{summary.label}</StatusPill>;
}

/** Why a word like "Known exploited" or "Gate passed" is on a row. */
export function SeverityHint() {
  const t = useTranslations("adminContent.research");
  return (
    <InfoHint label={t("severityHintLabel")} size="lg">
      {t("severityHint")}
    </InfoHint>
  );
}

export function GateHint() {
  const t = useTranslations("adminContent.research");
  return (
    <InfoHint label={t("gateHintLabel")} size="lg">
      {t("gateHint")}
    </InfoHint>
  );
}

/** Pass or fail per gate case, in words as well as an icon. */
export function GateCases({ gate }: { gate: GateResult | null }) {
  const t = useTranslations("adminContent.research");
  const cases = gate?.cases ?? [];
  if (cases.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {gate ? t("cases.none") : t("cases.notRun")}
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
              {c.passed ? t("cases.passed") : t("cases.failed")}
            </span>
            {c.detail && (
              <span className="block text-xs text-muted-foreground break-words">
                {c.expected === undefined
                  ? c.detail
                  : t(
                      `gate.case.${c.expected ? "fire" : "quiet"}${c.passed === c.expected ? "Fired" : "Quiet"}`,
                    )}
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
  const t = useTranslations("adminContent.research");
  if (urls.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("noReferences")}</p>;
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
