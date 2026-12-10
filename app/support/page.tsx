"use client";

import { AppPageShell } from "@/components/shared/app-page-shell";
import { SupportTickets } from "@/components/support/support-tickets";

/**
 * Your tickets with the team, and each thread at /support?ticket=<id>. It was
 * a category on /contact; the old /contact?ticket= links (the ticket emails,
 * the bell) still work because /contact sends a signed-in visitor here.
 * Signed-in only: this is not a public path, so the middleware sends an
 * anonymous visit to /login, and the list itself asks for a new sign-in when
 * the session ended while the page was open.
 */
export default function SupportPage() {
  return (
    <AppPageShell maxWidth="max-w-6xl" padding="pb-10 sm:pb-12">
      <SupportTickets />
    </AppPageShell>
  );
}
