"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { ROUTES } from "@/lib/config/client-constants";
import { useAuth } from "@/components/providers/auth-provider";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { LandingHeroCard } from "./landing-hero-card";
import { HERO_URL_MAX_LENGTH, heroScanHref } from "./hero-scan";

interface LandingHeroProps {
  /** Real count from the scanner registry, not a marketing label. */
  checkCount: string;
  categoryCount: number;
}

const fineLink =
  "inline-flex min-h-6 items-center rounded-sm text-primary hover:underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The scan field is the hero: a headline, one sentence, the field and its
 * button, all above the fold on a 375px phone, with a real result card as the
 * picture. Where the field goes is decided in hero-scan.ts.
 */
export function LandingHero({ checkCount, categoryCount }: LandingHeroProps) {
  const t = useTranslations("landing");
  const locale = useLocale();
  const { me } = useAuth();
  const router = useRouter();
  // Read without `loaded`: the pre-fetch value is the build-time FEATURES
  // default, so a correctly configured deployment never sees this row change.
  const { featureDemoMode } = useClientConfig();
  const isLoggedIn = !!me?.userId;
  const [url, setUrl] = useState("");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    router.push(
      heroScanHref(url, { signedIn: isLoggedIn, demoMode: featureDemoMode }),
    );
  }

  const stats: [string, string][] = [
    [checkCount, t("hero.statChecks")],
    [String(categoryCount), t("hero.statCategories")],
    ["GPL-3.0", t("hero.statSelfHostable")],
  ];

  return (
    <section className="pt-8 pb-10 sm:pt-16 sm:pb-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] lg:gap-14">
          <div>
            {/* The 14ch measure is tuned to the English line breaks. German
                compounds are longer than that on their own and Japanese has
                no spaces to break at, so every other language gets a wider
                measure and may break inside a word. */}
            <h1
              className={cn(
                "text-4xl font-semibold leading-[1.06] tracking-tight text-balance sm:text-5xl lg:text-[3.25rem]",
                locale === "en"
                  ? "max-w-[14ch]"
                  : "max-w-[24ch] break-words hyphens-auto",
              )}
            >
              {t("hero.title")}
            </h1>
            <p className="mt-4 max-w-[46ch] text-base leading-relaxed text-muted-foreground text-pretty sm:text-lg">
              {t("hero.lede", { checks: checkCount })}
            </p>

            <form
              onSubmit={onSubmit}
              role="search"
              className="mt-6 flex max-w-[520px] flex-col gap-2 rounded-xl border border-border bg-card p-2 focus-within:border-foreground/35 sm:mt-7 sm:flex-row sm:items-center sm:rounded-full sm:p-1.5"
            >
              <label className="flex min-w-0 flex-1 items-center gap-2 px-3">
                <Search
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                />
                <span className="sr-only">{t("hero.fieldLabel")}</span>
                <input
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={HERO_URL_MAX_LENGTH}
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder={t("hero.placeholder")}
                  className="h-11 min-w-0 flex-1 bg-transparent text-base placeholder:text-muted-foreground focus-visible:outline-hidden sm:text-sm"
                />
              </label>
              <Button
                type="submit"
                size="lg"
                shape="pill"
                className="h-11 px-6"
              >
                {isLoggedIn ? t("hero.submitSignedIn") : t("hero.submit")}
              </Button>
            </form>

            <p className="mt-3 text-sm text-muted-foreground">
              {isLoggedIn
                ? t.rich(
                    featureDemoMode ? "hero.signedInDemo" : "hero.signedIn",
                    {
                      open: (chunks) => (
                        <Link href={ROUTES.DASHBOARD} className={fineLink}>
                          {chunks}
                        </Link>
                      ),
                      demo: (chunks) => (
                        <Link href={ROUTES.DEMO} className={fineLink}>
                          {chunks}
                        </Link>
                      ),
                    },
                  )
                : featureDemoMode
                  ? t.rich("hero.demoNoAccount", {
                      signup: (chunks) => (
                        <Link href={ROUTES.SIGNUP} className={fineLink}>
                          {chunks}
                        </Link>
                      ),
                    })
                  : t("hero.freeNoCard")}
            </p>

            <dl className="mt-8 flex flex-wrap items-baseline gap-x-6 gap-y-2 sm:mt-9">
              {stats.map(([value, label]) => (
                <div key={label} className="flex items-baseline gap-1.5">
                  <dt className="sr-only">{label}</dt>
                  <dd className="font-mono text-sm font-semibold tabular-nums text-foreground">
                    {value}
                  </dd>
                  <span
                    aria-hidden="true"
                    className="text-sm text-muted-foreground"
                  >
                    {label}
                  </span>
                </div>
              ))}
            </dl>
          </div>

          <LandingHeroCard />
        </div>
      </div>
    </section>
  );
}
