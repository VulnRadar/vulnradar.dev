import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, permanentRedirect } from "next/navigation";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";
import { ChangelogIndex } from "@/components/changelog/changelog-index";
import { ChangelogPageNode } from "@/components/changelog/changelog-page-node";
import { changelogPageMetadata } from "@/components/changelog/changelog-metadata";
import {
  changelogPageHref,
  parsePageParam,
} from "@/components/changelog/pagination";

interface Props {
  params: Promise<{ page: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = parsePageParam((await params).page);
  return page ? changelogPageMetadata(page) : {};
}

export default async function ChangelogNumberedPage({ params }: Props) {
  const page = parsePageParam((await params).page);
  if (!page) notFound();
  // Page 1 has one address, so the numbered form cannot compete with it.
  if (page === 1) permanentRedirect("/changelog");
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <PublicPageShell maxWidth="max-w-6xl" padding="py-8 sm:py-10">
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Changelog", path: "/changelog" },
          { name: `Page ${page}`, path: changelogPageHref(page) },
        ]}
        nonce={nonce}
      />
      <ChangelogPageNode
        metadata={changelogPageMetadata(page)}
        path={changelogPageHref(page)}
        nonce={nonce}
      />
      <ChangelogIndex page={page} />
    </PublicPageShell>
  );
}
