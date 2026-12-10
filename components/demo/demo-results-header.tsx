"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ArrowRight, Check, LayoutDashboard, RefreshCw } from "lucide-react";
import { ROUTES } from "@/lib/config/client-constants";
import { useAuth } from "@/components/providers/auth-provider";
import type { ScanResult } from "@/lib/scanner/types";
import { demoAccountLinks } from "./demo-account-links";

interface DemoResultsHeaderProps {
  result: ScanResult;
  onScanAgain: () => void;
}

/**
 * The band above the demo's report: that the scan finished, the host it ran
 * on as the page's H1, and the two things to do next, one on each side of the
 * title on a wide screen and stacked full width on a phone.
 *
 * It does not state a verdict or print numbers. The ScanSummary card the
 * shared result renderer draws directly beneath it does that (grade, severity
 * strip, risk score, checks run, duration), and the page used to open with
 * two verdicts and two stat strips in two visual languages. What this band
 * adds is the target, which ScanResultDetail leaves to the page (it passes
 * `hideHeader` to ScanSummary on that assumption), and the demo's promise
 * that nothing was filtered.
 */
export function DemoResultsHeader({
  result,
  onScanAgain,
}: DemoResultsHeaderProps) {
  const { me } = useAuth();
  const isLoggedIn = !!me?.userId;

  const issues = result.findings.filter((f) => f.severity !== "info").length;
  const isPassing = issues === 0;
  const target = result.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const links = demoAccountLinks(result.url);

  return (
    <section className="mx-auto max-w-6xl px-4 pb-4 pt-4 sm:px-6 sm:pt-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start">
        <div className="min-w-0 flex-1">
          <p
            role="status"
            className={`mb-1.5 flex items-center gap-1.5 text-[13px] font-medium ${
              isPassing
                ? "text-[hsl(var(--success))]"
                : "text-[hsl(var(--warning))]"
            }`}
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            Scan complete
          </p>

          <h1 className="break-all font-mono text-xl font-semibold tracking-tight sm:text-3xl">
            {target}
          </h1>

          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {isPassing
              ? "Nothing came back on this run. The whole report is below, exactly as the scanner produced it."
              : `The scanner returned ${issues} ${issues === 1 ? "issue" : "issues"} plus whatever it noted for information. Everything it found is below, unfiltered.`}
          </p>

          {/* What crosses sign-up is the target, so say what the account is
              for in terms of it. */}
          {!isLoggedIn && links && (
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Create a free account to keep this result and get an email when{" "}
              <span className="break-all font-mono">{links.host}</span> changes.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:ml-auto sm:flex-row">
          <Button
            variant="outline"
            onClick={onScanAgain}
            className="gap-2 sm:w-auto"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Run scan again
          </Button>
          {isLoggedIn ? (
            <Button asChild className="gap-2 max-sm:h-11" data-primary-action>
              <Link href={links?.dashboard ?? ROUTES.DASHBOARD}>
                <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                {links
                  ? `Scan ${links.host} from your dashboard`
                  : "Go to Dashboard"}
              </Link>
            </Button>
          ) : (
            <Button asChild className="gap-2 max-sm:h-11" data-primary-action>
              <Link href={links?.signup ?? ROUTES.SIGNUP}>
                Create a free account
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
