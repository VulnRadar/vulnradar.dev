"use client";

import { useTranslations } from "next-intl";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useOnline } from "@/lib/hooks/use-online";

/**
 * The one place the app admits it is offline.
 *
 * Mounted once in app/layout.tsx so it covers every route. Pinned to the
 * bottom rather than the top on purpose: the top edge already carries the
 * site-notification banner and the impersonation banner, both of which the
 * fixed header offsets itself below via CSS variables, and a third band up
 * there would have to join that arrangement for a state that lasts seconds.
 *
 * `live="polite"` (role="status") rather than the warning tone's default
 * assertive role: losing the connection is worth announcing, but not worth
 * interrupting whatever a screen reader is already reading out.
 */
export function OfflineBanner() {
  const online = useOnline();
  const t = useTranslations("offline");
  if (online) return null;

  return (
    <div
      // Lifted above the cookie notice by its published height. This pill is
      // z-70, above that bar's z-60, so at a flat bottom-4 it painted its own
      // two lines of text straight over the notice's copy on a phone, where
      // the notice is roughly 125px tall.
      className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+var(--vr-cookie-h,0px))] max-sm:bottom-[calc(1rem+var(--vr-tab-bar-h,0px)+env(safe-area-inset-bottom)+var(--vr-cookie-h,0px))] z-70 flex justify-center px-4 transition-[bottom] duration-300"
    >
      <InlineAlert
        tone="warning"
        live="polite"
        className="pointer-events-auto items-center shadow-lg backdrop-blur"
      >
        <span className="text-foreground">
          <span className="font-medium">{t("title")}</span> {t("body")}
        </span>
      </InlineAlert>
    </div>
  );
}
