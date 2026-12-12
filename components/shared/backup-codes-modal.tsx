"use client";

import { useCallback, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModalShell } from "@/components/ui/modal-shell";
import { PUBLIC_PATHS } from "@/lib/config/public-paths";
import { useAuth } from "@/components/providers/auth-provider";
import { ROUTES } from "@/lib/config/client-constants";

/**
 * Full-screen reminder for an account whose stored 2FA backup codes cannot be
 * verified any more (an unparseable or pre-hashing value).
 *
 * Mounted through backup-codes-mount.tsx, which imports this file only for an
 * account that has the problem. It lived at the bottom of notification-center
 * until then, which meant the bell's module was in the root layout's graph for
 * the sake of one modal almost nobody sees.
 */
export function BackupCodesModal() {
  const t = useTranslations("common");
  const pathname = usePathname();
  const [dismissed, setDismissed] = useState(false);
  const { me } = useAuth();

  const isPublicRoute = PUBLIC_PATHS.some((p) => {
    if (p === "/" || p === "/landing") return pathname === p;
    return pathname.startsWith(p);
  });

  const show = Boolean(
    !isPublicRoute && me?.userId && me?.backupCodesInvalid && !dismissed,
  );

  // Was a `closing` flag plus a 200ms setTimeout driving an exit animation on
  // a hand-rolled scrim. ModalShell unmounts on close like every other modal
  // in the app, so the flag had nothing left to animate.
  const handleDismiss = useCallback(() => setDismissed(true), []);

  // The full-bleed destructive rail, the "Security Alert" eyebrow and the
  // centred icon plate are gone: the header band's own mark carries the
  // destructive tone, and none of the three exist on any other modal.
  return (
    <ModalShell
      open={show}
      onClose={handleDismiss}
      title={t("backupTitle")}
      description={t("backupDescription")}
      icon={
        <AlertTriangle
          className="h-4 w-4 shrink-0 text-destructive"
          aria-hidden="true"
        />
      }
      size="md"
      footer={
        <>
          <Button
            variant="outline"
            size="sm"
            className="bg-transparent"
            onClick={handleDismiss}
          >
            {t("backupLater")}
          </Button>
          <Button size="sm" asChild>
            <a href={`${ROUTES.PROFILE}?tab=security`} onClick={handleDismiss}>
              {t("backupRotate")}
            </a>
          </Button>
        </>
      }
    >
      <div className="rounded-lg bg-destructive/5 border border-destructive/20 px-3 py-2.5">
        <p className="text-xs text-destructive font-medium">
          {t("backupWarning")}
        </p>
      </div>
    </ModalShell>
  );
}
