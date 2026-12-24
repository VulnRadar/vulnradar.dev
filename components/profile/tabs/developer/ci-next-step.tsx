"use client";

import { useTranslations } from "next-intl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  API,
  APP_REPO,
  APP_URL,
  APP_VERSION,
  ROUTES,
} from "@/lib/config/client-constants";
import { CONFIG_APP_URL } from "@/lib/config/config-values";
import { apiPath } from "@/lib/api/api-path";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";

// Its own file so the loading state can draw the real box without the keys
// section behind it: nothing in here waits for data.
/** The repo secret every snippet below reads, the name the CI docs use. */
const CI_SECRET_NAME = "VULNRADAR_TOKEN";

// The Action and the GitLab template call the hosted service unless told
// otherwise, so a snippet copied from any other instance has to name it, or the
// key goes to a server that never issued it.
const CI_API_BASE =
  APP_URL === CONFIG_APP_URL ? null : `${APP_URL}${apiPath("")}`;

const CI_SNIPPETS = [
  {
    id: "github",
    label: "GitHub Action",
    code: [
      `- uses: ${APP_REPO}/.github/actions/scan-gate@v${APP_VERSION}`,
      "  with:",
      "    url: https://your-staging-url.com",
      `    api-key: \${{ secrets.${CI_SECRET_NAME} }}`,
      ...(CI_API_BASE ? [`    api-base-url: ${CI_API_BASE}`] : []),
      "    max-critical: 0",
      "    max-high: 0",
    ].join("\n"),
  },
  {
    id: "gitlab",
    label: "GitLab",
    code: `include:
  - remote: "${APP_URL}/gitlab/vulnradar-scan.gitlab-ci.yml"

vulnradar_scan:
  variables:
    VR_URL: "https://your-staging-url.com"${CI_API_BASE ? `\n    VR_API_BASE: "${CI_API_BASE}"` : ""}`,
  },
  {
    id: "curl",
    label: "curl",
    code: `curl -X POST "${APP_URL}${API.SCAN}" \\
  -H "Authorization: Bearer $${CI_SECRET_NAME}" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"https://your-staging-url.com"}'`,
  },
] as const;

export const INLINE_LINK = `rounded-sm text-primary underline-offset-2 underline ${focus.ring}`;

/** Where a key goes next: the same gate in three CI shapes. */
export function CiNextStep() {
  const t = useTranslations("profileDeveloper");
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/50 p-4">
      <Tabs defaultValue={CI_SNIPPETS[0].id} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-foreground">
            {t("keys.ciTitle")}
          </p>
          <TabsList>
            {CI_SNIPPETS.map((s) => (
              <TabsTrigger key={s.id} value={s.id}>
                {s.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {CI_SNIPPETS.map((s) => (
          <TabsContent key={s.id} value={s.id} className="mt-0">
            <pre
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container has to take focus to be scrolled from the keyboard
              tabIndex={0}
              className={cn(
                "overflow-x-auto rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs text-foreground",
                focus.ring,
              )}
            >
              <code>{s.code}</code>
            </pre>
          </TabsContent>
        ))}
      </Tabs>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t.rich("keys.ciHelp", {
          name: CI_SECRET_NAME,
          code: (chunks) => (
            <code className="font-mono text-foreground">{chunks}</code>
          ),
          guide: (chunks) => (
            <a href={ROUTES.DOCS_CI} className={INLINE_LINK}>
              {chunks}
            </a>
          ),
          sarif: (chunks) => (
            <a href={`${ROUTES.DOCS_CI}#sarif`} className={INLINE_LINK}>
              {chunks}
            </a>
          ),
        })}
      </p>
    </div>
  );
}
