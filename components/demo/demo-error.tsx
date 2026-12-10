"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ROUTES, SUPPORT_EMAIL } from "@/lib/config/client-constants";
import { EmailLink } from "@/components/shared/email-link";
import { useAuth } from "@/components/providers/auth-provider";

interface DemoErrorProps {
  error: string;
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

function copyFor(statusCode: number | null, isBlocked: boolean, code?: string) {
  if (isBlocked) {
    return {
      title: "That target is off limits",
      button: "Back to the form",
    };
  }
  if (statusCode === 429 && code === "TARGET_RATE_LIMIT") {
    return {
      title: "This site has had too many demo scans",
      button: "Back to the form",
    };
  }
  if (statusCode === 429) {
    return {
      title: "Demo limit reached",
      button: "Back to the form",
    };
  }
  if (statusCode === 400) {
    return {
      title: "Check the address",
      button: "Edit the address",
    };
  }
  if (statusCode === null) {
    return {
      title: "Could not reach the scanner",
      button: "Try again",
    };
  }
  return {
    title: "The scan did not finish",
    button: retriesScan(statusCode) ? "Try again" : "Back to the form",
  };
}

/**
 * What stands in for the "Run scan" button when a scan fails: an alert that
 * names what happened and says it in the server's own words, with the one
 * action that makes sense under it. It sits in the hero beside the same
 * Target, Checks and Account panel as every other state of the page, so a
 * failed scan does not look like a different page.
 */
export function DemoError({
  error,
  details,
  statusCode,
  code,
  remaining,
  onRetry,
}: DemoErrorProps) {
  const { me } = useAuth();
  const isBlocked = code === "BLOCKED";
  const copy = copyFor(statusCode, isBlocked, code);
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
          {copy.title}
        </h2>
        <p className="mt-0.5 text-muted-foreground">{error}</p>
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
                {me?.userId ? "Go to Dashboard" : "Create a free account"}
              </Link>
            </Button>
            {!me?.userId && (
              <Button
                asChild
                size="lg"
                variant="outline"
                className="h-11 w-full px-6 sm:w-auto"
              >
                <Link href={ROUTES.LOGIN}>Sign in</Link>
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
            {copy.button}
          </Button>
        )}
      </div>

      {isBlocked && (
        <p className="mt-4 text-sm text-muted-foreground">
          If you think this target should be allowed, mail{" "}
          <EmailLink
            address={SUPPORT_EMAIL}
            reveal
            className="text-primary hover:underline underline-offset-4 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            our support team
          </EmailLink>
          .
        </p>
      )}
    </div>
  );
}
