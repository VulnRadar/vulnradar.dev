/** Headers whose usual spelling is not plain title case. */
const HEADER_SPELLING: Readonly<Record<string, string>> = {
  "x-aspnet-version": "X-AspNet-Version",
  "x-aspnetmvc-version": "X-AspNetMvc-Version",
  "x-wp-total": "X-WP-Total",
};

function headerTitle(name: string): string {
  if (HEADER_SPELLING[name]) return HEADER_SPELLING[name];
  return name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("-");
}

/**
 * The strongest evidence label in the wording stored rows and finding text
 * already use ("Server header", "Set-Cookie"), never the engine's raw label,
 * which can name a cookie or an asset path.
 */
export function evidenceSource(evidence: readonly string[]): string {
  const top = evidence[0] ?? "";
  if (top.startsWith("header ")) return `${headerTitle(top.slice(7))} header`;
  if (top.startsWith("cookie ")) return "Set-Cookie";
  if (
    top === "script src" ||
    top.startsWith("meta ") ||
    top.startsWith("implied by ")
  )
    return top;
  return "page markup";
}
