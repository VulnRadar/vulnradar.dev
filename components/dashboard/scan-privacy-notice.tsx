"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  refreshAuthCache,
  useAuth,
} from "@/components/providers/auth-provider";
import { useDashboardSeed } from "./dashboard-seed";
import { API, ROUTES } from "@/lib/config/client-constants";

/** Kept with the account's other seen-once hints, so it shows on one device only. */
export const SCAN_PRIVACY_NOTICE = "scan-privacy";

/**
 * Shown once to an account whose new scans are public: new accounts start
 * private, and the ones made before that kept what they had. Says what a
 * public scan shows and offers the switch.
 */
export function ScanPrivacyNotice() {
  const t = useTranslations("dashboard");
  const { me } = useAuth();
  const seed = useDashboardSeed();
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // Before /auth/me answers, the server's copy says what it will.
  const account = me?.userId ? me : seed;
  if (
    closed ||
    !account ||
    account.scansPrivateByDefault ||
    account.uiState?.tourHints?.[SCAN_PRIVACY_NOTICE]
  ) {
    return null;
  }

  const send = (url: string, method: string, body: object) =>
    fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(
      (res) => res.ok,
      () => false,
    );

  async function dismiss() {
    setClosed(true);
    // A failed save only means the notice comes back on the next visit.
    await send(API.ACCOUNT_UI_STATE, "PATCH", {
      tourHint: SCAN_PRIVACY_NOTICE,
    });
    refreshAuthCache();
  }

  async function goPrivate() {
    setBusy(true);
    setFailed(false);
    const saved = await send(API.ACCOUNT_PRIVACY, "PUT", {
      scansPrivateByDefault: true,
    });
    setBusy(false);
    if (saved) await dismiss();
    else setFailed(true);
  }

  return (
    <InlineAlert
      tone="info"
      live="off"
      title={t("scanPrivacyTitle")}
      onDismiss={dismiss}
      actions={
        <>
          <Button
            size="sm"
            className="h-11 sm:h-8"
            onClick={goPrivate}
            disabled={busy}
          >
            {t("scanPrivacyAction")}
          </Button>
          <Button variant="ghost" size="sm" className="h-11 sm:h-8" asChild>
            <Link href={`${ROUTES.PROFILE}?tab=privacy`}>
              {t("scanPrivacySettings")}
            </Link>
          </Button>
        </>
      }
    >
      <p>{t("scanPrivacyBody")}</p>
      {failed && <p role="alert">{t("scanPrivacyFailed")}</p>}
    </InlineAlert>
  );
}
