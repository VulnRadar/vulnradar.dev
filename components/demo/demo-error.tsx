"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ROUTES } from "@/lib/config/client-constants";
import { EmailLink } from "@/components/shared/email-link";
import { useAuth } from "@/components/providers/auth-provider";
import { supportEmail } from "@/lib/config/support-email";

interface DemoErrorProps {
  /** The reason a target is refused, which an admin wrote (the block rule's
   *  own note). It is data, not an API sentence, so it is shown as it is. */
  details?: string;
  /** The HTTP status of the answer, or null when none arrived. */
  statusCode: number | null;
  /** The machine code the API sent (BLOCKED, TARGET_RATE_LIMIT), if any. */
  code?: string;
  /** Demo scans left on this connection, when the answer said. */
  remaining?: number | null;
  onRetry: () => void;
}

/** A network failure or a 5xx may pass on its own, so the button runs the scan again. */
export function retriesScan(statusCode: number | null): boolean {
  return statusCode === null || statusCode >= 500;
}

type Case = "blocked" | "site" | "limit" | "address" | "unreachable" | "failed";

/** Which message the answer maps to. Keyed on the status and the code, never
 *  on the server's sentence, so the words are always the reader's language. */
function caseFor(
  statusCode: number | null,
  isBlocked: boolean,
  code?: string,
): Case {
  if (isBlocked) return "blocked";
  if (statusCode === 429 && code === "TARGET_RATE_LIMIT") return "site";
  if (statusCode === 429) return "limit";
  if (statusCode === 400) return "address";
  if (statusCode === null) return "unreachable";
  return "failed";
}

/**
 * What stands in for the "Run scan" button when a scan fails: an alert that
 * names what happened and says it in the server's own words, with the one
 * action that makes sense under it. It sits in the hero beside the same
 * Target, Checks and Account panel as every other state of the page, so a
 * failed scan does not look like a different page.
 */
export function DemoError({
  details,
  statusCode,
  code,
  remaining,
  onRetry,
}: DemoErrorProps) {
  const t = useTranslations("demo");
  const { me } = useAuth();
  const isBlocked = code === "BLOCKED";
  const which = caseFor(statusCode, isBlocked, code);
  const goesBack = which === "blocked" || which === "site" || which === "limit";
  // Spent on this connection: going back to the form cannot get a scan the
  // limiter will not give, so the way forward is an account. A per-site limit
  // is other visitors' doing and a different address still works.
  const spent = statusCode === 429 && remaining === 0;
  // A limit is something to wait out, not something that broke.
  const tone = statusCode === 429 ? "warning" : "error";

  return (
    <div>
      <InlineAlert tone={tone} className="text-foreground">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t(`err.${which}.title`)}
        </h2>
        <p className="mt-0.5 text-muted-foreground">{t(`err.${which}.body`)}</p>
        {details && <p className="mt-1.5 text-muted-foreground">{details}</p>}
      </InlineAlert>

      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
        {spent ? (
          <>
            <Button
              asChild
              size="lg"
              className="h-11 w-full px-6 sm:w-auto"
              data-primary-action
            >
              <Link href={me?.userId ? ROUTES.DASHBOARD : ROUTES.SIGNUP}>
                {me?.userId ? t("goDashboard") : t("createAccount")}
              </Link>
            </Button>
            {!me?.userId && (
              <Button
                asChild
                size="lg"
                variant="outline"
                className="h-11 w-full px-6 sm:w-auto"
              >
                <Link href={ROUTES.LOGIN}>{t("signIn")}</Link>
              </Button>
            )}
          </>
        ) : (
          <Button
            size="lg"
            onClick={onRetry}
            className="h-11 w-full gap-2 px-6 sm:w-auto"
            data-primary-action
          >
            {retriesScan(statusCode) && (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            {which === "address"
              ? t("btnEdit")
              : goesBack || !retriesScan(statusCode)
                ? t("btnBack")
                : t("btnRetry")}
          </Button>
        )}
      </div>

      {isBlocked && (
        <p className="mt-4 text-sm text-muted-foreground">
          {t.rich("blockedHelp", {
            link: (chunks) => (
              <EmailLink
                address={supportEmail()}
                reveal
                className="text-primary underline underline-offset-4 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {chunks}
              </EmailLink>
            ),
          })}
        </p>
      )}
    </div>
  );
}
