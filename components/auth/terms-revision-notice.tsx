"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useAuth } from "@/components/providers/auth-provider";
import { OPERATOR_MESSAGE_VALUES, ROUTES } from "@/lib/config/client-constants";
import { useIsomorphicLayoutEffect } from "@/lib/ui/use-isomorphic-layout-effect";
import { CONFIG_TERMS_REVISION_SUMMARY } from "@/lib/config/config-values";
import {
  showTermsRevisionNotice,
  termsRevisionStorageKey,
} from "@/lib/auth/terms-revision";

/**
 * One-time notice that the legal pages were revised (TERMS_REVISED_AT) for a
 * signed-in user who accepted the Terms before that date. It asks for nothing:
 * re-acceptance is TERMS_UPDATED_AT's job. Dismissal is kept per revision
 * date in this browser, so the next revision shows it again. An account made
 * on or after the revision date accepted the new text and never sees it.
 *
 * The words are translated while the admin-editable summary is still the
 * shipped one; a summary an operator wrote replaces them as written.
 */
export function TermsRevisionNotice() {
  const t = useTranslations("modals");
  const { me } = useAuth();
  const revisedAt = me?.termsRevisedAt ?? null;
  const [dismissed, setDismissed] = useState(true);

  // A layout effect, so on a phone the cookie notice that waits for this one
  // never gets a frame of its own first.
  useIsomorphicLayoutEffect(() => {
    if (!revisedAt) return;
    let stored = false;
    try {
      stored = localStorage.getItem(termsRevisionStorageKey(revisedAt)) === "1";
    } catch {
      // Storage blocked: show it; dismissing just won't persist.
    }
    // oxlint-disable-next-line react/set-state-in-effect -- one-shot post-mount read of localStorage; keeps SSR/first-render output empty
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

  const custom =
    me.termsRevisionSummary &&
    me.termsRevisionSummary !== CONFIG_TERMS_REVISION_SUMMARY
      ? me.termsRevisionSummary
      : null;

  const link = (href: string) =>
    function NoticeLink(chunks: React.ReactNode) {
      return (
        <Link
          href={href}
          onClick={dismiss}
          className="text-primary hover:underline"
        >
          {chunks}
        </Link>
      );
    };

  return (
    // Same bottom band as the offline banner, above the cookie notice by its
    // published height. The chat launcher lifts itself clear of it. On a phone
    // the cookie notice waits for this one (.vr-terms-notice, app/globals.css).
    <div className="vr-terms-notice pointer-events-none fixed inset-x-0 bottom-[calc(1rem+var(--vr-cookie-h,0px))] max-sm:bottom-[calc(1rem+var(--vr-tab-bar-h,0px)+env(safe-area-inset-bottom)+var(--vr-cookie-h,0px))] z-50 flex justify-center px-4">
      <div className="pointer-events-auto w-full max-w-xl rounded-lg bg-card shadow-lg">
        <InlineAlert
          tone="info"
          title={t("termsRevisionTitle")}
          onDismiss={dismiss}
        >
          <p>{custom ?? t("termsRevisionBody", OPERATOR_MESSAGE_VALUES)}</p>
          <p className="text-muted-foreground">
            {t.rich("termsRevisionLinks", {
              privacy: link(ROUTES.LEGAL_PRIVACY),
              terms: link(ROUTES.LEGAL_TERMS),
            })}
          </p>
        </InlineAlert>
      </div>
    </div>
  );
}
