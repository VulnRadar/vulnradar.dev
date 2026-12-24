/**
 * How the settings that say who operates this instance are read, the same way
 * lib/config/app-url.ts reads APP_URL: from the running process on the server,
 * and in the browser from what app/layout.tsx wrote on <html> (data-operator),
 * so both sides render the same string and a pulled image needs no rebuild.
 *
 * The names are object keys, which `next build` cannot replace with the value
 * it had at build time. Never from a request.
 *
 * Runs in the browser and in middleware's Edge bundle, so no imports.
 */

/** One line of text: control characters and line breaks become a space. */
export function cleanLine(raw: unknown): string {
  return typeof raw === "string"
    ? raw.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim()
    : "";
}

function sentToBrowser(): Record<string, unknown> {
  try {
    const sent: unknown = JSON.parse(
      document.documentElement.getAttribute("data-operator") ?? "",
    );
    return sent && typeof sent === "object"
      ? (sent as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Each named setting, cleaned, or its shipped value when it is not set. */
export function operatorSettings<K extends string>(
  shipped: Record<K, string>,
): Record<K, string> {
  const running: Record<string, unknown> =
    typeof document === "undefined" ? process.env : sentToBrowser();
  return Object.fromEntries(
    Object.entries<string>(shipped).map(([name, fallback]) => [
      name,
      cleanLine(running[name]) || cleanLine(fallback),
    ]),
  ) as Record<K, string>;
}
