"use client";

import { AppPageShell } from "@/components/shared/app-page-shell";
import { NotificationsPage } from "@/components/notifications/notifications-page";

/**
 * Everything the bell holds, as a page, with the bell's own actions on each
 * row. Signed-in only: this is not a public path, so the middleware sends an
 * anonymous visit to /login.
 */
export default function Page() {
  return (
    <AppPageShell maxWidth="max-w-6xl" padding="pb-10 sm:pb-12">
      <NotificationsPage />
    </AppPageShell>
  );
}
