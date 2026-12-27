"use client";

import { useState, useEffect } from "react";
import { AvatarPicture } from "@/components/shared/avatar-picture";
import { shortUrl } from "@/lib/ui/parse-url";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowRight, CircleAlert, ScanSearch, Tag, User } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { IssueDetail } from "@/components/scanner/issue-detail";
import { ScanActionsMenu } from "@/components/scanner/scan-actions-menu";
import { AuthenticatedBadge } from "@/components/scanner/authenticated-badge";
import { ScanResultDetail } from "@/components/scanner/scan-result-detail";
import { SharedScanSkeleton } from "@/components/scanner/shared-scan-skeleton";
import {
  SubdomainDiscovery,
  type DiscoveryResult,
} from "@/components/scanner/subdomain-discovery";
import { ScanTags } from "@/components/history/scan-tags";
import type { ScanTag } from "@/components/history/history-types";
import {
  STAFF_ROLES,
  STAFF_ROLE_LABELS,
  ROLE_BADGE_STYLES,
  API,
  APP_NAME,
  ROUTES,
  TOTAL_CHECKS_LABEL,
} from "@/lib/config/client-constants";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import type { CrawlInfo } from "@/components/scanner/crawl-pages-info";
import { CopyableHeading } from "@/components/shared/copyable-heading";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { hasUnreadPages } from "@/components/scanner/crawl-pages-utils";
import { DomainTakedownLine } from "@/components/host/domain-takedown-line";
import { ReportHead } from "@/components/host/report-head";

