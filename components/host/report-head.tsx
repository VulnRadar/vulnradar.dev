import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { safeHref } from "@/lib/ui/utils";

/**
 * The head of the two public report pages (shared-scan.html, host-report.html):
 * a back button, the subject and who it is from, and the actions on one line.
 * Nothing is hidden on a phone: below sm the actions wrap to their own line
 * under the heading, so a long hostname keeps the width. The sign-up button is
 * a pill, the marketing CTA. The export and share menu is the caller's, because
 * both pages hand it the same ScanActionsMenu.
 */
export function ReportHead({
  heading,
  sub,
  siteUrl,
  ctaHref,
  ctaLabel,
  onBack,
  menu,
}: {
  /** The page's h1 (CopyableHeading). */
  heading: ReactNode;
  /** Who shared it, or what the page is: under the heading. */
  sub?: ReactNode;
  siteUrl: string;
  ctaHref: string;
  ctaLabel: string;
  /** Omit to hide the back button (a page opened cold has nowhere to go back to). */
  onBack?: () => void;
  menu: ReactNode;
}) {
  const t = useTranslations("host");
  return (
    <div
      data-skeleton-section="head"
      className="flex flex-wrap items-center gap-x-2.5 gap-y-2 sm:flex-nowrap sm:gap-3.5"
    >
      {onBack && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label={t("back")}
          className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
        >
          <ArrowLeft aria-hidden className="h-4 w-4" />
        </Button>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">{heading}</div>
        {sub}
      </div>
      <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:flex-wrap max-sm:justify-end">
        <Button asChild variant="outline" size="sm" className="max-sm:h-11">
          <a href={safeHref(siteUrl)} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden className="h-4 w-4" />
            <span>{t("visitSite")}</span>
          </a>
        </Button>
        <Button
          asChild
          size="sm"
          shape="pill"
          className="max-sm:h-11 max-sm:px-4"
          data-primary-action
        >
          <Link href={ctaHref}>{ctaLabel}</Link>
        </Button>
        {menu}
      </div>
    </div>
  );
}
