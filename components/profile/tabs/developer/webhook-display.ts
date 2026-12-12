import type { DevTranslator } from "./types";

/**
 * How a webhook reads on its card.
 *
 * The address of a Discord or Slack webhook is the credential for posting
 * there: whoever holds the whole URL can post as it. A card is on screen, in
 * screenshots and over shoulders, so it shows the scheme and host and hides the
 * rest. The creator still sees the full address in the edit dialog, which is
 * where it can be changed.
 */
export function maskWebhookDestination(
  url: string | null,
  urlHost: string | null | undefined,
  t: DevTranslator,
): string {
  if (url) {
    try {
      const parsed = new URL(url);
      const hidden = parsed.pathname !== "/" || parsed.search !== "";
      return `${parsed.protocol}//${parsed.host}${hidden ? "/…" : ""}`;
    } catch {
      /* not a URL: fall through to the host the server sent */
    }
  }
  return urlHost ?? t("webhooks.addressHidden");
}

export type DeliveryTone = "ok" | "failed" | "none";

/**
 * A delivery attempt at a glance. A null status is not a failure code, it is
 * the absence of a response: DNS did not resolve, the connection was refused,
 * or the request timed out. Rendering that as "0" or lumping it in with 500
 * hides the difference between "your endpoint is wrong" and "your endpoint was
 * not there".
 */
export function deliveryChip(
  status: number | null,
  t: DevTranslator,
): {
  label: string;
  tone: DeliveryTone;
} {
  if (status === null)
    return { label: t("deliveries.noResponse"), tone: "none" };
  if (status >= 200 && status < 300) {
    return { label: t("deliveries.ok", { status }), tone: "ok" };
  }
  return { label: t("deliveries.failed", { status }), tone: "failed" };
}
