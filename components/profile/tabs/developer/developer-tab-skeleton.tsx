import { useTranslations } from "next-intl";
import {
  CalendarClock,
  ChevronRight,
  ExternalLink,
  Key,
  Plus,
  Webhook,
} from "lucide-react";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonGhost,
  SkeletonText,
} from "@/components/shared/skeleton";
import { formatDate } from "@/lib/ui/format-date";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { Button } from "@/components/ui/button";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { isSurfaceEnabled } from "@/lib/config/feature-surfaces";
import { resolveApiKeyScopes } from "@/lib/config/client-constants";
import {
  useAccountShape,
  type KeyShape,
} from "@/components/profile/account-shape";
import { CiNextStep } from "./ci-next-step";
import {
  NEAR_LIMIT,
  SCOPE_KEYS,
  expiryState,
  expiryText,
} from "./key-card-facts";

/** A key's card while the account's own keys are not known. */
const UNKNOWN_KEY: KeyShape = {
  scopes: ["scan:write"],
  used: false,
  expiresAt: null,
  usageToday: 0,
  dailyLimit: 0,
};

/**
 * The Developer section as it arrives: the real heading, buttons, version
 * note, CI box and links, with bones only for the key cards. How many there are
 * and which notes they carry is in the account's shape, so an account with no
 * key gets the invitation it is about to see.
 */
export function DeveloperTabSkeleton() {
  const t = useTranslations("profileDeveloper");
  const flags = useClientConfig();
  const keys = useAccountShape()?.apiKeys ?? [UNKNOWN_KEY, UNKNOWN_KEY];
  const links = (
    [
      ["webhooks", Webhook],
      ["schedules", CalendarClock],
    ] as const
  ).filter(([feature]) => isSurfaceEnabled(feature, flags));
  return (
    <SkeletonRegion label={t("skeleton.tab")}>
      <div className="flex flex-col gap-8">
        <div data-skeleton-section="keys" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-60">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  {t("keys.heading")}
                </h2>
                <SkeletonBlock width={24} height={24} />
              </div>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {t("keys.intro")}
              </p>
            </div>
            <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
              <SkeletonGhost className="flex">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 w-full gap-1.5 max-sm:h-11"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  {t("keys.docs")}
                </Button>
              </SkeletonGhost>
              <SkeletonGhost className="flex">
                <Button size="sm" className="h-9 w-full gap-1.5 max-sm:h-11">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t("keys.createKey")}
                </Button>
              </SkeletonGhost>
            </div>
          </div>
          <InlineAlert tone="info" live="off">
            {t.rich("keys.apiVersions", {
              b: (chunks) => <span className="font-semibold">{chunks}</span>,
              code: (chunks) => <code className="font-mono">{chunks}</code>,
            })}
          </InlineAlert>
          {keys.length === 0 ? (
            <div className="rounded-xl border border-border bg-card">
              <EmptyState
                icon={Key}
                title={t("keys.emptyTitle")}
                description={t("keys.emptyBody")}
              />
            </div>
          ) : (
            <>
              {keys.map((key, i) => (
                <KeyCardBones key={i} apiKey={key} />
              ))}
              <CiNextStep />
            </>
          )}
          <p className="text-sm text-muted-foreground">
            {t.rich("keys.domainsMoved", {
              link: (chunks) => <span>{chunks}</span>,
            })}
          </p>
        </div>
        <div data-skeleton-section="also" className="flex flex-col gap-3">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("alsoInHeading")}
          </h2>
          <ul className="m-0 list-none divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card p-0">
            {links.map(([feature, Icon]) => (
              <li key={feature}>
                <div className="flex min-h-14 items-center gap-3 px-4 py-3 text-sm sm:px-[18px]">
                  <Icon
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-foreground">
                      {t(`alsoIn.${feature}Label`)}
                    </span>
                    {/* The loaded line is a count, one line long. */}
                    <span className="block text-[13px] text-muted-foreground">
                      <SkeletonText width={130} />
                    </span>
                  </span>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </SkeletonRegion>
  );
}

/** One key card as KeyCard draws it: same classes, the static words real and
 *  hidden so they wrap the way the card's do. */
function KeyCardBones({ apiKey }: { apiKey: KeyShape }) {
  const t = useTranslations("profileDeveloper");
  const { scopes, expiresAt, usageToday, dailyLimit } = apiKey;
  const { expired, expiringSoon } = expiryState(expiresAt);
  const date = formatDate("2000-12-28T12:00:00Z");
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            <SkeletonText width={120} />
          </p>
          <p className="truncate font-mono text-xs">
            <SkeletonText width={110} />
          </p>
          <p className="mt-0.5 text-[13px]">
            <SkeletonText>
              {t("keys.meta", {
                created: date,
                used: apiKey.used ? "date" : "never",
                lastUsed: date,
                expiry: expiresAt ? "date" : "never",
                expiryText: expiresAt ? expiryText(expiresAt, t) : "",
              })}
            </SkeletonText>
          </p>
        </div>
        <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
          {[t("keys.rotate"), t("keys.revoke")].map((label) => (
            <SkeletonGhost key={label}>
              <Button variant="outline" size="sm">
                {label}
              </Button>
            </SkeletonGhost>
          ))}
        </div>
        <SkeletonBlock className="size-11 sm:hidden" />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {(scopes === null
          ? [t("keys.legacyBadge")]
          : resolveApiKeyScopes(scopes).map((scope) => t(SCOPE_KEYS[scope]))
        ).map((label) => (
          <span
            key={label}
            className="rounded-md border border-transparent px-1.5 py-0.5 text-xs font-medium"
          >
            <SkeletonText>{label}</SkeletonText>
          </span>
        ))}
        {scopes === null && <SkeletonBlock width={24} height={24} />}
      </div>
      {expiresAt && !expired && !expiringSoon && (
        <p className="text-[13px]">
          <SkeletonText>{t("keys.expiryEmail")}</SkeletonText>
        </p>
      )}
      {expiresAt && (expired || expiringSoon) && (
        <InlineAlert tone={expired ? "error" : "warning"} live="off">
          <SkeletonText>
            {t(expired ? "keys.expired" : "keys.expiringSoon", { date })}
          </SkeletonText>
        </InlineAlert>
      )}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{t("keys.requestsToday")}</span>
          <SkeletonText width={48} />
        </div>
        <SkeletonBlock width="100%" height={6} className="rounded-full" />
        {dailyLimit > 0 && usageToday / dailyLimit >= NEAR_LIMIT && (
          <InlineAlert tone="warning" live="off" className="mt-1.5">
            <SkeletonText>
              {t("keys.nearLimit", { used: usageToday, limit: dailyLimit })}
            </SkeletonText>
          </InlineAlert>
        )}
      </div>
    </div>
  );
}
