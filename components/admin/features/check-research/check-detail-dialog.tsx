"use client";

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
import { formatDateTime } from "@/lib/ui/format-date";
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
import type { CheckView } from "./types";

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
  const d = check.definition;
  const gate = gateSummary(check.gate, check.gateCurrent);
  const changes =
    check.before && check.proposal === "update"
      ? changedFields(check.before, d)
      : [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent variant="shell" size="lg">
        <DialogHeader>
          <DialogTitle>{d.title}</DialogTitle>
          <DialogDescription className="break-all">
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
              <Heading>What this update changes</Heading>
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
                        <p className="text-xs text-muted-foreground">Before</p>
                        <p className="whitespace-pre-wrap break-words text-sm">
                          {c.before}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">After</p>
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
            <Heading>The finding</Heading>
            <div className="space-y-3 rounded-lg border border-border/50 bg-card/50 p-4">
              <p className="text-sm font-medium text-foreground">{d.title}</p>
              <p className="text-sm text-muted-foreground">{d.description}</p>
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  Risk
                </p>
                <p className="text-sm">{d.riskImpact}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  Explanation
                </p>
                <p className="text-sm">{d.explanation}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  How to fix it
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
            <Heading>Where it applies</Heading>
            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
              <dt className="text-muted-foreground">Product</dt>
              <dd className="break-words">{check.product}</dd>
              <dt className="text-muted-foreground">CVEs</dt>
              <dd className="break-words">{check.cveIds.join(", ")}</dd>
              <dt className="text-muted-foreground">Affected versions</dt>
              <dd className="break-words">{rangesInWords(d.ranges)}</dd>
            </dl>
            <ReferenceList urls={d.references} />
          </section>

          <section className="space-y-2">
            <Heading>Source advisories</Heading>
            {check.sources.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No advisory is recorded for this check.
              </p>
            ) : (
              <ul className="space-y-3">
                {check.sources.map((s) => (
                  <li
                    key={`${s.source}:${s.advisoryId}`}
                    className="space-y-1.5 rounded-lg border border-border/50 bg-card/50 p-3"
                  >
                    <p className="text-sm font-medium break-words">
                      {s.advisoryId}
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        {s.source.toUpperCase()}
                      </span>
                    </p>
                    {s.title && <AdvisoryText>{s.title}</AdvisoryText>}
                    {s.summary && <AdvisoryText>{s.summary}</AdvisoryText>}
                    <ReferenceList urls={s.references} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2">
            <Heading hint={<GateHint />}>The gate</Heading>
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
            <Heading>Where the words came from</Heading>
            <p className="text-sm text-muted-foreground">
              {check.model
                ? `Written by ${check.model}${
                    check.promptVersion !== null
                      ? `, prompt version ${check.promptVersion}`
                      : ""
                  }. Code set the product, CVEs, ranges and severity.`
                : "Not written by a model."}{" "}
              Created {formatDateTime(check.createdAt)}.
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
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
