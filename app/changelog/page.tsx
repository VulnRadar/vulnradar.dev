import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { ChangelogIndex } from "@/components/changelog/changelog-index";
import { ChangelogPageNode } from "@/components/changelog/changelog-page-node";
import { CHANGELOG } from "@/lib/changelog/data";
import { highlightsFor } from "@/lib/changelog/highlights";
import { releaseHref } from "@/components/changelog/pagination";
import { changelogPageMetadata } from "@/components/changelog/changelog-metadata";

export const metadata: Metadata = changelogPageMetadata(1);

export default async function ChangelogPage() {
  const latest = CHANGELOG[0]?.version;
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <PublicPageShell maxWidth="max-w-6xl" padding="py-8 sm:py-10">
      <ChangelogPageNode metadata={metadata} path="/changelog" nonce={nonce} />
      {latest && highlightsFor(latest) && (
        <p className="mb-6 text-[14.5px] text-muted-foreground">
          New in {latest}:{" "}
          <Link
            href={releaseHref(latest)}
            className="rounded-sm text-primary underline underline-offset-2 decoration-primary/40 hover:decoration-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            what changed, what breaks and how to move off API v3
          </Link>
          .
        </p>
      )}
      <ChangelogIndex page={1} />
    </PublicPageShell>
  );
}
