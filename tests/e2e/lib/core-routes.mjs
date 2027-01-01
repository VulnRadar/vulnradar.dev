/**
 * The routes the layout pass loads at every width and in both themes: the 22
 * the audit measured, every page a signed-in account reaches from the app
 * shell, and every admin tab. One representative stands in for each family
 * of generated pages (a check, a category, a competitor, a release, a docs
 * page of each kind), since they share one template.
 *
 * `as` is the seeded account (lib/personas.mjs), or absent for a signed-out
 * visit. `status` is set where the page answers something other than 200 on
 * purpose.
 */
export const PUBLIC_ROUTES = Object.freeze([
  { path: "/" },
  { path: "/pricing" },
  { path: "/demo" },
  { path: "/checks" },
  { path: "/checks/hsts-missing" },
  { path: "/checks/category/headers" },
  { path: "/alternatives" },
  { path: "/alternatives/detectify" },
  { path: "/tools" },
  { path: "/tools/api-scanner" },
  { path: "/tools/link-checker" },
  { path: "/changelog" },
  { path: "/changelog/3.9.1" },
  { path: "/contact" },
  { path: "/security" },
  { path: "/brand" },
  { path: "/donate" },
  { path: "/baseline" },
  { path: "/roadmap" },
  { path: "/signup" },
  { path: "/login" },
  { path: "/forgot-password" },
  { path: "/legal" },
  { path: "/legal/terms" },
  { path: "/legal/privacy" },
  { path: "/legal/referral-program" },
  { path: "/docs" },
  { path: "/docs/api" },
  { path: "/docs/quickstart" },
  { path: "/docs/self-hosting" },
  { path: "/public-scans" },
  { path: "/host/{hostname}" },
  { path: "/shared/{token}" },
  { path: "/teams/join?token=invalid" },
]);

export const APP_ROUTES = Object.freeze([
  { path: "/dashboard", as: "member" },
  { path: "/dashboard", as: "fresh", name: "first run" },
  { path: "/history", as: "member" },
  { path: "/history?scan={scanId}", as: "member", result: true },
  { path: "/assets", as: "member" },
  { path: "/attack-surface", as: "member" },
  { path: "/compare", as: "member" },
  { path: "/compare?a={scanIdA}&b={scanIdB}", as: "member" },
  { path: "/shares", as: "member" },
  { path: "/teams", as: "member" },
  { path: "/teams?team={teamId}", as: "member" },
  { path: "/badge", as: "member" },
  { path: "/repos", as: "member" },
  { path: "/notifications", as: "member" },
  { path: "/support", as: "member" },
  { path: "/support?ticket={ticketId}", as: "member" },
  { path: "/alerts", as: "member" },
  { path: "/schedules", as: "watched" },
  { path: "/credits", as: "member" },
  { path: "/profile?tab=general", as: "profile" },
  { path: "/profile?tab=security", as: "profile" },
  { path: "/profile?tab=social", as: "profile" },
  { path: "/profile?tab=developer", as: "profile" },
  { path: "/profile?tab=ai", as: "profile" },
  { path: "/profile?tab=notifications", as: "profile" },
  { path: "/profile?tab=privacy", as: "profile" },
  { path: "/profile?tab=data", as: "profile" },
  { path: "/profile?tab=referrals", as: "ref-joined" },
  // Signed in: middleware sends a signed-out visitor from any path it does not
  // know to /login, so only a member is ever shown the 404 page.
  { path: "/this-page-does-not-exist", as: "member", status: 404 },
]);

/** components/admin/nav.ts's tab keys. */
export const ADMIN_TABS = Object.freeze([
  "overview",
  "queue-status",
  "error-logs",
  "email-logs",
  "backup",
  "updater",
  "users",
  "teams",
  "admins",
  "audit",
  "support-tickets",
  "ai-chats",
  "security-alerts",
  "access-rules",
  "blocked-data",
  "content",
  "scam-reports",
  "broadcast",
  "notifications",
  "api-key-versions",
  "billing-overview",
  "referrals",
  "settings",
  "engine-feedback",
  "check-research",
]);

export const ADMIN_ROUTES = Object.freeze(
  ADMIN_TABS.map((tab) => ({
    path: `/admin?tab=${tab}`,
    as: "staff",
    admin: true,
  })),
);

export const ALL_ROUTES = Object.freeze([
  ...PUBLIC_ROUTES,
  ...APP_ROUTES,
  ...ADMIN_ROUTES,
]);

export const routeLabel = (r) =>
  `${r.path}${r.as ? ` as ${r.as}` : ""}${r.name ? ` (${r.name})` : ""}`;
