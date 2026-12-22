/**
 * The billing name and address a checkout collects with Stripe's Address
 * Element, in the shape customers.update takes. It goes to the Stripe customer
 * (and, through Elements, onto the payment method) and nowhere else: no column
 * holds it and nothing logs it.
 *
 * Absent optional fields are "", not missing, because Stripe only clears a
 * field it is sent empty: a move from a US address to one with no state would
 * otherwise keep the old state on every later invoice.
 */
export interface BillingDetails {
  name: string;
  address: {
    line1: string;
    line2: string;
    city: string;
    state: string;
    postal_code: string;
    country: string;
  };
}

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

/**
 * The details the browser sent, or a thrown error when they cannot be an
 * address. Which countries need a city, a postal code or a state is Stripe's
 * rule, enforced by the Address Element before the form can submit; this only
 * refuses what no country accepts, so a forged call cannot skip the address.
 */
export function parseBillingDetails(input: unknown): BillingDetails {
  const raw = (input ?? {}) as {
    name?: unknown;
    address?: Record<string, unknown> | null;
  };
  const address = raw.address ?? {};
  const details: BillingDetails = {
    name: text(raw.name),
    address: {
      line1: text(address.line1),
      line2: text(address.line2),
      city: text(address.city),
      state: text(address.state),
      postal_code: text(address.postal_code),
      country: text(address.country).toUpperCase(),
    },
  };
  if (
    !details.name ||
    !details.address.line1 ||
    !/^[A-Z]{2}$/.test(details.address.country)
  ) {
    // Never the values themselves: a thrown server-action error is logged.
    throw new Error("A billing name and address are required.");
  }
  return details;
}
