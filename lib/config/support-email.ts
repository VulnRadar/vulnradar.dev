/**
 * The support address: the value saved in Admin > Settings, then the
 * environment, then the shipped one.
 *
 *   server:  what lib/config/runtime-config.ts last read from the table, so it
 *            never waits on the database
 *   browser: data-support-email on <html>, which app/layout.tsx writes from the
 *            server's answer
 *
 * A sender that may run before anything has read the table awaits
 * getSetting("SUPPORT_EMAIL") first.
 *
 * Runs in the browser and in Node, so it imports nothing that reads Postgres.
 */

import { CONFIG_SUPPORT_EMAIL } from "@/lib/config/config-values";
import { globalSingleton } from "@/lib/runtime/global-singleton";

// Held in an array so `next build` cannot replace a read with its own value.
// SUPPORT_EMAIL first, as with APP_URL: an image built by Compose still carries
// the NEXT_PUBLIC_ value it was built with, and editing .env has to win.
const ENV_NAMES = ["SUPPORT_EMAIL", "NEXT_PUBLIC_SUPPORT_EMAIL"];

const published = () =>
  globalSingleton<{ saved?: string }>("vulnradar.supportEmail", () => ({}));

export function publishSupportEmail(saved: string | undefined): void {
  published().saved = saved;
}

export function envSupportEmail(): string | undefined {
  return ENV_NAMES.map((name) => process.env[name]).find(Boolean);
}

export function supportEmail(): string {
  const running =
    typeof document === "undefined"
      ? published().saved || envSupportEmail()
      : document.documentElement.getAttribute("data-support-email");
  return (
    running || process.env.NEXT_PUBLIC_SUPPORT_EMAIL || CONFIG_SUPPORT_EMAIL
  );
}
