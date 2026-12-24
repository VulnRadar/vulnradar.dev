"use client";

import { createContext, useContext, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { GithubIcon } from "@/components/repos/github-icon";
import { SCAN_LOOKS_AT } from "@/components/repos/repos-rail";
import { ROUTES } from "@/lib/config/client-constants";

const NotConnected = createContext(false);

/** What the server found out about this account's GitHub connection. */
export function ReposConnectionHint({
  notConnected,
  children,
}: {
  notConnected: boolean;
  children: ReactNode;
}) {
  return <NotConnected value={notConnected}>{children}</NotConnected>;
}

export const useReposNotConnected = () => useContext(NotConnected);

/** /repos before GitHub repository access has been granted. */
export function ReposConnectHero() {
  const t = useTranslations("repos");
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] gap-8 lg:gap-12 items-center pt-6">
      <div className="flex flex-col gap-4 min-w-0">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
            {t("heading")}
          </h1>
          <p className="text-sm text-muted-foreground max-w-prose">
            {t("introNotConnected")}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SCAN_LOOKS_AT.slice(0, 3).map((key) => (
            <span
              key={key}
              className="rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-xs font-medium text-muted-foreground"
            >
              {t(key)}
            </span>
          ))}
        </div>
        <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-card/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">
              {t("notGrantedTitle")}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {t("notGrantedBody")}
            </p>
          </div>
          <Button asChild className="gap-2 shrink-0">
            <Link href={`${ROUTES.PROFILE}?tab=social`}>
              <GithubIcon className="h-4 w-4" />
              {t("goSocial")}
            </Link>
          </Button>
        </div>
      </div>

      {/* A concrete example of what a review turns up, so "AI review"
                isn't just a claim in a sentence. */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="flex items-center gap-2 border-b border-border bg-muted/50 px-3.5 py-2">
          <span className="h-2.5 w-2.5 rounded-full bg-destructive/60" />
          <span className="h-2.5 w-2.5 rounded-full bg-[hsl(var(--severity-medium))]/60" />
          <span className="h-2.5 w-2.5 rounded-full bg-[hsl(var(--success))]/60" />
          <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">
            config/database.js
          </span>
        </div>
        <pre className="px-4 py-3.5 overflow-x-auto text-xs leading-6 font-mono">
          <code className="block">
            <span className="block text-muted-foreground">
              <span className="inline-block w-4 text-muted-foreground/40">
                1
              </span>
              const client = new Redis({"{"}
            </span>
            <span className="-mx-4 block bg-destructive/10 px-4">
              <span className="inline-block w-4 text-muted-foreground/40">
                2
              </span>
              <span className="text-foreground/90">{'  password: "prod_'}</span>
              <span className="font-semibold text-destructive">
                Kx9pL2mQ...
              </span>
              <span className="text-foreground/90">{'",'}</span>
            </span>
            <span className="block text-muted-foreground">
              <span className="inline-block w-4 text-muted-foreground/40">
                3
              </span>
              {"});"}
            </span>
          </code>
        </pre>
        <div className="flex items-start gap-2 border-t border-border px-4 py-3">
          <LeadingIcon
            icon={ShieldAlert}
            line="xs"
            size="sm"
            className="text-destructive"
          />
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-destructive">
              {t("exampleCritical")}
            </span>{" "}
            {t("exampleBody")}
          </p>
        </div>
      </div>
    </div>
  );
}
