"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  StaffSecondFactorDialog,
  type StaffSecondFactorCredentials,
  type StaffSecondFactorResult,
} from "@/components/admin/shared/staff-second-factor-dialog";
import { API } from "@/lib/config/client-constants";
import { FROZEN } from "@/lib/api/frozen-paths";
import { RevenuePanel } from "./revenue-parts";

type Step = "webhook" | "products";

export const STRIPE_SETUP_URLS: Record<Step, string> = {
  webhook: API.STRIPE_SETUP_WEBHOOK,
  products: API.STRIPE_SETUP_PRODUCTS,
};

/**
 * The two one-time Stripe setup actions, shown on Admin > Revenue until the
 * first webhook event arrives. Both write to the live Stripe account, so each
 * asks for the password and a second factor. The webhook's signing secret is
 * never returned by the server, so this says where to read it instead.
 */
export function StripeSetupPanel() {
  const t = useTranslations("adminContent.revenue");
  const [pending, setPending] = useState<Step | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const run = async (
    step: Step,
    { password, totpCode }: StaffSecondFactorCredentials,
  ): Promise<StaffSecondFactorResult> => {
    const failed = t(`setup.${step}.failed`);
    try {
      const res = await fetch(STRIPE_SETUP_URLS[step], {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(password === undefined ? {} : { currentAdminPassword: password }),
          ...(totpCode === undefined ? {} : { totpCode }),
        }),
      });
      const data = await res.json().catch(() => ({}));
      // The second-factor refusals keep the dialog open; anything past the
      // gate closes it and is reported on the panel.
      if (res.status === 403 || res.status === 429) {
        return {
          ok: false,
          error: data.error || failed,
          secondFactor: data.secondFactor,
          stepUp: data.stepUp === true,
        };
      }
      setResult({
        ok: res.ok && data.success !== false,
        text: data.message || data.error || failed,
      });
      setPending(null);
      return { ok: true };
    } catch {
      return { ok: false, error: failed };
    }
  };

  return (
    <RevenuePanel title={t("setup.title")}>
      <div className="space-y-3 p-4 text-sm text-muted-foreground sm:p-5">
        <p>{t("setup.intro")}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setPending("webhook")}>
            {t("setup.webhook.button")}
          </Button>
          <Button variant="outline" onClick={() => setPending("products")}>
            {t("setup.products.button")}
          </Button>
        </div>
        <p>
          {t.rich("setup.secret", {
            path: FROZEN.STRIPE_WEBHOOK,
            code: (chunks) => (
              <code className="font-mono text-xs">{chunks}</code>
            ),
          })}
        </p>
        {result && (
          <InlineAlert tone={result.ok ? "success" : "error"}>
            {result.text}
          </InlineAlert>
        )}
      </div>
      <StaffSecondFactorDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={pending ? t(`setup.${pending}.title`) : ""}
        description={pending ? t(`setup.${pending}.description`) : ""}
        confirmLabel={t("setup.run")}
        onConfirm={(credentials) =>
          pending ? run(pending, credentials) : Promise.resolve({ ok: true })
        }
      />
    </RevenuePanel>
  );
}
