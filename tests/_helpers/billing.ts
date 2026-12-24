import type { BillingDetails } from "@/lib/billing/billing-details";

/** A complete billing address, as the checkout's Address Element hands it over. */
export const BILLING: BillingDetails = {
  name: "Ada Lovelace",
  address: {
    line1: "1 Peachtree St",
    line2: "",
    city: "Atlanta",
    state: "GA",
    postal_code: "30303",
    country: "US",
  },
};