export default function SharedScanPage() {
  const params = useParams();
  const token = params.token as string;
  const t = useTranslations("shares");

  const [result, setResult] = useState<ScanResult | null>(null);
  const [scannedBy, setScannedBy] = useState("");
  const [scannedByAvatar, setScannedByAvatar] = useState<string | null>(null);
  const [scannedByRole, setScannedByRole] = useState<string>("user");
  const [scannedByBadges, setScannedByBadges] = useState<
    {
      id: number;
      name: string;
      display_name: string;
      icon: string | null;
      color: string | null;
      priority: number;
    }[]
  >([]);
  const [scanNotes, setScanNotes] = useState("");
  const [tags, setTags] = useState<ScanTag[]>([]);
  const [subdomainCache, setSubdomainCache] = useState<DiscoveryResult | null>(
    null,
  );
  const [crawlInfo, setCrawlInfo] = useState<CrawlInfo | null>(null);
  const [loading, setLoading] = useState(true);
  // Why the report is not on screen. "gone" is the link itself (revoked,
  // expired, mistyped); "unavailable" is this one load (offline, a 5xx, a
  // proxy's HTML error page), and the same link may well work a moment later.
  const [failure, setFailure] = useState<"gone" | "unavailable" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selectedIssue, setSelectedIssue] = useState<Vulnerability | null>(
    null,
  );
  const router = useRouter();

  // Always offer a way back. Client-side (Link) navigation does not update
  // document.referrer, so an in-app arrival can look like a direct hit; the
  // history length is the reliable signal. When there is nowhere in-app to
  // return to (a link opened cold from Discord, email, or a typed URL), fall
  // back to the site home instead of hiding the control or a back() that
  // would leave the app.
  function handleBack() {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/");
    }
  }

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(API.SHARED_ITEM(token));
        if (res.status === 400 || res.status === 404 || res.status === 410) {
          setFailure("gone");
          return;
        }
        if (!res.ok) {
          setFailure("unavailable");
          return;
        }
        const data = await res.json();
        setResult(data);
        setScannedBy(data.scannedBy || "");
        setScannedByAvatar(data.scannedByAvatar || null);
        setScannedByRole(data.scannedByRole || "user");
        setScannedByBadges(data.scannedByBadges || []);
        setScanNotes(data.notes || "");
        setTags(data.tags || []);
        setSubdomainCache(data.subdomainCache ?? null);
        if (
          data.crawl &&
          (data.crawl.pages?.length > 0 || hasUnreadPages(data.crawl))
        ) {
          setCrawlInfo(data.crawl);
        }
      } catch {
        // A network failure, or a 200 whose body is not the JSON it should be.
        setFailure("unavailable");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [token, attempt]);

  function retry() {
    setFailure(null);
    setLoading(true);
    setAttempt((n) => n + 1);
  }

  const linkGone = !loading && failure === "gone";
  const loadFailed = !loading && failure === "unavailable";

  return (
    <PublicPageShell
      badge={t("sharedBadge")}
      maxWidth="max-w-5xl"
      padding="py-6 sm:py-8"
    >
      <div className="flex flex-col gap-6">
        {loading && <SharedScanSkeleton />}

        {linkGone && (
          <div
            role="alert"
            className="flex flex-col items-center gap-5 py-20 text-center"
          >
            <CircleAlert aria-hidden className="h-8 w-8 text-destructive" />
            <div className="flex max-w-sm flex-col gap-2">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
                {t("sharedGoneTitle")}
              </h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t("sharedGoneBody")}
              </p>
            </div>
            <Button asChild className="gap-2">
              <Link href={ROUTES.SIGNUP}>
                {t("sharedGoneCta", { app: APP_NAME })}
                <ArrowRight aria-hidden className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        )}

        {loadFailed && (
          <div
            role="alert"
            className="flex flex-col items-center gap-5 py-20 text-center"
          >
            <CircleAlert aria-hidden className="h-8 w-8 text-destructive" />
            <div className="flex max-w-sm flex-col gap-2">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
                {t("sharedUnavailableTitle")}
              </h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t("sharedUnavailableBody")}
              </p>
            </div>
            <Button type="button" onClick={retry}>
              {t("sharedTryAgain")}
            </Button>
          </div>
        )}

        {!loading && result && (
          <div className="flex flex-col gap-5">
            {selectedIssue ? (
              <IssueDetail
                issue={selectedIssue}
                onBack={() => setSelectedIssue(null)}
              />
            ) : (
              <>
                {/* The head: back, the subject and who shared it, and the
                    actions. The verdict itself (safe/caution/unsafe, severity
                    breakdown) lives in ScanSummary below, so it is not told
                    twice here. */}
                <ReportHead
                  heading={
                    <>
                      <CopyableHeading
                        value={result.url}
                        display={shortUrl(result.url)}
                        noun="URL"
                      />
                      {result.authenticated && (
                        <AuthenticatedBadge className="shrink-0" />
                      )}
                    </>
                  }
                  sub={
                    <>
                      {scannedBy && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <AvatarPicture
                            src={scannedByAvatar}
                            alt=""
                            width={18}
                            height={18}
                            className="h-[18px] w-[18px] rounded-full object-cover"
                            fallback={
                              <User
                                aria-hidden
                                className="h-3.5 w-3.5 text-muted-foreground"
                              />
                            }
                          />
                          <span className="text-xs text-muted-foreground">
                            {t.rich("sharedBy", {
                              name: scannedBy,
                              b: (chunks) => (
                                <span className="font-medium text-foreground">
                                  {chunks}
                                </span>
                              ),
                            })}
                          </span>
                          {scannedByRole !== STAFF_ROLES.USER &&
                            ROLE_BADGE_STYLES[scannedByRole] && (
                              <span
                                className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${ROLE_BADGE_STYLES[scannedByRole]}`}
                              >
                                {STAFF_ROLE_LABELS[scannedByRole] ||
                                  scannedByRole}
                              </span>
                            )}
                          {scannedByBadges.slice(0, 2).map((badge) => (
                            <span
                              key={badge.id}
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                              style={{
                                backgroundColor: `${badge.color}15`,
                                borderWidth: 1,
                                borderColor: `${badge.color}40`,
                                color: badge.color || undefined,
                              }}
                            >
                              <Tag aria-hidden className="h-2.5 w-2.5" />
                              {badge.display_name}
                            </span>
                          ))}
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {t("sharedNote", { app: APP_NAME })}
                      </p>
                    </>
                  }
                  siteUrl={result.url}
                  ctaHref={ROUTES.SIGNUP}
                  ctaLabel={t("sharedCtaLabel")}
                  onBack={handleBack}
                  menu={<ScanActionsMenu result={result} isOwner={false} />}
                />

                <ScanResultDetail
                  result={result}
                  onSelectIssue={setSelectedIssue}
                  crawlInfo={crawlInfo}
                  screenshotSrc={
                    result.screenshot ? API.SHARED_SCREENSHOT(token) : undefined
                  }
                  subdomain={
                    <SubdomainDiscovery
                      url={result.url}
                      readOnly
                      cachedResult={result.subdomains ?? subdomainCache}
                    />
                  }
                  panelFooter={
                    <>
                      {scanNotes && (
                        <div className="p-4">
                          <h2 className="text-base font-semibold tracking-tight text-foreground">
                            {t("sharedNoteHeading")}
                          </h2>
                          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                            {scanNotes}
                          </p>
                        </div>
                      )}
                      {tags.length > 0 && (
                        <div className="p-4">
                          <h2 className="mb-2 text-base font-semibold tracking-tight text-foreground">
                            {t("sharedTagsHeading")}
                          </h2>
                          <ScanTags
                            scanId={token}
                            tags={tags}
                            onAdd={() => {}}
                            onRemove={() => {}}
                            readOnly
                            revealOnHover={false}
                          />
                        </div>
                      )}
                      <DomainTakedownLine />
                    </>
                  }
                />

                {/* Converts the anonymous visitor: this is the page that sells the product. */}
                <div
                  data-skeleton-section="cta"
                  className="flex flex-col items-start gap-3 rounded-xl border border-primary/20 bg-primary/5 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-3">
                    <LeadingIcon
                      line="sm"
                      icon={ScanSearch}
                      size="lg"
                      className="text-primary"
                    />
                    <div>
                      <p className="text-sm font-semibold text-foreground">
                        {t("sharedPromoTitle")}
                      </p>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {t("sharedPromoBody", { checks: TOTAL_CHECKS_LABEL })}
                      </p>
                    </div>
                  </div>
                  <Button
                    asChild
                    size="lg"
                    className="h-11 w-full shrink-0 gap-2 px-6 sm:w-auto"
                    data-primary-action
                  >
                    <Link href={ROUTES.SIGNUP}>
                      {t("sharedCtaLabel")}
                      <ArrowRight aria-hidden className="h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </PublicPageShell>
  );
}
