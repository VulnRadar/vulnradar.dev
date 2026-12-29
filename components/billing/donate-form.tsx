"use client";

import { useState } from "react";
import { Elements, PaymentElement } from "@stripe/react-stripe-js";
import { loadStripe, type StripeElementLocale } from "@stripe/stripe-js";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useTheme } from "next-themes";
import {
  createDonationPaymentIntent,
  type DonationStart,
} from "@/app/actions/donate";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useMounted } from "@/components/shared/theme-toggle";
import { TurnstileWidget } from "@/components/shared/turnstile-widget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DONATION_MAX_CENTS,
  DONATION_MIN_CENTS,
  DONATION_PRESETS_CENTS,
  isDonationAmount,
  parseDonationAmount,
} from "@/lib/billing/donation";
import { ROUTES, TURNSTILE_ENABLED } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import {
  CheckoutStatus,
  PaymentFormSkeleton,
  stripeAppearance,
} from "./checkout-status";
import { useCreditFormat } from "./credit-format";
import { DiscordRoleOffer } from "./discord-role-offer";
import { usePaymentSubmit } from "./use-payment-submit";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

type StartFailure = Extract<DonationStart, { ok: false }>["reason"];

function PayForm({
  amountCents,
  onPaid,
}: {
  /** Null while the typed amount is not one we take. */
  amountCents: number | null;
  onPaid: () => void;
}) {
  const t = useTranslations("marketing.donate");
  const tb = useTranslations("billing");
  const { usd } = useCreditFormat();
  const { ready, isProcessing, error, fail, begin, validateFields, confirm } =
    usePaymentSubmit();
  const [email, setEmail] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  // A token is good for one check, so a new one is asked for after each.
  const [check, setCheck] = useState(0);
  // A declined card is tried again on the same intent, not on a second one.
  const [started, setStarted] = useState<{
    key: string;
    clientSecret: string;
  } | null>(null);

  const key = `${amountCents}:${email.trim()}`;
  const resuming = started?.key === key;
  const needsCheck = TURNSTILE_ENABLED && !token && !resuming;

  const failures: Record<StartFailure, string> = {
    closed: t("closed"),
    amount: t("amountRange", {
      min: usd(DONATION_MIN_CENTS),
      max: usd(DONATION_MAX_CENTS),
    }),
    email: t("emailInvalid"),
    tooMany: t("tooMany"),
    botCheck: t("botCheckFailed"),
    failed: tb("errors.startFailed"),
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (amountCents === null || needsCheck || !begin()) return;
    if (!(await validateFields())) return;

    let clientSecret = resuming ? started.clientSecret : null;
    if (!clientSecret) {
      let result: DonationStart;
      try {
        result = await createDonationPaymentIntent({
          amountCents,
          email,
          turnstileToken: token,
        });
      } catch {
        result = { ok: false, reason: "failed" };
      }
      setToken(null);
      setCheck((n) => n + 1);
      if (!result.ok) {
        fail(failures[result.reason]);
        return;
      }
      clientSecret = result.clientSecret;
      setStarted({ key, clientSecret });
    }

    if (await confirm(clientSecret, ROUTES.DONATE, t("notCompleted"))) onPaid();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="donate-email" className="block">
          {t("email")}
        </Label>
        <Input
          id="donate-email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-describedby="donate-email-hint"
        />
        <p
          id="donate-email-hint"
          className="text-xs text-muted-foreground leading-relaxed"
        >
          {t("emailHint")}
        </p>
      </div>
      <PaymentElement
        options={{ layout: "tabs" }}
        onLoadError={() => setLoadFailed(true)}
      />
      {loadFailed && (
        <InlineAlert tone="error">{t("cardFormFailed")}</InlineAlert>
      )}
      {!resuming && (
        <TurnstileWidget
          key={check}
          onVerify={setToken}
          onExpire={() => setToken(null)}
          className="cf-turnstile"
        />
      )}
      {error && <InlineAlert tone="error">{error}</InlineAlert>}
      <Button
        type="submit"
        size="lg"
        className="w-full h-11 gap-2"
        disabled={
          !ready ||
          loadFailed ||
          isProcessing ||
          amountCents === null ||
          needsCheck
        }
      >
        {isProcessing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {tb("takingPayment")}
          </>
        ) : amountCents === null ? (
          t("donate")
        ) : (
          t("donateAmount", { amount: usd(amountCents) })
        )}
      </Button>
      <p className="text-xs text-muted-foreground leading-relaxed">
        {t("stripeNote")}
      </p>
    </form>
  );
}

