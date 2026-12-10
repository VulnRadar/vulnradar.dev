"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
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
    [checkCount, "checks"],
    [String(categoryCount), "categories"],
    ["GPL-3.0", "self-hostable"],
  ];

  return (
    <section className="pt-8 pb-10 sm:pt-16 sm:pb-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] lg:gap-14">
          <div>
            <h1 className="max-w-[14ch] text-4xl font-semibold leading-[1.06] tracking-tight text-balance sm:text-5xl lg:text-[3.25rem]">
              Scan any website for security issues.
            </h1>
            <p className="mt-4 max-w-[46ch] text-base leading-relaxed text-muted-foreground text-pretty sm:text-lg">
              Paste a URL. {checkCount} checks run from our servers and come
              back with the evidence behind each finding and the fix for your
              stack.
            </p>

            <form
              onSubmit={onSubmit}
              role="search"
              className="mt-6 flex max-w-[520px] flex-col gap-2 rounded-xl border border-border bg-card p-2 focus-within:ring-2 focus-within:ring-ring sm:mt-7 sm:flex-row sm:items-center sm:rounded-full sm:p-1.5"
            >
              <label className="flex min-w-0 flex-1 items-center gap-2 px-3">
                <Search
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                />
                <span className="sr-only">Website to scan</span>
                <input
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={HERO_URL_MAX_LENGTH}
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="yoursite.com"
                  className="h-11 min-w-0 flex-1 bg-transparent text-base placeholder:text-muted-foreground focus-visible:outline-hidden sm:text-sm"
                />
              </label>
              <Button
                type="submit"
                size="lg"
                shape="pill"
                className="h-11 px-6"
              >
                {isLoggedIn ? "Go to dashboard" : "Scan it"}
              </Button>
            </form>

            <p className="mt-3 text-sm text-muted-foreground">
              {isLoggedIn ? (
                <>
                  You are signed in.{" "}
                  <Link href={ROUTES.DASHBOARD} className={fineLink}>
                    Open the scanner
                  </Link>
                  {featureDemoMode && (
                    <>
                      {" "}
                      or{" "}
                      <Link href={ROUTES.DEMO} className={fineLink}>
                        try the demo
                      </Link>
                    </>
                  )}
                  .
                </>
              ) : featureDemoMode ? (
                <>
                  The demo needs no account. Or{" "}
                  <Link href={ROUTES.SIGNUP} className={fineLink}>
                    create a free one
                  </Link>
                  .
                </>
              ) : (
                <>Free, no card.</>
              )}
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
