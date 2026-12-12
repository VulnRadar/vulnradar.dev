"use client";

import { useState, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, ShieldAlert, Mail } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import { API } from "@/lib/config/client-constants";

/** How long a mailed billing code stays good, as the dialog tells the reader. */
const CODE_LIFETIME_MINUTES = 5;

interface SensitiveBillingData {
  // Subscription info
  subscriptionId: string;
  status: string;
  created: string | null;
  startDate: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAt: string | null;
  canceledAt: string | null;
  endedAt: string | null;
  trialStart: string | null;
  trialEnd: string | null;
  cancelAtPeriodEnd: boolean;
  billingCycleAnchor: number | null;
  currency: string | null;

  // Customer info
  customer: {
    email: string | null;
    name: string | null;
    phone: string | null;
    balance: number | null;
    delinquent: boolean;
    taxExempt: string | null;
    address: {
      line1?: string;
      line2?: string;
      city?: string;
      state?: string;
      postal_code?: string;
      country?: string;
    } | null;
  };

  // Payment method
  paymentMethod: {
    id: string | null;
    cardBrand: string | null;
    cardLast4: string | null;
    cardExpMonth: number | null;
    cardExpYear: number | null;
    cardFunding: string | null;
    cardCountry: string | null;
    cardFingerprint: string | null;
    billingName: string | null;
    billingEmail: string | null;
    billingPhone: string | null;
    cardSupports3dSecure: boolean;
    cvvCheck: string | null;
    postalCodeCheck: string | null;
    addressLine1Check: string | null;
    createdAt: string | null;
  } | null;

  // Invoice
  invoice: {
    id: string | null;
    number: string | null;
    amountPaid: number | null;
    amountDue: number | null;
    subtotal: number | null;
    total: number | null;
    tax: number | null;
    status: string | null;
    created: string | null;
    hostedUrl: string | null;
    pdfUrl: string | null;
    billingReason: string | null;
    paidAt: string | null;
    paymentAttempts: number | null;
    periodStart: string | null;
    periodEnd: string | null;
    dueDate: string | null;
    collectionMethod: string | null;
    lineItems: Array<{
      description: string;
      amount: number;
      quantity: number;
    }> | null;
  } | null;

  // Plan/Product info
  planName: string | null;
  productId: string | null;
  scansPerDay: number | null;
  billingInterval: string | null;
  billingIntervalCount: number | null;
  amount: number | null;

  // Collection & Billing
  collectionMethod: string | null;
  nextBillingDate: string | null;
  liveMode: boolean;

  // Dates
  customerCreatedAt: string | null;

  // Stripe IDs
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  stripePaymentMethodId: string | null;

  // Trial info
  hasTrialPeriod: boolean;
  isOnTrial: boolean;
}

interface BillingVerificationModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  email: string;
  onVerified: (data: SensitiveBillingData) => void;
}

