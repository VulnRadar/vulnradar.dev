import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { ChangelogIndex } from "@/components/changelog/changelog-index";
import { changelogPageMetadata } from "@/components/changelog/changelog-metadata";
import { parsePageParam } from "@/components/changelog/pagination";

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
  return (
    <PublicPageShell maxWidth="max-w-6xl" padding="py-8 sm:py-10">
      <ChangelogIndex page={page} />
    </PublicPageShell>
  );
}
