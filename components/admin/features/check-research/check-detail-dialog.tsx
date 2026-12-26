"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DIALOG_FOOTER_BUTTON } from "@/components/shared/confirm-dialog";
import { useFormatters } from "@/lib/i18n/hooks";
import { fetchSourceAdvisories } from "./api";
import { changedFields, gateSummary, rangesInWords } from "./format";
import {
  GateCases,
  GateChip,
  GateHint,
  KevChip,
  ReferenceList,
  SeverityChip,
  SeverityHint,
  StatusChip,
} from "./parts";
import type { AdvisoryView, CheckView } from "./types";

function Heading({
  children,
  hint,
}: {
  children: React.ReactNode;
  hint?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <h3 className="text-sm font-semibold tracking-tight text-foreground">
        {children}
      </h3>
      {hint}
    </div>
  );
}

/** Advisory text is someone else's writing: printed as characters, never as markup. */
function AdvisoryText({ children }: { children: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** The advisories a check was drafted from, read when the dialog opens. */
function SourceAdvisories({ keys }: { keys: string[] }) {
  const t = useTranslations("adminContent.research");
  const [found, setFound] = useState<AdvisoryView[] | null>(null);
  const [failed, setFailed] = useState(false);

  // The key list is the dependency, so a reload that rebuilds the array does not refetch.
  const joined = keys.join(",");
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const next = await fetchSourceAdvisories(
          joined ? joined.split(",") : [],
          t,
        );
        if (live) setFound(next);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [joined, t]);

  if (keys.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">{t("detail.noAdvisory")}</p>
    );
  }
  if (failed) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("detail.advisoriesFailed", { keys: keys.join(", ") })}
      </p>
    );
  }
  if (!found) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("detail.advisoriesLoading")}
      </p>
    );
  }
  const missing = keys.filter((k) => !found.some((a) => a.advisoryId === k));
  return (
    <>
      <ul className="space-y-3">
        {found.map((a) => (
          <li
            key={a.advisoryId}
            className="space-y-1.5 rounded-lg border border-border/50 bg-card/50 p-3"
          >
            <p className="text-sm font-medium break-words">
              {a.id}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {a.source.toUpperCase()}
              </span>
            </p>
            {a.title && <AdvisoryText>{a.title}</AdvisoryText>}
            {a.summary && <AdvisoryText>{a.summary}</AdvisoryText>}
            <ReferenceList urls={a.references} />
          </li>
        ))}
      </ul>
      {missing.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {t("detail.advisoriesMissing", { keys: missing.join(", ") })}
        </p>
      )}
    </>
  );
}

/**
 * One draft or check, read as it will read on a finding, with everything a
 * person needs to decide: the advisories it came from, the gate's cases, the
 * model that wrote the prose.
 */
export function CheckDetailDialog({
  check,
  onClose,
}: {
  check: CheckView;
  onClose: () => void;
}) {
  const t = useTranslations("adminContent.research");
  const tCommon = useTranslations("adminShell.common");
  const fmt = useFormatters();
  const d = check.definition;
  const gate = gateSummary(check.gate, check.gateCurrent, t);
  const changes =
    check.before && check.proposal === "update"
      ? changedFields(check.before, d, t)
      : [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent variant="shell" size="lg">
        <DialogHeader>
          <DialogTitle>{d.title}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {check.checkId}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip status={check.status} />
            <SeverityChip severity={d.severity} />
            {d.kev && <KevChip dateAdded={d.kev.dateAdded} />}
            <GateChip check={check} />
            <SeverityHint />
          </div>

          {changes.length > 0 && (
            <section className="space-y-2">
              <Heading>{t("detail.changes")}</Heading>
              <ul className="space-y-3">
                {changes.map((c) => (
                  <li
                    key={c.label}
                    className="rounded-lg border border-border/50 bg-card/50 p-3"
                  >
                    <p className="text-xs font-medium text-muted-foreground">
                      {c.label}
                    </p>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <div>
                        <p className="text-xs text-muted-foreground">
                          {t("detail.before")}
                        </p>
                        <p className="whitespace-pre-wrap break-words text-sm">
                          {c.before}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">
                          {t("detail.after")}
                        </p>
                        <p className="whitespace-pre-wrap break-words text-sm">
                          {c.after}
                        </p>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-2">
            <Heading>{t("detail.finding")}</Heading>
            <div className="space-y-3 rounded-lg border border-border/50 bg-card/50 p-4">
              <p className="text-sm font-medium text-foreground">{d.title}</p>
              <p className="text-sm text-muted-foreground">{d.description}</p>
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {t("field.riskImpact")}
                </p>
                <p className="text-sm">{d.riskImpact}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {t("field.explanation")}
                </p>
                <p className="text-sm">{d.explanation}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {t("detail.howToFix")}
                </p>
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  {d.fixSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            </div>
          </section>

          <section className="space-y-2">
            <Heading>{t("detail.applies")}</Heading>
            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
              <dt className="text-muted-foreground">{t("detail.product")}</dt>
              <dd className="break-words">{check.product}</dd>
              <dt className="text-muted-foreground">{t("detail.cves")}</dt>
              <dd className="break-words">{check.cveIds.join(", ")}</dd>
              <dt className="text-muted-foreground">{t("field.ranges")}</dt>
              <dd className="break-words">{rangesInWords(d.ranges, t)}</dd>
            </dl>
            <ReferenceList urls={d.references} />
          </section>

          <section className="space-y-2">
            <Heading>{t("detail.sources")}</Heading>
            <SourceAdvisories keys={check.sourceKeys} />
          </section>

          <section className="space-y-2">
            <Heading hint={<GateHint />}>{t("detail.theGate")}</Heading>
            <p className="text-sm text-muted-foreground">{gate.label}</p>
            {gate.lines.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {gate.lines.map((line) => (
                  <li key={line} className="break-words">
                    {line}
                  </li>
                ))}
              </ul>
            )}
            <GateCases gate={check.gate} />
          </section>

          <section className="space-y-1">
            <Heading>{t("detail.origin")}</Heading>
            <p className="text-sm text-muted-foreground">
              {!check.model
                ? t("detail.noModel")
                : check.promptVersion !== null
                  ? t("detail.writtenByPrompt", {
                      model: check.model,
                      version: String(check.promptVersion),
                    })
                  : t("detail.writtenBy", { model: check.model })}{" "}
              {t("detail.created", {
                date: fmt.dateTime(check.createdAt) ?? "",
              })}
            </p>
          </section>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className={DIALOG_FOOTER_BUTTON}
          >
            {tCommon("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