export function BillingVerificationModal({
  open,
  onOpenChange,
  email,
  onVerified,
}: BillingVerificationModalProps) {
  const t = useTranslations("profile.billingVerify");
  const { toast } = useToast();
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [userContinued, setUserContinued] = useState(false);
  const hasSentEmail = useRef(false);

  // Reset state when modal closes
  useEffect(() => {
    if (!open) {
      // oxlint-disable-next-line react/set-state-in-effect -- resets to the same false value once open goes false; React bails out of re-rendering on an identical primitive, no cascade
      setUserContinued(false);
      hasSentEmail.current = false;
    }
  }, [open]);

  const [sending, setSending] = useState(false);

  // Advances to "check your email" only once the send succeeded. It used to
  // advance first and roll back on failure, so a failed send flashed the
  // code screen, and the Continue button had no busy state, so a double click
  // sent two emails.
  const handleContinue = async () => {
    if (sending) return;
    setSending(true);
    try {
      const res = await fetch(API.BILLING_VERIFY_SEND, {
        method: "POST",
      });
      if (res.ok) {
        setUserContinued(true);
      } else {
        toast({
          title: t("sendFailedTitle"),
          description: t("sendFailedBody"),
          variant: "error",
        });
      }
    } catch {
      toast({
        title: t("networkTitle"),
        description: t("sendNetworkBody"),
        variant: "error",
      });
    } finally {
      setSending(false);
    }
  };

  const handleResendCode = async () => {
    setResending(true);
    try {
      const response = await fetch(API.BILLING_VERIFY_SEND, {
        method: "POST",
      });
      if (!response.ok) {
        toast({
          title: t("resendFailedTitle"),
          description: t("resendFailedBody"),
          variant: "error",
        });
        return;
      }
      toast({
        variant: "success",
        title: t("resentTitle"),
        description: t("resentBody", { email }),
      });
    } catch {
      toast({
        title: t("resendFailedTitle"),
        description: t("resendNetworkBody"),
        variant: "error",
      });
    } finally {
      setResending(false);
    }
  };

  const handleVerifyCode = async () => {
    if (!code.trim()) {
      toast({
        title: t("enterCodeTitle"),
        description: t("enterCodeBody"),
        variant: "warning",
      });
      return;
    }

    setLoading(true);
    try {
      const response = await fetch(API.BILLING_VERIFY, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });

      if (!response.ok) {
        const error = await response.json();
        toast({
          title: t("wrongCodeTitle"),
          description: error.error || t("wrongCodeBody"),
          variant: "error",
        });
        return;
      }

      const data = await response.json();

      toast({
        variant: "success",
        title: t("unlockedTitle"),
        description: t("unlockedBody"),
      });
      setCode("");
      hasSentEmail.current = false;
      onOpenChange(false);
      onVerified(data.sensitiveData);
    } catch {
      toast({
        title: t("networkTitle"),
        description: t("verifyNetworkBody"),
        variant: "error",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    // Escape and the backdrop come through here as well as Cancel. While a
    // send, verify or resend is in flight, closing would throw away the code
    // the user typed and leave the request finishing against nothing.
    if (sending || loading || resending) return;
    setCode("");
    setUserContinued(false);
    hasSentEmail.current = false;
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent size="sm">
        {!userContinued ? (
          // Initial confirmation prompt
          <>
            <DialogHeader>
              <div className="flex items-center gap-2">
                <ShieldAlert
                  className="h-5 w-5 text-[hsl(var(--warning))]"
                  aria-hidden="true"
                />
                <DialogTitle>{t("title")}</DialogTitle>
              </div>
              <DialogDescription>{t("description")}</DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50 border border-border">
                <Mail
                  className="h-5 w-5 text-muted-foreground shrink-0"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground font-medium">
                    {t("sendingTo")}
                  </p>
                  <p className="text-sm font-mono text-foreground truncate">
                    {email}
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <Button
                  onClick={handleContinue}
                  className="w-full gap-2"
                  disabled={sending}
                >
                  {sending && (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  {sending ? t("sendingCode") : t("continue")}
                </Button>
                <Button
                  variant="outline"
                  onClick={handleClose}
                  className="w-full"
                >
                  {t("cancel")}
                </Button>
              </div>
            </div>
          </>
        ) : (
          // Code input area (shown after user clicks Continue)
          <>
            <DialogHeader>
              <div className="flex items-center gap-2">
                <ShieldAlert
                  className="h-5 w-5 text-[hsl(var(--warning))]"
                  aria-hidden="true"
                />
                <DialogTitle>{t("enterTitle")}</DialogTitle>
              </div>
              <DialogDescription>{t("enterDescription")}</DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label
                    htmlFor="billing-verification-code"
                    className="text-sm font-medium text-foreground"
                  >
                    {t("codeLabel")}
                  </Label>
                  <span className="text-xs text-muted-foreground">
                    {t("expires", { minutes: CODE_LIFETIME_MINUTES })}
                  </span>
                </div>
                <Input
                  id="billing-verification-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  placeholder="000000"
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  maxLength={6}
                  className="font-mono text-center text-2xl tracking-widest"
                  disabled={loading}
                  autoComplete="one-time-code"
                  autoFocus
                />
              </div>

              <div className="flex flex-col gap-2">
                <Button
                  onClick={handleVerifyCode}
                  disabled={loading || code.length !== 6}
                  className="w-full"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      {t("verifying")}
                    </>
                  ) : (
                    t("verifyCode")
                  )}
                </Button>
                <Button
                  variant="outline"
                  onClick={handleClose}
                  disabled={loading}
                  className="w-full"
                >
                  {t("cancel")}
                </Button>
              </div>

              <button
                type="button"
                onClick={handleResendCode}
                disabled={loading || resending}
                className="w-full text-sm text-muted-foreground hover:text-foreground underline py-2 disabled:opacity-50"
              >
                {resending ? (
                  <>
                    <Loader2
                      className="h-4 w-4 inline mr-1 animate-spin"
                      aria-hidden="true"
                    />
                    {t("sending")}
                  </>
                ) : (
                  t("resend")
                )}
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export type { SensitiveBillingData };
