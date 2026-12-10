"use client";

import { AppPageShell } from "@/components/shared/app-page-shell";
import { SupportTickets } from "@/components/support/support-tickets";

/**
 * Your tickets with the team, and each thread at /support?ticket=<id>. It was
 * a category on /contact; the ticket emails and the bell link here now, and
 * an old /contact?ticket= link still works because /contact sends a signed-in
 * visitor here.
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
