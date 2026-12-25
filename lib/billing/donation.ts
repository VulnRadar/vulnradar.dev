/**
 * The one-time donation on /donate. It is a plain payment: it opens no
 * account, adds no credits and changes no plan.
 */
export const DONATION_PRESETS_CENTS = [500, 1000, 2500, 5000] as const;

/**
 * The floor is an abuse control as much as a fee one: a form anyone can open
 * is where stolen cards get tested, and that is done with tiny charges.
 */
export const DONATION_MIN_CENTS = 500;
export const DONATION_MAX_CENTS = 100_000;

/** Stamped on the PaymentIntent so the webhook can tell a donation apart. */
export const DONATION_PURPOSE = "donation";

export function isDonationAmount(cents: unknown): cents is number {
  return (
    Number.isInteger(cents) &&
    (cents as number) >= DONATION_MIN_CENTS &&
    (cents as number) <= DONATION_MAX_CENTS
  );
}

/** "12", "12.5" or "12,50" as cents; null for anything else. */
export function parseDonationAmount(text: string): number | null {
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/**
 * Whether this deployment asks for donations itself. The page says the money
 * pays for VulnRadar's own hosting and development, which is only true on the
 * project's site, so a self-hosted copy points there instead of taking the
 * payment into its own Stripe account.
 */
export function takesDonations(appUrl: string): boolean {
  try {
    const { hostname } = new URL(appUrl);
    return (
      hostname === "vulnradar.dev" ||
      hostname.endsWith(".vulnradar.dev") ||
      hostname === "localhost"
    );
  } catch {
    return false;
  }
}
