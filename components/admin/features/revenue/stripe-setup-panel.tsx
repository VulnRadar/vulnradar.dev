"use client";

import { useState } from "react";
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

const STEPS: Record<
  Step,
  { url: string; title: string; description: string; failed: string }
> = {
  webhook: {
    url: API.STRIPE_SETUP_WEBHOOK,
    title: "Create the webhook endpoint",
    description:
      "Creates this deployment's webhook endpoint in your Stripe account, with every event the app listens for. If it already exists, it is reused.",
    failed: "Couldn't set up the webhook endpoint.",
  },
  products: {
    url: API.STRIPE_SETUP_PRODUCTS,
    title: "Create products and prices",
    description:
      "Creates each plan's product and price in your Stripe account. Any that already exist are reused.",
    failed: "Couldn't set up the products.",
  },
};

/**
 * The two one-time Stripe setup actions, shown on Admin > Revenue until the
 * first webhook event arrives. Both write to the live Stripe account, so each
 * asks for the password and a second factor. The webhook's signing secret is
 * never returned by the server, so this says where to read it instead.
 */
export function StripeSetupPanel() {
  const [pending, setPending] = useState<Step | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const run = async (
    step: Step,
    { password, totpCode }: StaffSecondFactorCredentials,
  ): Promise<StaffSecondFactorResult> => {
    try {
      const res = await fetch(STEPS[step].url, {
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
          error: data.error || STEPS[step].failed,
          secondFactor: data.secondFactor,
          stepUp: data.stepUp === true,
        };
      }
      setResult({
        ok: res.ok && data.success !== false,
        text: data.message || data.error || STEPS[step].failed,
      });
      setPending(null);
      return { ok: true };
    } catch {
      return { ok: false, error: STEPS[step].failed };
    }
  };

  return (
    <RevenuePanel title="Stripe setup">
      <div className="space-y-3 p-4 text-sm text-muted-foreground sm:p-5">
        <p>
          Run these once on a new deployment. Both are safe to run again:
          anything already in Stripe is reused.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setPending("webhook")}>
            Create webhook endpoint
          </Button>
          <Button variant="outline" onClick={() => setPending("products")}>
            Create products and prices
          </Button>
        </div>
        <p>
          The webhook signing secret is never shown here. In the Stripe
          dashboard open Developers &gt; Webhooks, select the endpoint ending in{" "}
          <code className="font-mono text-xs">{FROZEN.STRIPE_WEBHOOK}</code>,
          and reveal its Signing secret. Set it as{" "}
          <code className="font-mono text-xs">STRIPE_WEBHOOK_SECRET</code> in
          this server&apos;s environment (the{" "}
          <code className="font-mono text-xs">.env</code> file, or the
          container&apos;s environment) and restart the server.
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
        title={pending ? STEPS[pending].title : ""}
        description={pending ? STEPS[pending].description : ""}
        confirmLabel="Run in Stripe"
        onConfirm={(credentials) =>
          pending ? run(pending, credentials) : Promise.resolve({ ok: true })
        }
      />
    </RevenuePanel>
  );
}
