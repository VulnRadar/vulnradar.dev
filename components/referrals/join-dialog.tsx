"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InlineAlert } from "@/components/shared/inline-alert";
import { DIALOG_FOOTER_BUTTON } from "@/components/shared/confirm-dialog";
import { API, ROUTES } from "@/lib/config/client-constants";
import { apiPost } from "@/lib/api/client";

/**
 * Joining records the terms version that was on screen, so the box has to be
 * ticked first and the version sent is the one the page was loaded with:
 * the server refuses a stale one and the member reads the new terms.
 * A bottom sheet on a phone, a dialog from sm up.
 */
export function JoinDialog({
  termsVersion,
  onOpenChange,
  onJoined,
}: {
  termsVersion: string;
  onOpenChange: (open: boolean) => void;
  onJoined: () => void;
}) {
  const t = useTranslations("referrals");
  const [agreed, setAgreed] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    if (!agreed || joining) return;
    setJoining(true);
    setError(null);
    try {
      await apiPost(API.REFERRALS, { action: "join", termsVersion });
      onJoined();
      onOpenChange(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(message || t("join.failed"));
    } finally {
      setJoining(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !joining && onOpenChange(next)}>
      <DialogContent variant="shell" size="sm" phoneSheet>
        <DialogHeader>
          <DialogTitle>{t("join.title")}</DialogTitle>
          <DialogDescription>{t("join.description")}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-3">
            <div className="flex items-start gap-3">
              <Checkbox
                id="referral-terms"
                checked={agreed}
                onCheckedChange={(v) => setAgreed(v === true)}
                className="mt-0.5"
              />
              <Label
                htmlFor="referral-terms"
                className="-my-1 py-1 text-sm font-normal leading-snug"
              >
                {t.rich("join.agree", {
                  terms: (chunks) => (
                    <Link
                      href={ROUTES.REFERRAL_TERMS}
                      target="_blank"
                      className="font-medium text-primary underline-offset-2 hover:underline"
                    >
                      {chunks}
                    </Link>
                  ),
                })}
              </Label>
            </div>
            {error && <InlineAlert tone="error">{error}</InlineAlert>}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="ghost"
            className={DIALOG_FOOTER_BUTTON}
            disabled={joining}
            onClick={() => onOpenChange(false)}
          >
            {t("join.cancel")}
          </Button>
          <Button
            className={`gap-2 ${DIALOG_FOOTER_BUTTON}`}
            disabled={!agreed || joining}
            onClick={join}
          >
            {joining && (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            )}
            {joining ? t("join.joining") : t("join.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
