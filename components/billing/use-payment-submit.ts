"use client";

import { useState } from "react";
import { useElements, useStripe } from "@stripe/react-stripe-js";
import { useTranslations } from "next-intl";
import type { BillingDetails } from "@/lib/billing/billing-details";

/**
 * The submit steps the subscription and credit checkouts share: the busy and
 * error state, validating the card before anything exists on Stripe's side,
 * and confirming the payment without a redirect unless the method needs one.
 * Each step that fails has already set the message and cleared the busy
 * state, so a caller only has to stop.
 *
 * Stripe almost always gives a specific message, and it writes it in the
 * language of the browser. The two sentences here (billing.errors) are for the
 * rare case it gives none, and they still name the failure and the fix rather
 * than say "try again".
 */
export function usePaymentSubmit() {
  const t = useTranslations("billing");
  const stripe = useStripe();
  const elements = useElements();
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fail = (message: string) => {
    setError(message);
    setIsProcessing(false);
  };

  /** The Address Element's name and address, or null while it is incomplete. */
  const readBillingAddress = async (): Promise<BillingDetails | null> => {
    const result = await elements?.getElement("address")?.getValue();
    if (!result?.complete) return null;
    const { name, address } = result.value;
    return { name, address: { ...address, line2: address.line2 ?? "" } };
  };

  /** Validates Stripe's own fields; false, with the message shown, if not. */
  const validateFields = async (): Promise<boolean> => {
    const { error: submitError } = await elements!.submit();
    if (submitError) fail(submitError.message ?? t("errors.cardInvalid"));
    return !submitError;
  };

  return {
    ready: !!stripe && !!elements,
    isProcessing,
    error,
    fail,

    /** Starts a submit; false when Stripe has not loaded yet. */
    begin(): boolean {
      if (!stripe || !elements) return false;
      setIsProcessing(true);
      setError(null);
      return true;
    },

    readBillingAddress,
    validateFields,

    /**
     * Validates the card and the billing address. The address once both are
     * complete; null (with the message shown) if not.
     */
    async validateCard(): Promise<BillingDetails | null> {
      if (!(await validateFields())) return null;
      const billing = await readBillingAddress();
      if (!billing) fail(t("errors.addressIncomplete"));
      return billing;
    },

    /**
     * Confirms the intent. True once Stripe has taken or is taking the
     * payment; otherwise shows `notCompleted` (or Stripe's own error) and
     * returns false.
     */
    async confirm(
      clientSecret: string,
      /** Where a payment method that leaves the page comes back to. */
      returnPath: string,
      notCompleted: string,
    ): Promise<boolean> {
      const { error: confirmError, paymentIntent } =
        await stripe!.confirmPayment({
          elements: elements!,
          clientSecret,
          confirmParams: {
            return_url: `${window.location.origin}${returnPath}`,
          },
          redirect: "if_required",
        });
      if (confirmError) {
        fail(confirmError.message ?? t("errors.stripeSilent"));
        return false;
      }
      // Any other state (requires_action the browser could not complete,
      // canceled, still requiring a payment method) captured nothing.
      if (
        paymentIntent?.status === "succeeded" ||
        paymentIntent?.status === "processing"
      ) {
        return true;
      }
      fail(notCompleted);
      return false;
    },
  };
}
