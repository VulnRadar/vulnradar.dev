import type { AbstractIntlMessages } from "next-intl";

/**
 * What of a language's words goes to the browser. Every page carries its words
 * in its HTML, and all of them together are some 300 KB, so a page is sent the
 * shared ones and the ones of its own section.
 *
 * tests/lib/i18n/client-messages.test.ts reads the components behind every
 * page and fails when a list here is missing a namespace or has one too many.
 */

/** On every page: the frame around it, and what can open on top of it. */
export const SHARED_WORDS = [
  "aiChat",
  "common",
  "cookie",
  "errors",
  "footer",
  "language",
  "loading",
  "modals",
  "nav",
  "offline",
  "severity",
  "theme",
  "tour",
] as const;

/** A section is a folder under app/. Its layout wraps it in SectionWords. */
export const SECTION_WORDS = {
  admin: [
    "adminActivity",
    "adminContent",
    "adminEvents",
    "adminPeople",
    "adminShell",
    "adminSystem",
    "notifications",
    "scamCheck",
    "support",
    "teams",
  ],
  "ai-credits": ["billing", "notifications"],
  alerts: ["notifications", "profileDeveloper"],
  alternatives: ["scanForm"],
  assets: ["assets", "history", "notifications"],
  "attack-surface": [
    "attackSurface",
    "history",
    "notifications",
    "profileDeveloper",
  ],
  badge: ["badge", "notifications"],
  brand: ["brand"],
  browser: ["browser"],
  "browser-credits": ["billing", "notifications"],
  changelog: ["changelog"],
  checkout: ["billing", "notifications", "pricing"],
  checks: ["checks", "findingTranslation", "scanForm"],
  compare: ["compare", "notifications"],
  contact: ["notifications", "support"],
  credits: ["billing", "notifications"],
  dashboard: [
    "billing",
    "dashboard",
    "findingTranslation",
    "history",
    "notifications",
    "pricing",
    "profileDeveloper",
    "result",
    "scamCheck",
    "scan",
    "scanForm",
  ],
  demo: [
    "dashboard",
    "demo",
    "findingTranslation",
    "pricing",
    "result",
    "scan",
  ],
  docs: ["legal"],
  "docs/api/playground": ["playground"],
  domains: ["domains", "history", "notifications"],
  donate: ["billing", "marketing"],
  "forgot-password": ["auth"],
  "github-credits": ["billing", "notifications"],
  history: [
    "dashboard",
    "findingTranslation",
    "history",
    "host",
    "notifications",
    "pricing",
    "result",
    "scamCheck",
    "scan",
  ],
  host: [
    "dashboard",
    "findingTranslation",
    "history",
    "host",
    "pricing",
    "result",
    "scan",
  ],
  landing: ["landing", "roadmap"],
  legal: ["legal"],
  login: ["auth"],
  notifications: ["notifications"],
  pricing: ["pricing", "referrals"],
  profile: [
    "billing",
    "dashboard",
    "notifications",
    "pricing",
    "profile",
    "profileDeveloper",
    "referrals",
  ],
  "public-scans": ["history", "notifications", "publicScans"],
  repos: [
    "dashboard",
    "findingTranslation",
    "history",
    "notifications",
    "repos",
    "result",
    "scan",
  ],
  "reset-password": ["auth"],
  schedules: ["notifications", "profileDeveloper"],
  security: ["legal"],
  shared: [
    "dashboard",
    "findingTranslation",
    "history",
    "host",
    "pricing",
    "result",
    "scan",
    "shares",
  ],
  shares: ["notifications", "result", "shares"],
  signup: ["auth"],
  "staff-invite": ["auth", "staffInvite"],
  support: ["notifications", "support"],
  teams: ["auth", "notifications", "teams"],
  tools: ["scamCheck", "scanForm"],
  unsubscribe: ["auth", "unsubscribe"],
  "verify-email": ["auth"],
} as const;

export type Section = keyof typeof SECTION_WORDS;

const only = (
  messages: AbstractIntlMessages,
  namespaces: readonly string[],
): AbstractIntlMessages =>
  Object.fromEntries(namespaces.map((ns) => [ns, messages[ns]!]));

/** For the root layout: what every page may need. */
export const sharedMessages = (messages: AbstractIntlMessages) =>
  only(messages, SHARED_WORDS);

/** For SectionWords: what a section adds to the shared words. */
export const sectionMessages = (
  messages: AbstractIntlMessages,
  section: Section,
) => only(messages, SECTION_WORDS[section]);
