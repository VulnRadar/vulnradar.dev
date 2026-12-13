import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";

const DESCRIPTION =
  "Every category of check the scanner runs, with a count each, the optional port sweep and the software inventory.";

export const metadata: Metadata = pageMetadata({
  title: "What VulnRadar checks: Every Category",
  description: DESCRIPTION,
  path: "/docs/checks",
  keywords: ["security checks", "scanner coverage", "vulnerability checks"],
});

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <>
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Docs", path: "/docs" },
          { name: "What VulnRadar checks", path: "/docs/checks" },
        ]}
        nonce={nonce}
      />
      <TechArticleStructuredData
        title="What VulnRadar checks"
        description={DESCRIPTION}
        path="/docs/checks"
        nonce={nonce}
      />
      {children}
    </>
  );
}
