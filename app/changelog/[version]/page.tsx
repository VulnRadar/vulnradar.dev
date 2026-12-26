import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";

import { notFound, permanentRedirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";
import { CHANGELOG } from "@/lib/changelog/data";
import { APP_NAME } from "@/lib/config/client-constants";
import { ChangelogRelease } from "@/components/changelog/changelog-release";
import { ChangelogPageNode } from "@/components/changelog/changelog-page-node";
import { ReleaseHighlightsSummary } from "@/components/changelog/release-highlights";
import { highlightsFor } from "@/lib/changelog/highlights";
import { ReleaseRail } from "@/components/changelog/release-rail";
import { releaseMetadata } from "@/components/changelog/changelog-metadata";
import {
  findReleaseIndex,
  releaseHref,
} from "@/components/changelog/pagination";

interface Props {
  params: Promise<{ version: string }>;
}

const NEIGHBOUR_CLASS =
  "inline-flex min-h-10 items-center rounded-md border border-border px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const index = findReleaseIndex((await params).version);
  return index === -1 ? {} : releaseMetadata(CHANGELOG[index]);
}

export default async function ChangelogReleasePage({ params }: Props) {
  const { version } = await params;
  const index = findReleaseIndex(version);
  if (index === -1) {
    // "v3.9.1" is how the release chips and the GitHub tags write it.
    if (version.startsWith("v") && findReleaseIndex(version.slice(1)) !== -1) {
      permanentRedirect(releaseHref(version.slice(1)));
    }
    notFound();
  }

  const t = await getTranslations("changelog");
  const release = CHANGELOG[index];
  const newer = CHANGELOG[index - 1];
  const older = CHANGELOG[index + 1];
  const highlights = highlightsFor(release.version);
  const nonce = (await headers()).get("x-nonce") ?? "";

  return (
    <PublicPageShell maxWidth="max-w-6xl" padding="py-8 sm:py-10">
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Changelog", path: "/changelog" },
          { name: release.version, path: releaseHref(release.version) },
        ]}
        nonce={nonce}
      />
      <ChangelogPageNode
        metadata={releaseMetadata(release)}
        path={releaseHref(release.version)}
        nonce={nonce}
      />
      <header className="mb-6">
        <Link
          href="/changelog"
          className="-my-1.5 inline-flex min-h-9 items-center gap-1.5 rounded-sm py-1.5 text-[13.5px] text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          {t("allReleases")}
        </Link>
        <h1 className="mt-2 text-3xl sm:text-4xl font-semibold tracking-tight text-balance text-foreground">
          {t("releaseNotes", { app: APP_NAME, version: release.version })}
        </h1>
      </header>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_220px]">
        <div className="min-w-0">
          {highlights && <ReleaseHighlightsSummary highlights={highlights} />}
          <ChangelogRelease release={release} isLatest={index === 0} full />

          <nav
            aria-label={t("neighbours")}
            className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5"
          >
            {newer ? (
              <Link
                href={releaseHref(newer.version)}
                className={NEIGHBOUR_CLASS}
              >
                {t("newer", { version: newer.version })}
              </Link>
            ) : (
              <span aria-hidden="true" />
            )}
            {older ? (
              <Link
                href={releaseHref(older.version)}
                className={NEIGHBOUR_CLASS}
              >
                {t("older", { version: older.version })}
              </Link>
            ) : (
              <span aria-hidden="true" />
            )}
          </nav>
        </div>
        <ReleaseRail release={release} />
      </div>
    </PublicPageShell>
  );
}
