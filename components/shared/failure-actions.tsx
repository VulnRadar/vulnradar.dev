"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ThemedLogo } from "@/components/shared/themed-logo";
import { hasCachedSignIn } from "@/components/shared/auth-cache-client";
import { APP_NAME, ROUTES } from "@/lib/config/client-constants";

/**
 * The action row of the 404 and 500 pages: two buttons of the same height and
 * the same width, side by side from sm up and stacked on a phone. min-w-0 and
 * w-full keep each one inside the row, so nothing overflows at 320px.
 */
export function FailureActions({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex w-full flex-col gap-3 sm:flex-row">{children}</div>
  );
}

export const failureActionClass = "h-11 w-full min-w-0 flex-1 gap-2";

/**
 * "Go to VulnRadar", led by the radar mark. A visitor who is not signed in
 * goes to the home page, because the dashboard would only bounce them to the
 * sign-in screen.
 */
export function GoToVulnRadar({
  variant = "default",
}: {
  variant?: "default" | "outline";
}) {
  const t = useTranslations("common");
  // Resolved after mount so the server-rendered HTML and the first client
  // render agree (localStorage does not exist on the server).
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- reads localStorage, which is external to React and unavailable during render
    setIsLoggedIn(hasCachedSignIn());
  }, []);

  return (
    <Button asChild variant={variant} className={failureActionClass}>
      <Link href={isLoggedIn ? ROUTES.DASHBOARD : ROUTES.HOME}>
        <ThemedLogo width={16} height={16} className="h-4 w-4" alt="" />
        {t("goToApp", { app: APP_NAME })}
      </Link>
    </Button>
  );
}
