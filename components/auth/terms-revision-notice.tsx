"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useAuth } from "@/components/providers/auth-provider";
import { ROUTES } from "@/lib/config/client-constants";
import {
  showTermsRevisionNotice,
  termsRevisionStorageKey,
} from "@/lib/auth/terms-revision";

/**
 * One-time notice that the Terms were revised (TERMS_REVISED_AT) for a
 * signed-in user who accepted them before that date. It asks for nothing:
 * re-acceptance is TERMS_UPDATED_AT's job. Dismissal is kept per revision
 * date, so the next revision shows it again.
 */
export function TermsRevisionNotice() {
  const { me } = useAuth();
  const revisedAt = me?.termsRevisedAt ?? null;
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (!revisedAt) return;
    let stored = false;
    try {
      stored = localStorage.getItem(termsRevisionStorageKey(revisedAt)) === "1";
    } catch {
      // Storage blocked: show it; dismissing just won't persist.
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot post-mount read of localStorage; keeps SSR/first-render output empty
    setDismissed(stored);
  }, [revisedAt]);

  if (
    !me?.userId ||
    !revisedAt ||
    !showTermsRevisionNotice(me.tosAcceptedAt, revisedAt, dismissed)
  ) {
    return null;
  }

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(termsRevisionStorageKey(revisedAt), "1");
    } catch {
      /* ignore: nothing to persist to */
    }
  };

  return (
    // Same bottom band as the offline banner, above the cookie notice by its
    // published height. The chat launcher lifts itself clear of it.
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+var(--vr-cookie-h,0px))] z-50 flex justify-center px-4">
      <div className="pointer-events-auto w-full max-w-xl rounded-lg bg-card shadow-lg">
        <InlineAlert
          tone="info"
          title="We updated the Terms of Service"
          onDismiss={dismiss}
        >
          {me.termsRevisionSummary && <p>{me.termsRevisionSummary}</p>}
          <p className="text-muted-foreground">
            Read{" "}
            <Link
              href={`${ROUTES.LEGAL_TERMS}#authorized-use-only`}
              onClick={dismiss}
              className="text-primary hover:underline"
            >
              section 4 of the Terms
            </Link>{" "}
            and{" "}
            <Link
              href={`${ROUTES.LEGAL_ACCEPTABLE_USE}#scanning-responsibility`}
              onClick={dismiss}
              className="text-primary hover:underline"
            >
              section 1 of the Acceptable Use Policy
            </Link>
            . There is nothing to accept.
          </p>
        </InlineAlert>
      </div>
    </div>
  );
}
