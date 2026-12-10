import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { ROUTES } from "@/lib/config/constants";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { SEVERITY_TONE } from "@/components/scanner/severity-badge";
import { SAMPLE_FINDING } from "./sample-finding";

const META: [string, string][] = [
  ["Category", SAMPLE_FINDING.category],
  ["Check ID", SAMPLE_FINDING.checkId],
  ["Severity", SAMPLE_FINDING.severity],
];

export function LandingSampleFinding() {
  return (
    <section className="py-8 sm:py-20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] gap-6 lg:gap-16 items-start">
          <div className="lg:pt-2">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
              This is a finding, in full
            </h2>
            <div className="space-y-4 text-muted-foreground leading-relaxed">
              <p>
                Nothing is summarised away. You get the response we saw, the
                reason it is a problem, and the config change that closes it.
              </p>
              <p>
                Finding IDs are stable. Put{" "}
                <code className="font-mono text-xs px-1.5 py-0.5 rounded-md bg-background border border-border/50 text-foreground">
                  {SAMPLE_FINDING.checkId}
                </code>{" "}
                in a PR description, a ticket, or a CI gate and it still
                resolves to the same check next month.
              </p>
            </div>
            <Link
              href={ROUTES.DEMO}
              className="inline-flex items-center mt-4.5 -mb-1.5 py-1.5 text-sm font-medium text-primary hover:underline underline-offset-4 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              See a full report
            </Link>
          </div>

          <article className="rounded-xl border border-border bg-card overflow-hidden min-w-0">
            <header className="px-4 py-4 sm:px-5 border-b border-border/60 flex items-start gap-3">
              <LeadingIcon
                icon={ShieldAlert}
                line="base"
                className={SEVERITY_TONE[SAMPLE_FINDING.severity].text}
              />
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold tracking-tight text-balance">
                  {SAMPLE_FINDING.title}
                </h3>
                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
                  No{" "}
                  <code className="font-mono text-xs px-1 py-0.5 rounded-md bg-muted text-foreground">
                    {SAMPLE_FINDING.headerName}
                  </code>{" "}
                  header on the response. Browsers get no instruction to stay on
                  HTTPS, so the first request of every session is downgradeable.
                </p>
              </div>
            </header>

            {/* a11y (SC 1.4.10): three fixed columns is about 100px each at a
                320px viewport, and each value is font-mono, so the metadata
                would be clipped at the narrow end and at 200% zoom. Below sm
                each fact is its own row, label left and value right, which is
                also the shortest the block gets on a phone; from sm up it is
                three cells with a rule between them. */}
            <dl className="grid grid-cols-1 divide-y divide-border/60 border-b border-border/60 text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              {META.map(([label, value]) => (
                <div
                  key={label}
                  className="flex min-w-0 items-center justify-between gap-3 px-4 py-2 sm:block sm:py-3"
                >
                  <dt className="text-muted-foreground sm:mb-1">{label}</dt>
                  <dd className="font-mono text-foreground">{value}</dd>
                </div>
              ))}
            </dl>

            <div className="p-4 sm:p-5 space-y-4 sm:space-y-5">
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-2">
                  Evidence
                </p>
                <pre className="rounded-lg border border-border/50 bg-muted/30 p-3 text-xs font-mono leading-5 overflow-x-auto">
                  <code>{SAMPLE_FINDING.evidence}</code>
                </pre>
              </div>

              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-2">
                  Fix
                </p>
                <pre className="rounded-lg border border-border/50 bg-muted/30 p-3 text-xs font-mono leading-5 overflow-x-auto">
                  <code>{SAMPLE_FINDING.fix}</code>
                </pre>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
