"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { ROUTES } from "@/lib/config/client-constants";
import { extractCheckId } from "@/lib/scanner/check-id";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import type { NotApplicableCheck } from "./target-type";
import { useCheckText } from "@/components/scanner/use-check-text";

/**
 * The checks the target type ruled out, after the findings and collapsed.
 * Nothing here is a finding: none of it counts toward the grade, the totals
 * or the filters, and the section says so. Renders nothing for a scan that
 * ruled nothing out.
 */
export function NotApplicableList({
  checks,
  className,
}: {
  checks: NotApplicableCheck[];
  className?: string;
}) {
  const t = useTranslations("result");
  const checkText = useCheckText();
  if (checks.length === 0) return null;
  return (
    <details
      data-not-applicable
      className={cn(
        "group min-w-0 rounded-xl border border-border bg-card",
        className,
      )}
    >
      <summary
        className={cn(
          "flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden",
          focus.ring,
        )}
      >
        <ChevronRight
          aria-hidden
          className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        {t("notApplicableHeading", { count: checks.length })}
      </summary>
      <div className="border-t border-border/50 px-4 py-3">
        <p className="mb-2 text-xs text-muted-foreground">
          {t("notApplicableNote")}
        </p>
        <ul className="divide-y divide-border/50">
          {checks.map((check) => (
            <li key={check.id} className="py-1.5">
              <Link
                href={`${ROUTES.CHECKS}/${encodeURIComponent(extractCheckId(check.id))}`}
                className={cn(
                  "-my-0.5 block w-fit max-w-full rounded-sm py-0.5 text-sm text-foreground underline-offset-2 hover:underline",
                  focus.ring,
                )}
              >
                {checkText(check.title)}
              </Link>
              {check.reason && (
                <p className="text-xs text-muted-foreground">{check.reason}</p>
              )}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
