/**
 * The one host a filtered history list is about, or null.
 *
 * The list charts that host's risk score over time (the owner scope of
 * GET /api/v3/host/[hostname]/trend). Search is a substring match on the URL,
 * so "example.com" also matches "example.com.attacker.test": the chart is only
 * offered when the text names a host AND every row loaded for it is on that
 * exact host, the same www-less match the trend route makes. Client-safe, which
 * lib/scanner/host-reputation.ts is not.
 */
function hostOf(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
    const host = new URL(hasScheme ? text : `https://${text}`).hostname
      .toLowerCase()
      .replace(/^www\./, "");
    // The trend route refuses an IP address, so do not offer a chart for one.
    if (!host.includes(".") || /^[\d.]+$/.test(host) || host.startsWith("[")) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}

export function singleHostOfList(
  search: string,
  scans: readonly { url: string }[],
): string | null {
  const host = hostOf(search);
  if (!host || scans.length === 0) return null;
  return scans.every((scan) => hostOf(scan.url) === host) ? host : null;
}