/** Pick an amount, pay by card on this page, get a thank-you. No account. */
export function DonateForm({ returned }: { returned: string | null }) {
  const t = useTranslations("marketing.donate");
  const { usd } = useCreditFormat();
  const { resolvedTheme } = useTheme();
  const mounted = useMounted();
  const locale = useLocale();
  const [paid, setPaid] = useState(
    returned === "succeeded" || returned === "pending",
  );
  const [preset, setPreset] = useState<number | null>(
    DONATION_PRESETS_CENTS[1],
  );
  const [typed, setTyped] = useState("");

  if (paid) {
    return (
      <CheckoutStatus
        tone="success"
        title={t("thanksTitle")}
        description={t("thanksBody")}
        action={
          <Button asChild variant="outline" size="lg" className="h-11 px-6">
            <Link href={ROUTES.CHANGELOG}>{t("thanksLink")}</Link>
          </Button>
        }
      >
        <DiscordRoleOffer />
      </CheckoutStatus>
    );
  }

  const parsed = preset ?? parseDonationAmount(typed);
  const amountCents = isDonationAmount(parsed) ? parsed : null;
  const badAmount = preset === null && typed !== "" && amountCents === null;
  const range = t("amountRange", {
    min: usd(DONATION_MIN_CENTS),
    max: usd(DONATION_MAX_CENTS),
  });
  const isDark = resolvedTheme === "dark";

  return (
    <div className="space-y-5">
      {returned && <InlineAlert tone="error">{t("notCompleted")}</InlineAlert>}
      <fieldset>
        <legend className="mb-3 text-base font-semibold tracking-tight text-foreground">
          {t("amount")}
        </legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {DONATION_PRESETS_CENTS.map((cents) => (
            <label
              key={cents}
              className={cn(
                "flex h-11 cursor-pointer items-center justify-center rounded-md border text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                preset === cents
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-input text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name="donate-amount"
                className="sr-only"
                checked={preset === cents}
                onChange={() => {
                  setPreset(cents);
                  setTyped("");
                }}
              />
              {usd(cents)}
            </label>
          ))}
        </div>
        <Label htmlFor="donate-other" className="mt-4 mb-2 block">
          {t("other")}
        </Label>
        <Input
          id="donate-other"
          inputMode="decimal"
          autoComplete="off"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setPreset(null);
          }}
          aria-invalid={badAmount}
          aria-describedby="donate-other-hint"
        />
        <p
          id="donate-other-hint"
          className={cn(
            "mt-2 text-xs leading-relaxed",
            badAmount ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {range}
        </p>
      </fieldset>

      {/* The server cannot know the theme, and the card fields need it. */}
      {!mounted ? (
        <PaymentFormSkeleton />
      ) : (
        <Elements
          key={isDark ? "dark" : "light"}
          stripe={stripePromise}
          options={{
            mode: "payment",
            // Follows the picked amount without remounting, so a card number
            // already typed stays.
            amount: amountCents ?? DONATION_MIN_CENTS,
            currency: "usd",
            appearance: stripeAppearance(isDark),
            locale: locale as StripeElementLocale,
          }}
        >
          <PayForm amountCents={amountCents} onPaid={() => setPaid(true)} />
        </Elements>
      )}
    </div>
  );
}
