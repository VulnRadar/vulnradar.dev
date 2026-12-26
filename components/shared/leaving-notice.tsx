"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import { InlineAlert } from "@/components/shared/inline-alert";
import type { Leaving } from "@/components/shared/leaving-notice-mount";
import { APP_NAME } from "@/lib/config/client-constants";
import { trustHost } from "@/components/shared/outside-link";

export function LeavingNotice({
  url,
  untrusted,
  onClose,
}: Leaving & { onClose: () => void }) {
  const t = useTranslations("common");
  const { copied, copy } = useCopyFeedback();
  const [remember, setRemember] = useState(false);

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="text-balance">
            {t("leavingTitle", { app: APP_NAME })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(untrusted ? "leavingUntrusted" : "leavingBody", {
              app: APP_NAME,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="min-w-0 rounded-md border border-border/50 bg-muted/30 p-3">
          <p
            className="wrap-anywhere font-mono text-lg font-semibold text-foreground"
            data-leaving-host
          >
            {url.host}
          </p>
          <p className="mt-1 max-h-24 overflow-y-auto wrap-anywhere font-mono text-xs text-muted-foreground">
            {url.href}
          </p>
        </div>
        {/* The browser spells such a name out as xn--, which is what is shown. */}
        {/(^|\.)xn--/.test(url.hostname) && (
          <InlineAlert tone="warning">{t("leavingLookalike")}</InlineAlert>
        )}

        {!untrusted && (
          <label className="flex min-h-11 items-center gap-2 text-sm text-foreground sm:min-h-6">
            <Checkbox
              checked={remember}
              onCheckedChange={(checked) => setRemember(checked === true)}
            />
            <span className="min-w-0 break-words">
              {t("leavingRemember", { host: url.host })}
            </span>
          </label>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel>{t("leavingStay")}</AlertDialogCancel>
          <Button variant="outline" onClick={() => copy(url.href)}>
            {copied ? t("leavingCopied") : t("leavingCopy")}
          </Button>
          <CopiedAnnouncement copied={copied} noun={t("leavingLinkNoun")} />
          <AlertDialogAction asChild>
            <a
              href={url.href}
              target="_blank"
              rel="noopener noreferrer"
              data-leaving-confirmed
              onClick={() => {
                if (remember) trustHost(url.host);
              }}
            >
              {t("leavingGo")}
            </a>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
