"use client";

import { useEffect, useState } from "react";
import { AddressElement } from "@stripe/react-stripe-js";
import { getSavedBillingDetails } from "@/app/actions/stripe";

export type SavedBilling = Awaited<ReturnType<typeof getSavedBillingDetails>>;

/**
 * The name and address on the account's Stripe customer, so the form opens
 * filled in on a later purchase. Undefined while loading; null when there is
 * nothing saved or the read failed, which only means an empty form.
 */
export function useSavedBilling(): SavedBilling | undefined {
  const [saved, setSaved] = useState<SavedBilling | undefined>(undefined);
  useEffect(() => {
    let live = true;
    getSavedBillingDetails().then(
      (value) => live && setSaved(value),
      () => live && setSaved(null),
    );
    return () => {
      live = false;
    };
  }, []);
  return saved;
}

/**
 * Stripe's Address Element in billing mode. Which fields a country needs is
 * Stripe's rule, and the Payment Element beside it stops asking for its own
 * country and postal code and puts this address on the payment method.
 */
export function BillingAddressElement({ saved }: { saved: SavedBilling }) {
  const country = saved?.address?.country;
  return (
    <AddressElement
      options={{
        mode: "billing",
        defaultValues: {
          name: saved?.name,
          ...(country && { address: { ...saved!.address, country } }),
        },
      }}
    />
  );
}
