import { PERMALINKS } from "@/lib/api/route-registry";

/**
 * Who holds each URL that never moves, keyed by the path without its /api/
 * prefix. The paths come from PERMALINKS, the registry the middleware reads,
 * so a permalink with no row here fails
 * tests/app/docs/architecture-url-spaces.test.ts instead of going
 * undocumented.
 */
const HELD_BY: Record<string, string> = {
  "v3/health":
    "Load balancers, container health checks and compose files, which probe it every few seconds.",
  "v3/webhooks/stripe":
    "The webhook endpoint registered in the Stripe dashboard.",
  "v3/account/unsubscribe":
    "The unsubscribe link in the footer of every email already delivered.",
  "v3/auth/discord/callback":
    "The redirect URI registered in the Discord developer portal.",
  "v3/auth/oauth/:provider/callback":
    "The redirect URIs registered with Google, GitHub and Discord for sign-in.",
  "v3/auth/staff-oidc/callback":
    "The redirect URI registered with the staff single sign-on provider.",
  "v3/whoami-ip":
    "A hostname with only an IPv4 address, which the browser asks for its IPv4.",
  "v3/avatar/:userId":
    "Avatar URLs saved in the database and in mail already sent.",
  "v3/badge/:token":
    "Badge images pasted into READMEs and sites we do not control.",
  "v3/openapi.json": "Tools that imported the v3 OpenAPI document by URL.",
  version: "Clients and monitors that read the running release.",
  "security-txt":
    "The file next.config.mjs serves at /security.txt and /.well-known/security.txt.",
  health:
    "Installed clients, which call it before they know which API version to use.",
};

export const PERMANENT_URL_ROWS = PERMALINKS.map((link) => ({
  path: link.template,
  heldBy: HELD_BY[link.template.replace(/^\/api\//, "")] ?? "",
}));

export const PERMANENT_URL_COLUMNS = [
  { key: "path", header: "URL", className: "font-mono whitespace-nowrap" },
  { key: "heldBy", header: "Who holds it", className: "w-full min-w-56" },
];
