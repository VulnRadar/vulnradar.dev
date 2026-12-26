"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Play } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { groupNumbers } from "@/lib/i18n/format";
import { Button } from "@/components/ui/button";
import {
  APP_NAME,
  APP_URL,
  BILLING_ENABLED,
  BILLING_PLAN_LIMITS,
  DEMO_SCAN_LIMIT,
  TOTAL_CHECKS_LABEL,
} from "@/lib/config/client-constants";

interface DemoHeroProps {
  scansRemaining: number | null;
  /** Scans the given URL, or this deployment when called with no argument. */
  onScan: (url?: string) => void;
  isLoading?: boolean;
  /**
   * What stands in for the "Run scan" button while the scan is running or
   * after it failed: the progress panel or the error. The page, its title and
   * the Target, Checks and Account panel beside it stay the same in every
   * state, so the layout does not move between them.
   */
  panel?: ReactNode;
  /** Hides "or scan your own" while a scan is running. */
  hideForm?: boolean;
}

const FALLBACK_ORIGIN = APP_URL.replace(/\/$/, "");

export function DemoHero({
  scansRemaining,
  onScan,
  isLoading,
  panel,
  hideForm,
}: DemoHeroProps) {
  const t = useTranslations("demo");
  const locale = useLocale();
  // Resolved after mount so the server and the first client render agree.
  const [target, setTarget] = useState(FALLBACK_ORIGIN);
  const [ownUrl, setOwnUrl] = useState("");
  // Spent on this connection: a scan the limiter will refuse is not offered.
  const spent = scansRemaining === 0;

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- reads window.location.origin (unavailable during SSR) to resolve the real value after hydration, per the comment above
    setTarget(window.location.origin);
  }, []);

  return (
    <section className="pt-8 pb-12 sm:pt-20 sm:pb-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-8 lg:gap-14 items-start">
          <div>
            {/* Tier A exactly (CLAUDE.md typography): one H1 size for the page
                whether it is waiting, scanning, showing an error or showing
                the report. */}
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-4 text-balance">
              {t("heroTitle")}
            </h1>
            <p className="text-base sm:text-lg text-muted-foreground leading-relaxed text-pretty mb-6 max-w-xl">
              {t("heroLede", { app: APP_NAME })}
            </p>

            {panel ?? (
              <Button
                size="lg"
                className="h-11 w-full gap-2 px-6 sm:w-auto"
                data-primary-action
                onClick={() => onScan()}
                disabled={isLoading || spent}
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                {isLoading ? t("starting") : t("run")}
              </Button>
            )}

            {/* Until now the demo could only ever scan our own deployment:
                the handler hardcoded window.location.origin even though the
                endpoint accepts any URL. A visitor could not scan their own
                site without creating an account, which is the single biggest
                conversion gap for a tool of this shape. The endpoint already
                enforces a scheme allowlist, the admin blocklist, per-IP rate
                limiting and the full SSRF guard, so it needed no new
                protection to accept a typed URL. */}
            {!hideForm && (
              <form
                className="mt-5 flex max-w-[470px] flex-col gap-2 sm:flex-row sm:items-center"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = ownUrl.trim();
                  if (trimmed) onScan(trimmed);
                }}
              >
                <label htmlFor="demo-own-url" className="sr-only">
                  {t("ownUrlLabel")}
                </label>
                <input
                  id="demo-own-url"
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  value={ownUrl}
                  onChange={(e) => setOwnUrl(e.target.value)}
                  placeholder={t("ownUrlPlaceholder")}
                  disabled={isLoading}
                  /* The field shows focus with its own brighter border, never a
                     ring (CLAUDE.md, Focus). */
                  className="h-11 w-full min-w-0 rounded-md border border-border bg-card px-3 text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:border-foreground/35 sm:flex-1"
                />
                <Button
                  type="submit"
                  size="lg"
                  variant="outline"
                  className="h-11 w-full px-5 sm:w-auto"
                  data-primary-action
                  disabled={isLoading || spent || !ownUrl.trim()}
                >
                  {t("scanIt")}
                </Button>
              </form>
            )}

            {scansRemaining !== null && (
              <p className="text-[13.5px] text-muted-foreground mt-4 tabular-nums">
                {t("scansLeft", {
                  remaining: scansRemaining,
                  limit: DEMO_SCAN_LIMIT,
                })}
              </p>
            )}
          </div>

          <dl className="overflow-hidden rounded-xl border border-border bg-card divide-y divide-border/70 text-sm">
            <div className="px-5 py-4">
              <dt className="text-[12.5px] text-muted-foreground mb-1.5">
                {t("target")}
              </dt>
              <dd className="font-mono text-foreground wrap-anywhere">
                {target}
              </dd>
            </div>
            <div className="px-5 py-4">
              <dt className="text-[12.5px] text-muted-foreground mb-1.5">
                {t("checks")}
              </dt>
              <dd className="text-muted-foreground leading-relaxed">
                {t("checksValue", {
                  checks: groupNumbers(TOTAL_CHECKS_LABEL, locale),
                })}
              </dd>
            </div>
            <div className="px-5 py-4">
              <dt className="text-[12.5px] text-muted-foreground mb-1.5">
                {t("account")}
              </dt>
              <dd className="text-muted-foreground leading-relaxed">
                {BILLING_ENABLED && BILLING_PLAN_LIMITS.free > 0
                  ? t("accountFree", {
                      limit: DEMO_SCAN_LIMIT,
                      free: BILLING_PLAN_LIMITS.free,
                    })
                  : t("accountSignup", { limit: DEMO_SCAN_LIMIT })}
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  );
}
