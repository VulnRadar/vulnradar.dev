"use client";

import { useId } from "react";
import Link from "next/link";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { useOpenUnlessPhone } from "./phone-disclosure";
import { APP_URL, ROUTES } from "@/lib/config/client-constants";
import { EXACT_CHECK_COUNT } from "@/lib/config/check-stats.generated";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import { apiPath } from "@/lib/api/api-path";
import { BULK_URLS_FREE, BULK_URLS_TOP } from "./plan-facts";

const API_BASE = `${APP_URL.replace(/\/$/, "")}${apiPath("")}`;

const SCAN_ID = "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f";

const CURL = `curl -X POST ${API_BASE}/scan \\
  -H "Authorization: Bearer $VULNRADAR_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://example.com",
    "scanners": ["headers", "tls", "content"]
  }'
# 202 Accepted: { "id": "${SCAN_ID}", "status": "pending" }

curl ${API_BASE}/scan/status/${SCAN_ID} \\
  -H "Authorization: Bearer $VULNRADAR_TOKEN"`;

function responseSample(checksRun: number) {
  return `{
  "id": "${SCAN_ID}",
  "status": "completed",
  "outcome": "complete",
  "result": {
    "id": "${SCAN_ID}",
    "url": "https://example.com",
    "scannedAt": "2026-06-23T19:02:11Z",
    "duration": 2841,
    "checksRun": ${checksRun},
    "summary": {
      "high": 0, "medium": 4, "low": 2, "info": 4, "total": 10
    },
    "findings": [
      {
        "id": "hsts-missing--v03177",
        "title": "Missing HTTP Strict Transport Security",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' not present.",
        "fixSteps": [
          "Add Strict-Transport-Security to all HTTPS responses.",
          "Set max-age to at least 31536000."
        ]
      }
    ]
  }
}`;
}

function CodeBlock({
  code,
  label,
  collapsibleOnPhone = false,
}: {
  code: string;
  label: string;
  /** The response sample is 30 lines: a phone gets it behind a Show button. */
  collapsibleOnPhone?: boolean;
}) {
  const { copied, copy } = useCopyFeedback();
  const [open, setOpen] = useOpenUnlessPhone();
  const bodyId = useId();
  const shown = !collapsibleOnPhone || open;

  return (
    <div className="rounded-xl border border-border/60 bg-muted/40 overflow-hidden min-w-0">
      <div
        className={cn(
          "flex items-center justify-between gap-2 pl-4 pr-2 py-2",
          shown && "border-b border-border/60",
        )}
      >
        <span className="font-mono text-xs text-muted-foreground">{label}</span>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Copy ${label} snippet`}
            onClick={() => void copy(code)}
            className="h-7 px-2 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            {copied ? (
              <Check aria-hidden className="h-3.5 w-3.5 text-primary" />
            ) : (
              <Copy aria-hidden className="h-3.5 w-3.5" />
            )}
            <span className="sr-only sm:not-sr-only">
              {copied ? "Copied" : "Copy"}
            </span>
          </Button>
          <CopiedAnnouncement copied={copied} noun={`${label} snippet`} />
          {collapsibleOnPhone && (
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => setOpen(!open)}
              className="h-7 px-2 gap-1.5 text-xs text-muted-foreground hover:text-foreground sm:hidden"
            >
              {open ? "Hide" : "Show"}
              <ChevronDown
                aria-hidden
                className={cn("h-3.5 w-3.5", open && "rotate-180")}
              />
            </Button>
          )}
        </div>
      </div>
      <pre
        id={bodyId}
        hidden={!shown}
        className="p-4 overflow-x-auto text-xs leading-6 font-mono text-foreground/90"
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

interface LandingApiExampleProps {
  checkCount: string;
}

export function LandingApiExample({ checkCount }: LandingApiExampleProps) {
  return (
    <section className="py-8 sm:py-20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-6 lg:gap-14 items-start">
          <div className="space-y-3 min-w-0 order-last lg:order-none">
            <CodeBlock code={CURL} label="request.sh" />
            <CodeBlock
              code={responseSample(EXACT_CHECK_COUNT)}
              label="response.json"
              collapsibleOnPhone
            />
          </div>

          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
              Two calls. Bearer token. JSON out.
            </h2>
            <p className="text-muted-foreground leading-relaxed mb-6">
              The engine behind the dashboard starts a scan at{" "}
              <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-muted border border-border/60 text-foreground">
                {apiPath("/scan")}
              </code>
              and answers with an id. Poll the status URL and the findings come
              back with the same IDs, severities and evidence you see in the
              interface. Drop it in a GitHub Action or a cron job and stop
              opening the site to check.
            </p>

            <dl className="space-y-3 text-sm border-t border-border/50 pt-5 mb-6">
              {[
                [
                  "Auth",
                  "Bearer tokens with scan:write, scan:read, and scan:delete scopes per key, encrypted at rest",
                ],
                [
                  "Bulk",
                  `${apiPath("/scan/bulk")} takes ${BULK_URLS_FREE} URLs per request on the free tier, ${BULK_URLS_TOP} on the top plan`,
                ],
                [
                  "Webhooks",
                  "Fire on completion into Slack, Discord, or your own handler",
                ],
                ["Reference", "Every field and every finding ID is documented"],
                [
                  "Playground",
                  "Send live calls in the browser and copy each one as curl, Python, JavaScript, Go, PHP, Java, Ruby, or C#",
                ],
              ].map(([term, def]) => (
                <div key={term} className="flex gap-3">
                  <dt className="font-mono text-xs text-muted-foreground w-[84px] shrink-0 pt-0.5">
                    {term}
                  </dt>
                  <dd className="text-muted-foreground leading-relaxed">
                    {def}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <Button asChild className="h-11 sm:h-9">
                <Link href={ROUTES.API_PLAYGROUND}>
                  Try it in the playground
                </Link>
              </Button>
              <Link
                href={ROUTES.DOCS_API}
                className="inline-flex min-h-6 items-center gap-1 text-sm font-medium text-primary hover:underline underline-offset-4 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                Read the API docs
                <ChevronRight aria-hidden className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
