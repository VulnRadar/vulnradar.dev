"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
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
 *
 * "Retry now" asks the server for one small answer instead of waiting for the
 * browser to notice. `navigator.onLine` is only trustworthy in the negative
 * direction and can stay false behind a VPN or a captive portal that is in
 * fact letting requests through, so a probe that comes back is believed over
 * the flag until the browser next reports a change.
 */
export function OfflineBanner() {
  const online = useOnline();
  const t = useTranslations("offline");
  const [probing, setProbing] = useState(false);
  const [reachable, setReachable] = useState(false);

  // A fresh online or offline report from the browser is newer than the probe.
  const [seenOnline, setSeenOnline] = useState(online);
  if (online !== seenOnline) {
    setSeenOnline(online);
    setReachable(false);
  }

  if (online || reachable) return null;

  async function retry() {
    setProbing(true);
    try {
      const res = await fetch("/", { method: "HEAD", cache: "no-store" });
      if (res.status > 0) setReachable(true);
    } catch {
      // Still unreachable: the banner stays, and the button works again.
    } finally {
      setProbing(false);
    }
  }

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
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8"
            disabled={probing}
            aria-busy={probing}
            onClick={retry}
          >
            {t("retry")}
          </Button>
        }
      >
        <span className="text-foreground">
          <span className="font-medium">{t("title")}</span> {t("body")}
        </span>
      </InlineAlert>
    </div>
  );
}
