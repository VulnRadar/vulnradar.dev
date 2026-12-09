import type { Metadata } from "next";
import { headers } from "next/headers";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { ChangelogIndex } from "@/components/changelog/changelog-index";
import { ChangelogPageNode } from "@/components/changelog/changelog-page-node";
import { changelogPageMetadata } from "@/components/changelog/changelog-metadata";

export const metadata: Metadata = changelogPageMetadata(1);

export default async function ChangelogPage() {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <PublicPageShell maxWidth="max-w-6xl" padding="py-8 sm:py-10">
      <ChangelogPageNode metadata={metadata} path="/changelog" nonce={nonce} />
      <ChangelogIndex page={1} />
    </PublicPageShell>
  );
}
