"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "lucide-react";
import { ThemedLogo } from "@/components/shared/themed-logo";
import {
  FailureActions,
  GoToVulnRadar,
  failureActionClass,
} from "@/components/shared/failure-actions";
import { Button } from "@/components/ui/button";
import { APP_NAME, ROUTES } from "@/lib/config/client-constants";
import { focus, transitions } from "@/lib/ui/animations";

const footerLinkClass = `-my-1.5 block py-1.5 text-primary hover:underline underline-offset-4 rounded-sm ${focus.ring}`;

/**
 * The body of app/not-found.tsx, split out so that file can stay a server
 * component and export metadata.
 *
 * Shares its composition with app/error.tsx (500) and app/global-error.tsx
 * (the literal-hex boundary that replaces <html> itself). Change one, change
 * all three.
 */
export function NotFoundView() {
  const t = useTranslations("errors");
  const router = useRouter();

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background px-4">
      <div className="w-full max-w-md flex flex-col items-center gap-8">
        <Link
          href={ROUTES.HOME}
          className={`flex items-center gap-2.5 rounded-sm ${transitions.default} ${focus.ring}`}
        >
          <ThemedLogo
            width={28}
            height={28}
            className="h-7 w-7"
            alt={t("logoAlt", { app: APP_NAME })}
          />
          <span className="text-xl font-mono font-semibold text-foreground tracking-tight">
            {APP_NAME}
          </span>
        </Link>

        <div className="flex flex-col items-center gap-3 text-center border-y border-border/50 py-8 w-full">
          <p className="font-mono text-6xl font-semibold text-foreground tabular-nums">
            404
          </p>
          <h1 className="text-lg font-semibold text-foreground">
            {t("notFoundTitle")}
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed max-w-sm">
            {t("notFoundBody")}
          </p>
        </div>

        {/* Primary sends signed-out visitors home rather than to a dashboard
            that would bounce them to the login screen. Same height and width
            as the outline button, stacked on a phone. */}
        <FailureActions>
          <GoToVulnRadar />
          <Button
            variant="outline"
            className={failureActionClass}
            onClick={() => router.back()}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            {t("goBack")}
          </Button>
        </FailureActions>

        <div className="flex gap-6 text-xs">
          <Link href={ROUTES.CONTACT} className={footerLinkClass}>
            {t("contact")}
          </Link>
          <Link href={ROUTES.DOCS} className={footerLinkClass}>
            {t("documentation")}
          </Link>
          <Link href={ROUTES.CHANGELOG} className={footerLinkClass}>
            {t("changelog")}
          </Link>
        </div>
      </div>
    </div>
  );
}
