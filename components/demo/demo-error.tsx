"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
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
      eyebrow: "Target refused",
      title: "That target is off limits",
      button: "Back to the form",
    };
  }
  if (statusCode === 429 && code === "TARGET_RATE_LIMIT") {
    return {
      eyebrow: "Site limit reached",
      title: "This site has had too many demo scans",
      button: "Back to the form",
    };
  }
  if (statusCode === 429) {
    return {
      eyebrow: "Limit reached",
      title: "Demo limit reached",
      button: "Back to the form",
    };
  }
  if (statusCode === 400) {
    return {
      eyebrow: "Scan not started",
      title: "Check the address",
      button: "Edit the address",
    };
  }
  if (statusCode === null) {
    return {
      eyebrow: "No answer",
      title: "Could not reach the scanner",
      button: "Try again",
    };
  }
  return {
    eyebrow: "Scan failed",
    title: "The scan did not finish",
    button: retriesScan(statusCode) ? "Try again" : "Back to the form",
  };
}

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

  return (
    <section className="pt-16 pb-20 sm:pt-24">
      <div className="max-w-2xl mx-auto px-4 sm:px-6">
        <p
          role="alert"
          className="font-mono text-xs uppercase tracking-wider text-destructive mb-3"
        >
          {copy.eyebrow}
        </p>

        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-3 text-balance">
          {copy.title}
        </h1>

        <p className="text-muted-foreground leading-relaxed mb-6">{error}</p>

        {details && (
          <div className="rounded-lg border border-border/50 bg-muted/30 px-4 py-3 mb-6">
            <p className="text-sm text-muted-foreground leading-relaxed">
              {details}
            </p>
          </div>
        )}

        {spent ? (
          <Button asChild>
            <Link href={me?.userId ? ROUTES.DASHBOARD : ROUTES.SIGNUP}>
              {me?.userId ? "Go to Dashboard" : "Create a free account"}
            </Link>
          </Button>
        ) : (
          <Button onClick={onRetry} className="gap-2">
            {retriesScan(statusCode) && (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            {copy.button}
          </Button>
        )}

        {isBlocked && (
          <p className="text-sm text-muted-foreground mt-6">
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
    </section>
  );
}
