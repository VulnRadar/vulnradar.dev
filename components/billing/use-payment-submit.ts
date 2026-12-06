"use client";

import { useState } from "react";
import { useElements, useStripe } from "@stripe/react-stripe-js";

/**
 * The error copy both Stripe Elements checkouts show. Stripe almost always
 * gives a specific message; these are for the rare case it does not, and they
 * still name the failure and the fix rather than say "try again".
 */
export const CHECKOUT_ERRORS = {
  cardInvalid:
    "Your card details did not validate. Check the card number, expiry date and CVC, then submit again. Nothing has been charged.",
  stripeSilent:
    "Stripe could not take the payment and did not say why. Nothing has been charged. Submit again, or use a different card.",
  startFailed: "Failed to start checkout",
} as const;

/**
 * The submit steps the subscription and credit checkouts share: the busy and
 * error state, validating the card before anything exists on Stripe's side,
 * and confirming the payment without a redirect unless the method needs one.
 * Each step that fails has already set the message and cleared the busy
 * state, so a caller only has to stop.
 */
export function usePaymentSubmit() {
  const stripe = useStripe();
  const elements = useElements();
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fail = (message: string) => {
    setError(message);
    setIsProcessing(false);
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

    /** Validates the card details; false (with the message shown) if not. */
    async validateCard(): Promise<boolean> {
      const { error: submitError } = await elements!.submit();
      if (!submitError) return true;
      fail(submitError.message ?? CHECKOUT_ERRORS.cardInvalid);
      return false;
    },

    /**
     * Confirms the intent. True once Stripe has taken or is taking the
     * payment; otherwise shows `notCompleted` (or Stripe's own error) and
     * returns false.
     */
    async confirm(
      clientSecret: string,
      successKind: string,
      notCompleted: string,
    ): Promise<boolean> {
      const { error: confirmError, paymentIntent } =
        await stripe!.confirmPayment({
          elements: elements!,
          clientSecret,
          confirmParams: {
            // ?kind= tells /checkout/success what it is confirming, for a
            // payment method that does redirect.
            return_url: `${window.location.origin}/checkout/success?kind=${successKind}`,
          },
          redirect: "if_required",
        });
      if (confirmError) {
        fail(confirmError.message ?? CHECKOUT_ERRORS.stripeSilent);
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
