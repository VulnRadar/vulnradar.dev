import type { Metadata } from "next";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { ChangelogIndex } from "@/components/changelog/changelog-index";
import { changelogPageMetadata } from "@/components/changelog/changelog-metadata";

export const metadata: Metadata = changelogPageMetadata(1);

export default function ChangelogPage() {
  return (
    <PublicPageShell maxWidth="max-w-6xl" padding="py-8 sm:py-10">
      <ChangelogIndex page={1} />
    </PublicPageShell>
  );
}
