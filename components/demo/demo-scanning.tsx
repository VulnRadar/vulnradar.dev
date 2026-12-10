"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TOTAL_CHECKS_LABEL } from "@/lib/config/client-constants";

const STEPS = [
  "Resolving the host and opening the connection",
  "Reading response headers and cookie flags",
  "Completing the TLS handshake and walking the certificate chain",
  "Resolving DNS, SPF, DMARC, and CAA records",
  "Parsing the HTML and linked JavaScript for exposed secrets",
];

/**
 * The scan in progress, in the place the "Run scan" button was. The scan is
 * one request and reports nothing until it ends, so the bar is indeterminate
 * and the clock is the real time since it started: no stage is ticked off
 * before it has happened. The steps are what a run covers, in the order it
 * works through them.
 */
export function DemoScanning({
  target,
  onCancel,
}: {
  /** The address being scanned, shown as the panel's heading. */
  target: string;
  /** Stops waiting for the answer and goes back to the form. */
  onCancel: () => void;
}) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div>
      <div className="rounded-xl border border-border bg-card p-4 sm:p-[18px]">
        <div className="flex items-baseline justify-between gap-3">
          <b className="min-w-0 break-all font-mono text-sm">{target}</b>
          <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">
            {seconds} s
          </span>
        </div>
        <p
          role="status"
          className="mt-2.5 flex items-center gap-2 text-sm text-primary"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Running {TOTAL_CHECKS_LABEL} checks
        </p>
        <div
          role="progressbar"
          aria-label="Scan progress"
          className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <span className="block h-full w-2/5 motion-safe:animate-pulse rounded-full bg-primary" />
        </div>
        <ul className="mt-3 divide-y divide-border/50 border-t border-border/50 text-sm">
          {STEPS.map((step) => (
            <li
              key={step}
              className="flex gap-3 py-2.5 leading-relaxed text-muted-foreground"
            >
              <span
                aria-hidden="true"
                className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60"
              />
              {step}
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <span className="text-[13px] text-muted-foreground">
          Modules run in parallel, so this is usually over in a couple of
          seconds. A slow DNS resolver or a long certificate chain can stretch
          it out.
        </span>
      </div>
    </div>
  );
}
