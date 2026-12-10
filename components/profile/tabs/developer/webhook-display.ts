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
  urlHost?: string | null,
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
  return urlHost ?? "Address hidden";
}

export type DeliveryTone = "ok" | "failed" | "none";

/**
 * A delivery attempt at a glance. A null status is not a failure code, it is
 * the absence of a response: DNS did not resolve, the connection was refused,
 * or the request timed out. Rendering that as "0" or lumping it in with 500
 * hides the difference between "your endpoint is wrong" and "your endpoint was
 * not there".
 */
export function deliveryChip(status: number | null): {
  label: string;
  tone: DeliveryTone;
} {
  if (status === null) return { label: "No response", tone: "none" };
  if (status >= 200 && status < 300) {
    return { label: `OK ${status}`, tone: "ok" };
  }
  return { label: `Failed ${status}`, tone: "failed" };
}
